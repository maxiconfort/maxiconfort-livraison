-- RETOUR ARRIÈRE de la 046 : fichier COMPLET, à exécuter tel quel. Aucune donnée supprimée (les alertes et événements restent).
-- Les quatre fonctions ci-dessous sont la copie exacte de la 045 (vérifié par outils/test-046-pglite.js, qui exécute ce fichier).
-- La colonne gls_benefice_evenements.secours (marque des livraisons de secours et des reprises) RESTE : la 045 ne la lit pas ; réappliquer la 046
-- la complète pour les secours écrits entre-temps. Les traces « gls_suivi_retrait_incertain » du journal (ajout seul) RESTENT aussi :
-- la 045 ne les lit pas ; réappliquer la 046 les relit (cycle incertain). Le déclencheur gls_secours_marque (fonction
-- interne.l046_secours_marque) RESTE VOLONTAIREMENT : il ne fait que poser la marque « secours » sur une livraison inscrite sans
-- vente (la 045 ne lit pas cette colonne), pour qu'un secours créé pendant le retour à la 045 reste repéré à la réapplication.
begin;
drop function if exists public.liv_benefice_jour(text);
alter function interne.l045_benefice_jour(text) set schema public;
alter function public.l045_benefice_jour(text) rename to liv_benefice_jour;
grant execute on function public.liv_benefice_jour(text) to anon;

create or replace function interne.l045_colis(p_lignes jsonb, p_produit text, p_qte integer) returns integer
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare v_lignes jsonb; l jsonb; v_pid text; v_n integer := 0; v_ens boolean;
begin
  if jsonb_typeof(p_lignes) = 'array' and jsonb_array_length(p_lignes) > 0 then v_lignes := p_lignes;
  else v_lignes := jsonb_build_array(jsonb_build_object('produit', p_produit, 'qte', p_qte)); end if;
  for l in select x.value from jsonb_array_elements(v_lignes) x loop
    if jsonb_typeof(l) <> 'object' then continue; end if;
    v_pid := interne.l045_produit_ligne(l ->> 'produitId', coalesce(nullif(l ->> 'nom', ''), l ->> 'produit'));
    if v_pid is null then return null; end if;   -- (PR 34, 4e avis, a) article non reconnu : nombre de colis INCONNU (complété plus tard)
    v_ens := false;
    select jsonb_typeof(composants) = 'array' and jsonb_array_length(composants) > 0 into v_ens from public.produits where id = v_pid;
    v_n := v_n + interne.l040_qte(l -> 'qte') * case when coalesce(v_ens, false) then 2 else 1 end;
  end loop;
  return v_n;
end $$;
revoke all on function interne.l045_colis(jsonb, text, integer) from public, anon, authenticated;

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
    cout := f.cout_ht; source := f.source; return;
  end if;
  select * into v from interne.l041_cout_piece(p_piece); cout := v.cout; source := v.source;
end $$;
revoke all on function interne.l045_cout_piece(bigint) from public, anon, authenticated;

create or replace function public.liv_gls_reprendre(p_cmd text) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare c record; v_id bigint; v_ret bigint; v_jour date; v_der record; v_err text;
  v_fermes text[] := array['indemnise','refuse','clos','close','cloture','resolu','termine','ferme'];
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  select * into c from public.commandes where id = p_cmd for update;
  if not found then return json_build_object('ok', false, 'erreur', 'commande_introuvable'); end if;
  if upper(coalesce(nullif(btrim(c.transporteur), ''), 'RANOU')) <> 'GLS' then return json_build_object('ok', false, 'erreur', 'pas_gls'); end if;
  if exists (select 1 from public.gls_benefice_evenements where cmd_id = p_cmd and nature = 'livre') then
    update public.drop_alertes set vue_par = interne.l041_acteur(), vue_at = now() where type = 'a_regulariser' and cle = 'gls_suivi:' || p_cmd and vue_at is null;
    return json_build_object('ok', true, 'deja', true);
  end if;
  if coalesce(c.gls_livraison_etat, '') not in ('livre', 'retour') then return json_build_object('ok', false, 'erreur', 'livraison_non_confirmee'); end if;
  v_jour := coalesce((select min((j.cree_at at time zone 'Europe/Paris')::date) from public.drop_journal j where j.action = 'gls_suivi_erreur' and j.cmd_id = p_cmd),
                     (now() at time zone 'Europe/Paris')::date);
  begin
    v_id := interne.l045_gls_livre_inserer(p_cmd, v_jour);
    select * into v_der from public.gls_benefice_evenements where id = v_id;
    if coalesce(c.gls_livraison_etat, '') = 'retour' or coalesce(c.statut, '') in ('annulé', 'annule')
       or (coalesce(c.litige_statut, '') <> '' and lower(c.litige_statut) <> all (v_fermes)) then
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
  perform interne.l041_journal('gls_suivi_repris', p_cmd, null, null, null,
    jsonb_build_object('evenement', v_id, 'retour', v_ret, 'jour', v_jour, 'etat', v_der.etat));
  update public.drop_alertes set vue_par = interne.l041_acteur(), vue_at = now() where type = 'a_regulariser' and cle = 'gls_suivi:' || p_cmd and vue_at is null;
  return json_build_object('ok', true, 'evenement', v_id, 'jour', v_jour, 'etat', v_der.etat, 'retour', v_ret is not null);
