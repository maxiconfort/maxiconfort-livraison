-- 043 (30/11/2026, v7.5.211) : ORDRE DES ÉCRITURES D'UNE TOURNÉE — une écriture arrivée en base APRÈS une plus récente du même
-- appareil ne rétablit plus une tournée périmée.
-- Défaut signalé (avis chatgpt-review PR 31 sur cd08494) : l'appli v7.5.211 abandonne au bout de 30 s un enregistrement de
-- tournée sans réponse, puis envoie le suivant. L'abandon côté navigateur ne garantit pas que la base a annulé le premier : il
-- peut y être écrit APRÈS le second et remettre une tournée périmée (ex. un arrêt « livré » que le refus de la commande avait
-- fait remettre « en-route »).
-- Cette migration :
--   1. ajoute la table privée interne.tournees_ordre (tournée, appareil, numéro du DERNIER envoi écrit). Une ligne par tournée et
--      par appareil, AUCUNE limite de taille ni effacement (avis chatgpt-review sur 5ac174e : la version précédente, une carte
--      dans la tournée vidée à 200 appareils, pouvait oublier un appareil et laisser repasser son ancien envoi) ; la table
--      public.tournees n'est PAS modifiée (aucune colonne en plus : rien de plus à lire pour la relève des téléphones) ;
--      aucun accès pour anon / authenticated (écrite et lue seulement par les déclencheurs) ;
--   2. lit l'en-tête x-tournee-ordre de la requête (« <appareil>:<numéro> », appareil = 16 caractères a-z 0-9, numéro = entier
--      croissant pour cet appareil ; envoyé par l'appli v7.5.211, fonction tourneeOrdreMarque) :
--        - écriture SANS repère valable (appli v7.5.210 et plus anciennes, fonctions du serveur, éditeur SQL) : passe EXACTEMENT
--          comme aujourd'hui, rien n'est noté ;
--        - écriture avec repère, numéro PLUS GRAND que le dernier écrit par CE même appareil sur cette tournée (ou premier) :
--          passe ; le numéro est noté APRÈS l'écriture réellement faite (déclencheur APRÈS : une écriture refusée par un autre
--          contrôle, ex. le verrou de caisse, n'est pas notée) ;
--        - écriture avec repère, numéro inférieur ou égal (envoi plus ancien arrivé en retard, ou envoi rejoué) : IGNORÉE en
--          silence par le déclencheur AVANT (ligne inchangée, ou pas recréée si la tournée a été supprimée entre-temps ; aucune
--          erreur rendue, donc aucune relance de l'appli ; une ligne « log » dans les journaux de la base). La comparaison est
--          faite par appareil : l'horloge d'un appareil n'a jamais d'effet sur les écritures d'un autre.
--      SÉRIALISATION (avis chatgpt-review sur 7bd71d4) : une écriture AVEC repère prend d'abord un VERROU CONSULTATIF de
--      transaction propre à la tournée (pg_advisory_xact_lock, clé 43 << 32 | empreinte de l'identifiant : espace distinct du
--      verrou de caisse 38002 de la 038b), AVANT toute lecture du repère, dès le déclencheur AVANT création (donc aussi pour la
--      création d'une tournée, avant le conflit de l'upsert). Contrôle, écriture et notation du numéro (déclencheur APRÈS, même
--      transaction) se font sous ce verrou, rendu à la fin de la transaction : deux écritures simultanées de la même tournée
--      passent l'une après l'autre, la seconde relit le numéro noté par la première (image neuve à chaque requête).
--      Une écriture SANS repère (v7.5.210 et avant, serveur, éditeur SQL) ne prend PAS ce verrou. Ordre des verrous d'une
--      écriture de tournée : 043 (déclencheur tournees_043_ordre, premier par ordre alphabétique) puis ceux de la 038b
--      (tournees_verrou_caisse) ; aucun autre chemin ne prend le verrou 043 : pas de cycle d'attente possible entre eux.
-- À APPLIQUER AVANT la mise en ligne de l'appli v7.5.211, comme la 042. Sans la 043, l'appli v7.5.211 fonctionne (l'en-tête
-- est ignoré) mais sans cette protection. Prérequis : table public.tournees (colonnes id, stops) et schéma interne (019).
-- La migration ne modifie ni ne supprime aucune donnée : une table privée (vide au départ), deux fonctions, deux
-- déclencheurs. Rejouable. Une seule transaction (begin / commit ci-dessous).
-- Taille : une ligne par tournée et par onglet qui l'a enregistrée (l'appli tire un identifiant par onglet).
--
-- RETOUR ARRIÈRE (à exécuter tel quel dans l'éditeur SQL si besoin ; aucune donnée de tournée touchée) :
--   begin;
--   drop trigger if exists tournees_043_ordre on public.tournees;
--   drop trigger if exists tournees_043_noter on public.tournees;
--   drop function if exists interne.l043_tournee_ordre();
--   drop function if exists interne.l043_tournee_noter();
--   drop function if exists interne.l043_repere();
--   commit;
--   (la table interne.tournees_ordre peut rester : elle ne contient que les repères ; pour la retirer aussi :
--    drop table if exists interne.tournees_ordre;)

begin;

-- 0. Prérequis
do $$
begin
  if to_regclass('public.tournees') is null then
    raise exception 'Contrôle 043 : table public.tournees absente. Migration annulée.';
  end if;
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'tournees'
        and column_name in ('id', 'stops')) <> 2 then
    raise exception 'Contrôle 043 : colonnes public.tournees.id / stops absentes. Migration annulée.';
  end if;
  if to_regnamespace('interne') is null then
    raise exception 'Contrôle 043 : schéma interne absent (migration 019). Migration annulée.';
  end if;
