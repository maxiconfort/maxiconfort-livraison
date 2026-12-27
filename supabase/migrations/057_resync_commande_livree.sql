-- 057 (27/12/2026) : COMMANDE DÉJÀ LIVRÉE CORRIGÉE PAR L'ADMINISTRATEUR (lignes, prix) : tout suit, ou le bureau est prévenu clairement.
-- Problème (deux commandes réelles, 27/12) : le bureau annule la livraison, corrige les lignes, remet « livré ». Les pièces avaient déjà
-- été déclarées (provenance, achat) : la préparation (044) ne pouvait pas les redécouper, la confirmation (041) refusait
-- « decoupage_perime », une dérogation automatique laissait passer, et le stock était retiré d'après les ANCIENNES pièces.
-- Les achats, le coût figé et la copie de l'arrêt dans la tournée restaient sur l'ancienne commande, sans aucun message.
--
-- Cette migration (rien n'est modifié à l'installation) :
--   LOT 1 — PIÈCES
--     * interne.l057_structure_conforme(cmd) : les pièces correspondent-elles aux lignes (produit, composant, rang) ? Pure lecture.
--     * interne.l057_reconcilier_pieces(cmd) : pièces JAMAIS confirmées (aucune « livree » / « non_livree »), découpage périmé :
--       les pièces qui correspondent GARDENT leur provenance, leur achat et leur dépense (rattachement par produit) ; les nouvelles
--       pièces sont créées dans le cycle en cours ; une pièce en trop est détachée comme drop_reinitialiser_pieces (article déjà
--       acheté → stock du camion, achat « prévu » annulé, unité du camion libérée) avec une alerte « à régulariser ».
--     * interne.l044_preparer : si l'empreinte est périmée, des pièces déjà déclarées mais aucune confirmée : structure identique →
--       l'empreinte est seulement rafraîchie (la fiche a juste changé de prix) ; sinon réconciliation ci-dessus. Plus de dérogation
--       silencieuse pour ce cas. Tout le reste de la fonction est celle de la 044.
--   LOT 2 — LE COÛT SUIT L'ACHAT
--     * déclencheur sur achats_fournisseur : un achat payé dont le montant HT change aligne le coût figé (pieces_couts) du cycle
--       EN COURS de la pièce (sources « achat » et « achat_camion », même achat, rien d'autre ne bouge), journal avant / après.
--     * interne.l053_pieces_couts_garde : mêmes interdictions qu'avant (053, 055) + ce seul cas (marqueur l057.align, propriétaire).
--   LOT 3 — RESYNCHRONISATION PAR L'ADMINISTRATEUR
--     * public.liv_resync_commande_livree(cmd, appliquer default false) : APERÇU par défaut (rien d'écrit). Appliquer : même chemin que
--       « Annuler la livraison » puis « Livré », en une transaction (statut provisoire, recrédit du stock, retour à « livré » :
--       la préparation, la confirmation et la déduction de la 044 refont tout sur les lignes actuelles). Refusé si le point de
--       caisse d'une tournée de la commande est validé. Toute erreur annule tout (« refus_base »).
--     * public.liv_arret_synchroniser(cmd, prix, produit, appliquer default false) : met à jour le prix et le libellé de l'arrêt
--       dans les tournées dont le point de caisse n'est PAS validé. Ne touche jamais aux montants encaissés (enc, encTournee).
-- RETOUR ARRIÈRE : supabase/retours/057_resync_commande_livree_retour.sql (rend la préparation de la 044 et la garde de la 055).

do $$ begin
  if to_regprocedure('interne.l044_preparer(text)') is null or to_regprocedure('interne.l053_pieces_couts_garde()') is null
     or to_regprocedure('public.liv_corriger_cout_connu(bigint, numeric, text, boolean)') is null
     or to_regprocedure('interne.l041_journal(text, text, bigint, bigint, numeric, jsonb)') is null
     or to_regprocedure('public.recrediter_stock_livraison(text, boolean)') is null then
    raise exception '057 : la 044, la 053 et la 055 doivent être appliquées d''abord';
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- LOT 1 — pièces
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function interne.l057_structure_conforme(p_cmd text) returns boolean
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare c record; v_a jsonb; v_b jsonb;
begin
  select id, lignes, produit, qte into c from public.commandes where id = p_cmd;
  if not found then return false; end if;
  select coalesce(jsonb_agg(jsonb_build_array(q.ligne_idx, q.piece_idx, q.produit_id, q.composant_de, case when q.produit_id is null then q.libelle end) order by q.ligne_idx, q.piece_idx), '[]'::jsonb)
    into v_a from public.commande_pieces q where q.cmd_id = c.id;
  begin
    select coalesce(jsonb_agg(jsonb_build_array(d.ligne_idx, d.piece_idx, d.produit_id, d.composant_de, case when d.produit_id is null then d.libelle end) order by d.ligne_idx, d.piece_idx), '[]'::jsonb)
      into v_b from interne.l041_decomposer(c.lignes, c.produit, to_jsonb(c.qte)) d;
  exception when others then return false;   -- quantité hors bornes ou lignes illisibles : jamais « conforme »
  end;
  return v_a = v_b;
end $$;
revoke all on function interne.l057_structure_conforme(text) from public, anon, authenticated;

create or replace function interne.l057_reconcilier_pieces(p_cmd text) returns jsonb
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare c record; v_emp text; v_cycle integer; d record; v_old bigint; v_used bigint[] := '{}'::bigint[];
  v_m jsonb := '[]'::jsonb; v_n jsonb := '[]'::jsonb; p record; v_gardees integer; v_ajoutees integer; v_retirees integer := 0; v_payees integer := 0;
begin
  select id, lignes, produit, qte into c from public.commandes where id = p_cmd;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'commande_introuvable'); end if;
  if exists (select 1 from public.commande_pieces where cmd_id = c.id and livraison is not null) then
    return jsonb_build_object('ok', false, 'erreur', 'pieces_confirmees'); end if;
  v_emp := interne.l041_empreinte(c.lignes, c.produit, c.qte);
  select coalesce(max(cycle), 1) into v_cycle from public.commande_pieces where cmd_id = c.id;
  perform 1 from public.commande_pieces where cmd_id = c.id order by id for update;
  -- rattachement : même produit et même composant ; à égalité, la pièce déjà payée d'abord, puis celle qui a un achat, puis le même rang, puis la plus ancienne
  for d in select * from interne.l041_decomposer(c.lignes, c.produit, to_jsonb(c.qte)) x order by x.ligne_idx, x.piece_idx loop
    v_old := null;
    select q.id into v_old from public.commande_pieces q
     where q.cmd_id = c.id and not (q.id = any (v_used))
       and q.produit_id is not distinct from d.produit_id and q.composant_de is not distinct from d.composant_de
       and (q.produit_id is not null or q.libelle is not distinct from d.libelle)   -- (avis Codex sur 2624c6e, natif P2) hors catalogue : le libellé est l'identité
     order by exists (select 1 from public.achats_fournisseur a where a.id = q.achat_id and a.statut = 'paye') desc,   -- (avis Codex sur 124843b, point 1) une pièce déjà achetée ET payée est gardée en priorité
              (q.achat_id is not null) desc,
              (q.ligne_idx = d.ligne_idx and q.piece_idx = d.piece_idx) desc, q.ligne_idx, q.piece_idx, q.id limit 1;
    if v_old is not null then
      v_used := v_used || v_old;
      v_m := v_m || jsonb_build_array(jsonb_build_object('id', v_old, 'li', d.ligne_idx, 'pi', d.piece_idx, 'lib', d.libelle, 'comp', d.composant_de));
    else
      v_n := v_n || jsonb_build_array(jsonb_build_object('li', d.ligne_idx, 'pi', d.piece_idx, 'prod', d.produit_id, 'lib', d.libelle, 'comp', d.composant_de));
    end if;
  end loop;
  -- pièces en trop : détachées comme drop_reinitialiser_pieces (jamais supprimées : leurs achats et coûts restent traçables)
  perform interne.l041_camion_fonction(true);
  for p in select q.* from public.commande_pieces q where q.cmd_id = c.id and not (q.id = any (v_used)) order by q.id loop
    v_retirees := v_retirees + 1;
    if p.achat_id is not null and exists (select 1 from public.achats_fournisseur a where a.id = p.achat_id and a.statut = 'paye') then v_payees := v_payees + 1; end if;
    perform interne.l041_vers_camion(p.id);
    update public.achats_fournisseur set statut = 'annule' where id = p.achat_id and statut = 'prevu';
    update public.stock_camion set utilise_par_piece = null where utilise_par_piece = p.id;
    update public.commande_pieces set cmd_id = '~' || cmd_id || '~' || id where id = p.id;
  end loop;
  -- rangs : décalage provisoire (unicité cmd / ligne / pièce), puis rang final, libellé et empreinte actuels
  update public.commande_pieces set ligne_idx = ligne_idx + 1000000 where id = any (v_used);
  update public.commande_pieces q set ligne_idx = m.li, piece_idx = m.pi, libelle = m.lib, composant_de = m.comp, empreinte = v_emp
    from jsonb_to_recordset(v_m) as m(id bigint, li integer, pi integer, lib text, comp text) where q.id = m.id;
  insert into public.commande_pieces (cmd_id, ligne_idx, piece_idx, produit_id, libelle, composant_de, empreinte, cycle)
  select c.id, x.li, x.pi, x.prod, x.lib, x.comp, v_emp, v_cycle
    from jsonb_to_recordset(v_n) as x(li integer, pi integer, prod text, lib text, comp text);
  v_gardees := coalesce(array_length(v_used, 1), 0);
  v_ajoutees := jsonb_array_length(v_n);
  perform interne.l041_journal('redecoupage', c.id, null, null, null,
    jsonb_build_object('par', '057', 'cycle', v_cycle, 'gardees', v_gardees, 'ajoutees', v_ajoutees, 'retirees', v_retirees, 'retirees_payees', v_payees));
  if v_payees > 0 then
    perform interne.l041_alerte('a_regulariser', 'retiree:' || c.id || ':' || v_cycle, c.id, null, null,
      'À vérifier : ' || c.id || ' modifiée après livraison — ' || v_payees || ' pièce(s) retirée(s) avec achat payé : article remis dans le stock du camion, dépense conservée', null);
  end if;
  return jsonb_build_object('ok', true, 'gardees', v_gardees, 'ajoutees', v_ajoutees, 'retirees', v_retirees, 'retirees_payees', v_payees);
end $$;
revoke all on function interne.l057_reconcilier_pieces(text) from public, anon, authenticated;

-- la préparation de la 044, telle quelle, sauf le bloc « découpage périmé » (marqué 057)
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

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- LOT 2 — le coût figé suit l'achat corrigé
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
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
  if tg_op = 'UPDATE' and current_setting('l055.corr', true) = '1'
     and current_user = (select pg_get_userbyid(c.relowner) from pg_class c where c.oid = tg_relid)
     and old.cout_ht is not null and old.source in ('revient', 'revient_camion')
     and new.cout_ht is not null and new.source = 'achat'
     and new.piece_id = old.piece_id and new.cycle = old.cycle and new.cmd_id = old.cmd_id
     and new.lot_id is not distinct from old.lot_id and new.achat_id is not distinct from old.achat_id and new.fige_at = old.fige_at then
    return new;
  end if;
  -- 057 : un coût d'ACHAT suit le montant de SON achat corrigé (même achat, même source, même cycle ; seul le coût change)
  if tg_op = 'UPDATE' and current_setting('l057.align', true) = '1'
     and current_user = (select pg_get_userbyid(c.relowner) from pg_class c where c.oid = tg_relid)
     and old.cout_ht is not null and old.source in ('achat', 'achat_camion') and new.source = old.source
     and new.cout_ht is not null and new.cout_ht >= 0
     and new.piece_id = old.piece_id and new.cycle = old.cycle and new.cmd_id = old.cmd_id
     and new.lot_id is not distinct from old.lot_id and new.achat_id is not distinct from old.achat_id and new.fige_at = old.fige_at then
    return new;
  end if;
  raise exception '% : ajout seul (ni modification ni suppression)', tg_table_name;
end $$;
revoke all on function interne.l053_pieces_couts_garde() from public, anon, authenticated;

create or replace function interne.l057_aligner_cout() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare r record;
begin
  if new.statut is distinct from 'paye' or new.montant_paye_ht is null or new.montant_paye_ht is not distinct from old.montant_paye_ht then return null; end if;
  for r in select pc.piece_id, pc.cycle, pc.cmd_id, pc.cout_ht, pc.source
             from public.pieces_couts pc join public.commande_pieces q on q.id = pc.piece_id and q.cycle = pc.cycle
            where pc.achat_id = new.id and pc.source in ('achat', 'achat_camion') and pc.cout_ht is distinct from new.montant_paye_ht
            order by pc.piece_id for update of pc loop
    perform set_config('l057.align', '1', true);
    update public.pieces_couts set cout_ht = new.montant_paye_ht where piece_id = r.piece_id and cycle = r.cycle;
    perform set_config('l057.align', '', true);
    perform interne.l041_journal('cout_realigne', r.cmd_id, r.piece_id, new.id, new.montant_paye_ht,
      jsonb_build_object('cycle', r.cycle, 'source', r.source, 'avant', jsonb_build_object('cout_ht', r.cout_ht), 'apres', jsonb_build_object('cout_ht', new.montant_paye_ht)));
  end loop;
  return null;
end $$;
revoke all on function interne.l057_aligner_cout() from public, anon, authenticated;
drop trigger if exists achats_aligner_cout_057 on public.achats_fournisseur;
create trigger achats_aligner_cout_057 after update of montant_paye_ht on public.achats_fournisseur
  for each row execute function interne.l057_aligner_cout();

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- LOT 3 — resynchronisation par l'administrateur
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function interne.l057_arrets(p_cmd text, p_produit text default null) returns jsonb
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare c record; t record; s record; v_out jsonb := '[]'::jsonb; v_prix numeric; v_p text;
begin
  select id, prix, paie, stpaie into c from public.commandes where id = p_cmd;
  if not found then return v_out; end if;
  for t in select x.id, x.date_tournee, x.livreur, x.stops::jsonb as st from public.tournees x
            where x.stops::jsonb @> jsonb_build_array(jsonb_build_object('cmdId', p_cmd)) order by x.id loop
    for s in select e.value as a from jsonb_array_elements(case when jsonb_typeof(t.st) = 'array' then t.st else '[]'::jsonb end) e
              where e.value ->> 'cmdId' = p_cmd loop
      v_p := s.a ->> 'prix';
      v_prix := case when v_p ~ '^-?[0-9]+(\.[0-9]+)?$' then v_p::numeric end;
      v_out := v_out || jsonb_build_array(jsonb_build_object('tournee_id', t.id, 'point_caisse_valide', coalesce(interne.l038b_validee(t.id), false),
        'prix_arret', v_prix, 'prix_commande', c.prix, 'ecart_prix', v_prix is distinct from c.prix::numeric,
        'paie_arret', s.a ->> 'paie', 'paie_commande', c.paie, 'ecart_paie', coalesce(s.a ->> 'paie', '') is distinct from coalesce(c.paie, ''),
        'produit_arret', s.a ->> 'produit', 'produit_commande', nullif(left(btrim(coalesce(p_produit, '')), 200), ''),
        'ecart_produit', nullif(left(btrim(coalesce(p_produit, '')), 200), '') is not null and coalesce(s.a ->> 'produit', '') is distinct from nullif(left(btrim(coalesce(p_produit, '')), 200), '')));
    end loop;
  end loop;
  return v_out;
end $$;
revoke all on function interne.l057_arrets(text, text) from public, anon, authenticated;

create or replace function public.liv_resync_commande_livree(p_cmd text, p_appliquer boolean default false, p_produit text default null) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare c record; v_n integer; v_cycle integer; v_perime boolean; v_conf boolean; v_derog boolean; v_caisse boolean; v_etat text;
  v_rec jsonb; v_arrets jsonb; v_stat text; v_cycle2 integer; v_derog2 boolean; v_ded boolean; v_emp text;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if coalesce(btrim(p_cmd), '') = '' then return json_build_object('ok', false, 'erreur', 'commande_requise'); end if;
  perform pg_advisory_xact_lock(hashtext('l040|' || p_cmd));
  if p_appliquer then
    select id, statut, lignes, produit, qte, prix, paie, livreur, transporteur, stock_deduit into c from public.commandes where id = p_cmd for update;
  else
    select id, statut, lignes, produit, qte, prix, paie, livreur, transporteur, stock_deduit into c from public.commandes where id = p_cmd;
  end if;
  if not found then return json_build_object('ok', false, 'erreur', 'commande_introuvable'); end if;
  if coalesce(c.statut, '') not in ('livré', 'livre') then return json_build_object('ok', false, 'erreur', 'pas_livree', 'statut', c.statut); end if;
  if c.id like '#TEST%' or not interne.l041_concernee(c.transporteur, c.livreur, c.id) then
    return json_build_object('ok', false, 'erreur', 'hors_perimetre', 'detail', 'livraison hors équipe (GLS…) ou antérieure à l''activation : pas de pièces à resynchroniser'); end if;
  select count(*), coalesce(max(cycle), 1) into v_n, v_cycle from public.commande_pieces where cmd_id = c.id;
  -- (avis Codex sur b94c764, point 3) en application, les tournées de la commande sont verrouillées (même verrou consultatif que la validation du point de caisse)
  -- AVANT de lire l'état « validé » : une validation simultanée attend la fin de cette transaction, ou est vue ici
  if p_appliquer then
    perform interne.l038b_verrouiller(array(select t.id from public.tournees t where t.stops::jsonb @> jsonb_build_array(jsonb_build_object('cmdId', c.id)) order by t.id));
  end if;
  v_emp := interne.l041_empreinte(c.lignes, c.produit, c.qte);
  v_perime := exists (select 1 from public.commande_pieces where cmd_id = c.id and empreinte <> v_emp);
  v_conf := interne.l057_structure_conforme(c.id);
  v_derog := exists (select 1 from public.drop_derogations d where d.cmd_id = c.id and d.cycle = v_cycle);
  v_caisse := exists (select 1 from public.tournees t where t.stops::jsonb @> jsonb_build_array(jsonb_build_object('cmdId', c.id)) and coalesce(interne.l038b_validee(t.id), false));
  v_arrets := interne.l057_arrets(c.id, p_produit);
  v_etat := case when v_n = 0 then 'sans_pieces' when not v_conf then 'pieces_a_refaire' when v_perime then 'empreinte_a_rafraichir' else 'a_jour' end;
  if p_appliquer and v_etat = 'pieces_a_refaire' and v_caisse then
    return json_build_object('ok', false, 'erreur', 'point_caisse_valide', 'detail', 'le point de caisse d''une tournée de cette commande est validé : achats et dépenses ne peuvent plus bouger');
  end if;
  if p_appliquer and v_etat in ('pieces_a_refaire', 'empreinte_a_rafraichir') then
    begin
      if v_etat = 'empreinte_a_rafraichir' then
        update public.commande_pieces set empreinte = v_emp where cmd_id = c.id and empreinte <> v_emp;
      else
        v_stat := c.statut;
        update public.commandes set statut = 'en-attente' where id = c.id;
        v_rec := public.recrediter_stock_livraison(c.id)::jsonb;
        if not coalesce((v_rec ->> 'ok')::boolean, false) then raise exception 'RECREDIT_REFUSE:%', coalesce(v_rec ->> 'erreur', '?'); end if;
        update public.commandes set statut = v_stat where id = c.id;
        if not exists (select 1 from public.commandes where id = c.id and coalesce(statut, '') in ('livré', 'livre')) then
          raise exception 'RELIVRAISON_REFUSEE'; end if;
      end if;
      perform interne.l041_journal('resync_commande_livree', c.id, null, null, null,
        jsonb_build_object('etat_avant', v_etat, 'cycle_avant', v_cycle, 'recredit', v_rec));
    exception when others then
      return json_build_object('ok', false, 'erreur', case when sqlerrm like 'RECREDIT_REFUSE:%' then 'recredit_refuse' when sqlerrm like 'RELIVRAISON_REFUSEE%' then 'relivraison_refusee' else 'refus_base' end,
                               'detail', left(sqlerrm, 300), 'rien_modifie', true);
    end;
    select coalesce(max(cycle), 1) into v_cycle2 from public.commande_pieces where cmd_id = c.id;
    v_derog2 := exists (select 1 from public.drop_derogations d where d.cmd_id = c.id and d.cycle = v_cycle2);
    select stock_deduit into v_ded from public.commandes where id = c.id;
    return json_build_object('ok', true, 'mode', 'applique', 'cmd_id', c.id, 'etat_avant', v_etat, 'cycle_avant', v_cycle, 'cycle_apres', v_cycle2,
      'derogation_apres', v_derog2, 'stock_deduit_apres', v_ded, 'structure_conforme_apres', interne.l057_structure_conforme(c.id),
      'arrets', interne.l057_arrets(c.id, p_produit));
  end if;
  return json_build_object('ok', true, 'mode', case when p_appliquer then 'applique' else 'apercu' end, 'cmd_id', c.id, 'etat', v_etat, 'pieces', v_n, 'cycle', v_cycle,
    'empreinte_perimee', v_perime, 'structure_conforme', v_conf, 'derogation', v_derog, 'point_caisse_valide', v_caisse,
    'stock_deduit', c.stock_deduit, 'arrets', v_arrets);
end $$;
revoke all on function public.liv_resync_commande_livree(text, boolean, text) from public, anon, authenticated;
grant execute on function public.liv_resync_commande_livree(text, boolean, text) to anon;   -- rôle administrateur vérifié DANS la fonction

create or replace function public.liv_arret_synchroniser(p_cmd text, p_prix numeric, p_produit text, p_appliquer boolean default false) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare c record; t record; v_nouv jsonb; v_res jsonb := '[]'::jsonb; v_lib text := nullif(left(btrim(coalesce(p_produit, '')), 200), ''); v_att text;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  select id, statut, prix, lignes, produit into c from public.commandes where id = p_cmd for update;
  if not found then return json_build_object('ok', false, 'erreur', 'commande_introuvable'); end if;
  if coalesce(c.statut, '') not in ('livré', 'livre') then return json_build_object('ok', false, 'erreur', 'pas_livree'); end if;
  if p_prix is null or p_prix is distinct from c.prix::numeric then return json_build_object('ok', false, 'erreur', 'prix_different', 'prix_commande', c.prix); end if;
  -- (avis Codex sur f005dc3, point 2) le libellé fourni doit être celui des lignes ACTUELLES (même règle que l'appli : 1re ligne + « (+N autre(s)) », sinon le produit de la commande)
  if v_lib is not null then
    if jsonb_typeof(c.lignes) = 'array' and jsonb_array_length(c.lignes) > 0 then
      v_att := coalesce(nullif(c.lignes -> 0 ->> 'produit', ''), c.lignes -> 0 ->> 'nom', '')
        || case when jsonb_array_length(c.lignes) > 1 then ' (+' || (jsonb_array_length(c.lignes) - 1) || ' autre' || case when jsonb_array_length(c.lignes) > 2 then 's' else '' end || ')' else '' end;
    else v_att := coalesce(c.produit, ''); end if;
    if v_lib is distinct from nullif(left(btrim(v_att), 200), '') then
      return json_build_object('ok', false, 'erreur', 'libelle_different', 'libelle_commande', left(btrim(v_att), 200));
    end if;
  end if;
  perform interne.l038b_verrouiller(array(select x.id from public.tournees x where x.stops::jsonb @> jsonb_build_array(jsonb_build_object('cmdId', p_cmd)) order by x.id));   -- même verrou que la validation du point de caisse (avis Codex sur b94c764, point 3)
  -- (avis Codex sur a6f8cc0, P1) chaque tournée est VERROUILLÉE avant la lecture de ses arrêts : une écriture simultanée (encaissement du livreur) attend, puis est relue
  for t in select x.id, x.stops::jsonb as st from public.tournees x
            where x.stops::jsonb @> jsonb_build_array(jsonb_build_object('cmdId', p_cmd)) order by x.id for update loop
    if coalesce(interne.l038b_validee(t.id), false) then
      v_res := v_res || jsonb_build_array(jsonb_build_object('tournee_id', t.id, 'statut', 'point_caisse_valide'));
      continue;
    end if;
    select jsonb_agg(case when e.value ->> 'cmdId' = p_cmd
                          then e.value || jsonb_build_object('prix', p_prix) || case when v_lib is null then '{}'::jsonb else jsonb_build_object('produit', v_lib) end
                          else e.value end order by e.n) into v_nouv
      from jsonb_array_elements(t.st) with ordinality as e(value, n);
    if v_nouv is not distinct from t.st then
      v_res := v_res || jsonb_build_array(jsonb_build_object('tournee_id', t.id, 'statut', 'deja_a_jour'));
    elsif p_appliquer then
      update public.tournees set stops = v_nouv where id = t.id;
      perform interne.l041_journal('arret_synchronise', p_cmd, null, null, p_prix, jsonb_build_object('tournee_id', t.id, 'prix', p_prix, 'produit', v_lib));
      v_res := v_res || jsonb_build_array(jsonb_build_object('tournee_id', t.id, 'statut', 'mis_a_jour'));
    else
      v_res := v_res || jsonb_build_array(jsonb_build_object('tournee_id', t.id, 'statut', 'a_mettre_a_jour'));
    end if;
  end loop;
  return json_build_object('ok', true, 'mode', case when p_appliquer then 'applique' else 'apercu' end, 'cmd_id', p_cmd, 'tournees', v_res);
end $$;
revoke all on function public.liv_arret_synchroniser(text, numeric, text, boolean) from public, anon, authenticated;
grant execute on function public.liv_arret_synchroniser(text, numeric, text, boolean) to anon;   -- rôle administrateur vérifié DANS la fonction

do $$ begin
  if to_regprocedure('public.liv_resync_commande_livree(text, boolean, text)') is null or to_regprocedure('public.liv_arret_synchroniser(text, numeric, text, boolean)') is null then
    raise exception '057 : fonctions absentes après installation';
  end if;
end $$;
