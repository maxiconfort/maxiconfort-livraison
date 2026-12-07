-- 046 (07/12/2026) : BÉNÉFICE GLS, CORRECTIF COURT. La 045 est appliquée et n'est pas modifiée : trois de ses fonctions sont
-- remplacées (même nom, même signature), liv_benefice_jour est enveloppée, un déclencheur est ajouté au journal.
--
-- 0. COLIS DES LITS COFFRES : 2 colis seuls, 3 avec matelas (la 045 en comptait 1 et 2 : bénéfice trop haut d'un colis). Les
--    livraisons déjà inscrites ne sont pas recalculées.
--
-- 1. FONCTIONNEMENT NORMAL — pièce GLS confirmée livrée (drop_confirmer_livraison) alors que son prix de revient manque : la 041
--    fige un coût VIDE (pieces_couts, source « inconnu »). La 045 relisait ce vide pour toujours : « Régulariser » ne complétait
--    jamais cette livraison, exclue du bénéfice sans fin. Désormais un coût figé SIMPLEMENT INCONNU est relu à sa source actuelle
--    (interne.l041_cout_piece : achat payé, tampon, camion, prix de revient) ; un coût connu, un achat corrigé ou annulé ne
--    changent pas. Le bénéfice de nos livreurs (interne.l041_marge) n'est pas touché.
-- 2. PANNES DU SUIVI GLS (aucun mécanisme de reprise nouveau) : jamais une alerte fermée ni un chiffre faux présenté comme sûr.
--    a. « Reprendre » (public.liv_gls_reprendre) : livraison DÉJÀ inscrite (secours, ou panne d'un retour, d'une relivraison) :
--       rien n'est écrit, l'alerte reste ouverte, réponse « cycle_a_verifier » (l'administrateur vérifie, corrige, puis marque
--       l'alerte vue). Livraison absente : inscrite comme en 045, mais l'alerte n'est fermée que si l'UNIQUE panne journalisée
--       est celle-là et que la commande n'a ni retour, ni litige ouvert, ni annulation.
--    b. toute panne journalisée (gls_suivi_erreur) rouvre son alerte, même au message identique (la 041 ne la rouvrait pas).
--    c. tant qu'une alerte du suivi GLS est ouverte, liv_benefice_jour répond benefice_partiel = vrai (gls_alertes_ouvertes) :
--       l'écran affiche « Bénéfice PARTIEL ».
--
-- RETOUR ARRIÈRE (à exécuter tel quel ; aucune donnée supprimée ; joué par outils/test-046-pglite.js) :
--   begin;
--   drop trigger if exists drop_journal_gls_046 on public.drop_journal;
--   drop function if exists interne.l046_gls_alerte_rouvrir();
--   drop function if exists public.liv_benefice_jour(text);
--   alter function interne.l045_benefice_jour(text) set schema public;
--   alter function public.l045_benefice_jour(text) rename to liv_benefice_jour;
--   grant execute on function public.liv_benefice_jour(text) to anon;
--   -- rejouer, tels quels, les blocs « create or replace function interne.l045_colis », « create or replace function
--   -- interne.l045_cout_piece » et « create or replace function public.liv_gls_reprendre » de la 045 (et leurs « revoke » / « grant ») ;
--   commit;

begin;

do $$
begin
  if to_regprocedure('interne.l045_cout_piece(bigint)') is null or to_regprocedure('public.liv_gls_reprendre(text)') is null
     or (to_regprocedure('public.liv_benefice_jour(text)') is null and to_regprocedure('interne.l045_benefice_jour(text)') is null) then
    raise exception 'Contrôle 046 : migration 045 absente — l''appliquer d''abord. Migration annulée.';
  end if;
end $$;

-- 0. NOMBRE DE COLIS : la règle 045 (1 par article, 2 par ensemble) ; un lit coffre (fiche de catégorie « Lit coffre », seule
--    ou composant d'un ensemble) compte UN colis de plus : coffre seul = 2, coffre + matelas = 3.
create or replace function interne.l045_colis(p_lignes jsonb, p_produit text, p_qte integer) returns integer
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare v_lignes jsonb; l jsonb; v_pid text; v_n integer := 0; v_ens boolean; v_coffres integer;
begin
  if jsonb_typeof(p_lignes) = 'array' and jsonb_array_length(p_lignes) > 0 then v_lignes := p_lignes;
  else v_lignes := jsonb_build_array(jsonb_build_object('produit', p_produit, 'qte', p_qte)); end if;
  for l in select x.value from jsonb_array_elements(v_lignes) x loop
    if jsonb_typeof(l) <> 'object' then continue; end if;
    v_pid := interne.l045_produit_ligne(l ->> 'produitId', coalesce(nullif(l ->> 'nom', ''), l ->> 'produit'));
    if v_pid is null then return null; end if;   -- article non reconnu : nombre de colis INCONNU (complété plus tard)
    v_ens := false; v_coffres := 0;
    select jsonb_typeof(composants) = 'array' and jsonb_array_length(composants) > 0,
           case when cat = 'Lit coffre' then 1 else 0 end into v_ens, v_coffres from public.produits where id = v_pid;
    if coalesce(v_ens, false) then
      select coalesce(v_coffres, 0) + coalesce(sum(interne.l040_qte(c.value -> 'qte')), 0)::integer into v_coffres
        from public.produits p cross join lateral jsonb_array_elements(p.composants) c
        join public.produits f on f.id = c.value ->> 'id'
       where p.id = v_pid and f.cat = 'Lit coffre';
    end if;
    v_n := v_n + interne.l040_qte(l -> 'qte') * (case when coalesce(v_ens, false) then 2 else 1 end + coalesce(v_coffres, 0));
  end loop;
  return v_n;
end $$;
revoke all on function interne.l045_colis(jsonb, text, integer) from public, anon, authenticated;

-- 1. coût EFFECTIF d'une pièce (même source pour la livraison GLS figée et sa régularisation) : la 045, sauf le coût figé vide
create or replace function interne.l045_cout_piece(p_piece bigint, out cout numeric, out source text)
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare f record; v record;
begin
  select pc.cout_ht, pc.source, a.id as a_id, a.statut as a_statut, a.montant_paye_ht into f
    from public.commande_pieces q join public.pieces_couts pc on pc.piece_id = q.id and pc.cycle = q.cycle
    left join public.achats_fournisseur a on a.id = pc.achat_id
   where q.id = p_piece;
  if found then
    if f.source in ('achat', 'achat_camion') and f.cout_ht is not null and f.a_id is not null then
      if f.a_statut is distinct from 'paye' then cout := null; source := 'achat_annule'; return; end if;
      if f.montant_paye_ht is distinct from f.cout_ht then cout := f.montant_paye_ht; source := 'achat_corrige'; return; end if;
    end if;
    if f.cout_ht is not null then cout := f.cout_ht; source := f.source; return; end if;
    -- 046 : coût figé VIDE (inconnu à la confirmation) : relu ci-dessous à sa source actuelle
  end if;
  select * into v from interne.l041_cout_piece(p_piece); cout := v.cout; source := v.source;
end $$;
revoke all on function interne.l045_cout_piece(bigint) from public, anon, authenticated;

-- 2 a. REPRISE : n'écrit que ce que la 045 savait écrire, et ne ferme l'alerte que sur une certitude
create or replace function public.liv_gls_reprendre(p_cmd text) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare c record; v_id bigint; v_ret bigint; v_jour date; v_der record; v_err text; v_retire boolean; v_fermer boolean;
  v_fermes text[] := array['indemnise','refuse','clos','close','cloture','resolu','termine','ferme'];
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  select * into c from public.commandes where id = p_cmd for update;
  if not found then return json_build_object('ok', false, 'erreur', 'commande_introuvable'); end if;
  if upper(coalesce(nullif(btrim(c.transporteur), ''), 'RANOU')) <> 'GLS' then return json_build_object('ok', false, 'erreur', 'pas_gls'); end if;
  if exists (select 1 from public.gls_benefice_evenements where cmd_id = p_cmd and nature = 'livre') then
    perform interne.l041_journal('gls_suivi_reprise_refusee', p_cmd, null, null, null, jsonb_build_object('motif', 'livraison_deja_inscrite'));
    return json_build_object('ok', false, 'erreur', 'cycle_a_verifier',
      'detail', 'livraison déjà inscrite : vérifier retour / relivraison dans le détail, corriger, puis marquer l''alerte vue');
  end if;
  if coalesce(c.gls_livraison_etat, '') not in ('livre', 'retour') then return json_build_object('ok', false, 'erreur', 'livraison_non_confirmee'); end if;
  v_jour := coalesce((select min((j.cree_at at time zone 'Europe/Paris')::date) from public.drop_journal j where j.action = 'gls_suivi_erreur' and j.cmd_id = p_cmd),
                     (now() at time zone 'Europe/Paris')::date);
  v_retire := coalesce(c.gls_livraison_etat, '') = 'retour' or coalesce(c.statut, '') in ('annulé', 'annule')
              or (coalesce(c.litige_statut, '') <> '' and lower(c.litige_statut) <> all (v_fermes));
  begin
    v_id := interne.l045_gls_livre_inserer(p_cmd, v_jour);
    select * into v_der from public.gls_benefice_evenements where id = v_id;
    if v_retire then
      insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht, benefice, etat)
      values (p_cmd, 'retour', (now() at time zone 'Europe/Paris')::date, v_der.vente_ttc, v_der.vente_ht, v_der.cout_ht, v_der.cout_inconnu, v_der.colis,
              v_der.gls_ht, v_der.taux_pct, v_der.colis_ht, v_der.benefice, v_der.etat)
      returning id into v_ret;
    end if;
  exception when others then
    v_err := left(sqlerrm, 200);
    perform interne.l041_journal('gls_suivi_reprise_echec', p_cmd, null, null, null, jsonb_build_object('erreur', v_err));
    return json_build_object('ok', false, 'erreur', 'reprise_impossible', 'detail', v_err);
  end;
  -- certitude : une seule panne journalisée (l'inscription de la livraison) et aucun retrait dont le jour serait deviné
  v_fermer := not v_retire and (select count(*) from public.drop_journal where action = 'gls_suivi_erreur' and cmd_id = p_cmd) = 1;
  perform interne.l041_journal('gls_suivi_repris', p_cmd, null, null, null,
    jsonb_build_object('evenement', v_id, 'retour', v_ret, 'jour', v_jour, 'etat', v_der.etat, 'alerte_fermee', v_fermer));
  if v_fermer then
    update public.drop_alertes set vue_par = interne.l041_acteur(), vue_at = now() where type = 'a_regulariser' and cle = 'gls_suivi:' || p_cmd and vue_at is null;
  end if;
  return json_build_object('ok', true, 'evenement', v_id, 'jour', v_jour, 'etat', v_der.etat, 'retour', v_ret is not null, 'alerte_gardee', not v_fermer);
end $$;
revoke all on function public.liv_gls_reprendre(text) from public, anon, authenticated;
grant execute on function public.liv_gls_reprendre(text) to anon;   -- rôle administrateur vérifié DANS la fonction

-- 2 b. toute panne journalisée du suivi GLS rouvre son alerte (la 041 ne rouvre pas une alerte vue au message identique)
create or replace function interne.l046_gls_alerte_rouvrir() returns trigger
language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  update public.drop_alertes set vue_at = null, vue_par = null, cree_at = now()
   where type = 'a_regulariser' and cle = 'gls_suivi:' || new.cmd_id and vue_at is not null;
  return null;
end $$;
revoke all on function interne.l046_gls_alerte_rouvrir() from public, anon, authenticated;
drop trigger if exists drop_journal_gls_046 on public.drop_journal;
create trigger drop_journal_gls_046 after insert on public.drop_journal for each row
  when (new.action = 'gls_suivi_erreur') execute function interne.l046_gls_alerte_rouvrir();

-- 2 c. bénéfice du jour : celui de la 045 (déplacé, inchangé), signalé PARTIEL tant qu'une alerte du suivi GLS est ouverte
do $$
begin
  if to_regprocedure('interne.l045_benefice_jour(text)') is null then
    alter function public.liv_benefice_jour(text) rename to l045_benefice_jour;
    alter function public.l045_benefice_jour(text) set schema interne;
  end if;
end $$;
revoke all on function interne.l045_benefice_jour(text) from public, anon, authenticated;
create or replace function public.liv_benefice_jour(p_date text) returns json
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare r jsonb := interne.l045_benefice_jour(p_date)::jsonb; n integer;
begin
  if (r ->> 'ok') is distinct from 'true' then return r::json; end if;
  select count(*) into n from public.drop_alertes
   where type = 'a_regulariser' and cle like 'gls_suivi:%' and cle not like 'gls_suivi:#TEST%' and vue_at is null;
  return (r || jsonb_build_object('gls_alertes_ouvertes', n,
                                  'benefice_partiel', coalesce((r ->> 'benefice_partiel')::boolean, false) or n > 0))::json;
end $$;
revoke all on function public.liv_benefice_jour(text) from public, anon, authenticated;
grant execute on function public.liv_benefice_jour(text) to anon;   -- rôle administrateur vérifié DANS la fonction 045

-- Auto-contrôle (rien n'est écrit)
do $$
begin
  if position('046' in (select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'interne' and p.proname = 'l045_cout_piece')) = 0 then
    raise exception 'Auto-contrôle 046 : coût figé vide non relu. Migration annulée.'; end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.drop_journal'::regclass and tgname = 'drop_journal_gls_046' and not tgisinternal)
     or to_regprocedure('interne.l045_benefice_jour(text)') is null then
    raise exception 'Auto-contrôle 046 : alerte ou bénéfice du jour non branchés. Migration annulée.'; end if;
end $$;

commit;
