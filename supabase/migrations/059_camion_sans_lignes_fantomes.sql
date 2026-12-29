-- 059 — « Déjà dans le camion » ne repose plus sur des lignes fantômes (29/12/2026)
-- Problème : une ligne du camion (stock_camion, « en_camion ») restait « libre » indéfiniment, même si sa commande avait été annulée,
-- livrée ou reportée depuis des semaines. L'appli répondait « déjà dans le camion » à la place d'acheter chez le fournisseur : aucun achat,
-- aucune dépense, coût de la commande faux (#2450, #2453, ensemble 120×190). Le 29/12, 46 lignes fantômes ont été fermées à la main
-- (sauvegarde sauvegarde.stock_camion_fantomes_2912).
-- Règle ajoutée (en plus de l'existante « achetée, ou chargée avant aujourd'hui ») : une ligne n'est reprise que si
--   1. elle date d'AU PLUS la veille (le dropshipping s'achète au jour le jour : il n'y a pas de stock de dropshipping) ;
--   2. sa commande d'origine n'est ni annulée ni livrée (une commande reportée ou en cours garde son article dans le camion).
-- Fonctions redéfinies À L'IDENTIQUE sauf la ligne ajoutée : interne.l041_piece_json (049, écran du livreur) et
-- interne.l044_camion_libres (044, choix automatique). Lecture seule, aucune donnée modifiée. Retour arrière : rejouer 049 puis 044.
create or replace function interne.l059_camion_valide(p_charge_at timestamptz, p_cmd text) returns boolean
language sql stable security definer set search_path = public, pg_catalog as $$
  select p_charge_at >= date_trunc('day', now()) - interval '1 day'
     and not exists (select 1 from public.commandes c where c.id = p_cmd and lower(coalesce(c.statut, '')) in ('annulé', 'annule', 'livré', 'livre')) $$;
revoke all on function interne.l059_camion_valide(timestamptz, text) from public, anon, authenticated;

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
                    and (sc.achat_id is not null or sc.charge_at::timestamptz < date_trunc('day', now()))
                    and interne.l059_camion_valide(sc.charge_at, sc.source_cmd_id)), '[]'::jsonb));
  end if;
  return j;
end $$;

revoke all on function interne.l041_piece_json(bigint) from public, anon, authenticated;

create or replace function interne.l044_camion_libres(p_produit text, p_libelle text, p_livreur text)
returns setof public.stock_camion language sql stable security definer set search_path = public, pg_catalog as $$
  select s.* from public.stock_camion s
   where s.status = 'en_camion' and coalesce(s.quantite, 1) >= 1 and s.utilise_par_piece is null
     and upper(coalesce(s.livreur, '')) = upper(coalesce(p_livreur, ''))
     and (s.produit_id = p_produit or (s.produit_id is null and btrim(coalesce(s.produit_libelle, '')) = btrim(coalesce(p_libelle, ''))
          -- (relecture sur bf1368b, d) libellé AMBIGU (plusieurs fiches au même nom) : jamais repris, signalé par l044_declarer
          and (select count(*) from public.produits x where btrim(coalesce(x.nom, '')) = btrim(coalesce(s.produit_libelle, ''))) = 1
          and exists (select 1 from public.produits x where x.id = p_produit and btrim(coalesce(x.nom, '')) = btrim(coalesce(s.produit_libelle, '')))))
     and (s.achat_id is not null or s.charge_at::timestamptz < date_trunc('day', now()))
     and interne.l059_camion_valide(s.charge_at, s.source_cmd_id)
   order by (s.achat_id is null), s.charge_at, s.id $$;
revoke all on function interne.l044_camion_libres(text, text, text) from public, anon, authenticated;
