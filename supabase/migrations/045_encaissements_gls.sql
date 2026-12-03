-- 045 (03/12/2026, v7.5.213) : AVANT ACTIVATION DU LIVREUR SIMPLIFIÉ ET BÉNÉFICE GLS. La 044 est appliquée : elle n'est pas
-- modifiée ; ses fonctions concernées sont remplacées ici.
--
-- 1. COMMANDES DU SITE SANS IDENTIFIANT DE PRODUIT : interrupteur livreur_auto_actif ALLUMÉ, plus de rapprochement approximatif par
--    le nom (premiers mots, plus petit identifiant). Une ligne n'est reliée à une fiche que si la correspondance est SÛRE :
--    identifiant de produit existant, sinon nom EXACTEMENT égal à celui d'UNE seule fiche active. Sinon la pièce n'a pas de
--    produit : « à régulariser » au « livré » (ni achat, ni sortie de stock, coût inconnu), « À voir avec le bureau » dans la liste
--    du matin. Interrupteur éteint : découpage de la 041 inchangé (interne.l041_decomposer, qui appelle interne.l045_produit_ligne).
-- 1 bis. LIBELLÉS DE VENTE → FICHE (table public.produits_alias : libelle, libelle_norm, produit_id, source, cree_par, cree_at,
--    maj_at) : consultés EN PREMIER (identifiant de produit, sinon libellé de vente connu, sinon nom exact d'une seule fiche, sinon
--    « à régulariser ») ; écriture administrateur seulement, depuis l'écran (aucune correspondance réelle dans ce fichier).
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
--   drop function if exists interne.l045_produit_ligne(text, text), interne.l045_colis(jsonb, text, integer), interne.l045_benefice_cmd(text, numeric, numeric),
--     interne.l045_gls_completer(bigint), interne.l045_couts_pieces(text), interne.l045_couts_pieces_de(jsonb), interne.l045_lignes(text),
--     public.liv_gls_regulariser(text), interne.l045_pieces_figer(text, jsonb), interne.l045_cout_piece(bigint),
--     interne.l045_gls_livre_inserer(text, date), public.liv_gls_reprendre(text);
--   drop function if exists public.liv_alias_enregistrer(text, text, text), public.liv_libelles_a_relier(), interne.l045_produit_sur(text, text);
--   drop trigger if exists produits_alias_norm on public.produits_alias;
--   drop trigger if exists produits_alias_journal on public.produits_alias;
--   drop function if exists interne.l045_alias_norm(), interne.l045_alias_journal(), interne.l045_norm(text);
--   -- la table produits_alias (correspondances saisies) peut rester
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
-- LIBELLÉS DE VENTE → FICHE PRODUIT (demande de Borhen du 03/12 : commandes du site, TikTok et LBC reconnues avec certitude dès le
-- premier coup). Table public.produits_alias : un libellé de vente (tel qu'il arrive dans la commande) relié à UNE fiche ; comparé
-- après normalisation (casse, accents, espaces, tirets, « × » / « x »). Écriture : ADMINISTRATEUR seulement (écran Dropshipping,
-- « Libellés de vente », ou fonction liv_alias_enregistrer) ; lecture : administrateur ; les fonctions de la base la consultent.
-- AUCUNE correspondance réelle dans ce fichier (dépôt public) : elles sont saisies dans l'appli ou chargées à part.
create or replace function interne.l045_norm(p text) returns text
language sql immutable set search_path = pg_catalog as $$
  select nullif(btrim(regexp_replace(regexp_replace(
           translate(lower(coalesce(p, '')), 'àâäáãåçéèêëíìîïñóòôöõúùûüýÿœ×–—_', 'aaaaaaceeeeiiiinooooouuuuyyox-- '),
           '[-/,;:.()]+', ' ', 'g'), '\s+', ' ', 'g')), '') $$;

create table if not exists public.produits_alias (
  id bigint generated always as identity primary key,
  libelle text not null check (btrim(libelle) <> ''),
  libelle_norm text not null,
  produit_id text not null references public.produits(id) on update cascade on delete cascade,
  source text check (source is null or source in ('site', 'tiktok', 'lbc', 'autre')),
  cree_par text,
  cree_at timestamptz not null default now(),
  maj_at timestamptz not null default now()
);
create unique index if not exists produits_alias_norm_idx on public.produits_alias (libelle_norm);
alter table public.produits_alias enable row level security;
revoke all on public.produits_alias from public, anon, authenticated;
grant select, insert, update, delete on public.produits_alias to anon;
grant usage on sequence public.produits_alias_id_seq to anon;
drop policy if exists sess_admin on public.produits_alias;
create policy sess_admin on public.produits_alias for all to anon
  using ((select public.session_role()) = 'admin') with check ((select public.session_role()) = 'admin');

create or replace function interne.l045_alias_norm() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
begin
  new.libelle := btrim(new.libelle);
  new.libelle_norm := interne.l045_norm(new.libelle);
  if new.libelle_norm is null then raise exception using errcode = 'P0001', message = 'ALIAS_VIDE : libellé de vente vide'; end if;
  new.maj_at := now();
  if tg_op = 'INSERT' then new.cree_par := coalesce(new.cree_par, interne.l041_acteur()); end if;
  return new;
end $$;
revoke all on function interne.l045_alias_norm() from public, anon, authenticated;
drop trigger if exists produits_alias_norm on public.produits_alias;
create trigger produits_alias_norm before insert or update on public.produits_alias for each row execute function interne.l045_alias_norm();
-- (PR 34, h) TOUTE écriture d'un libellé (écran, fonction ou écriture directe : ajout, modification, suppression) est journalisée
create or replace function interne.l045_alias_journal() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
begin
  perform interne.l041_journal('alias_' || lower(tg_op), null, null, null, null,
    jsonb_build_object('nouveau', case when tg_op <> 'DELETE' then to_jsonb(new) end, 'ancien', case when tg_op <> 'INSERT' then to_jsonb(old) end));
  return null;
end $$;
revoke all on function interne.l045_alias_journal() from public, anon, authenticated;
drop trigger if exists produits_alias_journal on public.produits_alias;
create trigger produits_alias_journal after insert or update or delete on public.produits_alias for each row execute function interne.l045_alias_journal();

-- correspondance SÛRE (sans approximation) : identifiant, sinon libellé de vente connu, sinon nom (normalisé) d'UNE seule fiche active
create or replace function interne.l045_produit_sur(p_id text, p_nom text) returns text
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare r text; n integer; v_norm text := interne.l045_norm(p_nom);
begin
  if coalesce(p_id, '') <> '' then
    select id into r from public.produits where id = p_id;
    if found then return r; end if;
  end if;
  if v_norm is null then return null; end if;
  select produit_id into r from public.produits_alias where libelle_norm = v_norm;
  if found then return r; end if;
  select count(*), min(id) into n, r from public.produits where coalesce(actif, true) and interne.l045_norm(nom) = v_norm;
  return case when n = 1 then r end;   -- aucune ou plusieurs fiches de ce nom : pas de correspondance sûre
end $$;
revoke all on function interne.l045_produit_sur(text, text) from public, anon, authenticated;

-- rapprochement d'une ligne : libellé de vente connu D'ABORD (même interrupteur éteint) ; automatisme allumé : correspondance sûre
-- seulement ; éteint : sinon la règle de la 040 / 041 (approchée)
create or replace function interne.l045_produit_ligne(p_id text, p_nom text) returns text
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare r text;
begin
  if interne.l044_auto() then return interne.l045_produit_sur(p_id, p_nom); end if;
  if coalesce(p_id, '') <> '' and exists (select 1 from public.produits where id = p_id) then return p_id; end if;
  select produit_id into r from public.produits_alias where libelle_norm = interne.l045_norm(p_nom);
  if found then return r; end if;
  return interne.l040_trouver_produit(p_id, p_nom);
end $$;
revoke all on function interne.l045_produit_ligne(text, text) from public, anon, authenticated;

-- écran administrateur : enregistrer (ou corriger) un libellé de vente ; une régularisation mémorise le libellé pour la suite
create or replace function public.liv_alias_enregistrer(p_libelle text, p_produit_id text, p_source text default null) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare v_id bigint;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if interne.l045_norm(p_libelle) is null then return json_build_object('ok', false, 'erreur', 'libelle_vide'); end if;
  if not exists (select 1 from public.produits where id = p_produit_id) then return json_build_object('ok', false, 'erreur', 'produit_introuvable'); end if;
  insert into public.produits_alias (libelle, libelle_norm, produit_id, source)
  values (p_libelle, interne.l045_norm(p_libelle), p_produit_id, case when p_source in ('site', 'tiktok', 'lbc', 'autre') then p_source end)
  on conflict (libelle_norm) do update set produit_id = excluded.produit_id, libelle = excluded.libelle, source = coalesce(excluded.source, produits_alias.source)
  returning id into v_id;
  return json_build_object('ok', true, 'id', v_id);
end $$;
revoke all on function public.liv_alias_enregistrer(text, text, text) from public, anon, authenticated;
grant execute on function public.liv_alias_enregistrer(text, text, text) to anon;   -- rôle administrateur vérifié DANS la fonction

-- écran administrateur : libellés de vente SANS correspondance sûre dans les commandes des 60 derniers jours (non annulées)
create or replace function public.liv_libelles_a_relier() returns json
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  return json_build_object('ok', true, 'libelles', coalesce((select json_agg(json_build_object('libelle', z.lib, 'commandes', z.n, 'exemple', z.ex) order by z.n desc, z.lib)
    from (select min(coalesce(nullif(l.value ->> 'nom', ''), l.value ->> 'produit')) as lib, count(distinct c.id) as n, min(c.id) as ex
            from public.commandes c
            cross join lateral jsonb_array_elements(case when jsonb_typeof(c.lignes) = 'array' and jsonb_array_length(c.lignes) > 0 then c.lignes
                                                         else jsonb_build_array(jsonb_build_object('produit', c.produit)) end) l
           where coalesce(c.statut, '') not in ('annulé', 'annule') and coalesce(c.created_at, now()) > now() - interval '60 days'
             and jsonb_typeof(l.value) = 'object'
             and interne.l045_norm(coalesce(nullif(l.value ->> 'nom', ''), l.value ->> 'produit')) is not null
             and interne.l045_produit_sur(l.value ->> 'produitId', coalesce(nullif(l.value ->> 'nom', ''), l.value ->> 'produit')) is null
           group by interne.l045_norm(coalesce(nullif(l.value ->> 'nom', ''), l.value ->> 'produit'))) z), '[]'::json));
end $$;
revoke all on function public.liv_libelles_a_relier() from public, anon, authenticated;
grant execute on function public.liv_libelles_a_relier() to anon;   -- rôle administrateur vérifié DANS la fonction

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
-- (PR 34, e) valeurs FIGÉES à la livraison (vente, coût, colis, taux, bénéfice) ; un retour reprend celles de SA livraison
alter table public.gls_benefice_evenements add column if not exists vente_ttc numeric(12,2);
alter table public.gls_benefice_evenements add column if not exists vente_ht numeric(12,2);
alter table public.gls_benefice_evenements add column if not exists cout_ht numeric(12,2);
alter table public.gls_benefice_evenements add column if not exists cout_inconnu integer;
alter table public.gls_benefice_evenements add column if not exists colis integer;
alter table public.gls_benefice_evenements add column if not exists gls_ht numeric(12,2);
alter table public.gls_benefice_evenements add column if not exists taux_pct numeric(6,2);
alter table public.gls_benefice_evenements add column if not exists colis_ht numeric(12,2);
alter table public.gls_benefice_evenements add column if not exists benefice numeric(12,2);
alter table public.gls_benefice_evenements add column if not exists etat text;
-- (PR 34, 6e avis, 2) coût de CHAQUE pièce figé à la livraison : [{ produit_id, libelle, cout }] (cout null = inconnu)
alter table public.gls_benefice_evenements add column if not exists couts_pieces jsonb;
-- (PR 34, 7e avis, 1) lignes de la commande FIGÉES à la livraison : la régularisation repart d'elles, jamais de la commande actuelle
alter table public.gls_benefice_evenements add column if not exists lignes_figees jsonb;
create index if not exists gls_benefice_evenements_jour_idx on public.gls_benefice_evenements (jour);
alter table public.gls_benefice_evenements enable row level security;
revoke all on public.gls_benefice_evenements from public, anon, authenticated;
grant select on public.gls_benefice_evenements to anon;
drop policy if exists sess_admin_lecture on public.gls_benefice_evenements;
create policy sess_admin_lecture on public.gls_benefice_evenements for select to anon using ((select public.session_role()) = 'admin');

create or replace function interne.l045_gls_suivi() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
-- (PR 34, 9e avis, 1) RÈGLE : le suivi GLS ne bloque JAMAIS l'enregistrement d'une livraison. Tout le travail est protégé : une
-- erreur (quantité hors bornes, donnée imprévue…) n'annule pas la mise à jour de la commande ; la livraison est alors notée
-- « incomplète » si possible, et l'anomalie est journalisée et signalée (alerte « à régulariser »).
declare v_der record; v_jour date := (now() at time zone 'Europe/Paris')::date;
  v_fermes text[] := array['indemnise','refuse','clos','close','cloture','resolu','termine','ferme']; v_err text;
begin
  if upper(coalesce(nullif(btrim(new.transporteur), ''), 'RANOU')) <> 'GLS' then return null; end if;
  begin
    select * into v_der from public.gls_benefice_evenements where cmd_id = new.id order by id desc limit 1;
    -- livraison CONFIRMÉE par le suivi : prix, coûts EFFECTIVEMENT utilisés (pièce par pièce), colis et taux FIGÉS ce jour-là
    if coalesce(new.gls_livraison_etat, '') = 'livre' and coalesce(old.gls_livraison_etat, '') <> 'livre' and v_der.nature is distinct from 'livre' then
      perform interne.l045_gls_livre_inserer(new.id, v_jour);           -- (10e avis, 2) même calcul que la reprise explicite
      -- la MÊME écriture peut aussi ouvrir un litige ou annuler : la règle du retour s'applique ensuite
      select * into v_der from public.gls_benefice_evenements where cmd_id = new.id order by id desc limit 1;
      -- litige DÉJÀ ouvert (non clos) au moment où la livraison est confirmée : la vente est retirée aussitôt
      if coalesce(new.litige_statut, '') <> '' and lower(new.litige_statut) <> all (v_fermes) then
        insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht, benefice, etat)
        values (new.id, 'retour', v_jour, v_der.vente_ttc, v_der.vente_ht, v_der.cout_ht, v_der.cout_inconnu, v_der.colis, v_der.gls_ht, v_der.taux_pct, v_der.colis_ht, v_der.benefice, v_der.etat);
        return null;
      end if;
    end if;
    -- retour, litige OUVERT (ou ROUVERT après clôture), annulation, APRÈS une livraison comptée : retirée le jour où on l'apprend,
    -- avec les valeurs FIGÉES de sa livraison
    if v_der.nature = 'livre' and ((coalesce(new.gls_livraison_etat, '') = 'retour' and coalesce(old.gls_livraison_etat, '') <> 'retour')
         or (coalesce(new.litige_statut, '') <> '' and lower(new.litige_statut) <> all (v_fermes)
             and (coalesce(old.litige_statut, '') = '' or lower(old.litige_statut) = any (v_fermes)))
         or (coalesce(new.statut, '') in ('annulé', 'annule') and coalesce(old.statut, '') not in ('annulé', 'annule'))) then
      insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht, benefice, etat)
      values (new.id, 'retour', v_jour, v_der.vente_ttc, v_der.vente_ht, v_der.cout_ht, v_der.cout_inconnu, v_der.colis, v_der.gls_ht, v_der.taux_pct, v_der.colis_ht, v_der.benefice, v_der.etat);
    end if;
  exception when others then
    v_err := left(sqlerrm, 200);
    begin   -- trace et alerte D'ABORD (chacune protégée)
      perform interne.l041_journal('gls_suivi_erreur', new.id, null, null, null, jsonb_build_object('erreur', v_err));
      perform interne.l041_alerte('a_regulariser', 'gls_suivi:' || new.id, new.id, null, null,
        'À régulariser : suivi GLS de ' || new.id || ' non calculé (' || v_err || ') — livraison enregistrée ; bouton « Reprendre »', null);
    exception when others then raise warning '045 : trace du suivi GLS de % impossible (%)', new.id, v_err;
    end;
    begin
      -- livraison tout de même notée (« incomplète », à régulariser) si c'est un passage à « livre » pas encore enregistré
      if coalesce(new.gls_livraison_etat, '') = 'livre' and coalesce(old.gls_livraison_etat, '') <> 'livre'
         and not exists (select 1 from public.gls_benefice_evenements where cmd_id = new.id and nature = 'livre'
                           and id > coalesce((select max(id) from public.gls_benefice_evenements where cmd_id = new.id and nature = 'retour'), 0)) then
        insert into public.gls_benefice_evenements (cmd_id, nature, jour, etat, lignes_figees) values (new.id, 'livre', v_jour, 'incomplet',
          (select case when jsonb_typeof(new.lignes) = 'array' and jsonb_array_length(new.lignes) > 0 then new.lignes
                       else jsonb_build_array(jsonb_build_object('produit', new.produit, 'qte', new.qte)) end));
      end if;
    exception when others then
      raise warning '045 : suivi GLS de % non enregistré (%)', new.id, v_err;   -- jamais bloquant
    end;
  end;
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
    if v_pid is null then return null; end if;   -- (PR 34, 4e avis, a) article non reconnu : nombre de colis INCONNU (complété plus tard)
    v_ens := false;
    select jsonb_typeof(composants) = 'array' and jsonb_array_length(composants) > 0 into v_ens from public.produits where id = v_pid;
    v_n := v_n + interne.l040_qte(l -> 'qte') * case when coalesce(v_ens, false) then 2 else 1 end;
  end loop;
  return v_n;