end $$;

-- 1. Derniers numéros écrits, par tournée et par appareil (table privée)
create table if not exists interne.tournees_ordre (
  tournee_id text not null,
  appareil text not null,
  no bigint not null,
  maj_le timestamptz not null default now(),
  primary key (tournee_id, appareil));
revoke all on table interne.tournees_ordre from public, anon, authenticated;

-- 2. Repère de la requête en cours : (appareil, numéro), ou rien si l'en-tête est absent ou invalide
create or replace function interne.l043_repere(out appareil text, out no bigint)
language plpgsql stable set search_path = pg_catalog as $$
declare v_h text;
begin
  begin
    v_h := current_setting('request.headers', true)::json ->> 'x-tournee-ordre';
  exception when others then v_h := null;
  end;
  if v_h is null or v_h !~ '^[a-z0-9]{16}:[0-9]{1,18}$' then return; end if;
  appareil := split_part(v_h, ':', 1);
  no := split_part(v_h, ':', 2)::bigint;
end $$;
revoke all on function interne.l043_repere() from public, anon, authenticated;

-- 3. AVANT écriture : une écriture repérée plus ancienne que la dernière écrite par le même appareil est ignorée
create or replace function interne.l043_tournee_ordre() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare r record; v_der bigint;
begin
  select * into r from interne.l043_repere();
  if r.appareil is null then return new; end if; -- sans repère valable : comme avant la 043 (aucun verrou)
  -- l043_verrou (repère lu par l'auto-contrôle) : sérialise contrôle, écriture et notation pour cette tournée, AVANT toute lecture
  perform pg_advisory_xact_lock((43::bigint << 32) | (hashtext(new.id::text)::bigint & 4294967295::bigint));
  select o.no into v_der from interne.tournees_ordre o where o.tournee_id = new.id::text and o.appareil = r.appareil;
  if v_der is not null and r.no <= v_der then
    raise log 'tournees_043_ordre : écriture périmée ignorée (tournée %, appareil %, n° % <= %)', new.id, r.appareil, r.no, v_der;
    return null; -- écriture PÉRIMÉE : rien n'est écrit, aucune erreur
  end if;
  return new;
end $$;
revoke all on function interne.l043_tournee_ordre() from public, anon, authenticated;

-- 4. APRÈS écriture réellement faite : le numéro est noté (jamais abaissé)
create or replace function interne.l043_tournee_noter() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare r record;
begin
  select * into r from interne.l043_repere();
  if r.appareil is null then return null; end if;
  insert into interne.tournees_ordre as o (tournee_id, appareil, no) values (new.id::text, r.appareil, r.no)
    on conflict (tournee_id, appareil) do update set no = greatest(o.no, excluded.no), maj_le = now();
  return null;
end $$;
revoke all on function interne.l043_tournee_noter() from public, anon, authenticated;

drop trigger if exists tournees_043_ordre on public.tournees;
create trigger tournees_043_ordre before insert or update on public.tournees
  for each row execute function interne.l043_tournee_ordre();
drop trigger if exists tournees_043_noter on public.tournees;
create trigger tournees_043_noter after insert or update on public.tournees
  for each row execute function interne.l043_tournee_noter();

-- 5. Auto-contrôle : une erreur annule toute la migration
do $$
declare f text;
begin
  if to_regclass('interne.tournees_ordre') is null
     or (select count(*) from information_schema.columns where table_schema = 'interne' and table_name = 'tournees_ordre'
           and column_name in ('tournee_id', 'appareil', 'no')) <> 3 then
    f := 'table interne.tournees_ordre (tournee_id, appareil, no)';
  end if;
  if f is null and (has_table_privilege('anon', 'interne.tournees_ordre', 'select') or has_table_privilege('anon', 'interne.tournees_ordre', 'insert')
                    or has_table_privilege('authenticated', 'interne.tournees_ordre', 'select')) then
    f := 'aucun accès de anon / authenticated à interne.tournees_ordre';
  end if;
  if f is null and (position('l043_verrou' in (select prosrc from pg_proc where oid = 'interne.l043_tournee_ordre()'::regprocedure)) = 0
                    or position('pg_advisory_xact_lock' in (select prosrc from pg_proc where oid = 'interne.l043_tournee_ordre()'::regprocedure))
                       > position('interne.tournees_ordre' in (select prosrc from pg_proc where oid = 'interne.l043_tournee_ordre()'::regprocedure))) then
    f := 'verrou de la tournée pris AVANT la lecture du repère';
  end if;
  if f is null and (to_regprocedure('interne.l043_repere()') is null or to_regprocedure('interne.l043_tournee_ordre()') is null
                    or to_regprocedure('interne.l043_tournee_noter()') is null) then
    f := 'fonctions interne.l043_repere / l043_tournee_ordre / l043_tournee_noter';
  end if;
  if f is null and not exists (select 1 from pg_trigger t where t.tgrelid = 'public.tournees'::regclass and t.tgname = 'tournees_043_ordre'
                                 and not t.tgisinternal and t.tgfoid = 'interne.l043_tournee_ordre()'::regprocedure
                                 and t.tgenabled <> 'D' and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2
                                 and (t.tgtype & 4) = 4 and (t.tgtype & 16) = 16 and (t.tgtype & 8) = 0) then
    f := 'déclencheur tournees_043_ordre (AVANT création et mise à jour, par ligne, actif)';
  end if;
  if f is null and not exists (select 1 from pg_trigger t where t.tgrelid = 'public.tournees'::regclass and t.tgname = 'tournees_043_noter'
                                 and not t.tgisinternal and t.tgfoid = 'interne.l043_tournee_noter()'::regprocedure
                                 and t.tgenabled <> 'D' and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 0
                                 and (t.tgtype & 4) = 4 and (t.tgtype & 16) = 16 and (t.tgtype & 8) = 0) then
    f := 'déclencheur tournees_043_noter (APRÈS création et mise à jour, par ligne, actif)';
  end if;
  if f is not null then raise exception 'Auto-contrôle 043 en échec : « % ». Migration annulée.', f; end if;
end $$;

commit;
