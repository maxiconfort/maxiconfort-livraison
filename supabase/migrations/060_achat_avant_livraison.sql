-- 060 — Article acheté AVANT la livraison, même sans commande (30/12/2026)
-- Problème : le livreur achète un article la veille ; la commande est créée ou livrée le lendemain. L'achat n'existait que rattaché à une
-- commande (piece_id et cmd_id obligatoires) : la dépense était saisie à la main, puis le « Livré » en créait une seconde.
-- Solution : liv_achat_avance crée EN UNE TRANSACTION, par article : l'achat payé, la dépense de la tournée du jour d'achat
-- (« auto-<achat> », protégée par la garde de la 044) et UNE unité dans le camion du livreur, rattachée à l'achat. Au « Livré », la
-- logique existante (044 : « déjà dans le camion » en premier) reprend cette unité : ni second achat ni seconde dépense, coût = prix payé.
-- Une unité achetée en avance reste reprise tant qu'elle est dans le camion (la limite « au plus la veille » de la 059 ne s'applique pas à
-- un achat en avance : livraison reportée) ; l'alerte « dans le camion depuis plus de N jours » (drop_controler) la signale au bureau.
-- Refus : point de caisse de la tournée validé, produit composé (acheter les composants), fournisseur ou montant invalide.
-- Annulation (unité non utilisée seulement) : administrateur, ou le livreur le jour même de la saisie. Correction du montant : administrateur.
-- Les achats existants ne changent pas. Fonctions redéfinies À L'IDENTIQUE sauf « or interne.l060_avance(…) » : interne.l041_piece_json,
-- interne.l044_camion_libres ; et, pour qu'un achat encore PRÉVU ne soit pas payé en plus de l'achat en avance : interne.l044_preparer
-- (058), public.liv_liste_matin (044). Retour arrière : rejouer la 058 et la 059, la seule fonction liv_liste_matin de la 044, puis
-- retirer les cinq fonctions liv_achat_avance* et interne.l060_unite.
-- À appliquer APRÈS la 059, en une transaction.

alter table public.achats_fournisseur alter column piece_id drop not null;
alter table public.achats_fournisseur alter column cmd_id drop not null;
alter table public.achats_fournisseur add column if not exists avance_cle text;
alter table public.achats_fournisseur add column if not exists avance_rang integer;
alter table public.achats_fournisseur add column if not exists produit_id text;
alter table public.achats_fournisseur add column if not exists libelle text;
alter table public.achats_fournisseur drop constraint if exists achats_piece_ou_avance_060;
alter table public.achats_fournisseur add constraint achats_piece_ou_avance_060 check (
  (avance_cle is null and piece_id is not null and cmd_id is not null)
  or (avance_cle is not null and avance_rang is not null and produit_id is not null and piece_id is null and cmd_id is null));
create unique index if not exists achats_avance_unique_060 on public.achats_fournisseur (avance_cle, avance_rang) where avance_cle is not null;

create or replace function interne.l060_avance(p_achat bigint) returns boolean
language sql stable security definer set search_path = public, pg_catalog as $$
  select exists (select 1 from public.achats_fournisseur a where a.id = p_achat and a.avance_cle is not null and a.statut = 'paye') $$;
revoke all on function interne.l060_avance(bigint) from public, anon, authenticated;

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
                    and (interne.l059_camion_valide(sc.charge_at, sc.source_cmd_id) or interne.l060_avance(sc.achat_id))), '[]'::jsonb));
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
     and (interne.l059_camion_valide(s.charge_at, s.source_cmd_id) or interne.l060_avance(s.achat_id))
   order by (s.achat_id is null), s.charge_at, s.id $$;
revoke all on function interne.l044_camion_libres(text, text, text) from public, anon, authenticated;

-- PREMIÈRE unité libre du camion, dans l'ordre où le « Livré » les prend ; p_pris : unités déjà attribuées par la liste du matin
-- ({identifiant : nombre}) ; p_avance : seulement une unité achetée en avance. UNE règle pour le « Livré » et la liste du matin.
create or replace function interne.l060_unite(p_produit text, p_libelle text, p_livreur text, p_pris jsonb, p_avance boolean) returns uuid
language sql stable security definer set search_path = public, interne, pg_catalog as $$
  select l.id from interne.l044_camion_libres(p_produit, p_libelle, p_livreur) with ordinality as l
   where coalesce(l.quantite, 1) - coalesce((p_pris ->> l.id::text)::integer, 0) >= 1 and (not p_avance or interne.l060_avance(l.achat_id))
   order by l.ordinality limit 1 $$;
revoke all on function interne.l060_unite(text, text, text, jsonb, boolean) from public, anon, authenticated;