end $$;
revoke all on function interne.l045_colis(jsonb, text, integer) from public, anon, authenticated;

-- coûts par pièce d'une commande GLS (découpage sûr + prix de revient actuel), sans écriture, LIGNE PAR LIGNE.
-- (PR 34, 10e avis, 3) ligne impossible à découper (quantité hors bornes) : UNE entrée au coût INCONNU qui CONSERVE sa quantité
-- (qte), sa fiche si elle est sûre et son libellé ; jamais d'erreur ; les autres lignes sont découpées normalement.
create or replace function interne.l045_couts_pieces_de(p_lignes jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare l jsonb; v jsonb := '[]'::jsonb; v_n integer := -1; v_nom text;
begin
  if jsonb_typeof(p_lignes) <> 'array' then return v; end if;
  for l in select x.value from jsonb_array_elements(p_lignes) with ordinality as x(value, o) order by x.o loop
    v_n := v_n + 1;
    if jsonb_typeof(l) <> 'object' then continue; end if;
    if interne.l041_hors_borne(jsonb_build_array(l), null, '1'::jsonb) is not null then
      v_nom := coalesce(nullif(l ->> 'nom', ''), l ->> 'produit');
      v := v || jsonb_build_array(jsonb_build_object('ligne_idx', v_n, 'produit_id', interne.l045_produit_ligne(l ->> 'produitId', v_nom),
             'libelle', coalesce(v_nom, 'Produit'), 'qte', interne.l040_qte(l -> 'qte'), 'cout', null, 'hors_borne', true));
    else
      v := v || coalesce((select jsonb_agg(jsonb_build_object('ligne_idx', v_n, 'produit_id', d.produit_id, 'libelle', d.libelle,
             'cout', (select r.prix_revient_ht from public.produits_revient r where r.produit_id = d.produit_id)) order by d.piece_idx)
             from interne.l041_decomposer(jsonb_build_array(l), null, '1'::jsonb) d), '[]'::jsonb);
    end if;
  end loop;
  return v;
end $$;
revoke all on function interne.l045_couts_pieces_de(jsonb) from public, anon, authenticated;
-- lignes d'une commande sous forme de tableau (commande à une seule ligne « produit / qte » comprise)
create or replace function interne.l045_lignes(p_cmd text) returns jsonb
language sql stable security definer set search_path = public, pg_catalog as $$
  select case when jsonb_typeof(c.lignes) = 'array' and jsonb_array_length(c.lignes) > 0 then c.lignes
              else jsonb_build_array(jsonb_build_object('produit', c.produit, 'qte', c.qte)) end
    from public.commandes c where c.id = p_cmd $$;
revoke all on function interne.l045_lignes(text) from public, anon, authenticated;
-- (PR 34, 10e avis, 1) coût EFFECTIF d'une pièce découpée — UNE SEULE SOURCE pour interne.l045_benefice_cmd, la livraison GLS
-- figée et sa régularisation : coût figé de la 041 (pieces_couts du cycle en cours), CORRIGÉ par le montant de l'achat s'il a été
-- corrigé, rendu INCONNU si l'achat a été annulé ; pièce sans coût figé : interne.l041_cout_piece (achat payé seulement, tampon,
-- camion, prix de revient).
create or replace function interne.l045_cout_piece(p_piece bigint, out cout numeric, out source text)
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare f record; v record;
begin
  select pc.cout_ht, pc.source, a.id as a_id, a.statut as a_statut, a.montant_paye_ht into f
    from public.commande_pieces q join public.pieces_couts pc on pc.piece_id = q.id and pc.cycle = q.cycle
    left join public.achats_fournisseur a on a.id = pc.achat_id
   where q.id = p_piece;
  if found then
    if f.source in ('achat', 'achat_camion') and f.cout_ht is not null and f.a_id is not null then
      if f.a_statut is distinct from 'paye' then cout := null; source := 'achat_annule'; return; end if;
      if f.montant_paye_ht is distinct from f.cout_ht then cout := f.montant_paye_ht; source := 'achat_corrige'; return; end if;
    end if;
    cout := f.cout_ht; source := f.source; return;
  end if;
  select * into v from interne.l041_cout_piece(p_piece); cout := v.cout; source := v.source;
