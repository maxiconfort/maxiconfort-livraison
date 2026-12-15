-- 049 — ACHAT SAISI À LA MAIN PAR LE LIVREUR (« Enlevé et payé », 041) : MONTANT RÉELLEMENT PAYÉ EN HT (15/12/2026, décision de Borhen)
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- Constat : l'appli v7.5.217 fait saisir au livreur le montant RÉELLEMENT payé (prix du fournisseur HT, ex. 185 €) et l'envoie dans
-- p_montant_ttc ET p_montant_ht. La 041 le prenait pour un TTC : alerte « Écart de prix » comparée au TTC attendu (185 − 222 = −37 €,
-- fausse alerte pour un paiement conforme) et montant_paye_ttc = 185 (au lieu de 185 × 1,20 = 222 pour la comptabilité).
-- Règle de Borhen (même que la 048) : la caisse déduit ce que le livreur a RÉELLEMENT payé ; le TTC ne sert qu'à la comptabilité.
--
-- Ce que change la 049 (une seule fonction remplacée, MÊME signature, rien d'autre) : public.drop_enlever_payer.
--   • NOUVEAU FORMAT (appli v7.5.217) = MARQUEUR EXPLICITE dans p_mode : « especes:paye_reel » ou « cb:paye_reel » (avis Codex
--       sur 3eef305, point 3 : plus aucune déduction à partir des montants). p_montant_ttc = montant RÉELLEMENT payé, p_montant_ht
--       vide (ou égal, sinon refusé « montant_ht_invalide »).
--       dépense de la tournée = ce montant (caisse, inchangé) ; montant_paye_ht = ce montant (coût, marge) ;
--       montant_paye_ttc = ce montant × (1 + TVA) (comptabilité) ; alerte d'écart = payé − prix prévu HT.
--       Le marqueur est REFUSÉ (« mode_invalide », rien enregistré) par une base sans la 049 ou après son retour arrière :
--       un paiement de la v7.5.217 n'est jamais lu comme un TTC.
--   • ANCIEN FORMAT (p_mode « especes » / « cb » sans marqueur : appareil au cache ancien, envoi resté en file hors ligne), Y COMPRIS
--       un HT de facture égal au TTC : règle de la 041 INCHANGÉE (dépense = TTC saisi, HT = saisi ou TTC ÷ 1,20, écart comparé
--       au TTC attendu).
-- Aucune donnée réécrite (pas de rétro-correction) ; tables, droits et autres fonctions inchangés.
-- Rejouable (create or replace). RETOUR ARRIÈRE : supabase/retours/049_enlevement_paye_reel_retour.sql (définition de la 041).
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

create or replace function public.drop_enlever_payer(p_piece_id bigint, p_montant_ttc numeric, p_mode text, p_ticket_path text,
  p_montant_ht numeric default null)
returns json language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare p record; c record; a record; f record;
  -- MARQUEUR EXPLICITE (avis Codex sur 3eef305, point 3) : « <mode>:paye_reel » (casse et espaces autour ignorés) = nouveau format
  v_reel boolean := lower(btrim(coalesce(p_mode, ''))) like '%:paye_reel';
  v_mode text := interne.l041_mode(case when lower(btrim(coalesce(p_mode, ''))) like '%:paye_reel'
                                        then left(lower(btrim(p_mode)), length(lower(btrim(p_mode))) - length(':paye_reel')) else p_mode end);
  v_dep text; v_ecart numeric;
  v_tva numeric := interne.l041_tva(); v_ttc numeric; v_ht numeric; v_attendu numeric; v_lib text; v_paye numeric;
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
  -- 049 : nouveau format = MARQUEUR dans p_mode (jamais déduit des montants) ; un HT éventuel doit alors être égal au montant payé
  if v_reel and p_montant_ht is not null and round(p_montant_ht, 2) <> v_ttc then
    return json_build_object('ok', false, 'erreur', 'montant_ht_invalide'); end if;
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


-- <049-AFFICHAGE-DEBUT>
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Affichage (avis Codex sur d0dd8d2) : le « payé » d'un achat est la DÉPENSE RÉELLEMENT ENREGISTRÉE (déduite de la caisse si espèces),
-- jamais le TTC comptable. Les deux fonctions de la 041 qui décrivent les achats sont redéfinies À L'IDENTIQUE, avec en plus :
--   interne.l041_piece_json (écran du livreur) : achat.depense_id, achat.depense_montant ;
--   interne.l041_marge (fiche commande, détail de tournée) : achat_id, depense_id, depense_montant par pièce.
-- Lecture seule (aucune écriture) ; copie exacte de la 041 vérifiée par outils/test-049-pglite.js.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function interne.l041_piece_json(p_piece bigint) returns jsonb
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare p record; c record; v_prix boolean := public.session_role() in ('admin', 'livreur'); j jsonb; v_tva numeric := interne.l041_tva();
begin
  select * into p from public.commande_pieces where id = p_piece;
  select id, livreur into c from public.commandes where id = p.cmd_id;
  j := jsonb_build_object('id', p.id, 'cmd_id', p.cmd_id, 'ligne_idx', p.ligne_idx, 'piece_idx', p.piece_idx,
    'produit_id', p.produit_id, 'libelle', p.libelle, 'composant_de', p.composant_de, 'provenance', p.provenance,
    'origine', p.origine, 'fournisseur_id', p.fournisseur_id,
    'fournisseur', (select jsonb_build_object('id', f.id, 'nom', f.nom, 'adresse', f.adresse, 'telephone', f.telephone)
                      from public.fournisseurs f where f.id = p.fournisseur_id),
    'stock_camion_id', p.stock_camion_id, 'declare_par', p.declare_par, 'declare_at', p.declare_at,
    'livraison', p.livraison, 'livraison_par', p.livraison_par, 'livraison_at', p.livraison_at, 'cycle', p.cycle,
    'drop_actif', exists (select 1 from public.drop_produits d where d.produit_id = p.produit_id and d.actif),
    'tampon', coalesce((select jsonb_agg(jsonb_build_object('fournisseur_id', t.fournisseur_id, 'nom', t.nom, 'restant', t.restant) order by t.nom)
                from (select l.fournisseur_id, f.nom, sum(l.quantite_restante)::integer as restant from public.stock_tampon_lots l
                        join public.fournisseurs f on f.id = l.fournisseur_id
                       where l.produit_id = p.produit_id and l.quantite_restante > 0 group by l.fournisseur_id, f.nom) t), '[]'::jsonb),
    'stock_bms', greatest(0, coalesce((select stock from public.produits x where x.id = p.produit_id), 0)
                       - coalesce((select sum(quantite_restante) from public.stock_tampon_lots l where l.produit_id = p.produit_id), 0)),
    'stock_depot', (select stock from public.produits x where x.id = p.produit_id));
  if v_prix then
    j := j || jsonb_build_object(
      'tva_pct', v_tva,   -- v7.5.201 : caisse TTC (TTC attendu = HT × (1 + TVA))
      'achat', (select jsonb_build_object('id', a.id, 'statut', a.statut, 'prix_prevu_ht', a.prix_prevu_ht,
                  'prix_prevu_ttc', interne.l041_ttc(a.prix_prevu_ht, v_tva),
                  'montant_paye_ht', a.montant_paye_ht, 'montant_paye_ttc', a.montant_paye_ttc, 'mode', a.mode, 'ticket', a.ticket_path is not null, 'paye_at', a.paye_at,
                  'depense_id', a.depense_id, 'depense_montant', (select dx049.montant from public.depenses dx049 where dx049.id = a.depense_id))   -- 049 : dépense réellement enregistrée
                  from public.achats_fournisseur a where a.id = p.achat_id),
      'fournisseurs', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'nom', f.nom, 'adresse', f.adresse,
                  'prix_prevu_ht', fp.prix_achat_ht, 'prix_prevu_ttc', interne.l041_ttc(fp.prix_achat_ht, v_tva)) order by fp.prix_achat_ht, f.id)
                  from public.fournisseur_prix fp join public.fournisseurs f on f.id = fp.fournisseur_id
                  where fp.produit_id = p.produit_id and fp.actif and f.actif
                    and exists (select 1 from public.drop_produits d where d.produit_id = p.produit_id and d.actif)), '[]'::jsonb),
      'camion', coalesce((select jsonb_agg(jsonb_build_object('id', sc.id, 'libelle', sc.produit_libelle,
                  'charge_at', sc.charge_at, 'achete', sc.achat_id is not null, 'quantite', coalesce(sc.quantite, 1)) order by sc.charge_at, sc.id)
                  from public.stock_camion sc
                  where sc.status = 'en_camion' and coalesce(sc.quantite, 1) >= 1 and upper(coalesce(sc.livreur, '')) = upper(coalesce(c.livreur, ''))
                    and (sc.produit_id = p.produit_id or (sc.produit_id is null and sc.produit_libelle = p.libelle))
                    and (sc.utilise_par_piece is null or sc.utilise_par_piece = p.id)
                    and (sc.achat_id is not null or sc.charge_at::timestamptz < date_trunc('day', now()))), '[]'::jsonb));
  end if;
  return j;
