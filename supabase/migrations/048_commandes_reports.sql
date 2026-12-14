-- 048 (14/12/2026) : SUIVI DES REPORTS — trace durable des reports et des changements de date d'une commande.
-- NON APPLIQUÉE à ce jour (à appliquer sur GO de Borhen, AVANT ou APRÈS la mise en ligne de l'appli : l'appli fonctionne sans elle,
-- les traces restent alors sur l'appareil qui les a faites et repartent dès que la fonction existe).
--
-- Demande de Borhen (14/12) : « une livraison prévue le 12 reportée au 14 apparaît sur la tournée du 12 comme reportée au 14, et le 14
-- on sait que c'est un client venant du 12 ; il ne faut pas que ce report se perde ».
--
-- 1. Colonne public.commandes.reports (jsonb, liste, vide par défaut). Une entrée :
--    { id, type: 'report' | 'absent' | 'date', de: 'AAAA-MM-JJ' | null, vers: 'AAAA-MM-JJ' | null (= date à fixer),
--      par: { role (posé PAR LA BASE d'après la session), nom }, quand (heure de l'appareil), tournee | null, recu (heure de la base) }.
-- 2. public.ajouter_report(p_cmd, p_entree) : AJOUT SEUL, rejouable. Une entrée dont l'identifiant est déjà présent n'est jamais
--    ajoutée une deuxième fois (réponse « ajoute: false ») : la file hors ligne de l'appli peut la renvoyer sans doublon. Sessions de
--    l'appli seulement (admin, collaboratrice, livreur — le livreur pour SES commandes) ; forme contrôlée ; 200 entrées au plus par
--    commande. La ligne est verrouillée le temps de l'ajout (deux appareils en même temps : les deux entrées sont gardées).
-- 3. Déclencheur commandes_reports_garde : une écriture ORDINAIRE d'une session de l'appli (enregistrement de la fiche, ancienne
--    version en cache…) ne peut ni modifier ni vider la colonne (valeur précédente remise ; création = liste vide). Les programmes
--    serveur et la maintenance (sans session de l'appli) ne sont pas concernés.
-- L'appli n'envoie jamais cette colonne dans l'enregistrement ordinaire et ne la lit pas dans le chargement principal (requête à
-- part : select=id,reports&reports=neq.[]). Aucune notification (SMS, mail, Telegram) : les alertes sont à l'écran.
-- Aucune donnée réelle dans ce fichier (dépôt public).
--
-- RETOUR ARRIÈRE (à exécuter tel quel ; aucune commande n'est modifiée ; joué par outils/test-048-pglite.js) :
--   begin;
--   drop trigger if exists commandes_reports_garde on public.commandes;
--   drop function if exists public.ajouter_report(text, jsonb);
--   drop function if exists interne.l048_reports_garde();
--   commit;
--   -- La colonne peut rester (l'appli ne l'envoie jamais ; ancienne version de l'appli : ignorée). Pour l'effacer AUSSI (perte de
--   -- la trace des reports, irréversible) : alter table public.commandes drop column if exists reports;

alter table public.commandes add column if not exists reports jsonb not null default '[]'::jsonb;

-- Garde de la colonne : seule public.ajouter_report l'écrit (paramètre local à sa transaction)
create or replace function interne.l048_reports_garde() returns trigger
language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  if coalesce(current_setting('l048.ajout', true), '') = '1' then return new; end if;
  if public.session_role() is null then return new; end if;   -- serveur, maintenance : non concernés
  if tg_op = 'INSERT' then
    new.reports := '[]'::jsonb;
  else
    new.reports := old.reports;
  end if;
  return new;
end $$;
revoke all on function interne.l048_reports_garde() from public, anon, authenticated;

drop trigger if exists commandes_reports_garde on public.commandes;
create trigger commandes_reports_garde before insert or update on public.commandes
  for each row execute function interne.l048_reports_garde();

create or replace function public.ajouter_report(p_cmd text, p_entree jsonb) returns json
language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_role text := public.session_role();
  v_liv  text := public.session_livreur();
  v_id text; v_type text; v_de text; v_vers text; v_quand text; v_tournee text; v_nom text;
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
  v_nom     := case when jsonb_typeof(p_entree->'par') = 'object' then coalesce(p_entree->'par'->>'nom', '') else '' end;
  if v_id is null or length(v_id) = 0 or length(v_id) > 160
     or v_type is null or v_type not in ('report', 'absent', 'date')
     or (v_de is not null and v_de !~ '^\d{4}-\d{2}-\d{2}$')
     or (v_vers is not null and v_vers !~ '^\d{4}-\d{2}-\d{2}$')
     or length(v_quand) > 40 or (v_tournee is not null and length(v_tournee) > 60) then
    return json_build_object('ok', false, 'erreur', 'entree_invalide');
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

  v_e := jsonb_build_object('id', v_id, 'type', v_type, 'de', v_de, 'vers', v_vers, 'quand', v_quand, 'tournee', v_tournee,
           'par', jsonb_build_object('role', v_role, 'nom', case when v_role = 'livreur' then v_liv else left(v_nom, 60) end),
           'recu', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  perform set_config('l048.ajout', '1', true);
  update public.commandes set reports = v_liste || jsonb_build_array(v_e), updated_at = now() where id = p_cmd;
  perform set_config('l048.ajout', '', true);
  return json_build_object('ok', true, 'ajoute', true, 'reports', v_liste || jsonb_build_array(v_e));
end $$;
revoke all on function public.ajouter_report(text, jsonb) from public, anon, authenticated;
grant execute on function public.ajouter_report(text, jsonb) to anon;   -- session vérifiée DANS la fonction