end $$;
revoke all on function interne.l045_cout_piece(bigint) from public, anon, authenticated;
-- pièces d'une commande GLS avec le coût EFFECTIVEMENT utilisé : commande découpée → ses pièces livrées (interne.l045_cout_piece) ;
-- sinon le découpage de ses lignes (p_lignes : lignes FIGÉES, sinon celles de la commande) au prix de revient, ligne par ligne.
drop function if exists interne.l045_pieces_figer(text);
create or replace function interne.l045_pieces_figer(p_cmd text, p_lignes jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare v jsonb := '[]'::jsonb; q record; v_c record;
begin
  if exists (select 1 from public.commande_pieces where cmd_id = p_cmd) then
    for q in select x.id, x.produit_id, x.libelle from public.commande_pieces x
              where x.cmd_id = p_cmd and coalesce(x.livraison, 'livree') = 'livree' order by x.ligne_idx, x.piece_idx loop
      select * into v_c from interne.l045_cout_piece(q.id);
      v := v || jsonb_build_array(jsonb_build_object('piece_id', q.id, 'produit_id', q.produit_id, 'libelle', q.libelle, 'cout', v_c.cout, 'source', v_c.source));
    end loop;
    return v;
  end if;
  return interne.l045_couts_pieces_de(coalesce(p_lignes, interne.l045_lignes(p_cmd)));
end $$;
revoke all on function interne.l045_pieces_figer(text, jsonb) from public, anon, authenticated;

-- (PR 34, 10e avis, 2) INSCRIPTION d'une livraison GLS confirmée (vente, coûts effectifs pièce par pièce, colis, taux figés) :
-- appelée par le déclencheur et par la reprise explicite (public.liv_gls_reprendre) ; renvoie l'événement créé.
create or replace function interne.l045_gls_livre_inserer(p_cmd text, p_jour date) returns bigint
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare b0 jsonb; v_taux numeric; v_colis numeric; v_pieces jsonb; v_cout numeric; v_inc integer; v_nb integer; v_etat text; v_id bigint; v_lignes jsonb;
begin
  v_taux := interne.l041_reglage('benefice_taux_charges_gls_pct'); if v_taux is not null and (v_taux < 0 or v_taux >= 100) then v_taux := null; end if;
  v_colis := interne.l041_reglage('gls_cout_colis_ht'); if v_colis is not null and v_colis < 0 then v_colis := null; end if;
  b0 := interne.l045_benefice_cmd(p_cmd, 0, 0);                         -- vente HT / TTC, coût estimé ou non
  v_lignes := interne.l045_lignes(p_cmd);
  v_pieces := interne.l045_pieces_figer(p_cmd, v_lignes);               -- même source que la marge (achats corrigés / annulés compris)
  select coalesce(round(sum((x ->> 'cout')::numeric), 2), 0), count(*) filter (where x ->> 'cout' is null) into v_cout, v_inc
    from jsonb_array_elements(v_pieces) x;
  v_nb := interne.l045_colis(v_lignes, null, null);
  v_etat := case when v_inc > 0 or v_nb is null then 'incomplet' when v_taux is null then 'reglage_manquant'
                 when v_colis is null then 'reglage_gls_manquant' when b0 ->> 'etat' = 'estime' then 'estime' else 'complet' end;
  insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht,
                                              benefice, etat, couts_pieces, lignes_figees)
  values (p_cmd, 'livre', p_jour, (b0 ->> 'vente_ttc')::numeric, (b0 ->> 'vente_ht')::numeric, v_cout, v_inc, v_nb,
          case when v_colis is not null and v_nb is not null then round(v_nb * v_colis, 2) end, v_taux, v_colis,
          case when v_etat in ('complet', 'estime') then round((b0 ->> 'vente_ht')::numeric * (1 - v_taux / 100) - v_cout - v_nb * v_colis, 2) end,
          v_etat, v_pieces, v_lignes)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function interne.l045_gls_livre_inserer(text, date) from public, anon, authenticated;

