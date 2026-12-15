-- 049 — ACHAT SAISI À LA MAIN PAR LE LIVREUR (« Enlevé et payé », 041) : MONTANT RÉELLEMENT PAYÉ EN HT (15/12/2026, décision de Borhen)
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- Constat : l'appli v7.5.217 fait saisir au livreur le montant RÉELLEMENT payé (prix du fournisseur HT, ex. 185 €) et l'envoie dans
-- p_montant_ttc ET p_montant_ht. La 041 le prenait pour un TTC : alerte « Écart de prix » comparée au TTC attendu (185 − 222 = −37 €,
-- fausse alerte pour un paiement conforme) et montant_paye_ttc = 185 (au lieu de 185 × 1,20 = 222 pour la comptabilité).
-- Règle de Borhen (même que la 048) : la caisse déduit ce que le livreur a RÉELLEMENT payé ; le TTC ne sert qu'à la comptabilité.
--
-- Ce que change la 049 (une seule fonction remplacée, MÊME signature, rien d'autre) : public.drop_enlever_payer.
--   • NOUVEAU FORMAT (appli v7.5.217) = p_montant_ht renseigné ET égal à p_montant_ttc : c'est le montant réellement payé.
--       dépense de la tournée = ce montant (caisse, inchangé) ; montant_paye_ht = ce montant (coût, marge) ;
--       montant_paye_ttc = ce montant × (1 + TVA) (comptabilité) ; alerte d'écart = payé − prix prévu HT.
--   • ANCIEN FORMAT (appareil au cache ancien, envoi resté en file hors ligne : HT vide, ou HT de la facture < TTC) :
--       règle de la 041 INCHANGÉE (dépense = TTC saisi, HT = saisi ou TTC ÷ 1,20, écart comparé au TTC attendu).
-- Limite connue : un ancien appareil qui aurait saisi un HT de facture ÉGAL au TTC est lu comme nouveau format ; la dépense et le coût
-- HT restent ceux saisis, seuls le TTC comptable (× 1,20) et la base de l'écart (HT prévu) diffèrent.
-- Aucune donnée réécrite (pas de rétro-correction) ; tables, droits et autres fonctions inchangés.
-- Rejouable (create or replace). RETOUR ARRIÈRE : supabase/retours/049_enlevement_paye_reel_retour.sql (définition de la 041).
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

create or replace function public.drop_enlever_payer(p_piece_id bigint, p_montant_ttc numeric, p_mode text, p_ticket_path text,
  p_montant_ht numeric default null)
returns json language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare p record; c record; a record; f record; v_mode text := interne.l041_mode(p_mode); v_dep text; v_ecart numeric;
  v_tva numeric := interne.l041_tva(); v_ttc numeric; v_ht numeric; v_attendu numeric; v_lib text; v_reel boolean; v_paye numeric;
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
  -- 049 : nouveau format = montant réellement payé (HT) envoyé dans les deux paramètres
  v_reel := p_montant_ht is not null and round(p_montant_ht, 2) = v_ttc;
  v_paye := v_ttc;                                                     -- dépense de la tournée = ce qui est sorti de la caisse
  if v_reel then
    v_ht := v_paye;
    v_ttc := interne.l041_ttc(v_paye, v_tva);                          -- comptabilité seulement
  else
    v_ht := coalesce(round(p_montant_ht, 2), interne.l041_ht(v_ttc, v_tva));
  end if;
  if v_mode is null then return json_build_object('ok', false, 'erreur', 'mode_invalide'); end if;
  if p_ticket_path is not null and not interne.l041_chemin_ticket_ok(p_ticket_path, c.livreur, c.id) then
    return json_build_object('ok', false, 'erreur', 'chemin_ticket_invalide'); end if;
  select nom into f from public.fournisseurs where id = a.fournisseur_id;
  v_dep := 'drop-' || a.id;
  v_lib := 'Dropshipping ' || c.id || ' — ' || coalesce(f.nom, '?') || ' — ' || p.libelle
           || case when v_reel then ' (' || v_paye || ' € payés ; ' || v_ttc || ' € TTC comptabilité)'
                   else ' (TTC payé ; ' || v_ht || ' € HT)' end;
  begin
    -- la dépense de la tournée = montant PAYÉ : Espèces = déduite de ce que le livreur remet à la caisse (PR 24) ; CB = à part
    insert into public.depenses (id, date_depense, cat, montant, livreur, comment, mode_paie, tournee_id)
    values (v_dep, current_date, 'Achat fournisseur', v_paye, coalesce(c.livreur, ''), v_lib,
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
  if v_reel then
    v_ecart := interne.l041_ecart(round(a.prix_prevu_ht, 2), v_paye);   -- payé − prix prévu HT
    if v_ecart <> 0 then
      perform interne.l041_alerte('ecart_prix', 'achat:' || a.id, c.id, p.id, a.id,
        'Écart de prix : ' || p.libelle || ' chez ' || coalesce(f.nom, '?') || ' payé ' || v_paye || ' € au lieu de '
        || round(a.prix_prevu_ht, 2) || ' € HT prévus (' || c.id || ')', v_ecart);
    end if;
  else
    v_ecart := interne.l041_ecart(v_attendu, v_ttc);          -- TTC payé − TTC attendu (règle de la 041)
    if v_ecart <> 0 then
      perform interne.l041_alerte('ecart_prix', 'achat:' || a.id, c.id, p.id, a.id,
        'Écart de prix : ' || p.libelle || ' chez ' || coalesce(f.nom, '?') || ' payé ' || v_ttc || ' € TTC au lieu de '
        || v_attendu || ' € TTC attendus (' || a.prix_prevu_ht || ' € HT prévus) (' || c.id || ')', v_ecart);
    end if;
  end if;
  if p_ticket_path is null then
    perform interne.l041_alerte('ticket_manquant', 'achat:' || a.id, c.id, p.id, a.id,
      'Photo du ticket manquante : ' || p.libelle || ' chez ' || coalesce(f.nom, '?') || ' (' || c.id || ')', v_paye);
  end if;
  perform interne.l041_journal('enlevement_paye', c.id, p.id, a.id, v_ht,
    jsonb_build_object('mode', v_mode, 'prix_prevu_ht', a.prix_prevu_ht, 'ttc_attendu', v_attendu, 'montant_paye', v_paye, 'montant_paye_ttc', v_ttc,
                       'montant_paye_ht', v_ht, 'ht_saisi', p_montant_ht is not null, 'paye_reel_ht', v_reel, 'tva_pct', v_tva, 'ecart', v_ecart,
                       'ticket', p_ticket_path is not null, 'depense_id', v_dep));
  return json_build_object('ok', true, 'deja', false, 'ecart', v_ecart, 'ttc_attendu', v_attendu, 'montant_paye', v_paye,
    'montant_paye_ttc', v_ttc, 'montant_paye_ht', v_ht, 'tva_pct', v_tva, 'paye_reel_ht', v_reel,
    'depense', json_build_object('id', v_dep, 'date', to_char(current_date, 'YYYY-MM-DD'), 'cat', 'Achat fournisseur', 'montant', v_paye,
      'livreur', c.livreur, 'modePaie', case when v_mode = 'especes' then 'Espèces' else 'CB' end, 'tourneeId', a.tournee_id, 'comment', v_lib),
    'piece', interne.l041_piece_json(p.id));
end $$;

-- Auto-contrôle : la fonction existe avec la signature de la 041 (appareils au cache ancien : même appel)
do $$ begin
  if to_regprocedure('public.drop_enlever_payer(bigint, numeric, text, text, numeric)') is null then
    raise exception '049 : public.drop_enlever_payer(bigint, numeric, text, text, numeric) absente'; end if;
end $$;
