-- RETOUR ARRIÈRE de la 056 : remet chaque livraison GLS régularisée dans l'état d'AVANT son cycle de régularisation en cours, puis retire la fonction.
-- CYCLE : on utilise la plus ancienne sauvegarde NON ANNULÉE de la livraison (public.sauv_couts_gls.annule_at is null) ; chaque sauvegarde utilisée est marquée annulée,
-- de sorte qu'une réinstallation de la 056 repart de l'état du moment (jamais d'une sauvegarde d'un cycle précédent) ; plusieurs compléments successifs d'un même cycle
-- sont annulés d'un coup vers l'état d'avant le premier. Le journal retenu est la dernière régularisation POSTÉRIEURE à cette sauvegarde.
-- GARDES : une livraison n'est restaurée QUE si TOUS les champs qui seraient réécrits (vente TTC/HT, colis, coût, coûts par pièce, taux, coût du colis, frais GLS,
-- bénéfice, état) sont EXACTEMENT ceux produits par cette régularisation (details.apres) ; sinon elle a changé depuis (autre correction, régularisation GLS de la 045,
-- nouveau cycle) : elle est LAISSÉE telle quelle et signalée (NOTICE). Les RETRAITS (retour, annulation, litige) inscrits après cette livraison, avant la livraison suivante
-- de la commande, ne sont remis aux valeurs d'avant que si TOUS leurs champs recopiés sont encore ceux de details.apres ; les cycles de livraison suivants ne sont jamais touchés.
-- La table de sauvegarde et le journal sont CONSERVÉS : à supprimer à la main, plus tard, sur décision de l'administrateur.
begin;
do $$ declare s record; e record; j record; r record; k text; v_diff boolean; v_ok integer := 0; v_skip integer := 0;
  v_cles text[] := array['vente_ttc', 'vente_ht', 'colis', 'cout_ht', 'cout_inconnu', 'couts_pieces', 'taux_pct', 'colis_ht', 'gls_ht', 'benefice', 'etat'];
begin
  for s in select distinct on (evenement_id) id, evenement_id, cmd_id, avant, sauv_at from public.sauv_couts_gls where annule_at is null order by evenement_id, id loop
    select * into e from public.gls_benefice_evenements where id = s.evenement_id for update;
    select details into j from public.drop_journal where action = 'regularisation_cout_gls' and (details ->> 'evenement')::bigint = s.evenement_id and cree_at >= s.sauv_at order by id desc limit 1;
    v_diff := not found or j.details is null;
    if not v_diff then foreach k in array v_cles loop
      if (to_jsonb(e) -> k) is distinct from (j.details -> 'apres' -> k) then v_diff := true; end if;
    end loop; end if;
    if v_diff then
      v_skip := v_skip + 1; raise notice '056 retour : livraison % (commande %) modifiée depuis la régularisation : NON restaurée', s.evenement_id, s.cmd_id; continue; end if;
    -- retraits dérivés de CETTE livraison (aucune livraison de la commande entre eux et elle) : remis à l'avant seulement s'ils portent encore TOUTES les valeurs corrigées
    for r in select * from public.gls_benefice_evenements y where y.cmd_id = s.cmd_id and y.nature = 'retour' and y.id > s.evenement_id
               and not exists (select 1 from public.gls_benefice_evenements z where z.cmd_id = s.cmd_id and z.nature = 'livre' and z.id > s.evenement_id and z.id < y.id) order by y.id for update loop
      v_diff := false;
      foreach k in array v_cles loop
        if k <> 'couts_pieces' and (to_jsonb(r) -> k) is distinct from (j.details -> 'apres' -> k) then v_diff := true; end if;
      end loop;
      if v_diff then raise notice '056 retour : retrait % de la commande % modifié depuis : NON restauré', r.id, s.cmd_id; continue; end if;
      update public.gls_benefice_evenements x
         set vente_ttc = (s.avant ->> 'vente_ttc')::numeric, vente_ht = (s.avant ->> 'vente_ht')::numeric, colis = (s.avant ->> 'colis')::integer,
             cout_ht = (s.avant ->> 'cout_ht')::numeric, cout_inconnu = (s.avant ->> 'cout_inconnu')::integer,
             taux_pct = (s.avant ->> 'taux_pct')::numeric, colis_ht = (s.avant ->> 'colis_ht')::numeric, gls_ht = (s.avant ->> 'gls_ht')::numeric,
             benefice = (s.avant ->> 'benefice')::numeric, etat = s.avant ->> 'etat'
       where x.id = r.id;
    end loop;
    update public.gls_benefice_evenements x
       set vente_ttc = (s.avant ->> 'vente_ttc')::numeric, vente_ht = (s.avant ->> 'vente_ht')::numeric, colis = (s.avant ->> 'colis')::integer,
           cout_ht = (s.avant ->> 'cout_ht')::numeric, cout_inconnu = (s.avant ->> 'cout_inconnu')::integer, couts_pieces = s.avant -> 'couts_pieces',
           taux_pct = (s.avant ->> 'taux_pct')::numeric, colis_ht = (s.avant ->> 'colis_ht')::numeric, gls_ht = (s.avant ->> 'gls_ht')::numeric,
           benefice = (s.avant ->> 'benefice')::numeric, etat = s.avant ->> 'etat'
     where x.id = s.evenement_id;
    update public.sauv_couts_gls set annule_at = now() where evenement_id = s.evenement_id and annule_at is null;
    v_ok := v_ok + 1;
  end loop;
  raise notice '056 retour : % livraison(s) restaurée(s), % laissée(s) telle(s) quelle(s)', v_ok, v_skip;
end $$;
drop function if exists public.liv_regulariser_couts_gls(text, jsonb, text, boolean);
commit;