create or replace function interne.l045_couts_pieces(p_cmd text) returns jsonb
language sql stable security definer set search_path = public, interne, pg_catalog as $$ select interne.l045_couts_pieces_de(interne.l045_lignes(p_cmd)) $$;
revoke all on function interne.l045_couts_pieces(text) from public, anon, authenticated;

-- bénéfice d'une commande (marge de la 041, achats automatiques corrigés / annulés de la 044) — p_colis_ht NULL = pas de GLS
create or replace function interne.l045_benefice_cmd(p_cmd text, p_taux numeric, p_colis_ht numeric) returns jsonb
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare m jsonb; v_adj numeric; v_ann integer; c record; v_colis integer := 0; v_gls numeric := 0; v_etat text; v_b numeric;
begin
  select id, client, prix, transporteur, lignes, produit, qte into c from public.commandes where id = p_cmd;
  m := interne.l041_marge(p_cmd);
  -- (PR 34, 10e avis, 1) achats corrigés / annulés : MÊME source que la livraison GLS figée (interne.l045_cout_piece)
  select coalesce(sum(coalesce(h.cout, 0) - pc.cout_ht), 0), count(*) filter (where h.cout is null) into v_adj, v_ann
    from public.commande_pieces q join public.pieces_couts pc on pc.piece_id = q.id and pc.cycle = q.cycle
    cross join lateral interne.l045_cout_piece(q.id) h
   where q.cmd_id = p_cmd and coalesce(q.livraison, 'livree') = 'livree' and pc.cout_ht is not null and h.cout is distinct from pc.cout_ht;
  m := m || jsonb_build_object('cout_ht', round((m ->> 'cout_ht')::numeric + v_adj, 2), 'cout_inconnu', (m ->> 'cout_inconnu')::integer + v_ann);
  if upper(coalesce(nullif(btrim(c.transporteur), ''), 'RANOU')) = 'GLS' then
    v_colis := interne.l045_colis(c.lignes, c.produit, c.qte);
    v_gls := case when p_colis_ht is null or v_colis is null then null else round(v_colis * p_colis_ht, 2) end;
  end if;
  if coalesce((m ->> 'cout_inconnu')::integer, 0) > 0 or (upper(coalesce(nullif(btrim(c.transporteur), ''), 'RANOU')) = 'GLS' and v_colis is null) then v_etat := 'incomplet';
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
-- (PR 34, 2e avis, point 2) LIVRAISON GLS À VALEURS MANQUANTES (coût inconnu, réglage absent ce jour-là) : les valeurs CONNUES restent
-- figées (vente, colis) ; les manquantes sont complétées UNE SEULE FOIS, dès qu'elles sont connues (coût actuel des articles, taux et
-- coût par colis actuels), puis figées à leur tour ; les retours de la même livraison reçoivent les MÊMES valeurs. Jamais refait ensuite.
create or replace function interne.l045_gls_completer(p_livre bigint) returns void
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
-- (PR 34, 9e avis, 3) complète UNIQUEMENT ce qui manque dans la livraison FIGÉE : coût des pièces inconnues (pièce découpée : coût
-- actuel de la 041 ; sinon sa fiche, ou son libellé de vente relié depuis), colis (lignes figées), vente si l'événement n'en a pas,
-- taux et coût par colis actuels s'ils manquaient ; les valeurs déjà connues ne changent JAMAIS. Journalisé.
declare e record; b jsonb; v_tx numeric; v_ch numeric; v_cout numeric := 0; v_inc integer := 0; v_vht numeric; v_vttc numeric; v_colis integer;
  v_etat text; v_neuves jsonb := '[]'::jsonb; v_p jsonb; v_c numeric; v_pid text; v_pc record;