-- « Livré » : pièce déjà déclarée « fournisseur » avec un achat encore PRÉVU (058, à l'identique sauf ce cas)
create or replace function interne.l044_preparer(p_cmd text) returns jsonb
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare c record; v_emp text; v_hb jsonb; p record; v_res jsonb := '[]'::jsonb; v_r jsonb; v_liste jsonb; v_choix text; v_u uuid; v_av bigint;
begin
  select id, lignes, produit, qte, livreur into c from public.commandes where id = p_cmd for update;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'commande_introuvable'); end if;
  v_emp := interne.l041_empreinte(c.lignes, c.produit, c.qte);
  -- découpage périmé et rien de déclaré : refait d'après les lignes actuelles (même règle que drop_pieces)
  if exists (select 1 from public.commande_pieces where cmd_id = c.id and empreinte <> v_emp)
     and interne.l042_pieces_jamais_declarees(c.id)
     and not exists (select 1 from public.pieces_couts k where k.cmd_id = c.id) then   -- 058 : un coût déjà figé (même « inconnu ») interdit de supprimer la pièce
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
      -- 060 : article DÉJÀ ACHETÉ EN AVANCE dans le camion de ce livreur : il passe avant l'achat prévu, qui est annulé (jamais payé en plus)
      -- L'unité achetée en avance est choisie explicitement, puis attribuée à la pièce ; l'achat prévu n'est annulé qu'ENSUITE. Unité prise
      -- entre-temps : une autre (trois essais) ; aucune : rien n'est annulé, l'achat prévu est payé comme avant.
      v_av := null;
      for v_essai in 1..3 loop
        v_u := interne.l060_unite(p.produit_id, p.libelle, c.livreur, '{}'::jsonb, true);
        exit when v_u is null;
        perform interne.l041_camion_fonction(true);
        update public.stock_camion set utilise_par_piece = p.id, reservee_une_fois = true
         where id = v_u and status = 'en_camion' and utilise_par_piece is null returning achat_id into v_av;
        exit when v_av is not null;
      end loop;
      if v_av is not null then
        update public.commande_pieces set provenance = 'camion', origine = 'fournisseur', fournisseur_id = null, achat_id = null,
               stock_camion_id = v_u, stock_camion_demande = v_u,
               declare_par = 'auto:' || interne.l041_acteur(), declare_at = now() where id = p.id;
        update public.achats_fournisseur set statut = 'annule' where id = p.achat_id and statut = 'prevu';
        v_choix := 'camion';
        perform interne.l041_journal('achat_prevu_remplace_avance', c.id, p.id, p.achat_id, null,
          jsonb_build_object('choix', v_choix, 'achat_avance', v_av, 'stock_camion_id', v_u));
      else
        perform interne.l044_payer(p.achat_id, p.libelle);   -- achat prévu par l'ancienne appli : payé automatiquement
        v_choix := 'fournisseur_paye';
      end if;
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

