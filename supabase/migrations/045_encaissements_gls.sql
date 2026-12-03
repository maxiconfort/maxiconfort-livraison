-- 045 (03/12/2026, v7.5.213) : AVANT ACTIVATION DU LIVREUR SIMPLIFIÉ ET BÉNÉFICE GLS. La 044 est appliquée : elle n'est pas
-- modifiée ; ses fonctions concernées sont remplacées ici.
--
-- 1. COMMANDES DU SITE SANS IDENTIFIANT DE PRODUIT : interrupteur livreur_auto_actif ALLUMÉ, plus de rapprochement approximatif par
--    le nom (premiers mots, plus petit identifiant). Une ligne n'est reliée à une fiche que si la correspondance est SÛRE :
--    identifiant de produit existant, sinon nom EXACTEMENT égal à celui d'UNE seule fiche active. Sinon la pièce n'a pas de
--    produit : « à régulariser » au « livré » (ni achat, ni sortie de stock, coût inconnu), « À voir avec le bureau » dans la liste
--    du matin. Interrupteur éteint : découpage de la 041 inchangé (interne.l041_decomposer, qui appelle interne.l045_produit_ligne).
-- 2. UNITÉ DU CAMION AU LIBELLÉ AMBIGU (ligne sans produit, nom commun à plusieurs fiches) : jamais reprise (044) ET désormais
--    DÉCOMPTÉE du dépôt pour CHACUNE des fiches homonymes (prudence : l'article est peut-être l'une d'elles, il ne peut plus servir
--    deux fois). Elle reste signalée « à rattacher ».
-- 3. BÉNÉFICE GLS (section 7 du cahier des charges) : une commande GLS est comptée le jour où le SUIVI confirme sa livraison
--    (gls_livraison_etat passe à « livre », relevé par gls-sync) ; retour ou litige ouvert APRÈS cette livraison : retirée le jour
--    où on l'apprend. Bénéfice = prix TTC payé (frais de port compris) ÷ (1 + TVA) × (1 − taux de charges GLS, réglage DISTINCT
--    benefice_taux_charges_gls_pct : sans livreur interne ni gazole ; VIDE = « réglage manquant », jamais le taux de nos livreurs)
--    − coût des articles HT
--    − colis × coût d'un colis HT (réglage gls_cout_colis_ht, VIDE par défaut = GLS « non calculé »). Colis : 1 par article, 2 par
--    ensemble (matelas + sommier). Colis pas encore livrés : « En route GLS », hors bénéfice. Les commandes GLS livrées AVANT cette
--    migration ne sont jamais comptées (aucun événement).
--    Limite : la date retenue est celle où la base apprend la livraison (passage de gls-sync, plusieurs fois par jour) ; la date
--    exacte du dernier scan n'est pas enregistrée par gls-sync (à ajouter dans la fonction si un écart apparaît).
-- 4. liv_benefice_jour renvoie aussi « charges_ht » (charges déduites) et « livraisons » (page Encaissements simple).
-- Aucune valeur commerciale ici (dépôt public).
--
-- RETOUR ARRIÈRE (à exécuter tel quel ; aucune commande, aucun stock, aucune dépense n'est supprimé ; joué par outils/test-045-pglite.js) :
--   begin;
--   drop trigger if exists commandes_gls_045 on public.commandes;
--   drop function if exists interne.l045_gls_suivi();
--   -- rejouer, tels quels, les blocs « create or replace function interne.l041_decomposer » de la 041, « create or replace function
--   -- interne.l044_dispo » et « create or replace function public.liv_benefice_jour » de la 044 (et leurs « revoke » / « grant ») ;
--   -- ensuite seulement :
--   drop function if exists interne.l045_produit_ligne(text, text), interne.l045_colis(jsonb, text, integer), interne.l045_benefice_cmd(text, numeric, numeric);
--   -- la table gls_benefice_evenements et le réglage gls_cout_colis_ht peuvent rester (lus par rien d'autre)
--   commit;

begin;

do $$
begin
  if to_regprocedure('interne.l044_dispo(text, text, text[])') is null or to_regprocedure('public.liv_benefice_jour(text)') is null
     or to_regprocedure('interne.l041_decomposer(jsonb, text, jsonb)') is null or to_regprocedure('interne.l044_auto()') is null then
    raise exception 'Contrôle 045 : migration 044 absente — l''appliquer d''abord. Migration annulée.';
  end if;
end $$;

insert into public.parametres (cle, valeur) values
  ('gls_cout_colis_ht', ''),                 -- coût HT d'un colis GLS : VIDE = bénéfice GLS non calculé
  ('benefice_taux_charges_gls_pct', '')      -- taux de charges (%) des ventes GLS (sans livreur interne ni gazole) : VIDE = non calculé
on conflict (cle) do nothing;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 1. Correspondance SÛRE d'une ligne de commande avec une fiche (automatisme allumé)
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function interne.l045_produit_ligne(p_id text, p_nom text) returns text
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare r text; n integer;
begin
  if not interne.l044_auto() then return interne.l040_trouver_produit(p_id, p_nom); end if;   -- éteint : règle de la 040 / 041
  if coalesce(p_id, '') <> '' then
    select id into r from public.produits where id = p_id;
    if found then return r; end if;
  end if;
  if coalesce(btrim(p_nom), '') = '' then return null; end if;
  select count(*), min(id) into n, r from public.produits where coalesce(actif, true) and btrim(coalesce(nom, '')) = btrim(p_nom);
  return case when n = 1 then r end;   -- aucune ou plusieurs fiches de ce nom : pas de correspondance sûre
end $$;
revoke all on function interne.l045_produit_ligne(text, text) from public, anon, authenticated;

create or replace function interne.l041_decomposer(p_lignes jsonb, p_produit text, p_qte jsonb)
returns table (ligne_idx integer, piece_idx integer, produit_id text, libelle text, composant_de text)
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
#variable_conflict use_variable
declare
  v_lignes jsonb; l jsonb; v_n integer := -1; v_nom text; v_q integer; v_pid text; v_k integer; v_i integer; v_p integer;
  pr record; cn record; e jsonb;
begin
  if jsonb_typeof(p_lignes) = 'array' and jsonb_array_length(p_lignes) > 0 then v_lignes := p_lignes;
  else v_lignes := jsonb_build_array(jsonb_build_object('produit', p_produit, 'qte', p_qte)); end if;
  for l in select x.value from jsonb_array_elements(v_lignes) with ordinality as x(value, o) order by x.o loop
    v_n := v_n + 1;                    -- même indice que le tableau des lignes (chargements[cmd][idx] de l'appli)
    if jsonb_typeof(l) <> 'object' then continue; end if;
    v_nom := coalesce(nullif(l ->> 'nom', ''), l ->> 'produit');
    v_q := interne.l040_qte(l -> 'qte');
    if v_q > interne.l041_qte_ligne_max() then raise exception 'quantite_hors_borne : ligne % (% > %)', v_n, v_q, interne.l041_qte_ligne_max(); end if;
    v_pid := interne.l045_produit_ligne(l ->> 'produitId', v_nom);   -- 045 : correspondance SÛRE quand l'automatisme est allumé
    v_p := 0;
    select x.id, x.nom, x.composants into pr from public.produits x where x.id = v_pid;
    if v_pid is not null and jsonb_typeof(pr.composants) = 'array' and jsonb_array_length(pr.composants) > 0 then
      for e in select x.value from jsonb_array_elements(pr.composants) with ordinality as x(value, o) order by x.o loop
        if coalesce(e ->> 'id', '') = '' then continue; end if;
        select x.nom into cn from public.produits x where x.id = e ->> 'id';
        v_k := interne.l040_qte(e -> 'qte');
        if v_k > interne.l041_qte_composant_max() then raise exception 'quantite_hors_borne : composant % (% > %)', e ->> 'id', v_k, interne.l041_qte_composant_max(); end if;
        v_k := v_k * v_q;
        for v_i in 1..v_k loop
          ligne_idx := v_n; piece_idx := v_p; produit_id := e ->> 'id';
          libelle := coalesce(cn.nom, e ->> 'nom', e ->> 'id'); composant_de := pr.id;
          v_p := v_p + 1; return next;
        end loop;
      end loop;
    else
      for v_i in 1..v_q loop
        ligne_idx := v_n; piece_idx := v_p; produit_id := v_pid;
        libelle := coalesce(pr.nom, v_nom, 'Produit'); composant_de := null;
        v_p := v_p + 1; return next;
      end loop;
    end if;
  end loop;
end $$;
revoke all on function interne.l041_decomposer(jsonb, text, jsonb) from public, anon, authenticated;


-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 2. Unité du camion au libellé ambigu : décomptée du dépôt pour chaque fiche homonyme (jamais reprise : 044)
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function interne.l044_dispo(p_produit text, p_cmd text, p_exclure text[]) returns integer
language sql stable security definer set search_path = public, pg_catalog as $$
  select (coalesce((select stock from public.produits where id = p_produit), 0)
    - (select count(*) from public.commande_pieces q join public.commandes c on c.id = q.cmd_id
        where q.produit_id = p_produit and q.cmd_id is distinct from p_cmd and q.livraison = 'livree'
          and coalesce(c.statut, '') in ('livré', 'livre') and not coalesce(c.stock_deduit, false)
          and (q.provenance is null or q.provenance in ('depot', 'tampon') or (q.provenance = 'camion' and q.origine = 'depot')))
    - (select count(*) from public.commande_pieces q
        where q.cmd_id = p_cmd and q.produit_id = p_produit and q.livraison is null and q.provenance in ('depot', 'tampon'))
    - (select coalesce(sum(greatest(coalesce(s.quantite, 1), 0)), 0) from public.stock_camion s
        where s.status = 'en_camion' and s.achat_id is null
          -- 045 : ligne sans produit décomptée dès que son libellé est le nom de la fiche — y compris un libellé AMBIGU (prudence :
          -- l'unité ne peut jamais servir deux fois) ; la reprise « Déjà dans le camion » reste réservée au libellé non ambigu (044)
          and (s.produit_id = p_produit or (s.produit_id is null
               and btrim(coalesce(s.produit_libelle, '')) = btrim(coalesce((select nom from public.produits where id = p_produit), ''))))
          and not (coalesce(s.source_cmd_id = any (coalesce(p_exclure, '{}'::text[])), false) and s.utilise_par_piece is null
                   and s.charge_at::timestamptz >= date_trunc('day', now()))))::integer $$;
revoke all on function interne.l044_dispo(text, text, text[]) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 3. GLS : événements de livraison / retour relevés sur le suivi, colis, bénéfice d'une commande
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.gls_benefice_evenements (
  id bigint generated always as identity primary key,
  cmd_id text not null,
  nature text not null check (nature in ('livre', 'retour')),
  jour date not null,
  cree_at timestamptz not null default now()
);
create index if not exists gls_benefice_evenements_jour_idx on public.gls_benefice_evenements (jour);
alter table public.gls_benefice_evenements enable row level security;
revoke all on public.gls_benefice_evenements from public, anon, authenticated;
grant select on public.gls_benefice_evenements to anon;
drop policy if exists sess_admin_lecture on public.gls_benefice_evenements;
create policy sess_admin_lecture on public.gls_benefice_evenements for select to anon using ((select public.session_role()) = 'admin');

create or replace function interne.l045_gls_suivi() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare v_der text; v_jour date := (now() at time zone 'Europe/Paris')::date;
begin
  if upper(coalesce(nullif(btrim(new.transporteur), ''), 'RANOU')) <> 'GLS' then return null; end if;
  select nature into v_der from public.gls_benefice_evenements where cmd_id = new.id order by id desc limit 1;
  -- livraison CONFIRMÉE par le suivi
  if coalesce(new.gls_livraison_etat, '') = 'livre' and coalesce(old.gls_livraison_etat, '') <> 'livre' and v_der is distinct from 'livre' then
    insert into public.gls_benefice_evenements (cmd_id, nature, jour) values (new.id, 'livre', v_jour);
    return null;
  end if;
  -- retour, ou litige ouvert, APRÈS une livraison comptée : retirée le jour où on l'apprend
  if v_der = 'livre' and ((coalesce(new.gls_livraison_etat, '') = 'retour' and coalesce(old.gls_livraison_etat, '') <> 'retour')
       or (coalesce(new.litige_statut, '') <> '' and coalesce(old.litige_statut, '') = ''
           and lower(new.litige_statut) <> all (array['indemnise','refuse','clos','close','cloture','resolu','termine','ferme']))
       or (coalesce(new.statut, '') in ('annulé', 'annule') and coalesce(old.statut, '') not in ('annulé', 'annule'))) then
    insert into public.gls_benefice_evenements (cmd_id, nature, jour) values (new.id, 'retour', v_jour);
  end if;
  return null;
end $$;
revoke all on function interne.l045_gls_suivi() from public, anon, authenticated;
drop trigger if exists commandes_gls_045 on public.commandes;
create trigger commandes_gls_045 after update of gls_livraison_etat, litige_statut, statut on public.commandes
  for each row execute function interne.l045_gls_suivi();

-- colis GLS d'une commande : 1 par article, 2 par ensemble (matelas + sommier) ; ligne sans fiche sûre = 1 par unité
create or replace function interne.l045_colis(p_lignes jsonb, p_produit text, p_qte integer) returns integer
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare v_lignes jsonb; l jsonb; v_pid text; v_n integer := 0; v_ens boolean;
begin
  if jsonb_typeof(p_lignes) = 'array' and jsonb_array_length(p_lignes) > 0 then v_lignes := p_lignes;
  else v_lignes := jsonb_build_array(jsonb_build_object('produit', p_produit, 'qte', p_qte)); end if;
  for l in select x.value from jsonb_array_elements(v_lignes) x loop
    if jsonb_typeof(l) <> 'object' then continue; end if;
    v_pid := interne.l045_produit_ligne(l ->> 'produitId', coalesce(nullif(l ->> 'nom', ''), l ->> 'produit'));
    v_ens := false;
    select jsonb_typeof(composants) = 'array' and jsonb_array_length(composants) > 0 into v_ens from public.produits where id = v_pid;
    v_n := v_n + interne.l040_qte(l -> 'qte') * case when coalesce(v_ens, false) then 2 else 1 end;
  end loop;
  return v_n;
end $$;
revoke all on function interne.l045_colis(jsonb, text, integer) from public, anon, authenticated;

-- bénéfice d'une commande (marge de la 041, achats automatiques corrigés / annulés de la 044) — p_colis_ht NULL = pas de GLS
create or replace function interne.l045_benefice_cmd(p_cmd text, p_taux numeric, p_colis_ht numeric) returns jsonb
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare m jsonb; v_adj numeric; v_ann integer; c record; v_colis integer := 0; v_gls numeric := 0; v_etat text; v_b numeric;
begin
  select id, client, prix, transporteur, lignes, produit, qte into c from public.commandes where id = p_cmd;
  m := interne.l041_marge(p_cmd);
  select coalesce(sum(case when a.statut = 'paye' then a.montant_paye_ht - pc.cout_ht else -pc.cout_ht end), 0),
         count(*) filter (where a.statut <> 'paye') into v_adj, v_ann
    from public.commande_pieces q join public.pieces_couts pc on pc.piece_id = q.id and pc.cycle = q.cycle
    join public.achats_fournisseur a on a.id = pc.achat_id
   where q.cmd_id = p_cmd and coalesce(q.livraison, 'livree') = 'livree' and pc.source in ('achat', 'achat_camion') and pc.cout_ht is not null
     and (a.statut <> 'paye' or a.montant_paye_ht is distinct from pc.cout_ht);
  m := m || jsonb_build_object('cout_ht', round((m ->> 'cout_ht')::numeric + v_adj, 2), 'cout_inconnu', (m ->> 'cout_inconnu')::integer + v_ann);
  if upper(coalesce(nullif(btrim(c.transporteur), ''), 'RANOU')) = 'GLS' then
    v_colis := interne.l045_colis(c.lignes, c.produit, c.qte);
    v_gls := case when p_colis_ht is null then null else round(v_colis * p_colis_ht, 2) end;
  end if;
  if coalesce((m ->> 'cout_inconnu')::integer, 0) > 0 then v_etat := 'incomplet';
  elsif p_taux is null then v_etat := 'reglage_manquant';
  elsif v_gls is null then v_etat := 'reglage_gls_manquant';
  else v_etat := case when coalesce((m ->> 'cout_estime')::boolean, false) then 'estime' else 'complet' end;
       v_b := round((m ->> 'vente_ht')::numeric * (1 - p_taux / 100) - (m ->> 'cout_ht')::numeric - coalesce(v_gls, 0), 2);
  end if;
  return jsonb_build_object('cmd_id', c.id, 'client', c.client, 'vente_ttc', coalesce(c.prix, 0), 'vente_ht', (m ->> 'vente_ht')::numeric,
    'cout_ht', (m ->> 'cout_ht')::numeric, 'cout_inconnu', (m ->> 'cout_inconnu')::integer, 'colis', v_colis, 'gls_ht', v_gls,
    'benefice', v_b, 'etat', v_etat, 'livraison_partielle', (m ->> 'livraison_partielle')::boolean, 'transporteur', c.transporteur);
end $$;
revoke all on function interne.l045_benefice_cmd(text, numeric, numeric) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 4. Bénéfice du jour (ADMINISTRATEUR SEULEMENT) : nos livreurs (date de livraison) + GLS (jour du suivi), retours GLS retirés
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.liv_benefice_jour(p_date text) returns json
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare v_tva numeric := interne.l041_tva(); v_taux numeric := interne.l041_reglage('benefice_taux_charges_pct');
  v_colis_ht numeric := interne.l041_reglage('gls_cout_colis_ht');
  v_taux_gls numeric := interne.l041_reglage('benefice_taux_charges_gls_pct');   -- taux DISTINCT des ventes GLS (jamais celui de nos livreurs)
  r record; b jsonb; v_cmds jsonb := '[]'::jsonb; v_gls jsonb := '[]'::jsonb; v_total numeric := 0; v_n integer := 0; v_inc integer := 0;
  v_ventes numeric := 0; v_couts numeric := 0; v_charges numeric := 0; v_livraisons integer := 0; v_signe integer;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if p_date is null or p_date !~ '^\d{4}-\d{2}-\d{2}$' then return json_build_object('ok', false, 'erreur', 'date_invalide'); end if;
  if v_taux is not null and (v_taux < 0 or v_taux >= 100) then v_taux := null; end if;
  if v_colis_ht is not null and v_colis_ht < 0 then v_colis_ht := null; end if;
  if v_taux_gls is not null and (v_taux_gls < 0 or v_taux_gls >= 100) then v_taux_gls := null; end if;
  -- nos livreurs : commandes livrées à cette date de livraison (hors GLS)
  for r in select id from public.commandes
            where date_livraison = p_date and coalesce(statut, '') in ('livré', 'livre') and id not like '#TEST%'
              and upper(coalesce(nullif(btrim(transporteur), ''), 'RANOU')) <> 'GLS' order by id loop
    b := interne.l045_benefice_cmd(r.id, v_taux, null);
    v_livraisons := v_livraisons + 1;
    if b ->> 'benefice' is not null then
      v_total := v_total + (b ->> 'benefice')::numeric; v_n := v_n + 1;
      v_ventes := v_ventes + (b ->> 'vente_ht')::numeric; v_couts := v_couts + (b ->> 'cout_ht')::numeric;
      v_charges := v_charges + round((b ->> 'vente_ht')::numeric * v_taux / 100, 2);
    end if;
    if b ->> 'etat' = 'incomplet' then v_inc := v_inc + 1; end if;
    v_cmds := v_cmds || jsonb_build_array(b);
  end loop;
  -- GLS : livraison confirmée par le suivi ce jour-là (+), retour / litige appris ce jour-là (−)
  for r in select e.cmd_id, e.nature from public.gls_benefice_evenements e
            where e.jour = p_date::date and e.cmd_id not like '#TEST%' order by e.id loop
    v_signe := case when r.nature = 'retour' then -1 else 1 end;
    b := interne.l045_benefice_cmd(r.cmd_id, v_taux_gls, v_colis_ht) || jsonb_build_object('gls', r.nature);
    if r.nature = 'livre' then v_livraisons := v_livraisons + 1; end if;
    if b ->> 'benefice' is not null then
      b := b || jsonb_build_object('benefice', v_signe * (b ->> 'benefice')::numeric);
      v_total := v_total + (b ->> 'benefice')::numeric; v_n := v_n + 1;
      v_ventes := v_ventes + v_signe * (b ->> 'vente_ht')::numeric; v_couts := v_couts + v_signe * ((b ->> 'cout_ht')::numeric + coalesce((b ->> 'gls_ht')::numeric, 0));
      v_charges := v_charges + v_signe * round((b ->> 'vente_ht')::numeric * v_taux_gls / 100, 2);
    end if;
    if b ->> 'etat' in ('incomplet', 'reglage_manquant', 'reglage_gls_manquant') then v_inc := v_inc + 1; end if;
    v_gls := v_gls || jsonb_build_array(b);
  end loop;
  return json_build_object('ok', true, 'date', p_date, 'tva_pct', v_tva, 'taux_charges_pct', v_taux, 'gls_cout_colis_ht', v_colis_ht, 'taux_charges_gls_pct', v_taux_gls,
    'reglage_manquant', v_taux is null, 'reglage_gls_manquant', v_colis_ht is null or v_taux_gls is null,
    'benefice', case when v_taux is not null then round(v_total, 2) end, 'charges_ht', case when v_taux is not null then round(v_charges, 2) end,
    'livraisons', v_livraisons, 'commandes_comptees', v_n, 'commandes_incompletes', v_inc,
    'ventes_ht_comptees', round(v_ventes, 2), 'couts_ht_comptes', round(v_couts, 2),
    'commandes', v_cmds::json, 'gls', v_gls::json,
    'province_non_calculee', '[]'::json,   -- compatibilité (avant 045 : commandes GLS non calculées)
    'gls_en_route', json_build_object(
      'nombre', (select count(*) from public.commandes c where upper(coalesce(c.transporteur, '')) = 'GLS'
                   and coalesce(c.statut, '') not in ('livré', 'livre', 'annulé', 'annule') and id not like '#TEST%'),
      'vente_ttc', (select coalesce(sum(c.prix), 0) from public.commandes c where upper(coalesce(c.transporteur, '')) = 'GLS'
                   and coalesce(c.statut, '') not in ('livré', 'livre', 'annulé', 'annule') and id not like '#TEST%')));
end $$;
revoke all on function public.liv_benefice_jour(text) from public, anon, authenticated;
grant execute on function public.liv_benefice_jour(text) to anon;   -- rôle administrateur vérifié DANS la fonction

-- Auto-contrôle (rien n'est écrit)
do $$
begin
  if position('l045_produit_ligne' in (select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'interne' and p.proname = 'l041_decomposer')) = 0 then
    raise exception 'Auto-contrôle 045 : découpage non branché sur la correspondance sûre. Migration annulée.'; end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.commandes'::regclass and tgname = 'commandes_gls_045' and not tgisinternal) then
    raise exception 'Auto-contrôle 045 : déclencheur GLS absent. Migration annulée.'; end if;
end $$;

commit;