begin
  select * into e from public.gls_benefice_evenements where id = p_livre and nature = 'livre' for update;
  if not found or e.benefice is not null then return; end if;
  v_tx := coalesce(e.taux_pct, interne.l041_reglage('benefice_taux_charges_gls_pct'));
  if v_tx is not null and (v_tx < 0 or v_tx >= 100) then v_tx := null; end if;
  v_ch := coalesce(e.colis_ht, interne.l041_reglage('gls_cout_colis_ht'));
  if v_ch is not null and v_ch < 0 then v_ch := null; end if;
  b := interne.l045_benefice_cmd(e.cmd_id, 0, 0);
  v_vht := coalesce(e.vente_ht, (b ->> 'vente_ht')::numeric); v_vttc := coalesce(e.vente_ttc, (b ->> 'vente_ttc')::numeric);
  v_colis := coalesce(e.colis, interne.l045_colis(coalesce(e.lignes_figees, interne.l045_lignes(e.cmd_id)), null, null));
  for v_p in select x.value from jsonb_array_elements(coalesce(e.couts_pieces, interne.l045_pieces_figer(e.cmd_id, e.lignes_figees))) x loop
    if v_p ->> 'cout' is null then
      v_c := null;
      if v_p ->> 'piece_id' is not null then
        select * into v_pc from interne.l045_cout_piece((v_p ->> 'piece_id')::bigint); v_c := v_pc.cout;   -- achat annulé : reste inconnu
      else
        v_pid := coalesce(v_p ->> 'produit_id', interne.l045_produit_sur(null, v_p ->> 'libelle'));
        if v_pid is not null then
          select case when count(*) filter (where y ->> 'cout' is null) = 0 then sum((y ->> 'cout')::numeric) end into v_c
            from jsonb_array_elements(interne.l045_couts_pieces_de(jsonb_build_array(jsonb_build_object('produitId', v_pid, 'qte', 1)))) y;
          -- (10e avis, 3) entrée à plusieurs unités (ligne hors bornes) : coût unitaire × quantité CONSERVÉE
          v_c := v_c * greatest(coalesce((v_p ->> 'qte')::integer, 1), 1);
        end if;
      end if;
      if v_c is not null then v_p := v_p || jsonb_build_object('cout', v_c, 'complete', true); end if;
    end if;
    if v_p ->> 'cout' is null then v_inc := v_inc + 1; else v_cout := v_cout + (v_p ->> 'cout')::numeric; end if;
    v_neuves := v_neuves || jsonb_build_array(v_p);
  end loop;
  v_cout := round(v_cout, 2);
  v_etat := case when v_inc > 0 or v_colis is null or v_vht is null then 'incomplet' when v_tx is null then 'reglage_manquant'
                 when v_ch is null then 'reglage_gls_manquant' when e.etat = 'estime' or b ->> 'etat' = 'estime' then 'estime' else 'complet' end;
  update public.gls_benefice_evenements set vente_ttc = v_vttc, vente_ht = v_vht, colis = v_colis, cout_ht = v_cout, cout_inconnu = v_inc,
         couts_pieces = v_neuves, taux_pct = v_tx, colis_ht = v_ch, gls_ht = case when v_ch is not null and v_colis is not null then round(v_colis * v_ch, 2) end,
         benefice = case when v_etat in ('complet', 'estime') then round(v_vht * (1 - v_tx / 100) - v_cout - v_colis * v_ch, 2) end,
         etat = v_etat
   where id = e.id;
  perform interne.l041_journal('gls_benefice_complete', e.cmd_id, null, null, null,
    jsonb_build_object('evenement', e.id, 'avant', to_jsonb(e), 'apres', (select to_jsonb(x) from public.gls_benefice_evenements x where x.id = e.id)))
   where (select to_jsonb(x) from public.gls_benefice_evenements x where x.id = e.id) is distinct from to_jsonb(e);
  -- les retours de CETTE livraison reprennent exactement les mêmes valeurs
  update public.gls_benefice_evenements x set vente_ttc = l.vente_ttc, vente_ht = l.vente_ht, colis = l.colis, cout_ht = l.cout_ht, cout_inconnu = l.cout_inconnu,
         taux_pct = l.taux_pct, colis_ht = l.colis_ht, gls_ht = l.gls_ht, benefice = l.benefice, etat = l.etat
    from public.gls_benefice_evenements l
   where l.id = e.id and x.cmd_id = e.cmd_id and x.nature = 'retour' and x.id > e.id and x.benefice is null
     and not exists (select 1 from public.gls_benefice_evenements y where y.cmd_id = e.cmd_id and y.nature = 'livre' and y.id > e.id and y.id < x.id);
