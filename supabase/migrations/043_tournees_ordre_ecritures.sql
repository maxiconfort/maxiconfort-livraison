-- 043 (30/11/2026, v7.5.211) : ORDRE DES ÉCRITURES D'UNE TOURNÉE — une écriture arrivée en base APRÈS une plus récente du même
-- appareil ne rétablit plus une tournée périmée.
-- Défaut signalé (avis chatgpt-review PR 31 sur cd08494) : l'appli v7.5.211 abandonne au bout de 30 s un enregistrement de
-- tournée sans réponse, puis envoie le suivant. L'abandon côté navigateur ne garantit pas que la base a annulé le premier : il
-- peut y être écrit APRÈS le second et remettre une tournée périmée (ex. un arrêt « livré » que le refus de la commande avait
-- fait remettre « en-route »).
-- Cette migration :
--   1. ajoute public.tournees.ordre_ecritures (jsonb, '{}' par défaut) : pour chaque appareil, le numéro du DERNIER envoi écrit ;
--      cette colonne n'est écrite QUE par le déclencheur (une valeur envoyée par un client est remplacée) ;
--   2. ajoute le déclencheur AVANT écriture tournees_043_ordre (interne.l043_tournee_ordre) : il lit l'en-tête
--      x-tournee-ordre de la requête (« <appareil>:<numéro> », appareil = 16 caractères a-z 0-9, numéro = entier croissant
--      pour cet appareil ; envoyé par l'appli v7.5.211, fonction tourneeOrdreMarque) :
--        - écriture SANS repère valable (appli v7.5.210 et plus anciennes, fonctions du serveur, éditeur SQL) : passe EXACTEMENT
--          comme aujourd'hui ; la carte des repères est gardée telle quelle ;
--        - écriture avec repère, numéro PLUS GRAND que le dernier écrit par CE même appareil sur cette tournée (ou premier) :
--          passe, le numéro est noté ;
--        - écriture avec repère, numéro inférieur ou égal (envoi plus ancien, arrivé en retard, ou envoi rejoué) : IGNORÉE en
--          silence (la ligne n'est pas modifiée, aucune erreur rendue, donc aucune relance de l'appli ; une ligne « log » dans
--          les journaux de la base). La comparaison est faite par appareil : l'horloge d'un appareil n'a jamais d'effet sur les
--          écritures d'un autre ;
--        - une création de tournée (insertion) n'est jamais refusée.
--      Les écritures sont comparées sur la ligne verrouillée (déclencheur AVANT mise à jour) : deux écritures simultanées sont
--      traitées l'une après l'autre. Plus de 200 appareils notés sur une même tournée : la carte repart de l'appareil courant
--      (taille bornée).
-- À APPLIQUER AVANT la mise en ligne de l'appli v7.5.211, comme la 042. Sans la 043, l'appli v7.5.211 fonctionne (l'en-tête
-- est ignoré) mais sans cette protection. Prérequis : table public.tournees (colonnes id, stops) et schéma interne (019).
-- La migration ne supprime aucune donnée : ajout d'une colonne (valeur par défaut '{}' pour les tournées existantes), d'une
-- fonction et d'un déclencheur. Rejouable. Une seule transaction (begin / commit ci-dessous).
--
-- RETOUR ARRIÈRE (à exécuter tel quel dans l'éditeur SQL si besoin ; aucune donnée de tournée touchée) :
--   begin;
--   drop trigger if exists tournees_043_ordre on public.tournees;
--   drop function if exists interne.l043_tournee_ordre();
--   commit;
--   (la colonne ordre_ecritures peut rester : l'appli ne la lit pas ; la retirer ne retire que les repères :
--    alter table public.tournees drop column if exists ordre_ecritures;)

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

-- 1. Carte des derniers numéros écrits, par appareil
alter table public.tournees add column if not exists ordre_ecritures jsonb not null default '{}'::jsonb;

-- 2. Contrôle d'ordre
create or replace function interne.l043_tournee_ordre() returns trigger
language plpgsql set search_path = public, pg_catalog as $$
declare
  v_h text; v_app text; v_no bigint; v_der bigint; v_carte jsonb;
begin
  -- la carte n'est jamais prise dans la requête : celle de la ligne (mise à jour) ou vide (création)
  v_carte := '{}'::jsonb;
  if tg_op = 'UPDATE' then
    begin
      if jsonb_typeof(old.ordre_ecritures) = 'object' then v_carte := old.ordre_ecritures; end if;
    exception when others then v_carte := '{}'::jsonb;
    end;
  end if;
  new.ordre_ecritures := v_carte;
  begin
    v_h := current_setting('request.headers', true)::json ->> 'x-tournee-ordre';
  exception when others then v_h := null;
  end;
  if v_h is null or v_h !~ '^[a-z0-9]{16}:[0-9]{1,18}$' then
    return new; -- écriture sans repère valable : comme avant la 043
  end if;
  v_app := split_part(v_h, ':', 1);
  v_no := split_part(v_h, ':', 2)::bigint;
  if tg_op = 'UPDATE' then
    begin
      v_der := case when jsonb_typeof(v_carte -> v_app) = 'number' then (v_carte ->> v_app)::bigint end;
    exception when others then v_der := null;
    end;
    if v_der is not null and v_no <= v_der then
      raise log 'tournees_043_ordre : écriture périmée ignorée (tournée %, appareil %, n° % <= %)', old.id, v_app, v_no, v_der;
      return null; -- écriture PÉRIMÉE : ligne inchangée, aucune erreur
    end if;
  end if;
  if (select count(*) from jsonb_object_keys(v_carte)) >= 200 then v_carte := '{}'::jsonb; end if;
  new.ordre_ecritures := v_carte || jsonb_build_object(v_app, v_no);
  return new;
end $$;
revoke all on function interne.l043_tournee_ordre() from public, anon, authenticated;

drop trigger if exists tournees_043_ordre on public.tournees;
create trigger tournees_043_ordre before insert or update on public.tournees
  for each row execute function interne.l043_tournee_ordre();

-- 3. Auto-contrôle : une erreur annule toute la migration
do $$
declare f text;
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tournees'
                   and column_name = 'ordre_ecritures' and data_type = 'jsonb' and is_nullable = 'NO') then
    f := 'colonne public.tournees.ordre_ecritures (jsonb, non nulle)';
  end if;
  if f is null and to_regprocedure('interne.l043_tournee_ordre()') is null then
    f := 'fonction interne.l043_tournee_ordre()';
  end if;
  if f is null and not exists (select 1 from pg_trigger t where t.tgrelid = 'public.tournees'::regclass and t.tgname = 'tournees_043_ordre'
                                 and not t.tgisinternal and t.tgfoid = 'interne.l043_tournee_ordre()'::regprocedure
                                 and t.tgenabled <> 'D' and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2
                                 and (t.tgtype & 4) = 4 and (t.tgtype & 16) = 16 and (t.tgtype & 8) = 0) then
    f := 'déclencheur tournees_043_ordre (AVANT création et mise à jour, par ligne, actif)';
  end if;
  if f is not null then raise exception 'Auto-contrôle 043 en échec : « % ». Migration annulée.', f; end if;
end $$;

commit;