end $$;
revoke all on function public.liv_gls_reprendre(text) from public, anon, authenticated;
grant execute on function public.liv_gls_reprendre(text) to anon;   -- rôle administrateur vérifié DANS la fonction

create or replace function interne.l045_gls_suivi() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
-- (PR 34, 9e avis, 1) RÈGLE : le suivi GLS ne bloque JAMAIS l'enregistrement d'une livraison. Tout le travail est protégé : une
-- erreur (quantité hors bornes, donnée imprévue…) n'annule pas la mise à jour de la commande ; la livraison est alors notée
-- « incomplète » si possible, et l'anomalie est journalisée et signalée (alerte « à régulariser »).
declare v_der record; v_jour date := (now() at time zone 'Europe/Paris')::date;
  v_fermes text[] := array['indemnise','refuse','clos','close','cloture','resolu','termine','ferme']; v_err text;
begin
  if upper(coalesce(nullif(btrim(new.transporteur), ''), 'RANOU')) <> 'GLS' then return null; end if;
  begin
    select * into v_der from public.gls_benefice_evenements where cmd_id = new.id order by id desc limit 1;
    -- livraison CONFIRMÉE par le suivi : prix, coûts EFFECTIVEMENT utilisés (pièce par pièce), colis et taux FIGÉS ce jour-là
    if coalesce(new.gls_livraison_etat, '') = 'livre' and coalesce(old.gls_livraison_etat, '') <> 'livre' and v_der.nature is distinct from 'livre' then
      perform interne.l045_gls_livre_inserer(new.id, v_jour);           -- (10e avis, 2) même calcul que la reprise explicite
      -- la MÊME écriture peut aussi ouvrir un litige ou annuler : la règle du retour s'applique ensuite
      select * into v_der from public.gls_benefice_evenements where cmd_id = new.id order by id desc limit 1;
      -- litige DÉJÀ ouvert (non clos) au moment où la livraison est confirmée : la vente est retirée aussitôt
      if coalesce(new.litige_statut, '') <> '' and lower(new.litige_statut) <> all (v_fermes) then
        insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht, benefice, etat)
        values (new.id, 'retour', v_jour, v_der.vente_ttc, v_der.vente_ht, v_der.cout_ht, v_der.cout_inconnu, v_der.colis, v_der.gls_ht, v_der.taux_pct, v_der.colis_ht, v_der.benefice, v_der.etat);
        return null;
      end if;
    end if;
    -- retour, litige OUVERT (ou ROUVERT après clôture), annulation, APRÈS une livraison comptée : retirée le jour où on l'apprend,
    -- avec les valeurs FIGÉES de sa livraison
    if v_der.nature = 'livre' and ((coalesce(new.gls_livraison_etat, '') = 'retour' and coalesce(old.gls_livraison_etat, '') <> 'retour')
         or (coalesce(new.litige_statut, '') <> '' and lower(new.litige_statut) <> all (v_fermes)
             and (coalesce(old.litige_statut, '') = '' or lower(old.litige_statut) = any (v_fermes)))
         or (coalesce(new.statut, '') in ('annulé', 'annule') and coalesce(old.statut, '') not in ('annulé', 'annule'))) then
      insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht, benefice, etat)
      values (new.id, 'retour', v_jour, v_der.vente_ttc, v_der.vente_ht, v_der.cout_ht, v_der.cout_inconnu, v_der.colis, v_der.gls_ht, v_der.taux_pct, v_der.colis_ht, v_der.benefice, v_der.etat);
    end if;
  exception when others then
    v_err := left(sqlerrm, 200);
    begin   -- trace et alerte D'ABORD (chacune protégée)
      perform interne.l041_journal('gls_suivi_erreur', new.id, null, null, null, jsonb_build_object('erreur', v_err));
      perform interne.l041_alerte('a_regulariser', 'gls_suivi:' || new.id, new.id, null, null,
        'À régulariser : suivi GLS de ' || new.id || ' non calculé (' || v_err || ') — livraison enregistrée ; bouton « Reprendre »', null);
    exception when others then raise warning '045 : trace du suivi GLS de % impossible (%)', new.id, v_err;
    end;
    begin
      -- livraison tout de même notée (« incomplète », à régulariser) si c'est un passage à « livre » pas encore enregistré
      if coalesce(new.gls_livraison_etat, '') = 'livre' and coalesce(old.gls_livraison_etat, '') <> 'livre'
         and not exists (select 1 from public.gls_benefice_evenements where cmd_id = new.id and nature = 'livre'
                           and id > coalesce((select max(id) from public.gls_benefice_evenements where cmd_id = new.id and nature = 'retour'), 0)) then
        insert into public.gls_benefice_evenements (cmd_id, nature, jour, etat, lignes_figees) values (new.id, 'livre', v_jour, 'incomplet',
          (select case when jsonb_typeof(new.lignes) = 'array' and jsonb_array_length(new.lignes) > 0 then new.lignes
                       else jsonb_build_array(jsonb_build_object('produit', new.produit, 'qte', new.qte)) end));
      end if;
    exception when others then
      raise warning '045 : suivi GLS de % non enregistré (%)', new.id, v_err;   -- jamais bloquant
    end;
  end;
  return null;
end $$;
revoke all on function interne.l045_gls_suivi() from public, anon, authenticated;

commit;