end $$;
revoke all on function interne.l045_gls_completer(bigint) from public, anon, authenticated;

-- (PR 34, 6e avis, 3) RÉGULARISATION des livraisons GLS du jour aux valeurs manquantes : action EXPLICITE de l'administrateur
-- (bouton « Régulariser » du détail), chaque complément journalisé (gls_benefice_complete) ; la lecture du bénéfice n'écrit rien.
create or replace function public.liv_gls_regulariser(p_date text) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare v_n integer := 0; l record;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if p_date is null or p_date !~ '^\d{4}-\d{2}-\d{2}$' then return json_build_object('ok', false, 'erreur', 'date_invalide'); end if;
  for l in select x.id from public.gls_benefice_evenements x
            where x.nature = 'livre' and x.benefice is null
              and x.cmd_id in (select e.cmd_id from public.gls_benefice_evenements e where e.jour = p_date::date) order by x.id loop
    perform interne.l045_gls_completer(l.id); v_n := v_n + 1;
  end loop;
  perform interne.l041_journal('gls_regularisation', null, null, null, null, jsonb_build_object('date', p_date, 'livraisons_examinees', v_n));
  return json_build_object('ok', true, 'examinees', v_n,
    'restantes', (select count(*) from public.gls_benefice_evenements x where x.nature = 'livre' and x.benefice is null
                    and x.cmd_id in (select e.cmd_id from public.gls_benefice_evenements e where e.jour = p_date::date)));
