-- RETOUR ARRIÈRE de la 056 : remet chaque livraison GLS régularisée dans l'état d'AVANT son cycle de régularisation en cours, puis retire la fonction.
-- CYCLE : plus ancienne sauvegarde NON ANNULÉE de la livraison (public.sauv_couts_gls.annule_at is null) ; toutes les sauvegardes utilisées sont marquées annulées,
-- une réinstallation de la 056 repart donc de l'état du moment ; plusieurs compléments d'un même cycle sont annulés d'un coup.
-- TOUT OU RIEN par livraison : elle n'est restaurée (avec ses retraits) que si TOUTES ces conditions sont réunies, sinon elle est LAISSÉE telle quelle et signalée (NOTICE) :
--   * CONTINUITÉ : chaque complément du cycle part exactement de l'état laissé par le précédent (sauvegarde n = « apres » du journal n-1, ligne entière) : aucune modification extérieure
--     (régularisation de la 045, autre correction) ne s'est intercalée ;
--   * l'état ACTUEL de la livraison (LIGNE ENTIÈRE : tous les champs, jour et lignes figées compris) est celui du dernier « apres » ;
--   * CHAQUE retrait (retour, annulation, litige) inscrit après cette livraison et avant la suivante porte encore toutes les valeurs corrigées ; un seul retrait modifié
--     suffit à refuser la restauration de la livraison ET de ses retraits (jamais une livraison restaurée avec un retrait resté aux anciens montants).
-- La commande est VERROUILLÉE avant toute lecture (le suivi d'une commande est sérialisé avec les transitions GLS, comme dans la fonction d'application).
-- LIMITE : ce retour arrière NE remet PAS forcément toutes les livraisons dans leur état initial : celles modifiées depuis la régularisation sont LAISSÉES telles quelles
-- et signalées (NOTICE à l'exécution, ET entrée de journal « regularisation_cout_gls_retour_refuse »). Chaque livraison restaurée est journalisée
-- (« regularisation_cout_gls_retour », états avant / après de la livraison et de ses retraits).
-- La table de sauvegarde et le journal sont CONSERVÉS : à supprimer à la main, plus tard, sur décision de l'administrateur.
begin;
do $$ declare s record; e record; r record; k text; v_av0 jsonb; v_rt0 jsonb; v_rt1 jsonb; v_av jsonb[]; v_ap jsonb[]; v_t timestamptz; v_n integer; v_i integer; v_diff boolean;
  v_ok integer := 0; v_skip integer := 0;
  v_cles text[] := array['vente_ttc', 'vente_ht', 'colis', 'cout_ht', 'cout_inconnu', 'couts_pieces', 'taux_pct', 'colis_ht', 'gls_ht', 'benefice', 'etat'];
begin
  for s in select distinct on (evenement_id) evenement_id, cmd_id, avant from public.sauv_couts_gls where annule_at is null order by evenement_id, id loop
    perform 1 from public.commandes where id = s.cmd_id for update;
    select * into e from public.gls_benefice_evenements where id = s.evenement_id for update;
    select array_agg(x.avant order by x.id), min(x.sauv_at) into v_av, v_t from public.sauv_couts_gls x where x.evenement_id = s.evenement_id and x.annule_at is null;
    select array_agg(j.details -> 'apres' order by j.id) into v_ap from public.drop_journal j
     where j.action = 'regularisation_cout_gls' and (j.details ->> 'evenement')::bigint = s.evenement_id and j.cree_at >= v_t;
    v_n := coalesce(cardinality(v_av), 0);
    v_diff := v_n = 0 or coalesce(cardinality(v_ap), 0) <> v_n;
    if not v_diff then
      -- continuité : sauvegarde i+1 = « apres » du journal i
      -- (LIGNE ENTIÈRE : jour, lignes figées, marques secours / coût relu, etc. : tout champ modifié depuis bloque la restauration)
      for v_i in 1 .. v_n - 1 loop
        if v_av[v_i + 1] is distinct from v_ap[v_i] then v_diff := true; end if;
      end loop;
      -- état actuel (ligne entière) = dernier « apres »
      if to_jsonb(e) is distinct from v_ap[v_n] then v_diff := true; end if;
      -- chaque retrait dérivé porte encore les valeurs corrigées
      for r in select * from public.gls_benefice_evenements y where y.cmd_id = s.cmd_id and y.nature = 'retour' and y.id > s.evenement_id
                 and not exists (select 1 from public.gls_benefice_evenements z where z.cmd_id = s.cmd_id and z.nature = 'livre' and z.id > s.evenement_id and z.id < y.id) for update loop
        foreach k in array v_cles loop
          if k <> 'couts_pieces' and (to_jsonb(r) -> k) is distinct from (v_ap[v_n] -> k) then v_diff := true; end if;
        end loop;
      end loop;
    end if;
    if v_diff then
      perform interne.l041_journal('regularisation_cout_gls_retour_refuse', s.cmd_id, null, null, null, jsonb_build_object('evenement', s.evenement_id, 'etat_actuel', to_jsonb(e), 'raison', 'chaîne de compléments rompue ou état modifié depuis (livraison ou retrait)'));
      v_skip := v_skip + 1; raise notice '056 retour : livraison % (commande %) : chaîne de compléments rompue ou état modifié depuis (livraison ou retrait) : NON restaurée', s.evenement_id, s.cmd_id; continue; end if;
    v_av0 := to_jsonb(e);
    select coalesce(jsonb_agg(to_jsonb(y) order by y.id), '[]') into v_rt0 from public.gls_benefice_evenements y where y.cmd_id = s.cmd_id and y.nature = 'retour' and y.id > s.evenement_id
       and not exists (select 1 from public.gls_benefice_evenements z where z.cmd_id = s.cmd_id and z.nature = 'livre' and z.id > s.evenement_id and z.id < y.id);
    update public.gls_benefice_evenements x
       set vente_ttc = (s.avant ->> 'vente_ttc')::numeric, vente_ht = (s.avant ->> 'vente_ht')::numeric, colis = (s.avant ->> 'colis')::integer,
           cout_ht = (s.avant ->> 'cout_ht')::numeric, cout_inconnu = (s.avant ->> 'cout_inconnu')::integer,
           taux_pct = (s.avant ->> 'taux_pct')::numeric, colis_ht = (s.avant ->> 'colis_ht')::numeric, gls_ht = (s.avant ->> 'gls_ht')::numeric,
           benefice = (s.avant ->> 'benefice')::numeric, etat = s.avant ->> 'etat'
     where x.cmd_id = s.cmd_id and x.nature = 'retour' and x.id > s.evenement_id
       and not exists (select 1 from public.gls_benefice_evenements z where z.cmd_id = s.cmd_id and z.nature = 'livre' and z.id > s.evenement_id and z.id < x.id);
    update public.gls_benefice_evenements x
       set vente_ttc = (s.avant ->> 'vente_ttc')::numeric, vente_ht = (s.avant ->> 'vente_ht')::numeric, colis = (s.avant ->> 'colis')::integer,
           cout_ht = (s.avant ->> 'cout_ht')::numeric, cout_inconnu = (s.avant ->> 'cout_inconnu')::integer, couts_pieces = s.avant -> 'couts_pieces',
           taux_pct = (s.avant ->> 'taux_pct')::numeric, colis_ht = (s.avant ->> 'colis_ht')::numeric, gls_ht = (s.avant ->> 'gls_ht')::numeric,
           benefice = (s.avant ->> 'benefice')::numeric, etat = s.avant ->> 'etat'
     where x.id = s.evenement_id;
    select coalesce(jsonb_agg(to_jsonb(y) order by y.id), '[]') into v_rt1 from public.gls_benefice_evenements y where y.cmd_id = s.cmd_id and y.nature = 'retour' and y.id > s.evenement_id
       and not exists (select 1 from public.gls_benefice_evenements z where z.cmd_id = s.cmd_id and z.nature = 'livre' and z.id > s.evenement_id and z.id < y.id);
    perform interne.l041_journal('regularisation_cout_gls_retour', s.cmd_id, null, null, null, jsonb_build_object('evenement', s.evenement_id,
      'avant', v_av0, 'apres', (select to_jsonb(x) from public.gls_benefice_evenements x where x.id = s.evenement_id), 'retraits_avant', v_rt0, 'retraits_apres', v_rt1));
    update public.sauv_couts_gls set annule_at = now() where evenement_id = s.evenement_id and annule_at is null;
    v_ok := v_ok + 1;
  end loop;
  raise notice '056 retour : % livraison(s) restaurée(s), % laissée(s) telle(s) quelle(s)', v_ok, v_skip;
end $$;
drop function if exists public.liv_regulariser_couts_gls(text, jsonb, text, boolean);
commit;