end $$;

create or replace function interne.l041_marge(p_cmd_id text) returns jsonb
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare c record; v_tva numeric := coalesce(interne.l041_reglage('drop_tva_pct'), 20); v_gls numeric := interne.l041_reglage('drop_gls_cout_commande_ht');
  v_pieces jsonb := '[]'::jsonb; p record; v_cout record; v_total numeric := 0; v_inconnu integer := 0; v_estime boolean := false;
  v_c numeric; v_s text; v_fige boolean; d record; v_rev numeric; v_gls_c numeric; v_hb jsonb;
  v_poids_tot numeric := 0; v_poids_liv numeric := 0; v_w numeric; v_n_tot integer := 0; v_n_liv integer := 0; v_vente_ht numeric; v_reconnue numeric;
begin
  select id, prix, statut, transporteur, date_livraison into c from public.commandes where id = p_cmd_id;
  if not found then return null; end if;
  if exists (select 1 from public.commande_pieces where cmd_id = c.id) then
    for p in select q.*, f.nom as fournisseur_nom, a.prix_prevu_ht, a.montant_paye_ht, a.montant_paye_ttc, a.mode, a.ticket_path, a.paye_at, a.statut as achat_statut,
                    a.depense_id as achat_depense_id, (select dx049.montant from public.depenses dx049 where dx049.id = a.depense_id) as depense_montant,   -- 049
                    pc.cout_ht as cout_fige, pc.source as source_fige
               from public.commande_pieces q
               left join public.fournisseurs f on f.id = q.fournisseur_id
               left join public.achats_fournisseur a on a.id = q.achat_id
               left join public.pieces_couts pc on pc.piece_id = q.id and pc.cycle = q.cycle   -- v7.5.201 : coût du cycle en cours
              where q.cmd_id = c.id order by q.ligne_idx, q.piece_idx loop
      v_fige := p.source_fige is not null;
      if v_fige then v_c := p.cout_fige; v_s := p.source_fige;
      else select * into v_cout from interne.l041_cout_piece(p.id); v_c := v_cout.cout; v_s := v_cout.source; end if;
      -- v7.5.203 (avis chatgpt-review n° 3 sur 77441b6) : LIVRAISON PARTIELLE — part du prix de chaque pièce au prorata du prix
      -- catalogue de son produit (parts égales si aucun prix connu) ; une pièce « pas livrée » n'est comptée ni en vente ni en coût
      v_w := coalesce((select x.prix from public.produits x where x.id = p.produit_id and x.prix > 0), 0);
      v_poids_tot := v_poids_tot + v_w; v_n_tot := v_n_tot + 1;
      if coalesce(p.livraison, 'livree') = 'livree' then
        v_poids_liv := v_poids_liv + v_w; v_n_liv := v_n_liv + 1;
        if v_c is null then v_inconnu := v_inconnu + 1; else v_total := v_total + v_c; end if;
        if not v_fige then v_estime := true; end if;
      end if;
      v_pieces := v_pieces || jsonb_build_array(jsonb_build_object('id', p.id, 'libelle', p.libelle, 'provenance', p.provenance,
        'origine', p.origine, 'fournisseur', p.fournisseur_nom, 'prix_prevu_ht', p.prix_prevu_ht, 'montant_paye_ht', p.montant_paye_ht, 'montant_paye_ttc', p.montant_paye_ttc,
        'mode', p.mode, 'ticket_path', p.ticket_path, 'paye_at', p.paye_at, 'achat_statut', p.achat_statut,
        'achat_id', p.achat_id, 'depense_id', p.achat_depense_id, 'depense_montant', p.depense_montant,   -- 049 : dépense réellement enregistrée
        'declare_par', p.declare_par, 'declare_at', p.declare_at, 'livraison', p.livraison, 'livraison_at', p.livraison_at,
        'cout_ht', v_c, 'source', v_s, 'fige', v_fige));
    end loop;
  else
    -- commande sans pièces (GLS, bureau, avant ce module) : coût ESTIMÉ au prix de revient actuel de chaque pièce théorique
    v_estime := true;
    -- v7.5.201 : quantités hors bornes : pas d'estimation tronquée, coût signalé inconnu
    v_hb := interne.l041_hors_borne((select lignes from public.commandes where id = c.id), (select produit from public.commandes where id = c.id),
                                    (select to_jsonb(qte) from public.commandes where id = c.id));
    if v_hb is not null then v_inconnu := v_inconnu + 1;
      v_pieces := jsonb_build_array(jsonb_build_object('libelle', 'quantité hors bornes', 'provenance', null, 'cout_ht', null, 'source', 'inconnu', 'fige', false, 'hors_borne', v_hb));
    else
    for d in select * from interne.l041_decomposer((select lignes from public.commandes where id = c.id), (select produit from public.commandes where id = c.id),
                                                   (select to_jsonb(qte) from public.commandes where id = c.id)) loop
      select prix_revient_ht into v_rev from public.produits_revient where produit_id = d.produit_id;
      if v_rev is null then v_inconnu := v_inconnu + 1; else v_total := v_total + v_rev; end if;
      v_pieces := v_pieces || jsonb_build_array(jsonb_build_object('libelle', d.libelle, 'provenance', null, 'cout_ht', v_rev,
        'source', case when v_rev is null then 'inconnu' else 'revient' end, 'fige', false));
      v_rev := null;
    end loop;
    end if;
  end if;
  v_gls_c := case when upper(coalesce(c.transporteur, '')) = 'GLS' then v_gls end;
  v_vente_ht := interne.l041_ht(c.prix, v_tva);
  -- vente RECONNUE = part des pièces effectivement livrées (toute la vente si la commande n'est pas découpée en pièces)
  v_reconnue := case when v_n_tot = 0 then v_vente_ht
                     when v_poids_tot > 0 then round(v_vente_ht * v_poids_liv / v_poids_tot, 2)
                     else round(v_vente_ht * v_n_liv / v_n_tot, 2) end;
  return jsonb_build_object('cmd_id', c.id, 'statut', c.statut, 'date_livraison', c.date_livraison, 'transporteur', c.transporteur,
    'vente_ttc', coalesce(c.prix, 0), 'vente_ht_commande', v_vente_ht, 'vente_ht', v_reconnue,
    'vente_non_reconnue_ht', round(v_vente_ht - v_reconnue, 2), 'livraison_partielle', v_n_liv < v_n_tot,
    'pieces_livrees', v_n_liv, 'pieces_total', v_n_tot, 'cout_ht', round(v_total, 2),
    'cout_inconnu', v_inconnu, 'cout_estime', v_estime,
    'gls_ht', v_gls_c, 'gls_non_renseigne', upper(coalesce(c.transporteur, '')) = 'GLS' and v_gls is null,
    'marge_ht', round(v_reconnue - v_total - coalesce(v_gls_c, 0), 2), 'pieces', v_pieces);
end $$;
-- <049-AFFICHAGE-FIN>

-- Auto-contrôle : la fonction existe avec la signature de la 041 (appareils au cache ancien : même appel)
do $$ begin
  if to_regprocedure('public.drop_enlever_payer(bigint, numeric, text, text, numeric)') is null then
    raise exception '049 : public.drop_enlever_payer(bigint, numeric, text, text, numeric) absente'; end if;
end $$;