end $$;
revoke all on function public.liv_gls_regulariser(text) from public, anon, authenticated;
grant execute on function public.liv_gls_regulariser(text) to anon;   -- rôle administrateur vérifié DANS la fonction

-- (PR 34, 10e avis, 2) REPRISE EXPLICITE d'une livraison GLS dont l'événement n'a pas pu être écrit (alerte « à régulariser »,
-- clé gls_suivi:<commande>, bouton « Reprendre ») : administrateur seulement ; inscrit la livraison au jour de la première erreur
-- (sinon aujourd'hui) avec le même calcul que le déclencheur, puis le retrait si la commande est déjà revenue, en litige ou annulée ;
-- journalisée (gls_suivi_repris, ou gls_suivi_reprise_echec) ; l'alerte est marquée vue. Rien n'est fait si la livraison est déjà inscrite.
create or replace function public.liv_gls_reprendre(p_cmd text) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare c record; v_id bigint; v_ret bigint; v_jour date; v_der record; v_err text;
  v_fermes text[] := array['indemnise','refuse','clos','close','cloture','resolu','termine','ferme'];
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  select * into c from public.commandes where id = p_cmd for update;
  if not found then return json_build_object('ok', false, 'erreur', 'commande_introuvable'); end if;
  if upper(coalesce(nullif(btrim(c.transporteur), ''), 'RANOU')) <> 'GLS' then return json_build_object('ok', false, 'erreur', 'pas_gls'); end if;
  if exists (select 1 from public.gls_benefice_evenements where cmd_id = p_cmd and nature = 'livre') then
    update public.drop_alertes set vue_par = interne.l041_acteur(), vue_at = now() where type = 'a_regulariser' and cle = 'gls_suivi:' || p_cmd and vue_at is null;
    return json_build_object('ok', true, 'deja', true);
  end if;
  if coalesce(c.gls_livraison_etat, '') not in ('livre', 'retour') then return json_build_object('ok', false, 'erreur', 'livraison_non_confirmee'); end if;
  v_jour := coalesce((select min((j.cree_at at time zone 'Europe/Paris')::date) from public.drop_journal j where j.action = 'gls_suivi_erreur' and j.cmd_id = p_cmd),
                     (now() at time zone 'Europe/Paris')::date);
  begin
    v_id := interne.l045_gls_livre_inserer(p_cmd, v_jour);
    select * into v_der from public.gls_benefice_evenements where id = v_id;
    if coalesce(c.gls_livraison_etat, '') = 'retour' or coalesce(c.statut, '') in ('annulé', 'annule')
       or (coalesce(c.litige_statut, '') <> '' and lower(c.litige_statut) <> all (v_fermes)) then
      insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht, benefice, etat)
      values (p_cmd, 'retour', (now() at time zone 'Europe/Paris')::date, v_der.vente_ttc, v_der.vente_ht, v_der.cout_ht, v_der.cout_inconnu, v_der.colis,
              v_der.gls_ht, v_der.taux_pct, v_der.colis_ht, v_der.benefice, v_der.etat)
      returning id into v_ret;
    end if;
  exception when others then
    v_err := left(sqlerrm, 200);
    perform interne.l041_journal('gls_suivi_reprise_echec', p_cmd, null, null, null, jsonb_build_object('erreur', v_err));
    return json_build_object('ok', false, 'erreur', 'reprise_impossible', 'detail', v_err);
  end;
  perform interne.l041_journal('gls_suivi_repris', p_cmd, null, null, null,
    jsonb_build_object('evenement', v_id, 'retour', v_ret, 'jour', v_jour, 'etat', v_der.etat));
  update public.drop_alertes set vue_par = interne.l041_acteur(), vue_at = now() where type = 'a_regulariser' and cle = 'gls_suivi:' || p_cmd and vue_at is null;
  return json_build_object('ok', true, 'evenement', v_id, 'jour', v_jour, 'etat', v_der.etat, 'retour', v_ret is not null);
end $$;
revoke all on function public.liv_gls_reprendre(text) from public, anon, authenticated;
grant execute on function public.liv_gls_reprendre(text) to anon;   -- rôle administrateur vérifié DANS la fonction

