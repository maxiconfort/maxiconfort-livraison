-- APERÇU EN LECTURE SEULE (aucune écriture) de la régularisation des coûts « inconnus » (migration 053, PR en brouillon).
-- À lancer avec l'accès administrateur à la base (select uniquement). Reproduit la règle de public.liv_regulariser_couts :
-- pièces livrées dont le coût figé est VIDE (source « inconnu »), commandes Ranou livrées depuis le 08/12/2026 (inventaire de départ).
-- 1) une ligne par pièce : coût figé actuel, coût qui serait posé (même fonction que la 041), décision.
select c.date_livraison, c.id as commande, c.prix as vente_ttc, upper(coalesce(nullif(btrim(c.transporteur), ''), 'RANOU')) as transporteur,
       q.id as piece_id, q.libelle, q.produit_id, q.provenance, pc.cout_ht as cout_fige, pc.source as source_figee,
       k.cout as cout_qui_serait_pose, k.source as source_qui_serait_posee,
       case when q.produit_id is null then 'produit_non_relie'
            when k.cout is null then 'toujours_inconnu (fiche sans prix de revient ou achat non payé)'
            when k.source not in ('revient', 'revient_camion', 'achat', 'achat_camion') then 'a_verifier_' || coalesce(k.source, 'inconnu')
            else 'regularisable' end as decision
  from public.commandes c
  join public.commande_pieces q on q.cmd_id = c.id and coalesce(q.livraison, 'livree') = 'livree'
  join public.pieces_couts pc on pc.piece_id = q.id and pc.cycle = q.cycle and pc.cout_ht is null and pc.source = 'inconnu'
  left join lateral interne.l041_cout_piece(q.id) k on q.produit_id is not null
 where c.date_livraison >= '2026-12-08' and coalesce(c.statut, '') in ('livré', 'livre') and c.id not like '#TEST%'
   and upper(coalesce(nullif(btrim(c.transporteur), ''), 'RANOU')) = 'RANOU'
 order by c.date_livraison, c.id, q.ligne_idx, q.piece_idx;

-- 2) commandes livrées (Ranou) SANS pièces découpées dont le coût est encore inconnu (rien à régulariser ici : estimé au prix de revient actuel)
select c.date_livraison, c.id as commande, c.prix as vente_ttc, (interne.l041_marge(c.id) ->> 'cout_inconnu')::int as pieces_cout_inconnu
  from public.commandes c
 where c.date_livraison >= '2026-12-08' and coalesce(c.statut, '') in ('livré', 'livre') and c.id not like '#TEST%'
   and upper(coalesce(nullif(btrim(c.transporteur), ''), 'RANOU')) = 'RANOU'
   and not exists (select 1 from public.commande_pieces q where q.cmd_id = c.id)
   and coalesce((interne.l041_marge(c.id) ->> 'cout_inconnu')::int, 0) > 0
 order by c.date_livraison, c.id;

-- 3) pour chaque commande de la requête 1 : état actuel (coût connu, pièces inconnues, vente HT) — de quoi calculer le bénéfice avant/après
select c.id as commande, (m ->> 'vente_ht')::numeric as vente_ht, (m ->> 'cout_ht')::numeric as cout_connu_ht, (m ->> 'cout_inconnu')::int as pieces_inconnues,
       (select valeur from public.parametres where cle = 'benefice_taux_charges_pct') as taux_charges_pct
  from public.commandes c, lateral interne.l041_marge(c.id) m
 where c.id in (select q.cmd_id from public.commande_pieces q join public.pieces_couts pc on pc.piece_id = q.id and pc.cycle = q.cycle and pc.cout_ht is null and pc.source = 'inconnu' where coalesce(q.livraison, 'livree') = 'livree')
   and c.date_livraison >= '2026-12-08' and coalesce(c.statut, '') in ('livré', 'livre') and c.id not like '#TEST%'
   and upper(coalesce(nullif(btrim(c.transporteur), ''), 'RANOU')) = 'RANOU'
 order by c.id;
