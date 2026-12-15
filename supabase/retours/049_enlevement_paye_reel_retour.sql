-- RETOUR ARRIÈRE de la 049 : fichier COMPLET, à exécuter tel quel. Remet public.drop_enlever_payer dans sa définition de la 041
-- (copie EXACTE, vérifiée par outils/test-049-pglite.js qui exécute ce fichier). Aucune donnée réécrite ni supprimée : les achats
-- enregistrés sous la 049 gardent leur TTC (HT × 1,20) et leurs dépenses ; les suivants reprennent la règle de la 041 (TTC = montant saisi,
-- écart comparé au TTC attendu).
begin;
create or replace function public.drop_enlever_payer(p_piece_id bigint, p_montant_ttc numeric, p_mode text, p_ticket_path text,
  p_montant_ht numeric default null)
returns json language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare p record; c record; a record; f record; v_mode text := interne.l041_mode(p_mode); v_dep text; v_ecart numeric;
  v_tva numeric := interne.l041_tva(); v_ttc numeric; v_ht numeric; v_attendu numeric; v_lib text;
begin
  if public.session_role() is null or public.session_role() not in ('admin', 'livreur') then
    return json_build_object('ok', false, 'erreur', 'session_requise'); end if;
  select cmd_id into p from public.commande_pieces where id = p_piece_id;
  if not found or not interne.l041_cmd_autorisee(p.cmd_id, false) then return json_build_object('ok', false, 'erreur', 'piece_introuvable'); end if;
  select id, livreur into c from public.commandes where id = p.cmd_id for update;
  select * into p from public.commande_pieces where id = p_piece_id for update;
  if p.provenance is distinct from 'fournisseur' or p.achat_id is null then return json_build_object('ok', false, 'erreur', 'pas_un_enlevement'); end if;
  select * into a from public.achats_fournisseur where id = p.achat_id for update;
  if a.statut = 'paye' then return json_build_object('ok', true, 'deja', true, 'piece', interne.l041_piece_json(p.id)); end if;
  if a.statut <> 'prevu' then return json_build_object('ok', false, 'erreur', 'achat_annule'); end if;
  if p_montant_ttc is null or p_montant_ttc <= 0 or p_montant_ttc > 5000 then return json_build_object('ok', false, 'erreur', 'montant_invalide'); end if;
  v_ttc := round(p_montant_ttc, 2);
  if p_montant_ht is not null and (p_montant_ht <= 0 or round(p_montant_ht, 2) > v_ttc) then
    return json_build_object('ok', false, 'erreur', 'montant_ht_invalide'); end if;
  v_ht := coalesce(round(p_montant_ht, 2), interne.l041_ht(v_ttc, v_tva));
  if v_mode is null then return json_build_object('ok', false, 'erreur', 'mode_invalide'); end if;
  if p_ticket_path is not null and not interne.l041_chemin_ticket_ok(p_ticket_path, c.livreur, c.id) then
    return json_build_object('ok', false, 'erreur', 'chemin_ticket_invalide'); end if;
  select nom into f from public.fournisseurs where id = a.fournisseur_id;
  v_dep := 'drop-' || a.id;
  v_lib := 'Dropshipping ' || c.id || ' — ' || coalesce(f.nom, '?') || ' — ' || p.libelle || ' (TTC payé ; ' || v_ht || ' € HT)';
  begin
    -- la dépense de la tournée = TTC PAYÉ : Espèces = déduite de ce que le livreur remet à la caisse (PR 24) ; CB = à part
    insert into public.depenses (id, date_depense, cat, montant, livreur, comment, mode_paie, tournee_id)
    values (v_dep, current_date, 'Achat fournisseur', v_ttc, coalesce(c.livreur, ''), v_lib,
            case when v_mode = 'especes' then 'Espèces' else 'CB' end, a.tournee_id);
    update public.achats_fournisseur set statut = 'paye', montant_paye_ht = v_ht, montant_paye_ttc = v_ttc, tva_pct = v_tva, mode = v_mode,
           ticket_path = p_ticket_path, depense_id = v_dep, paye_par = interne.l041_acteur(), paye_at = now()
     where id = a.id;
  exception when others then
    -- point de caisse déjà validé (038b) ou autre refus : RIEN n'est enregistré (ni achat payé, ni dépense)
    return json_build_object('ok', false, 'erreur', case when sqlerrm like '%POINT_CAISSE_VALIDE%' then 'point_caisse_valide' else 'refus_base' end,
                             'detail', left(sqlerrm, 200));
  end;
  v_attendu := interne.l041_ttc(a.prix_prevu_ht, v_tva);
  v_ecart := interne.l041_ecart(v_attendu, v_ttc);          -- TTC payé − TTC attendu
  if v_ecart <> 0 then
    perform interne.l041_alerte('ecart_prix', 'achat:' || a.id, c.id, p.id, a.id,
      'Écart de prix : ' || p.libelle || ' chez ' || coalesce(f.nom, '?') || ' payé ' || v_ttc || ' € TTC au lieu de '
      || v_attendu || ' € TTC attendus (' || a.prix_prevu_ht || ' € HT prévus) (' || c.id || ')', v_ecart);
  end if;
  if p_ticket_path is null then
    perform interne.l041_alerte('ticket_manquant', 'achat:' || a.id, c.id, p.id, a.id,
      'Photo du ticket manquante : ' || p.libelle || ' chez ' || coalesce(f.nom, '?') || ' (' || c.id || ')', v_ttc);
  end if;
  perform interne.l041_journal('enlevement_paye', c.id, p.id, a.id, v_ht,
    jsonb_build_object('mode', v_mode, 'prix_prevu_ht', a.prix_prevu_ht, 'ttc_attendu', v_attendu, 'montant_paye_ttc', v_ttc,
                       'montant_paye_ht', v_ht, 'ht_saisi', p_montant_ht is not null, 'tva_pct', v_tva, 'ecart_ttc', v_ecart,
                       'ticket', p_ticket_path is not null, 'depense_id', v_dep));
  return json_build_object('ok', true, 'deja', false, 'ecart', v_ecart, 'ttc_attendu', v_attendu,
    'montant_paye_ttc', v_ttc, 'montant_paye_ht', v_ht, 'tva_pct', v_tva,
    'depense', json_build_object('id', v_dep, 'date', to_char(current_date, 'YYYY-MM-DD'), 'cat', 'Achat fournisseur', 'montant', v_ttc,
      'livreur', c.livreur, 'modePaie', case when v_mode = 'especes' then 'Espèces' else 'CB' end, 'tourneeId', a.tournee_id, 'comment', v_lib),
    'piece', interne.l041_piece_json(p.id));
end $$;
commit;
