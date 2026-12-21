-- RETOUR ARRIÈRE de la 056 : remet chaque livraison GLS régularisée dans son état d'AVANT (plus ancienne sauvegarde de public.sauv_couts_gls), puis retire la fonction.
-- GARDES : une livraison n'est restaurée QUE si son état actuel est EXACTEMENT celui produit par sa dernière régularisation (journal drop_journal, action
-- « regularisation_cout_gls », details.apres : coût, pièces, bénéfice, état) ; sinon elle a changé depuis (autre correction, nouveau cycle) : elle est LAISSÉE
-- telle quelle et signalée (NOTICE). Les RETRAITS (retour, annulation, litige) inscrits après cette livraison, avant la livraison suivante de la commande,
-- qui avaient recopié les montants corrigés, sont remis aux valeurs d'avant ; les cycles de livraison suivants ne sont jamais touchés.
-- La table de sauvegarde et le journal sont CONSERVÉS : à supprimer à la main, plus tard, sur décision de l'administrateur.
begin;
do $$ declare s record; e record; j record; v_ok integer := 0; v_skip integer := 0;
begin
  for s in select distinct on (evenement_id) evenement_id, cmd_id, avant from public.sauv_couts_gls order by evenement_id, id loop
    select * into e from public.gls_benefice_evenements where id = s.evenement_id for update;
    select details into j from public.drop_journal where action = 'regularisation_cout_gls' and (details ->> 'evenement')::bigint = s.evenement_id order by id desc limit 1;
    if not found or j.details is null
       or (e.cout_ht is distinct from (j.details -> 'apres' ->> 'cout_ht')::numeric) or (e.cout_inconnu is distinct from (j.details -> 'apres' ->> 'cout_inconnu')::integer)
       or (e.benefice is distinct from (j.details -> 'apres' ->> 'benefice')::numeric) or (e.etat is distinct from j.details -> 'apres' ->> 'etat')
       or (e.couts_pieces is distinct from j.details -> 'apres' -> 'couts_pieces') then
      v_skip := v_skip + 1; raise notice '056 retour : livraison % (commande %) modifiée depuis la régularisation : NON restaurée', s.evenement_id, s.cmd_id; continue; end if;
    update public.gls_benefice_evenements x
       set vente_ttc = (s.avant ->> 'vente_ttc')::numeric, vente_ht = (s.avant ->> 'vente_ht')::numeric, colis = (s.avant ->> 'colis')::integer,
           cout_ht = (s.avant ->> 'cout_ht')::numeric, cout_inconnu = (s.avant ->> 'cout_inconnu')::integer, couts_pieces = s.avant -> 'couts_pieces',
           taux_pct = (s.avant ->> 'taux_pct')::numeric, colis_ht = (s.avant ->> 'colis_ht')::numeric, gls_ht = (s.avant ->> 'gls_ht')::numeric,
           benefice = (s.avant ->> 'benefice')::numeric, etat = s.avant ->> 'etat'
     where x.id = s.evenement_id;
    -- retraits dérivés de CETTE livraison (aucune livraison de la commande entre eux et elle), encore aux valeurs corrigées
    update public.gls_benefice_evenements r
       set vente_ttc = (s.avant ->> 'vente_ttc')::numeric, vente_ht = (s.avant ->> 'vente_ht')::numeric, colis = (s.avant ->> 'colis')::integer,
           cout_ht = (s.avant ->> 'cout_ht')::numeric, cout_inconnu = (s.avant ->> 'cout_inconnu')::integer,
           taux_pct = (s.avant ->> 'taux_pct')::numeric, colis_ht = (s.avant ->> 'colis_ht')::numeric, gls_ht = (s.avant ->> 'gls_ht')::numeric,
           benefice = (s.avant ->> 'benefice')::numeric, etat = s.avant ->> 'etat'
     where r.cmd_id = s.cmd_id and r.nature = 'retour' and r.id > s.evenement_id
       and not exists (select 1 from public.gls_benefice_evenements y where y.cmd_id = s.cmd_id and y.nature = 'livre' and y.id > s.evenement_id and y.id < r.id)
       and r.cout_ht is not distinct from (j.details -> 'apres' ->> 'cout_ht')::numeric and r.benefice is not distinct from (j.details -> 'apres' ->> 'benefice')::numeric;
    v_ok := v_ok + 1;
  end loop;
  raise notice '056 retour : % livraison(s) restaurée(s), % laissée(s) telle(s) quelle(s)', v_ok, v_skip;
end $$;
drop function if exists public.liv_regulariser_couts_gls(text, jsonb, text, boolean);
commit;
