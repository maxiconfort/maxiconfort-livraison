-- RETOUR ARRIÈRE de la 056 : remet chaque livraison GLS modifiée dans son état d'AVANT (depuis public.sauv_couts_gls, la plus ancienne
-- sauvegarde de chaque livraison), puis retire la fonction. La table de sauvegarde et le journal (drop_journal, action
-- « regularisation_cout_gls », details.avant / details.apres) sont CONSERVÉS : à supprimer à la main, plus tard, sur décision de l'administrateur.
begin;
update public.gls_benefice_evenements e
   set vente_ttc = (s.avant ->> 'vente_ttc')::numeric, vente_ht = (s.avant ->> 'vente_ht')::numeric, colis = (s.avant ->> 'colis')::integer,
       cout_ht = (s.avant ->> 'cout_ht')::numeric, cout_inconnu = (s.avant ->> 'cout_inconnu')::integer, couts_pieces = s.avant -> 'couts_pieces',
       taux_pct = (s.avant ->> 'taux_pct')::numeric, colis_ht = (s.avant ->> 'colis_ht')::numeric, gls_ht = (s.avant ->> 'gls_ht')::numeric,
       benefice = (s.avant ->> 'benefice')::numeric, etat = s.avant ->> 'etat'
  from (select distinct on (evenement_id) evenement_id, avant from public.sauv_couts_gls order by evenement_id, id) s
 where e.id = s.evenement_id;
drop function if exists public.liv_regulariser_couts_gls(text, jsonb, text, boolean);
commit;