create or replace function public.liv_benefice_jour(p_date text) returns json
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare v_tva numeric := interne.l041_tva(); v_taux numeric := interne.l041_reglage('benefice_taux_charges_pct');
  v_colis_ht numeric := interne.l041_reglage('gls_cout_colis_ht');
  v_taux_gls numeric := interne.l041_reglage('benefice_taux_charges_gls_pct');   -- taux DISTINCT des ventes GLS (jamais celui de nos livreurs)
  r record; b jsonb; v_cmds jsonb := '[]'::jsonb; v_gls jsonb := '[]'::jsonb; v_total numeric := 0; v_n integer := 0; v_inc integer := 0;
  v_ventes numeric := 0; v_couts numeric := 0; v_charges numeric := 0; v_livraisons integer := 0; v_signe integer; v_tx numeric;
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
    if b ->> 'etat' in ('incomplet', 'reglage_manquant') then v_inc := v_inc + 1; end if;   -- (PR 34, 7e avis, 2) réglage manquant compté
    v_cmds := v_cmds || jsonb_build_array(b);
  end loop;
  -- GLS : livraison confirmée par le suivi ce jour-là (+), retour / litige appris ce jour-là (−) ; LECTURE SEULE (les valeurs
  -- manquantes se complètent par l'action explicite liv_gls_regulariser, bouton « Régulariser » de l'administrateur)
  for r in select e.* from public.gls_benefice_evenements e
            where e.jour = p_date::date and e.cmd_id not like '#TEST%' order by e.id loop
    v_signe := case when r.nature = 'retour' then -1 else 1 end;
    -- (PR 34) valeurs FIGÉES à la livraison (complétées une seule fois ci-dessus) ; encore manquantes : état affiché, non compté
    v_tx := r.taux_pct;
    b := jsonb_build_object('cmd_id', r.cmd_id, 'client', (select client from public.commandes where id = r.cmd_id), 'vente_ttc', r.vente_ttc, 'vente_ht', r.vente_ht,
           'cout_ht', r.cout_ht, 'cout_inconnu', r.cout_inconnu, 'colis', r.colis, 'gls_ht', r.gls_ht, 'benefice', r.benefice,
           'etat', coalesce(r.etat, 'incomplet'), 'fige', true, 'transporteur', 'GLS');
    b := b || jsonb_build_object('gls', r.nature);
    if r.nature = 'livre' then v_livraisons := v_livraisons + 1; end if;
    if b ->> 'benefice' is not null then
      b := b || jsonb_build_object('benefice', v_signe * (b ->> 'benefice')::numeric);
      v_total := v_total + (b ->> 'benefice')::numeric; v_n := v_n + 1;
      v_ventes := v_ventes + v_signe * (b ->> 'vente_ht')::numeric; v_couts := v_couts + v_signe * ((b ->> 'cout_ht')::numeric + coalesce((b ->> 'gls_ht')::numeric, 0));
      v_charges := v_charges + v_signe * round((b ->> 'vente_ht')::numeric * v_tx / 100, 2);
    end if;
    if b ->> 'etat' in ('incomplet', 'reglage_manquant', 'reglage_gls_manquant') then v_inc := v_inc + 1; end if;
    v_gls := v_gls || jsonb_build_array(b);
  end loop;
  return json_build_object('ok', true, 'date', p_date, 'tva_pct', v_tva, 'taux_charges_pct', v_taux, 'gls_cout_colis_ht', v_colis_ht, 'taux_charges_gls_pct', v_taux_gls,
    'reglage_manquant', v_taux is null, 'reglage_gls_manquant', v_colis_ht is null or v_taux_gls is null,
    -- (PR 34, 2e avis, point 1) bénéfice des parties CALCULÉES (une part non calculée n'empêche jamais d'afficher l'autre) ;
    -- « partiel » = une part manque (taux de nos livreurs ou réglages GLS) : avertissement à l'écran
    'benefice', case when v_n > 0 or v_taux is not null then round(v_total, 2) end, 'charges_ht', case when v_n > 0 or v_taux is not null then round(v_charges, 2) end,
    'benefice_partiel', exists (select 1 from jsonb_array_elements(v_cmds) x where x ->> 'benefice' is null)
                        or exists (select 1 from jsonb_array_elements(v_gls) x where x ->> 'benefice' is null),
    'livraisons', v_livraisons, 'commandes_comptees', v_n, 'commandes_incompletes', v_inc,
    'ventes_ht_comptees', round(v_ventes, 2), 'couts_ht_comptes', round(v_couts, 2),
    'commandes', v_cmds::json, 'gls', v_gls::json,
    'province_non_calculee', '[]'::json,   -- compatibilité (avant 045 : commandes GLS non calculées)
    'gls_en_route', json_build_object(
      'nombre', (select count(*) from public.commandes c where upper(coalesce(c.transporteur, '')) = 'GLS'
                   and coalesce(c.statut, '') not in ('livré', 'livre', 'annulé', 'annule') and id not like '#TEST%'),
      'vente_ttc', (select coalesce(sum(c.prix), 0) from public.commandes c where upper(coalesce(c.transporteur, '')) = 'GLS'
                   and coalesce(c.statut, '') not in ('livré', 'livre', 'annulé', 'annule') and id not like '#TEST%'),
      -- (PR 34, 4e avis, e) colis en route (commandes aux articles non reconnus : comptées à part)
      'colis', (select coalesce(sum(interne.l045_colis(c.lignes, c.produit, c.qte)), 0) from public.commandes c where upper(coalesce(c.transporteur, '')) = 'GLS'
                   and coalesce(c.statut, '') not in ('livré', 'livre', 'annulé', 'annule') and id not like '#TEST%'),
      'colis_inconnus', (select count(*) from public.commandes c where upper(coalesce(c.transporteur, '')) = 'GLS'
                   and coalesce(c.statut, '') not in ('livré', 'livre', 'annulé', 'annule') and id not like '#TEST%'
                   and interne.l045_colis(c.lignes, c.produit, c.qte) is null)));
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