-- liste du matin : même cas (044, à l'identique sauf ce cas) — ne pas envoyer le livreur acheter ce qu'il a déjà
create or replace function public.liv_liste_matin(p_tournee_id text) returns json
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare t record; s record; c record; p record; ch record; a record; v_cmds text[]; v_src text; v_fid bigint; v_fnom text; v_fadr text;
  v_lignes jsonb := '[]'::jsonb; v_role text := public.session_role(); v_emp text; v_k text;
  v_pris jsonb := '{}'::jsonb; v_u uuid;   -- 060 : les mêmes, unité par unité (ordinaire ou achetée en avance)
  v_cam jsonb := '{}'::jsonb;        -- unités du camion attribuées par la liste (pas encore réservées en base), par produit
  v_dep jsonb := '{}'::jsonb;        -- unités du dépôt attribuées aux ARRÊTS PRÉCÉDENTS (calculées ou déjà déclarées)
  v_depc jsonb;                      -- unités du dépôt calculées pour la commande en cours (non déclarées)
  v_depd jsonb;                      -- (gardée pour compatibilité de lecture ; plus ajoutée à v_dep)
  v_decl jsonb := '{}'::jsonb;       -- (relecture sur a9535a9, point 2) pièces DÉCLARÉES « Dépôt » non livrées de TOUTE la tournée, par produit
begin
  if v_role is null or v_role not in ('admin', 'collab', 'livreur') then return json_build_object('ok', false, 'erreur', 'session_requise'); end if;
  select id, livreur, date_tournee, stops into t from public.tournees where id = p_tournee_id;
  if not found or (v_role = 'livreur' and upper(coalesce(t.livreur, '')) is distinct from public.session_livreur()) then
    return json_build_object('ok', false, 'erreur', 'tournee_introuvable'); end if;
  -- commandes de la tournée : leurs lignes chargées aujourd'hui sont leurs propres articles du dépôt (l044_dispo)
  -- (relecture sur 1f67490, point 3) seulement les arrêts RÉELLEMENT à livrer : l'article chargé aujourd'hui pour un arrêt
  -- reporté, absent ou annulé reste dans le camion et ne sert pas une autre commande depuis le dépôt
  select coalesce(array_agg(x.value ->> 'cmdId'), '{}') into v_cmds
    from jsonb_array_elements(case when jsonb_typeof(t.stops::jsonb) = 'array' then t.stops::jsonb else '[]'::jsonb end) x
   where coalesce(x.value ->> 'statut', '') not in ('reporté', 'reporte', 'absent', 'annulé', 'annule', 'livré', 'livre');
  select coalesce(jsonb_object_agg(z.produit_id, z.n), '{}'::jsonb) into v_decl
    from (select q.produit_id, count(*) as n from public.commande_pieces q
           where q.cmd_id = any (v_cmds) and q.livraison is null and q.provenance in ('depot', 'tampon') and q.produit_id is not null
           group by q.produit_id) z;
  -- (relecture sur df3004e, d) arrêts reportés / absents / annulés ignorés ; mêmes commandes que le déclencheur (concernées)
  for s in select x.value ->> 'cmdId' as cmd_id, x.value ->> 'statut' as statut, x.o
             from jsonb_array_elements(case when jsonb_typeof(t.stops::jsonb) = 'array' then t.stops::jsonb else '[]'::jsonb end)
             with ordinality as x(value, o) where coalesce(x.value ->> 'cmdId', '') <> '' order by x.o loop
    if coalesce(s.statut, '') in ('reporté', 'reporte', 'absent', 'annulé', 'annule', 'livré', 'livre') then continue; end if;
    select id, client, lignes, produit, qte, statut, transporteur, livreur into c from public.commandes where id = s.cmd_id;
    if not found or coalesce(c.statut, '') in ('livré', 'livre', 'annulé', 'annule') then continue; end if;
    if not interne.l041_concernee(c.transporteur, c.livreur, c.id) then continue; end if;
    v_depc := '{}'::jsonb; v_depd := '{}'::jsonb;
    v_emp := interne.l041_empreinte(c.lignes, c.produit, c.qte);
    -- (relecture sur 3d08ddf, P2) pièces DÉJÀ découpées d'après les lignes actuelles : leurs déclarations, achats et unités
    -- réservées font foi (comme la préparation) ; sinon, découpage théorique des lignes
    if exists (select 1 from public.commande_pieces q where q.cmd_id = c.id) and not exists (select 1 from public.commande_pieces q where q.cmd_id = c.id and q.empreinte <> v_emp) then
      for p in select q.id, q.produit_id, q.libelle, q.provenance, q.achat_id, q.livraison from public.commande_pieces q
                where q.cmd_id = c.id and q.livraison is null order by q.id loop
        v_fid := null; v_fnom := null; v_fadr := null; v_src := null; v_u := null;
        select x.id, x.statut, x.fournisseur_id, f.nom, f.adresse into a
          from public.achats_fournisseur x left join public.fournisseurs f on f.id = x.fournisseur_id where x.id = p.achat_id;
        if p.provenance = 'camion' or (p.provenance = 'fournisseur' and a.id is not null and a.statut = 'paye') then
          v_src := 'camion';                                         -- unité réservée, ou article déjà acheté et payé
        elsif p.provenance = 'fournisseur' and a.id is not null and a.statut = 'prevu' then
          v_u := interne.l060_unite(p.produit_id, p.libelle, c.livreur, v_pris, true);   -- 060 : déjà acheté en avance (même règle que la préparation)
          if v_u is not null then
            v_src := 'camion'; v_cam := v_cam || jsonb_build_object(p.produit_id, coalesce((v_cam ->> p.produit_id)::integer, 0) + 1);
            v_pris := v_pris || jsonb_build_object(v_u, coalesce((v_pris ->> v_u::text)::integer, 0) + 1);
          else
            v_src := 'acheter'; v_fid := a.fournisseur_id; v_fnom := a.nom; v_fadr := a.adresse;   -- payé au « livré » (préparation)
          end if;
        elsif p.provenance in ('depot', 'tampon') then
          v_src := 'depot';
          if p.produit_id is not null then v_depd := v_depd || jsonb_build_object(p.produit_id, coalesce((v_depd ->> p.produit_id)::integer, 0) + 1); end if;
        end if;
        if v_src is null then                                        -- non déclarée : même choix que la préparation
          select * into ch from interne.l044_choix(p.produit_id, p.libelle, c.id, c.livreur,
            coalesce((v_cam ->> coalesce(p.produit_id, ''))::integer, 0),
            coalesce((v_dep ->> coalesce(p.produit_id, ''))::integer, 0) + coalesce((v_depc ->> coalesce(p.produit_id, ''))::integer, 0)
            + coalesce((v_decl ->> coalesce(p.produit_id, ''))::integer, 0)
            - (select count(*) from public.commande_pieces q2 where q2.cmd_id = c.id and q2.produit_id = p.produit_id
                 and q2.livraison is null and q2.provenance in ('depot', 'tampon'))::integer, v_cmds);   -- celles de c : déjà dans l044_dispo
          v_src := ch.source; v_fid := ch.fournisseur_id; v_fnom := ch.nom; v_fadr := ch.adresse;
          if v_src = 'camion' then
            v_cam := v_cam || jsonb_build_object(p.produit_id, coalesce((v_cam ->> p.produit_id)::integer, 0) + 1);
            v_u := interne.l060_unite(p.produit_id, p.libelle, c.livreur, v_pris, false);   -- 060 : celle que le « Livré » prendra
            if v_u is not null then v_pris := v_pris || jsonb_build_object(v_u, coalesce((v_pris ->> v_u::text)::integer, 0) + 1); end if;
          end if;
          if v_src = 'depot' then v_depc := v_depc || jsonb_build_object(p.produit_id, coalesce((v_depc ->> p.produit_id)::integer, 0) + 1); end if;
        end if;
        v_lignes := v_lignes || jsonb_build_array(jsonb_build_object('cmd_id', c.id, 'client', c.client, 'produit_id', p.produit_id,
          'libelle', p.libelle, 'source', v_src, 'fournisseur_id', v_fid, 'fournisseur', v_fnom, 'adresse', v_fadr));
      end loop;
    else
      if interne.l041_hors_borne(c.lignes, c.produit, to_jsonb(c.qte)) is not null then
        v_lignes := v_lignes || jsonb_build_array(jsonb_build_object('cmd_id', c.id, 'client', c.client, 'libelle', 'commande trop grande', 'source', 'a_regulariser'));
        continue;
      end if;
      for p in select d.produit_id, d.libelle from interne.l041_decomposer(c.lignes, c.produit, to_jsonb(c.qte)) d loop
        select * into ch from interne.l044_choix(p.produit_id, p.libelle, c.id, c.livreur,
          coalesce((v_cam ->> coalesce(p.produit_id, ''))::integer, 0),
          coalesce((v_dep ->> coalesce(p.produit_id, ''))::integer, 0) + coalesce((v_depc ->> coalesce(p.produit_id, ''))::integer, 0)
            + coalesce((v_decl ->> coalesce(p.produit_id, ''))::integer, 0)
            - (select count(*) from public.commande_pieces q2 where q2.cmd_id = c.id and q2.produit_id = p.produit_id
                 and q2.livraison is null and q2.provenance in ('depot', 'tampon'))::integer, v_cmds);   -- celles de c : déjà dans l044_dispo
        if ch.source = 'camion' then
          v_cam := v_cam || jsonb_build_object(p.produit_id, coalesce((v_cam ->> p.produit_id)::integer, 0) + 1);
          v_u := interne.l060_unite(p.produit_id, p.libelle, c.livreur, v_pris, false);   -- 060
          if v_u is not null then v_pris := v_pris || jsonb_build_object(v_u, coalesce((v_pris ->> v_u::text)::integer, 0) + 1); end if;
        end if;
        if ch.source = 'depot' then v_depc := v_depc || jsonb_build_object(p.produit_id, coalesce((v_depc ->> p.produit_id)::integer, 0) + 1); end if;
        v_lignes := v_lignes || jsonb_build_array(jsonb_build_object('cmd_id', c.id, 'client', c.client, 'produit_id', p.produit_id,
          'libelle', p.libelle, 'source', ch.source, 'fournisseur_id', ch.fournisseur_id, 'fournisseur', ch.nom, 'adresse', ch.adresse));
      end loop;
    end if;
    -- unités du dépôt de cette commande (calculées et déclarées) : retirées pour les arrêts suivants
    for v_k in select k from jsonb_object_keys(v_depc || v_depd) k loop
      v_dep := v_dep || jsonb_build_object(v_k, coalesce((v_dep ->> v_k)::integer, 0) + coalesce((v_depc ->> v_k)::integer, 0));   -- déclarées : déjà dans v_decl
    end loop;
  end loop;
  return json_build_object('ok', true, 'tournee_id', t.id, 'livreur', t.livreur, 'date', t.date_tournee,
    'camion', coalesce((select json_agg(json_build_object('libelle', g.libelle, 'qte', g.n, 'commandes', g.cmds) order by g.libelle)
                from (select x ->> 'libelle' as libelle, count(*) as n, jsonb_agg(distinct x ->> 'cmd_id') as cmds
                        from jsonb_array_elements(v_lignes) x where x ->> 'source' = 'camion' group by 1) g), '[]'::json),
    'depot',coalesce((select json_agg(json_build_object('libelle', g.libelle, 'qte', g.n, 'commandes', g.cmds) order by g.libelle)
                from (select x ->> 'libelle' as libelle, count(*) as n, jsonb_agg(distinct x ->> 'cmd_id') as cmds
                        from jsonb_array_elements(v_lignes) x where x ->> 'source' = 'depot' group by 1) g), '[]'::json),
    'acheter', coalesce((select json_agg(json_build_object('fournisseur', g.f, 'adresse', g.a,
                  'articles', (select jsonb_agg(jsonb_build_object('libelle', y.l, 'qte', y.n, 'commandes', y.cmds) order by y.l)
                                 from (select z ->> 'libelle' as l, count(*) as n, jsonb_agg(distinct z ->> 'cmd_id') as cmds
                                         from jsonb_array_elements(v_lignes) z
                                        where z ->> 'source' = 'acheter' and z ->> 'fournisseur' = g.f group by 1) y)) order by g.f)
                from (select x ->> 'fournisseur' as f, min(x ->> 'adresse') as a
                        from jsonb_array_elements(v_lignes) x where x ->> 'source' = 'acheter' group by 1) g), '[]'::json),
    -- (relecture sur bf1368b, b) l'attribution suit l'ORDRE DES ARRÊTS ; la base attribue au « livré » réel. Un article demandé plus
    -- de fois qu'il n'en reste (camion + dépôt) est signalé « partagé » : si l'ordre change, l'unité va à un autre client et le
    -- manque est à acheter (rien n'est réservé en base)
    -- (10e retour, point 1) lignes du camion de ce livreur sans produit au libellé AMBIGU (plusieurs fiches) : à rattacher, jamais
    -- reprises ni décomptées
    'camion_ambigus', coalesce((select json_agg(json_build_object('libelle', ska.produit_libelle, 'qte', coalesce(ska.quantite, 1)) order by ska.produit_libelle)
                from public.stock_camion ska
               where ska.status = 'en_camion' and ska.produit_id is null and ska.utilise_par_piece is null
                 and upper(coalesce(ska.livreur, '')) = upper(coalesce(t.livreur, ''))
                 and (select count(*) from public.produits x where btrim(coalesce(x.nom, '')) = btrim(coalesce(ska.produit_libelle, ''))) > 1), '[]'::json),
    'partages', coalesce((select json_agg(json_build_object('libelle', g.libelle, 'demande', g.dem, 'disponible', g.dispo, 'manque', g.dem - g.dispo,
                    'commandes', g.cmds) order by g.libelle)
                from (select x ->> 'produit_id' as pid, min(x ->> 'libelle') as libelle, count(*) as dem,
                             count(*) filter (where x ->> 'source' in ('camion', 'depot')) as dispo, jsonb_agg(distinct x ->> 'cmd_id') as cmds
                        from jsonb_array_elements(v_lignes) x where coalesce(x ->> 'produit_id', '') <> '' group by 1) g
               where g.dispo >= 1 and g.dem > g.dispo), '[]'::json),
    'a_regulariser', coalesce((select json_agg(json_build_object('libelle', x ->> 'libelle', 'cmd_id', x ->> 'cmd_id'))
                from jsonb_array_elements(v_lignes) x where x ->> 'source' = 'a_regulariser'), '[]'::json),
    'lignes', v_lignes::json);
end $$;
revoke all on function public.liv_liste_matin(text) from public, anon, authenticated;
grant execute on function public.liv_liste_matin(text) to anon;

-- date du jour à Paris (la base est en UTC : entre minuit et 2 h, current_date est encore la veille)
create or replace function interne.l060_jour() returns date
language sql stable set search_path = pg_catalog as $$ select (now() at time zone 'Europe/Paris')::date $$;
revoke all on function interne.l060_jour() from public, anon, authenticated;

create or replace function public.liv_achat_avance(p_cle text, p_produit text, p_fournisseur bigint, p_montant numeric, p_quantite integer default 1,
  p_mode text default 'especes', p_date text default null, p_livreur text default null, p_tournee text default null) returns json
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare v_role text := public.session_role(); v_liv text; v_jour date := interne.l060_jour(); v_date date; v_tour text; t record; pr record; f record; x record;
  v_paye numeric := round(p_montant, 2); v_tva numeric := interne.l041_tva(); v_ttc numeric; v_prevu numeric; v_at timestamptz; v_achat bigint; v_unite uuid;
  v_res jsonb := '[]'::jsonb; v_err text;
begin
  if v_role is null or v_role not in ('admin', 'livreur') then return json_build_object('ok', false, 'erreur', 'session_requise'); end if;
  v_liv := nullif(btrim(coalesce(case when v_role = 'livreur' then public.session_livreur() else p_livreur end, '')), '');
  if v_liv is null then return json_build_object('ok', false, 'erreur', 'livreur_requis'); end if;
  -- écriture du nom telle que dans les tournées ou les commandes ; livreur inconnu : refus (l'article serait dans un camion inexistant)
  v_liv := coalesce((select t1.livreur from public.tournees t1 where upper(t1.livreur) = upper(v_liv) order by t1.date_tournee desc nulls last, t1.id limit 1),
                    (select c1.livreur from public.commandes c1 where upper(c1.livreur) = upper(v_liv) limit 1));
  if v_liv is null then return json_build_object('ok', false, 'erreur', 'livreur_inconnu'); end if;
  if coalesce(p_cle, '') !~ '^[A-Za-z0-9_-]{8,80}$' then return json_build_object('ok', false, 'erreur', 'cle_invalide'); end if;
  if v_paye is null or not (v_paye > 0 and v_paye <= 5000) then return json_build_object('ok', false, 'erreur', 'montant_invalide'); end if;
  if p_quantite is null or p_quantite < 1 or p_quantite > 10 then return json_build_object('ok', false, 'erreur', 'quantite_invalide'); end if;
  if coalesce(p_mode, '') not in ('especes', 'cb') then return json_build_object('ok', false, 'erreur', 'mode_invalide'); end if;

  -- rejeu (réponse perdue, double appui) : la même clé ne crée jamais un second achat
  perform pg_advisory_xact_lock(hashtextextended('liv_achat_avance:' || p_cle, 0));
  select count(*)::integer as n, min(a.produit_id) as produit, min(a.fournisseur_id) as fournisseur, min(upper(a.livreur)) as livreur,
         min(a.tournee_id) as tournee, bool_or(a.statut = 'paye') as actif, sum(a.montant_paye_ht) as total,
         jsonb_agg(jsonb_build_object('achat', a.id, 'depense_id', a.depense_id) order by a.avance_rang) as achats
    into x from public.achats_fournisseur a where a.avance_cle = p_cle;
  if x.n > 0 then
    if x.n <> p_quantite or x.produit is distinct from p_produit or x.fournisseur is distinct from p_fournisseur or x.livreur <> upper(v_liv) then
      return json_build_object('ok', false, 'erreur', 'cle_deja_utilisee'); end if;
    return json_build_object('ok', true, 'deja', true, 'annule', not x.actif, 'achats', x.achats, 'tournee_id', x.tournee, 'total', x.total);
  end if;

  if exists (select 1 from public.drop_journal j where j.action = 'achat_avance_abandonne' and j.details->>'cle' = p_cle) then
    return json_build_object('ok', false, 'erreur', 'demande_abandonnee'); end if;   -- envoi abandonné arrivé en retard : jamais enregistré

  if p_date is not null and p_date !~ '^\d{4}-\d{2}-\d{2}$' then return json_build_object('ok', false, 'erreur', 'date_invalide'); end if;
  begin v_date := coalesce(p_date::date, v_jour); exception when others then return json_build_object('ok', false, 'erreur', 'date_invalide'); end;
  if v_date > v_jour or v_date < v_jour - (case when v_role = 'admin' then 31 else 1 end) then return json_build_object('ok', false, 'erreur', 'date_invalide'); end if;

  select p.id, p.nom, p.composants into pr from public.produits p where p.id = p_produit and coalesce(p.actif, true);
  if not found then return json_build_object('ok', false, 'erreur', 'produit_introuvable'); end if;
  if jsonb_typeof(pr.composants) = 'array' and jsonb_array_length(pr.composants) > 0 then return json_build_object('ok', false, 'erreur', 'produit_compose'); end if;
  select fo.id, fo.nom into f from public.fournisseurs fo where fo.id = p_fournisseur and fo.actif;
  if not found then return json_build_object('ok', false, 'erreur', 'fournisseur_introuvable'); end if;

  -- tournée du jour d'ACHAT : celle demandée (du même livreur, à cette date), sinon celle que la caisse attribue (038b) ; aucune : dépense du jour
  if nullif(btrim(coalesce(p_tournee, '')), '') is not null then
    select t2.id, t2.livreur, t2.date_tournee into t from public.tournees t2 where t2.id = btrim(p_tournee);
    if not found or upper(coalesce(t.livreur, '')) <> upper(v_liv) or coalesce(t.date_tournee::text, '') <> to_char(v_date, 'YYYY-MM-DD') then
      return json_build_object('ok', false, 'erreur', 'tournee_invalide'); end if;
    v_tour := t.id;
  else
    v_tour := interne.l038b_tournee_attribuee(null, v_liv, to_char(v_date, 'YYYY-MM-DD'));
  end if;
  if v_tour is not null then
    perform interne.l038b_verrouiller(array[v_tour]);
    if interne.l038b_validee(v_tour) then return json_build_object('ok', false, 'erreur', 'point_caisse_valide', 'tournee_id', v_tour); end if;
  end if;

  select fp.prix_achat_ht into v_prevu from public.fournisseur_prix fp where fp.produit_id = pr.id and fp.fournisseur_id = f.id and fp.actif and fp.prix_achat_ht > 0
   order by fp.id desc limit 1;
  v_ttc := interne.l041_ttc(v_paye, v_tva);   -- comptabilité seulement (048 : dépense et coût = montant réellement payé)
  v_at := case when v_date = v_jour then now() else (to_char(v_date, 'YYYY-MM-DD') || ' 12:00')::timestamp at time zone 'Europe/Paris' end;
  begin
    perform interne.l044_marque(true);
    perform interne.l041_camion_fonction(true);
    for i in 1..p_quantite loop
      insert into public.achats_fournisseur (piece_id, cmd_id, fournisseur_id, livreur, tournee_id, prix_prevu_ht, montant_paye_ht, montant_paye_ttc, tva_pct,
                                             mode, statut, paye_par, paye_at, avance_cle, avance_rang, produit_id, libelle)
      values (null, null, f.id, v_liv, v_tour, coalesce(v_prevu, v_paye), v_paye, v_ttc, v_tva,
              p_mode, 'paye', 'avance:' || interne.l041_acteur(), v_at, p_cle, i, pr.id, pr.nom) returning id into v_achat;
      insert into public.depenses (id, date_depense, cat, montant, livreur, comment, mode_paie, tournee_id)
      values ('auto-' || v_achat, to_char(v_date, 'YYYY-MM-DD'), 'Achat fournisseur', v_paye, v_liv,
              '[AUTO] Achat en avance — ' || coalesce(f.nom, '?') || ' — ' || coalesce(pr.nom, '') || ' (' || v_paye || ' € payés ; ' || v_ttc || ' € TTC comptabilité)',
              case when p_mode = 'cb' then 'CB' else 'Espèces' end, v_tour);
      update public.achats_fournisseur set depense_id = 'auto-' || v_achat where id = v_achat;
      insert into public.stock_camion (livreur, produit_libelle, quantite, source_cmd_id, source_tournee_id, charge_at, charge_par, status, produit_id, achat_id, notes)
      values (v_liv, coalesce(pr.nom, pr.id), 1, null, v_tour, v_at, interne.l041_acteur(), 'en_camion', pr.id, v_achat, 'Acheté en avance') returning id into v_unite;
      perform interne.l041_journal('achat_avance', null, null, v_achat, v_paye, jsonb_build_object('produit_id', pr.id, 'fournisseur_id', f.id, 'livreur', v_liv,
        'tournee_id', v_tour, 'date', to_char(v_date, 'YYYY-MM-DD'), 'mode', p_mode, 'prix_propose', v_prevu, 'stock_camion_id', v_unite, 'cle', p_cle));
      v_res := v_res || jsonb_build_array(jsonb_build_object('achat', v_achat, 'depense_id', 'auto-' || v_achat, 'stock_camion_id', v_unite));
    end loop;
    perform interne.l044_marque(false);
    perform interne.l041_camion_fonction(false);
  exception when others then   -- tout ou rien : achats, dépenses et unités déjà créés dans ce bloc sont défaits
    v_err := sqlerrm;
    perform interne.l044_marque(false);
    perform interne.l041_camion_fonction(false);
    return json_build_object('ok', false, 'erreur', case when v_err like '%POINT_CAISSE_VALIDE%' then 'point_caisse_valide' else 'refus_base' end, 'detail', left(v_err, 200));
  end;
  return json_build_object('ok', true, 'deja', false, 'achats', v_res, 'tournee_id', v_tour, 'total', v_paye * p_quantite);
end $$;
revoke all on function public.liv_achat_avance(text, text, bigint, numeric, integer, text, text, text, text) from public, anon, authenticated;
grant execute on function public.liv_achat_avance(text, text, bigint, numeric, integer, text, text, text, text) to anon;

create or replace function public.liv_achat_avance_annuler(p_achat bigint, p_motif text) returns json
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare a record; sc record; v_role text := public.session_role(); v_motif text := btrim(coalesce(p_motif, '')); v_err text;
begin
  if v_role is null or v_role not in ('admin', 'livreur') then return json_build_object('ok', false, 'erreur', 'session_requise'); end if;
  if length(v_motif) < 5 or length(v_motif) > 500 then return json_build_object('ok', false, 'erreur', 'motif_requis'); end if;
  -- même ordre de verrous que le « Livré » automatique : l'unité du camion d'abord
  select * into sc from public.stock_camion where achat_id = p_achat for update;
  select * into a from public.achats_fournisseur where id = p_achat for update;
  if a.id is null or a.avance_cle is null or (v_role = 'livreur' and upper(coalesce(a.livreur, '')) is distinct from upper(public.session_livreur())) then
    return json_build_object('ok', false, 'erreur', 'achat_introuvable'); end if;
  if a.statut <> 'paye' then return json_build_object('ok', true, 'deja', true); end if;
  if v_role = 'livreur' and (a.cree_at at time zone 'Europe/Paris')::date <> interne.l060_jour() then return json_build_object('ok', false, 'erreur', 'delai_depasse'); end if;
  if sc.id is null or sc.status <> 'en_camion' or sc.utilise_par_piece is not null then return json_build_object('ok', false, 'erreur', 'article_deja_utilise'); end if;
  if interne.l044_caisse_validee(a.id) then return json_build_object('ok', false, 'erreur', 'point_caisse_valide'); end if;
  begin
    perform interne.l044_marque(true);
    if a.depense_id is not null then delete from public.depenses where id = a.depense_id; end if;
    perform interne.l044_marque(false);
    update public.achats_fournisseur set statut = 'annule' where id = a.id;
    perform interne.l041_camion_fonction(true);
    update public.stock_camion set status = 'annule', retour_at = now(), retour_par = interne.l041_acteur(),
           notes = 'Achat en avance annulé : ' || v_motif where id = sc.id;
    perform interne.l041_camion_fonction(false);
  exception when others then
    v_err := sqlerrm;
    perform interne.l044_marque(false);
    perform interne.l041_camion_fonction(false);
    return json_build_object('ok', false, 'erreur', case when v_err like '%POINT_CAISSE_VALIDE%' then 'point_caisse_valide' else 'refus_base' end, 'detail', left(v_err, 200));
  end;
  perform interne.l041_journal('achat_avance_annule', null, null, a.id, a.montant_paye_ht,
    jsonb_build_object('motif', v_motif, 'depense_id', a.depense_id, 'stock_camion_id', sc.id, 'produit_id', a.produit_id));
  return json_build_object('ok', true, 'deja', false);
end $$;
revoke all on function public.liv_achat_avance_annuler(bigint, text) from public, anon, authenticated;
grant execute on function public.liv_achat_avance_annuler(bigint, text) to anon;

create or replace function public.liv_achat_avance_corriger(p_achat bigint, p_montant numeric, p_motif text) returns json
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare a record; lo record; v_motif text := btrim(coalesce(p_motif, '')); v_paye numeric := round(p_montant, 2); v_ttc numeric; v_err text; v_n integer;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if length(v_motif) < 5 or length(v_motif) > 500 then return json_build_object('ok', false, 'erreur', 'motif_requis'); end if;
  if v_paye is null or not (v_paye > 0 and v_paye <= 5000) then return json_build_object('ok', false, 'erreur', 'montant_invalide'); end if;
  -- même ordre de verrous que l'annulation : un retour au dépôt simultané attend, ou est déjà visible ci-dessous
  perform 1 from public.stock_camion where achat_id = p_achat for update;
  select * into a from public.achats_fournisseur where id = p_achat for update;
  if not found or a.avance_cle is null then return json_build_object('ok', false, 'erreur', 'achat_introuvable'); end if;
  if a.statut <> 'paye' then return json_build_object('ok', false, 'erreur', 'achat_annule'); end if;
  if interne.l044_caisse_validee(a.id) then return json_build_object('ok', false, 'erreur', 'point_caisse_valide'); end if;
  v_ttc := interne.l041_ttc(v_paye, coalesce(a.tva_pct, interne.l041_tva()));
  -- article ramené au dépôt : son lot (041, clé « retour_achat:<achat> ») porte le prix payé et suit la correction ; déjà ressorti : refus
  select l.id, l.entree_id, l.quantite_initiale, l.quantite_restante into lo from public.stock_tampon_entrees e join public.stock_tampon_lots l on l.entree_id = e.id
   where e.cle = 'retour_achat:' || a.id for update of l;
  if lo.id is not null and lo.quantite_restante <> lo.quantite_initiale then return json_build_object('ok', false, 'erreur', 'article_sorti_du_depot'); end if;
  begin
    if lo.id is not null then
      update public.stock_tampon_lots set prix_achat_ht = v_paye where id = lo.id;
      update public.stock_tampon_entrees set total_ht = v_paye, total_ttc = v_ttc where id = lo.entree_id;
    end if;
    -- le coût déjà figé d'une pièce livrée suit (déclencheur achats_aligner_cout_057)
    update public.achats_fournisseur set montant_paye_ht = v_paye, montant_paye_ttc = v_ttc where id = a.id;
    perform interne.l044_marque(true);
    update public.depenses set montant = v_paye, comment = '[AUTO] Achat en avance — ' || coalesce((select nom from public.fournisseurs where id = a.fournisseur_id), '?')
      || ' — ' || coalesce(a.libelle, '') || ' (' || v_paye || ' € payés ; ' || v_ttc || ' € TTC comptabilité) — corrigé : ' || v_motif where id = a.depense_id;
    get diagnostics v_n = row_count;
    perform interne.l044_marque(false);
    if v_n <> 1 then raise exception 'DEPENSE_INTROUVABLE'; end if;   -- jamais un achat corrigé sans sa dépense
  exception when others then
    v_err := sqlerrm;
    perform interne.l044_marque(false);
    return json_build_object('ok', false, 'erreur', case when v_err like '%POINT_CAISSE_VALIDE%' then 'point_caisse_valide'
      when v_err like '%DEPENSE_INTROUVABLE%' then 'depense_introuvable' else 'refus_base' end, 'detail', left(v_err, 200));
  end;
  perform interne.l041_journal('achat_avance_corrige', null, null, a.id, v_paye, jsonb_build_object('motif', v_motif, 'avant', a.montant_paye_ht, 'apres', v_paye, 'depense_id', a.depense_id));
  return json_build_object('ok', true, 'montant_paye', v_paye);
end $$;
revoke all on function public.liv_achat_avance_corriger(bigint, numeric, text) from public, anon, authenticated;
grant execute on function public.liv_achat_avance_corriger(bigint, numeric, text) to anon;

-- demande restée sans réponse et abandonnée à l'écran : dit si elle est DÉJÀ enregistrée ; sinon sa clé est fermée (arrivée tardive refusée)
create or replace function public.liv_achat_avance_abandonner(p_cle text) returns json
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare v_role text := public.session_role();
begin
  if v_role is null or v_role not in ('admin', 'livreur') then return json_build_object('ok', false, 'erreur', 'session_requise'); end if;
  if coalesce(p_cle, '') !~ '^[A-Za-z0-9_-]{8,80}$' then return json_build_object('ok', false, 'erreur', 'cle_invalide'); end if;
  perform pg_advisory_xact_lock(hashtextextended('liv_achat_avance:' || p_cle, 0));
  if exists (select 1 from public.achats_fournisseur where avance_cle = p_cle) then return json_build_object('ok', true, 'enregistre', true); end if;
  if not exists (select 1 from public.drop_journal j where j.action = 'achat_avance_abandonne' and j.details->>'cle' = p_cle) then
    perform interne.l041_journal('achat_avance_abandonne', null, null, null, null, jsonb_build_object('cle', p_cle));
  end if;
  return json_build_object('ok', true, 'enregistre', false);
end $$;
revoke all on function public.liv_achat_avance_abandonner(text) from public, anon, authenticated;
grant execute on function public.liv_achat_avance_abandonner(text) to anon;

-- écran : fournisseurs, prix proposés (livreur : références activées seulement, comme sa lecture de fournisseur_prix) et articles achetés
-- en avance encore dans le camion (livreur : les siens)
create or replace function public.liv_achat_avance_ecran() returns json
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare v_role text := public.session_role(); v_liv text := upper(coalesce(public.session_livreur(), ''));
begin
  if v_role is null or v_role not in ('admin', 'livreur') then return json_build_object('ok', false, 'erreur', 'session_requise'); end if;
  return json_build_object('ok', true,
    'fournisseurs', coalesce((select json_agg(json_build_object('id', f.id, 'nom', f.nom) order by f.nom) from public.fournisseurs f where f.actif), '[]'::json),
    'prix', coalesce((select json_agg(json_build_object('produit_id', fp.produit_id, 'fournisseur_id', fp.fournisseur_id, 'prix', fp.prix_achat_ht, 'defaut', fp.par_defaut)
                                      order by fp.produit_id, fp.par_defaut desc, fp.prix_achat_ht, fp.fournisseur_id)
                        from public.fournisseur_prix fp join public.fournisseurs f on f.id = fp.fournisseur_id
                       where fp.actif and f.actif and (v_role = 'admin' or exists (select 1 from public.drop_produits d where d.produit_id = fp.produit_id and d.actif))), '[]'::json),
    'camion', coalesce((select json_agg(json_build_object('achat', a.id, 'libelle', a.libelle, 'fournisseur', f.nom, 'livreur', a.livreur, 'montant', a.montant_paye_ht,
                          'date', to_char(a.paye_at at time zone 'Europe/Paris', 'YYYY-MM-DD'), 'reserve', sc.utilise_par_piece is not null,
                          'annulable', sc.utilise_par_piece is null and not coalesce(interne.l044_caisse_validee(a.id), false)
                                       and (v_role = 'admin' or (a.cree_at at time zone 'Europe/Paris')::date = interne.l060_jour())) order by a.paye_at, a.id)
                        from public.achats_fournisseur a join public.stock_camion sc on sc.achat_id = a.id and sc.status = 'en_camion' left join public.fournisseurs f on f.id = a.fournisseur_id
                       where a.avance_cle is not null and a.statut = 'paye' and (v_role = 'admin' or upper(coalesce(a.livreur, '')) = v_liv)), '[]'::json));
end $$;
revoke all on function public.liv_achat_avance_ecran() from public, anon, authenticated;
grant execute on function public.liv_achat_avance_ecran() to anon;
