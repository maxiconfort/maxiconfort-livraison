-- 058 (27/12/2026) : resynchronisation d'une commande livree dont une ligne texte libre vient d'etre reliee au catalogue (PR livraison).
-- Defaut constate en reel sur #2441 : la piece « non reliee » porte deja un cout fige « inconnu » ; la preparation tentait de la SUPPRIMER
-- (pieces_couts_piece_id_fkey) -> refus -> derogation automatique, rien de refait. Correctif : si un cout est deja fige, on passe par la
-- reconciliation de la 057 (la piece est mise de cote, jamais supprimee). Retour arriere : supabase/retours/058_resync_piece_cout_inconnu_retour.sql
do $$ begin
  if to_regprocedure('interne.l057_reconcilier_pieces(text)') is null or to_regprocedure('interne.l044_preparer(text)') is null then
    raise exception '058 : la 057 doit etre appliquee d''abord';
  end if;
end $$;

create or replace function interne.l044_preparer(p_cmd text) returns jsonb
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare c record; v_emp text; v_hb jsonb; p record; v_res jsonb := '[]'::jsonb; v_r jsonb; v_liste jsonb; v_choix text;
begin
  select id, lignes, produit, qte, livreur into c from public.commandes where id = p_cmd for update;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'commande_introuvable'); end if;
  v_emp := interne.l041_empreinte(c.lignes, c.produit, c.qte);
  -- découpage périmé et rien de déclaré : refait d'après les lignes actuelles (même règle que drop_pieces)
  if exists (select 1 from public.commande_pieces where cmd_id = c.id and empreinte <> v_emp)
     and interne.l042_pieces_jamais_declarees(c.id)
     and not exists (select 1 from public.pieces_couts k where k.cmd_id = c.id) then   -- 058 : un coût déjà figé (même « inconnu ») interdit de supprimer la pièce
    delete from public.commande_pieces where cmd_id = c.id;
    perform interne.l041_journal('redecoupage', c.id, null, null, null, jsonb_build_object('par', 'auto'));
  elsif exists (select 1 from public.commande_pieces where cmd_id = c.id and empreinte <> v_emp)
        and not exists (select 1 from public.commande_pieces where cmd_id = c.id and livraison is not null) then
    -- 057 : pièces déjà déclarées mais aucune confirmée (cycle rouvert par l'annulation de la livraison) et lignes modifiées
    if interne.l057_structure_conforme(c.id) then
      update public.commande_pieces set empreinte = v_emp where cmd_id = c.id and empreinte <> v_emp;
      perform interne.l041_journal('redecoupage', c.id, null, null, null, jsonb_build_object('par', '057', 'empreinte_rafraichie', true));
    else
      v_r := interne.l057_reconcilier_pieces(c.id);
    end if;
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

do $$ begin
  if position('058 : un coût déjà figé' in pg_get_functiondef('interne.l044_preparer(text)'::regprocedure)) = 0 then
    raise exception '058 : la preparation n''a pas ete remplacee';
  end if;
end $$;
