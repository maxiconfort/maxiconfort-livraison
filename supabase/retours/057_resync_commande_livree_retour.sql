-- RETOUR ARRIÈRE de la 057 : rend la préparation de la 044 et la garde de pieces_couts de la 055, retire le déclencheur et les fonctions de la 057.
-- Aucune donnée n'est modifiée : les pièces réconciliées, les coûts réalignés et le journal restent tels quels.
drop trigger if exists achats_aligner_cout_057 on public.achats_fournisseur;
drop function if exists interne.l057_aligner_cout();
drop function if exists public.liv_arret_synchroniser(text, numeric, text, boolean);
drop function if exists public.liv_resync_commande_livree(text, boolean, text);
drop function if exists interne.l057_arrets(text, text);

create or replace function interne.l044_preparer(p_cmd text) returns jsonb
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare c record; v_emp text; v_hb jsonb; p record; v_res jsonb := '[]'::jsonb; v_r jsonb; v_liste jsonb; v_choix text;
begin
  select id, lignes, produit, qte, livreur into c from public.commandes where id = p_cmd for update;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'commande_introuvable'); end if;
  v_emp := interne.l041_empreinte(c.lignes, c.produit, c.qte);
  -- découpage périmé et rien de déclaré : refait d'après les lignes actuelles (même règle que drop_pieces)
  if exists (select 1 from public.commande_pieces where cmd_id = c.id and empreinte <> v_emp)
     and interne.l042_pieces_jamais_declarees(c.id) then
    delete from public.commande_pieces where cmd_id = c.id;
    perform interne.l041_journal('redecoupage', c.id, null, null, null, jsonb_build_object('par', 'auto'));
  end if;
  if not exists (select 1 from public.commande_pieces where cmd_id = c.id) then
    v_hb := interne.l041_hors_borne(c.lignes, c.produit, to_jsonb(c.qte));
    if v_hb is not null then
      perform interne.l044_deroger(c.id, 'quantite_hors_borne');
      return jsonb_build_object('ok', false, 'erreur', 'quantite_hors_borne', 'derogation', true);
    end if;
    insert into public.commande_pieces (cmd_id, ligne_idx, piece_idx, produit_id, libelle, composant_de, empreinte)
    select c.id, d.ligne_idx, d.piece_idx, d.produit_id, d.libelle, d.composant_de, v_emp
      from interne.l041_decomposer(c.lignes, c.produit, to_jsonb(c.qte)) d;
  end if;
  -- produits verrouillés dans l'ordre des identifiants (même ordre que la déduction) : la dernière unité n'est servie qu'une fois
  perform 1 from public.produits where id in (select produit_id from public.commande_pieces where cmd_id = c.id) order by id for update;
  for p in select q.* from public.commande_pieces q where q.cmd_id = c.id and q.livraison is null order by q.id loop
    v_choix := null;
    if p.provenance is null or (p.provenance = 'fournisseur' and p.achat_id is null) then
      v_choix := interne.l044_declarer(p.id, c.livreur);
    elsif p.provenance = 'fournisseur' and exists (select 1 from public.achats_fournisseur a where a.id = p.achat_id and a.statut = 'prevu') then
      perform interne.l044_payer(p.achat_id, p.libelle);   -- achat prévu par l'ancienne appli : payé automatiquement
      v_choix := 'fournisseur_paye';
    end if;
    if v_choix is not null then v_res := v_res || jsonb_build_array(jsonb_build_object('piece', p.id, 'choix', v_choix)); end if;
  end loop;
  -- confirmation par la 041 (chaque pièce une fois ; les pièces déjà confirmées sont passées « false » : ignorées par la 041)
  select jsonb_agg(jsonb_build_object('id', q.id, 'livree', q.livraison is null) order by q.id) into v_liste
    from public.commande_pieces q where q.cmd_id = c.id;
  v_r := public.drop_confirmer_livraison(c.id, v_liste)::jsonb;
  if not coalesce((v_r ->> 'ok')::boolean, false) then
    perform interne.l044_deroger(c.id, coalesce(v_r ->> 'erreur', 'refus'));
  end if;
  perform interne.l041_journal('auto_livre', c.id, null, null, null, jsonb_build_object('pieces', v_res, 'confirmation', v_r));
  return jsonb_build_object('ok', true, 'pieces', v_res, 'confirmation', v_r);
end $$;
revoke all on function interne.l044_preparer(text) from public, anon, authenticated;

create or replace function interne.l053_pieces_couts_garde() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if tg_op = 'UPDATE' and current_setting('l053.regul', true) = '1'
     and current_user = (select pg_get_userbyid(c.relowner) from pg_class c where c.oid = tg_relid)
     and old.cout_ht is null and old.source = 'inconnu'
     and new.cout_ht is not null and new.source in ('revient', 'revient_camion', 'achat', 'achat_camion')
     and new.piece_id = old.piece_id and new.cycle = old.cycle and new.cmd_id = old.cmd_id
     and new.lot_id is not distinct from old.lot_id and new.fige_at = old.fige_at then
    return new;
  end if;
  -- 055 : correction explicite d'un coût de la grille par le coût réel d'achat (une pièce, administrateur, fonction de la 055)
  if tg_op = 'UPDATE' and current_setting('l055.corr', true) = '1'
     and current_user = (select pg_get_userbyid(c.relowner) from pg_class c where c.oid = tg_relid)
     and old.cout_ht is not null and old.source in ('revient', 'revient_camion')
     and new.cout_ht is not null and new.source = 'achat'
     and new.piece_id = old.piece_id and new.cycle = old.cycle and new.cmd_id = old.cmd_id
     and new.lot_id is not distinct from old.lot_id and new.achat_id is not distinct from old.achat_id and new.fige_at = old.fige_at then
    return new;
  end if;
  raise exception '% : ajout seul (ni modification ni suppression)', tg_table_name;
end $$;
revoke all on function interne.l053_pieces_couts_garde() from public, anon, authenticated;

drop function if exists interne.l057_reconcilier_pieces(text);
drop function if exists interne.l057_structure_conforme(text);
