-- 050 (15/12/2026, v7.5.221) : SUIVI DES REPORTS — trace durable des reports et des changements de date d'une commande.
-- APPLIQUÉE le 15/12/2026 à 17h15 (heure de Paris), version Supabase 20261215161503, sur « GO migration 050 » de Borhen.
-- ORDRE DE MISE EN LIGNE : cette migration D'ABORD (faite), PUIS l'appli v7.5.221 (reste à mettre en ligne).
-- (L'appli fonctionne aussi sans elle : les traces restent alors sur l'appareil qui les a faites et repartent dès que la
-- fonction existe ; les alertes « date à fixer » se calculent alors d'après le statut. Ancienne version de l'appli : colonne ignorée.)
-- Écrite d'abord sous le numéro 048 (branche simple/suivi-reports du 14/12, jamais fusionnée) ; renumérotée 050 (048 et 049 = caisse).
--
-- Demande de Borhen (14/12) : « une livraison prévue le 12 reportée au 14 apparaît sur la tournée du 12 comme reportée au 14, et le 14
-- on sait que c'est un client venant du 12 ; il ne faut pas que ce report se perde ».
--
-- 1. Colonne public.commandes.reports (jsonb, liste, vide par défaut). Une entrée :
--    { id, type: 'report' | 'absent' | 'date', de: 'AAAA-MM-JJ' | null, vers: 'AAAA-MM-JJ' | null (= date à fixer),
--      par: { role (posé PAR LA BASE d'après la session), nom }, quand (heure de l'appareil), tournee | null, recu (heure de la base) }.
-- 2. public.ajouter_report(p_cmd, p_entree) : AJOUT SEUL, rejouable. Une entrée dont l'identifiant est déjà présent n'est jamais
--    ajoutée une deuxième fois (réponse « ajoute: false ») : la file hors ligne de l'appli peut la renvoyer sans doublon. Sessions de
--    l'appli seulement (admin, collaboratrice, livreur — le livreur pour SES commandes et SEULEMENT des entrées « report » /
--    « absent » : un changement de date (type « date ») relève du bureau, refusé « interdit » pour un livreur) ; forme contrôlée ;
--    report vers une date qui n'est pas après la date d'origine refusé « date_passee » ; 200 entrées au plus par commande. La ligne est verrouillée le temps de l'ajout (deux appareils en même temps : les deux entrées sont gardées).
-- 3. Déclencheur commandes_reports_garde : une écriture ORDINAIRE (session de l'appli : enregistrement de la fiche, ancienne
--    version en cache… ; ou requête SANS session venant de anon / authenticated) ne peut ni modifier ni vider la colonne (valeur
--    précédente remise ; création = liste vide). Seuls sont non concernés (avis Codex sur a4c4d3c, point 5 ; même règle que la 038b) :
--    les programmes serveur (rôle service_role) et la maintenance d'un rôle de base EXPLICITEMENT autorisé (postgres, supabase_admin,
--    propriétaire de la table commandes), posé par set role ou connexion directe — décision interne.l050_maintenance, vérifiée par
--    l'auto-contrôle. Chaque entrée ajoutée reçoit « ordre » (numéro posé par la base : suivant de la commande, ligne verrouillée),
--    qui ordonne les traces indépendamment des horloges des appareils (avis chatgpt-review sur 3e1e014, point 2 ; l'appli trie
--    d'abord par lui, puis les entrées sans ordre par heure). Une entrée peut porter « avant » (date de la commande au moment du report, AAAA-MM-JJ, avis Codex sur a4c4d3c,
--    point 1) : elle distingue une date déjà en place d'une date décidée APRÈS le report.
-- L'appli n'envoie jamais cette colonne dans l'enregistrement ordinaire et ne la lit pas dans le chargement principal (requête à
-- part : select=id,reports&reports=neq.[]). Aucune notification (SMS, mail, Telegram) : les alertes sont à l'écran.
-- Aucune donnée réelle dans ce fichier (dépôt public).
--
-- RETOUR ARRIÈRE (à exécuter tel quel ; aucune commande n'est modifiée ; joué par outils/test-050-pglite.js) :
--   begin;
--   drop function if exists public.ajouter_report(text, jsonb);
--   commit;
--   -- Seul l'AJOUT est retiré (l'appli garde alors ses nouveaux reports sur l'appareil, comme sans la migration). La PROTECTION de
--   -- la colonne (déclencheur commandes_reports_garde + interne.l050_reports_garde) est VOLONTAIREMENT GARDÉE (avis Codex sur
--   -- 6132f34, point E) : sans elle, une écriture ordinaire pourrait modifier ou vider les traces conservées. Elle ne gêne rien
--   -- (seule la colonne reports est concernée ; serveur et maintenance non concernés). Retrait COMPLET, seulement si les traces
--   -- doivent disparaître aussi (irréversible, décision de Borhen) :
--   --   drop trigger if exists commandes_reports_garde on public.commandes; drop function if exists interne.l050_reports_garde();
--   --   drop function if exists interne.l050_maintenance(text, text, text);
--   --   alter table public.commandes drop column if exists reports;

alter table public.commandes add column if not exists reports jsonb not null default '[]'::jsonb;

-- Maintenance autorisée (fonction pure) : p_role = current_setting('role') (« anon », « authenticated », « service_role » avec
-- PostgREST ; « none » sans set role — une fonction SECURITY DEFINER change current_user mais PAS ce réglage), p_session_user =
-- session_user (« authenticator » pour PostgREST), p_proprio = propriétaire de public.commandes. Liste BLANCHE seulement.
create or replace function interne.l050_maintenance(p_role text, p_session_user text, p_proprio text)
returns boolean language sql immutable as $$
  select coalesce(p_role, '') in ('service_role', 'postgres', 'supabase_admin')
      or (coalesce(p_role, '') <> '' and p_role = coalesce(p_proprio, ''))
      or ( coalesce(p_role, 'none') in ('none', '')
           and coalesce(p_session_user, '') <> ''
           and (p_session_user in ('postgres', 'supabase_admin') or p_session_user = coalesce(p_proprio, '')) );
$$;
revoke all on function interne.l050_maintenance(text, text, text) from public, anon, authenticated;

-- Garde de la colonne : seule public.ajouter_report l'écrit (paramètre local à sa transaction)
create or replace function interne.l050_reports_garde() returns trigger
language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  if coalesce(current_setting('l050.ajout', true), '') = '1' then return new; end if;
  -- sans session de l'appli : seuls le serveur et la maintenance d'un rôle de base autorisé écrivent la colonne
  if public.session_role() is null and interne.l050_maintenance(current_setting('role', true), session_user::text,
       (select r.rolname::text from pg_class k join pg_roles r on r.oid = k.relowner where k.oid = 'public.commandes'::regclass)) then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.reports := '[]'::jsonb;
  else
    new.reports := old.reports;
  end if;
  return new;
end $$;
revoke all on function interne.l050_reports_garde() from public, anon, authenticated;

drop trigger if exists commandes_reports_garde on public.commandes;
create trigger commandes_reports_garde before insert or update on public.commandes
  for each row execute function interne.l050_reports_garde();

create or replace function public.ajouter_report(p_cmd text, p_entree jsonb) returns json
language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_role text := public.session_role();
  v_liv  text := public.session_livreur();
  v_id text; v_type text; v_de text; v_vers text; v_quand text; v_tournee text; v_nom text; v_avant text; v_ordre int;
  v_liste jsonb; v_livreur text; v_e jsonb;
begin
  if v_role is null or v_role not in ('admin', 'collab', 'livreur') then
    return json_build_object('ok', false, 'erreur', 'session_requise');
  end if;
  if p_cmd is null or length(p_cmd) = 0 or length(p_cmd) > 60 or p_entree is null or jsonb_typeof(p_entree) <> 'object' then
    return json_build_object('ok', false, 'erreur', 'entree_invalide');
  end if;
  v_id      := p_entree->>'id';
  v_type    := p_entree->>'type';
  v_de      := nullif(p_entree->>'de', '');
  v_vers    := nullif(p_entree->>'vers', '');
  v_quand   := coalesce(p_entree->>'quand', '');
  v_tournee := nullif(p_entree->>'tournee', '');
  v_avant   := nullif(p_entree->>'avant', '');
  v_nom     := case when jsonb_typeof(p_entree->'par') = 'object' then coalesce(p_entree->'par'->>'nom', '') else '' end;
  if v_id is null or length(v_id) = 0 or length(v_id) > 160
     or v_type is null or v_type not in ('report', 'absent', 'date')
     or (v_de is not null and v_de !~ '^\d{4}-\d{2}-\d{2}$')
     or (v_vers is not null and v_vers !~ '^\d{4}-\d{2}-\d{2}$')
     or (v_avant is not null and v_avant !~ '^\d{4}-\d{2}-\d{2}$')
     or length(v_quand) > 40 or (v_tournee is not null and length(v_tournee) > 60) then
    return json_build_object('ok', false, 'erreur', 'entree_invalide');
  end if;
  -- Report (livreur ou bureau) vers une date qui n'est pas APRÈS la date d'origine : refusé (même règle que l'appli,
  -- rtDateReportValide). Un changement de date (type 'date') posé par le bureau peut, lui, avancer la livraison.
  if v_type in ('report', 'absent') and v_de is not null and v_vers is not null and v_vers <= v_de then
    return json_build_object('ok', false, 'erreur', 'date_passee');
  end if;
  -- Changement de date (type 'date') : réservé à l'administrateur et aux collaboratrices (avis Codex sur 2710884, point 5)
  if v_type = 'date' and v_role not in ('admin', 'collab') then
    return json_build_object('ok', false, 'erreur', 'interdit');
  end if;

  select coalesce(c.reports, '[]'::jsonb), c.livreur into v_liste, v_livreur
    from public.commandes c where c.id = p_cmd for update;
  if not found then return json_build_object('ok', false, 'erreur', 'commande_introuvable'); end if;
  if v_role = 'livreur' and upper(coalesce(v_livreur, '')) is distinct from v_liv then
    return json_build_object('ok', false, 'erreur', 'interdit');
  end if;
  if jsonb_typeof(v_liste) <> 'array' then v_liste := '[]'::jsonb; end if;
  if exists (select 1 from jsonb_array_elements(v_liste) x where x->>'id' = v_id) then
    return json_build_object('ok', true, 'ajoute', false, 'reports', v_liste);   -- rejeu : rien en double
  end if;
  if jsonb_array_length(v_liste) >= 200 then return json_build_object('ok', false, 'erreur', 'trop_d_entrees'); end if;
  -- Numéro d'ordre posé PAR LA BASE (avis chatgpt-review sur 3e1e014, retour 5, point 2) : suivant de la commande (ligne verrouillée
  -- ci-dessus : deux appareils ne peuvent pas recevoir le même), indépendant des horloges des appareils ; un ordre fourni est ignoré.
  select coalesce(max((x->>'ordre')::int), 0) + 1 into v_ordre
    from jsonb_array_elements(v_liste) x where jsonb_typeof(x->'ordre') = 'number' and (x->>'ordre') ~ '^\d{1,9}$';

  v_e := jsonb_build_object('id', v_id, 'type', v_type, 'de', v_de, 'vers', v_vers, 'quand', v_quand, 'tournee', v_tournee, 'avant', v_avant, 'ordre', v_ordre,
           'par', jsonb_build_object('role', v_role, 'nom', case when v_role = 'livreur' then v_liv else left(v_nom, 60) end),
           'recu', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  perform set_config('l050.ajout', '1', true);
  update public.commandes set reports = v_liste || jsonb_build_array(v_e), updated_at = now() where id = p_cmd;
  perform set_config('l050.ajout', '', true);
  return json_build_object('ok', true, 'ajoute', true, 'reports', v_liste || jsonb_build_array(v_e));
end $$;
revoke all on function public.ajouter_report(text, jsonb) from public, anon, authenticated;
grant execute on function public.ajouter_report(text, jsonb) to anon;   -- session vérifiée DANS la fonction

-- AUTO-CONTRÔLE (fin de la 050) : la migration s'arrête avec une erreur claire si un élément manque (rien n'est alors à moitié en place
-- dans une transaction ; hors transaction, rejouer le fichier entier, il est rejouable).
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'commandes' and column_name = 'reports') then
    raise exception '050 : colonne public.commandes.reports absente';
  end if;
  if to_regprocedure('public.ajouter_report(text, jsonb)') is null then
    raise exception '050 : fonction public.ajouter_report absente';
  end if;
  if to_regprocedure('interne.l050_reports_garde()') is null then
    raise exception '050 : fonction interne.l050_reports_garde absente';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'commandes_reports_garde' and tgrelid = 'public.commandes'::regclass and not tgisinternal) then
    raise exception '050 : déclencheur commandes_reports_garde absent';
  end if;
  if position('''ordre'', v_ordre' in pg_get_functiondef('public.ajouter_report(text, jsonb)'::regprocedure)) = 0 then
    raise exception '050 : public.ajouter_report ne pose pas le numéro d''ordre de la base (ancienne version en place ?)';
  end if;
  if position('v_type = ''date'' and v_role not in (''admin'', ''collab'')' in pg_get_functiondef('public.ajouter_report(text, jsonb)'::regprocedure)) = 0 then
    raise exception '050 : public.ajouter_report ne réserve pas le changement de date au bureau (ancienne version en place ?)';
  end if;
  if to_regprocedure('interne.l050_maintenance(text, text, text)') is null
     or interne.l050_maintenance('anon', 'authenticator', 'postgres') or interne.l050_maintenance('authenticated', 'authenticator', 'postgres')
     or interne.l050_maintenance('none', 'authenticator', 'postgres') or not interne.l050_maintenance('service_role', 'authenticator', 'postgres')
     or position('l050_maintenance' in pg_get_functiondef('interne.l050_reports_garde()'::regprocedure)) = 0 then
    raise exception '050 : la garde de la colonne laisse passer une écriture sans session non autorisée (ancienne version en place ?)';
  end if;
  if has_function_privilege('authenticated', 'public.ajouter_report(text, jsonb)', 'execute') then
    raise exception '050 : public.ajouter_report ne doit pas être exécutable par authenticated';
  end if;
  raise notice '050 : suivi des reports en place (colonne, fonction, garde, droits)';
end $$;
