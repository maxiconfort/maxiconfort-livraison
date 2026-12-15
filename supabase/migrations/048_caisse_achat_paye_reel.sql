-- 048 — CAISSE DU LIVREUR : un achat automatique est déduit pour le montant RÉELLEMENT PAYÉ (15/12/2026, décision de Borhen)
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- Constat (relevé en lecture seule du 15/12) : avec le livreur simplifié (044), un achat chez le fournisseur payé par le livreur
-- (exemple : lit coffre 160, 185 € HT) créait une dépense de tournée de 222 € (HT × 1,20). La caisse du livreur déduisait donc
-- 222 € de ce qu'il doit remettre alors qu'il a payé 185 €. Une correction par le bureau (« Montant réellement payé TTC »)
-- donnait l'inverse : dépense juste (185) mais coût HT faux (185 ÷ 1,20 = 154,17).
-- Règle de Borhen : le livreur remet les espèces encaissées MOINS ce qu'il a RÉELLEMENT payé ; le TTC ne sert qu'à la comptabilité.
--
-- Ce que change la 048 (une fonction de la 044 remplacée, une redéfinie avec trois champs de plus, une ajoutée ; rien d'autre) :
--   1. interne.l044_payer (achat automatique au « livré ») : dépense de la tournée = prix du fournisseur HT (= montant payé) ;
--      achats_fournisseur.montant_paye_ht = ce prix (inchangé), montant_paye_ttc = HT × (1 + TVA) (comptabilité, inchangé) ;
--      le commentaire de la dépense dit « X € payés (Y € TTC comptabilité) ».
--   2. NOUVELLE public.liv_achat_auto_corriger_paye(p_achat, p_montant_paye, p_motif), appelée par l'appli v7.5.217 : le montant
--      saisi est le montant RÉELLEMENT PAYÉ par le livreur → dépense = ce montant, coût HT = ce montant, TTC = montant × (1 + TVA) ;
--      le commentaire de la dépense est réécrit avec ces montants et le motif. Contrôles de la 044 (administrateur, motif,
--      0 < montant ≤ 5 000, achat automatique payé, point de caisse validé = refus). Journal : avant / après (payé, HT, TTC).
--      public.liv_achat_auto_corriger (044) est GARDÉE telle quelle (avis Codex sur 832325d, point 2) : un appareil au cache ancien
--      lui envoie un TTC et garde donc le sens de la 044 (dépense = TTC saisi, HT = TTC ÷ 1,20, commentaire non réécrit).
--   3. public.liv_achats_auto (liste du jour, 044) : + depense_montant, a_regulariser (dépense ≠ payé HT : achat enregistré au TTC
--      avant la 048, ou corrigé au TTC par un ancien appareil), caisse_validee, paye_ambigu (dernière correction faite par
--      l'ancienne fonction : montant réellement payé inconnu, à saisir d'après le ticket ; rien n'est proposé) et depense_absente
--      (dépense référencée mais introuvable). Lecture seule.
--   La nouvelle correction REFUSE (« depense_introuvable », rien modifié, anomalie « à régulariser » signalée) un achat dont la
--   dépense référencée n'existe plus : jamais de faux succès.
--
-- Non modifié : achat saisi à la main par le livreur (041, drop_enlever_payer : voir la 049) ; tables ; droits ; bénéfice (calculé
-- sur le HT, qui reste le prix payé) ; dépenses déjà enregistrées (AUCUNE donnée réécrite par cette migration : un achat passé est
-- SIGNALÉ « à régulariser » dans la page Encaissements et se régularise par son bouton, tant que son point de caisse n'est pas validé).
--
-- Rejouable (create or replace). Auto-contrôle à la fin.
-- RETOUR ARRIÈRE : rejouer les définitions de interne.l044_payer et public.liv_achats_auto de 044_livreur_automatique.sql telles
-- quelles, puis : drop function if exists public.liv_achat_auto_corriger_paye(bigint, numeric, text);
-- ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

create or replace function interne.l044_payer(p_achat bigint, p_libelle text) returns void
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare a record; f record; v_tva numeric := interne.l041_tva(); v_ttc numeric; v_paye numeric; v_dep text; v_lib text;
begin
  select * into a from public.achats_fournisseur where id = p_achat for update;
  if not found or a.statut <> 'prevu' then return; end if;
  select nom into f from public.fournisseurs where id = a.fournisseur_id;
  v_paye := round(a.prix_prevu_ht, 2);                       -- 048 : montant RÉELLEMENT payé par le livreur = prix du fournisseur
  v_ttc := interne.l041_ttc(a.prix_prevu_ht, v_tva);         -- comptabilité seulement
  update public.achats_fournisseur set statut = 'paye', montant_paye_ht = a.prix_prevu_ht, montant_paye_ttc = v_ttc, tva_pct = v_tva,
         mode = 'especes', paye_par = 'auto:' || interne.l041_acteur(), paye_at = now() where id = a.id;
  v_dep := 'auto-' || a.id;
  v_lib := '[AUTO] Achat ' || a.cmd_id || ' — ' || coalesce(f.nom, '?') || ' — ' || coalesce(p_libelle, '') || ' (' || v_paye || ' € payés ; '
           || v_ttc || ' € TTC comptabilité)';
  begin
    perform interne.l044_marque(true);
    insert into public.depenses (id, date_depense, cat, montant, livreur, comment, mode_paie, tournee_id)
    values (v_dep, to_char(current_date, 'YYYY-MM-DD'), 'Achat fournisseur', v_paye, coalesce(a.livreur, ''), v_lib, 'Espèces', a.tournee_id);
    perform interne.l044_marque(false);
    update public.achats_fournisseur set depense_id = v_dep where id = a.id;
  exception when others then
    perform interne.l044_marque(false);
    perform interne.l041_alerte('a_regulariser', 'depense:' || a.id, a.cmd_id, a.piece_id, a.id,
      'À régulariser : achat automatique ' || a.cmd_id || ' (' || coalesce(p_libelle, '') || ') enregistré SANS dépense de tournée ('
      || case when sqlerrm like '%POINT_CAISSE_VALIDE%' then 'point de caisse déjà validé' else left(sqlerrm, 120) end || ')', v_paye);
    v_dep := null;
  end;
  if a.tournee_id is not null and exists (select 1 from public.depenses d where d.tournee_id = a.tournee_id
       and d.id not like 'auto-%' and (lower(coalesce(d.cat, '')) like '%achat%' or lower(coalesce(d.cat, '')) like '%fournisseur%')) then
    perform interne.l041_alerte('auto_manuel', 'tournee:' || a.tournee_id, a.cmd_id, null, null,
      'Achat automatique ET achat saisi à la main sur la tournée ' || a.tournee_id || ' : vérifier qu''il n''y a pas de double compte', null);
  end if;
  perform interne.l041_journal('auto_achat_paye', a.cmd_id, a.piece_id, a.id, a.prix_prevu_ht,
    jsonb_build_object('montant_paye', v_paye, 'montant_paye_ttc', v_ttc, 'tva_pct', v_tva, 'mode', 'especes', 'depense_id', v_dep,
                       'tournee_id', a.tournee_id, 'regle', '048 : dépense = montant payé'));
end $$;
revoke all on function interne.l044_payer(bigint, text) from public, anon, authenticated;

-- Correction par l'administrateur, NOUVELLE fonction (avis Codex sur 832325d, point 2) : liv_achat_auto_corriger (044) est
-- GARDÉE telle quelle pour les appareils au cache ancien, qui lui envoient un montant TTC (sens de la 044 : dépense = TTC saisi,
-- HT = TTC ÷ 1,20) ; l'appli v7.5.217 appelle liv_achat_auto_corriger_paye, dont le montant est le montant RÉELLEMENT PAYÉ.
-- Le commentaire de la dépense est réécrit avec le nouveau montant (avis Codex, point 4).
create or replace function public.liv_achat_auto_corriger_paye(p_achat bigint, p_montant_paye numeric, p_motif text) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare a record; v_tva numeric; v_paye numeric; v_ttc numeric; v_ht numeric; v_motif text := btrim(coalesce(p_motif, '')); v_dep text;
  v_lib text; v_f text; v_piece text;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if length(v_motif) < 5 or length(v_motif) > 500 then return json_build_object('ok', false, 'erreur', 'motif_requis'); end if;
  if p_montant_paye is null or p_montant_paye <= 0 or p_montant_paye > 5000 then return json_build_object('ok', false, 'erreur', 'montant_invalide'); end if;
  select * into a from public.achats_fournisseur where id = p_achat for update;
  if not found then return json_build_object('ok', false, 'erreur', 'achat_introuvable'); end if;
  if coalesce(a.paye_par, '') not like 'auto:%' then return json_build_object('ok', false, 'erreur', 'pas_automatique'); end if;
  if a.statut <> 'paye' then return json_build_object('ok', false, 'erreur', 'achat_annule'); end if;
  if interne.l044_caisse_validee(a.id) then return json_build_object('ok', false, 'erreur', 'point_caisse_valide'); end if;
  -- (avis Codex sur 9992d57, point 3) dépense de caisse référencée mais INTROUVABLE : refus (rien modifié) et anomalie signalée au
  -- bureau ; jamais de faux succès (la mise à jour ne toucherait aucune ligne, rien ne serait déduit de la caisse)
  if a.depense_id is not null and not exists (select 1 from public.depenses where id = a.depense_id) then
    perform interne.l041_alerte('a_regulariser', 'depense:' || a.id, a.cmd_id, a.piece_id, a.id,
      'Dépense de caisse ' || a.depense_id || ' introuvable pour l''achat automatique ' || a.cmd_id || ' : à vérifier (rien n''a été corrigé)', a.montant_paye_ht);
    return json_build_object('ok', false, 'erreur', 'depense_introuvable', 'depense_id', a.depense_id);
  end if;
  v_tva := coalesce(a.tva_pct, interne.l041_tva());
  v_paye := round(p_montant_paye, 2);         -- montant RÉELLEMENT payé par le livreur (caisse)
  v_ht := v_paye;                             -- coût de l'article = ce qui a été payé
  v_ttc := interne.l041_ttc(v_paye, v_tva);   -- comptabilité seulement
  select nom into v_f from public.fournisseurs where id = a.fournisseur_id;
  select libelle into v_piece from public.commande_pieces where id = a.piece_id;
  v_lib := '[AUTO] Achat ' || a.cmd_id || ' — ' || coalesce(v_f, '?') || ' — ' || coalesce(v_piece, '') || ' (' || v_paye || ' € payés ; '
           || v_ttc || ' € TTC comptabilité) — corrigé : ' || v_motif;
  begin
    update public.achats_fournisseur set montant_paye_ttc = v_ttc, montant_paye_ht = v_ht where id = a.id;
    perform interne.l044_marque(true);
    if a.depense_id is not null then update public.depenses set montant = v_paye, comment = v_lib where id = a.depense_id;
    else
      v_dep := 'auto-' || a.id;
      insert into public.depenses (id, date_depense, cat, montant, livreur, comment, mode_paie, tournee_id)
      values (v_dep, to_char(coalesce(a.paye_at, now()), 'YYYY-MM-DD'), 'Achat fournisseur', v_paye, coalesce(a.livreur, ''),
              v_lib || ' (dépense créée à la correction)', 'Espèces', a.tournee_id);
      update public.achats_fournisseur set depense_id = v_dep where id = a.id;
      update public.drop_alertes set vue_par = interne.l041_acteur(), vue_at = now() where type = 'a_regulariser' and cle = 'depense:' || a.id;
    end if;
    perform interne.l044_marque(false);
  exception when others then
    perform interne.l044_marque(false);
    return json_build_object('ok', false, 'erreur', case when sqlerrm like '%POINT_CAISSE_VALIDE%' then 'point_caisse_valide' else 'refus_base' end,
                             'detail', left(sqlerrm, 200));
  end;
  perform interne.l041_journal('auto_achat_corrige', a.cmd_id, a.piece_id, a.id, v_ht,
    jsonb_build_object('motif', v_motif, 'avant_ttc', a.montant_paye_ttc, 'avant_ht', a.montant_paye_ht, 'apres_paye', v_paye, 'apres_ttc', v_ttc,
                       'apres_ht', v_ht, 'depense_id', coalesce(a.depense_id, v_dep), 'depense_creee', v_dep is not null, 'regle', '048 : montant payé'));
  return json_build_object('ok', true, 'montant_paye', v_paye, 'montant_paye_ttc', v_ttc, 'montant_paye_ht', v_ht, 'depense_creee', v_dep is not null);
end $$;
revoke all on function public.liv_achat_auto_corriger_paye(bigint, numeric, text) from public, anon, authenticated;
grant execute on function public.liv_achat_auto_corriger_paye(bigint, numeric, text) to anon;   -- rôle administrateur vérifié DANS la fonction

-- Liste du jour (044) + trois champs (avis Codex sur 832325d, point 1) : depense_montant (montant de la dépense de la tournée),
-- a_regulariser (dépense ≠ montant payé HT : achat enregistré sous la règle de la 044, au TTC, ou corrigé au TTC par un ancien
-- appareil) et caisse_validee (point de caisse validé : plus de régularisation possible). Rien n'est écrit : la régularisation se
-- fait par liv_achat_auto_corriger_paye, avant la validation du point de caisse.
create or replace function public.liv_achats_auto(p_date text) returns json
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if p_date is null or p_date !~ '^\d{4}-\d{2}-\d{2}$' then return json_build_object('ok', false, 'erreur', 'date_invalide'); end if;
  return json_build_object('ok', true, 'date', p_date,
    'achats', coalesce((select json_agg(json_build_object('id', a.id, 'cmd_id', a.cmd_id, 'libelle', q.libelle, 'fournisseur', f.nom,
                  'prix_prevu_ht', a.prix_prevu_ht, 'montant_paye_ht', a.montant_paye_ht, 'montant_paye_ttc', a.montant_paye_ttc,
                  'statut', a.statut, 'depense_id', a.depense_id, 'tournee_id', a.tournee_id, 'livreur', a.livreur, 'paye_at', a.paye_at,
                  'depense_montant', d.montant,
                  'a_regulariser', (a.statut = 'paye' and d.id is not null and a.montant_paye_ht is not null and round(d.montant, 2) <> round(a.montant_paye_ht, 2)),
                  'caisse_validee', coalesce(interne.l044_caisse_validee(a.id), false),
                  -- (avis Codex sur 9992d57, point 3) dépense référencée mais introuvable : à vérifier, pas de régularisation possible
                  'depense_absente', (a.depense_id is not null and d.id is null),
                  -- avis Codex sur 3eef305, point 2 : montant payé AMBIGU si la DERNIÈRE correction vient de l'ancienne fonction (044,
                  -- montant lu comme TTC, journal sans « regle ») : le vrai paiement a pu être saisi comme TTC (185 → 154,17 HT).
                  -- L'appli ne propose alors AUCUN montant : il est saisi d'après le ticket. Jamais corrigé : prix prévu HT payé.
                  'paye_ambigu', coalesce((select not coalesce(j.details ? 'regle', false) from public.drop_journal j
                                            where j.achat_id = a.id and j.action = 'auto_achat_corrige' order by j.id desc limit 1), false))
                  order by a.id)
                from public.achats_fournisseur a left join public.commande_pieces q on q.id = a.piece_id
                left join public.fournisseurs f on f.id = a.fournisseur_id left join public.commandes c on c.id = a.cmd_id
                left join public.depenses d on d.id = a.depense_id
               where coalesce(a.paye_par, '') like 'auto:%' and (c.date_livraison = p_date or a.paye_at::date = p_date::date)), '[]'::json),
    'alertes', coalesce((select json_agg(json_build_object('id', x.id, 'type', x.type, 'cle', x.cle, 'cmd_id', x.cmd_id, 'message', x.message,
                  'montant', x.montant, 'cree_at', x.cree_at) order by x.cree_at desc)
                from public.drop_alertes x where x.vue_at is null and x.type in ('a_regulariser', 'auto_manuel')), '[]'::json));
end $$;
revoke all on function public.liv_achats_auto(text) from public, anon, authenticated;
grant execute on function public.liv_achats_auto(text) to anon;   -- rôle administrateur vérifié DANS la fonction

-- Auto-contrôle : la dépense automatique et la nouvelle correction portent la règle de la 048 ; l'ancienne correction (044) existe toujours
do $$
begin
  if position('v_paye, coalesce(a.livreur' in pg_get_functiondef('interne.l044_payer(bigint, text)'::regprocedure)) = 0
     or position('set montant = v_paye, comment = v_lib' in pg_get_functiondef('public.liv_achat_auto_corriger_paye(bigint, numeric, text)'::regprocedure)) = 0
     or to_regprocedure('public.liv_achat_auto_corriger(bigint, numeric, text)') is null then
    raise exception '048 : auto-contrôle en échec';
  end if;
end $$;
