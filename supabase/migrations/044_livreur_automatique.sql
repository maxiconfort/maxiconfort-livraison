-- 044 (03/12/2026, v7.5.212) : LIVREUR SIMPLIFIÉ — PROVENANCE ET ACHAT DÉCLARÉS PAR LA BASE AU PASSAGE « LIVRÉ », BÉNÉFICE DU
-- JOUR, LISTE DU MATIN. Derrière un INTERRUPTEUR (parametres.livreur_auto_actif), ÉTEINT PAR DÉFAUT : tant qu'il est éteint,
-- rien ne change (mêmes déclencheurs, mêmes fonctions, mêmes refus qu'avec la 041 / 042).
--
-- Demande de Borhen (03/12/2026) : « simple au max et automatisé au max ». Le livreur ne fait plus que livrer, faire signer,
-- indiquer Livré / Reporté / Absent et le paiement. Plus de question de provenance, de pièce, de prix d'achat, ni de bouton
-- « Enlevé et payé ». Le module dropshipping de la 041 est RÉUTILISÉ (pièces, achats, dépenses de la tournée, confirmation,
-- déduction du stock, recrédit) : cette migration ne fait que remplir à la place du livreur ce qu'il déclarait à la main.
--
-- INTERRUPTEUR ALLUMÉ (valeur '1') — au passage d'une commande CONCERNÉE (interne.l041_concernee : nos livreurs, livreur
-- attribué, pas livrée avant l'activation de la 041) à « livré », par une session administrateur ou livreur, AVANT la garde
-- du « livré » (déclencheur commandes_auto_044, nommé pour passer avant commandes_livre_garde) et dans la MÊME transaction :
--   1. la commande est découpée en pièces si elle ne l'est pas (même découpage que drop_pieces ; redécoupée si ses lignes ont
--      changé et que rien n'a été déclaré) ;
--   2. chaque pièce sans provenance reçoit la sienne, produit par produit (produits verrouillés dans l'ordre) :
--        0) unité du même produit DÉJÀ DANS LE CAMION de ce livreur (article acheté non livré, annulation après livraison,
--           unité gardée d'un jour précédent, ligne chargée par l'appli sans identifiant de produit reconnue à son libellé)
--           → « Déjà dans le camion » : jamais de second achat (relectures sur 80cc1a7 et 3d08ddf) ;
--      ce choix est UNE SEULE fonction (interne.l044_choix), partagée avec la liste du matin (qui part, elle aussi, des
--      pièces, achats et unités déjà déclarés) ;
--        a) unité disponible au dépôt (stock − unités déjà promises : pièces livrées dont le stock n'est pas encore retiré,
--           pièces de cette commande déjà servies par le dépôt) → « Dépôt » (stock tampon d'abord s'il en reste un lot libre,
--           premier entré premier sorti, sinon stock BMS) ;
--        b) sinon → ACHAT chez le fournisseur par défaut (fournisseur_prix.par_defaut, sinon le moins cher, puis le plus
--           ancien), prix lu en base : achat PAYÉ EN ESPÈCES (coût HT = prix HT du fournisseur, TTC = HT × (1 + TVA)) et
--           dépense « Achat fournisseur » de la tournée (identifiant « auto-<achat> », commentaire « [AUTO] … ») ;
--        c) sinon (article sans fournisseur ni prix, ou non relié au catalogue) → JAMAIS bloquant : pièce notée livrée, coût
--           figé « inconnu », alerte « à régulariser » pour l'administrateur ; le stock n'est pas touché ;
--      un achat « prévu » laissé par l'ancienne appli est payé de la même façon ;
--   3. les pièces sont confirmées livrées par la fonction de la 041 (drop_confirmer_livraison : coûts figés, unités du
--      camion, lignes du chargement) ;
--   4. si la 041 refuse quand même (découpage périmé après une déclaration manuelle, stock tampon épuisé, commande hors
--      bornes…), une DÉROGATION automatique est posée pour le cycle (motif « Automatique (044) : <raison> ») avec une alerte
--      « à régulariser » : le livreur n'est jamais bloqué, l'administrateur voit tout ;
--   5. APRÈS l'écriture (déclencheur commandes_auto_044_apres), le stock est retiré par deduire_stock_livraison (040 / 041 /
--      042, une seule fois par commande, rejouable) — l'appel de l'appli qui suit répond « déjà fait ».
-- Plusieurs commandes pour la DERNIÈRE unité : la première livrée la prend au dépôt (produit verrouillé, stock retiré dans la
-- même transaction), les suivantes deviennent des achats. La liste du matin (liv_liste_matin) applique la même règle dans
-- l'ordre des arrêts de la tournée.
-- Reporté / absent / annulé : rien ne bouge (rien n'est déclaré avant « livré »). Retour après livraison : recrédit de la 040 /
-- 041 inchangé (stock rendu, achat payé → stock du camion), la dépense reste (seul l'administrateur la supprime).
-- Double passage « livré » : rien n'est refait (le déclencheur ne travaille que sur le PASSAGE à « livré »).
-- Commandes déjà livrées avant l'activation de l'interrupteur : jamais retraitées (même règle).
-- Une dépense automatique est une ligne ordinaire de depenses : visible, corrigeable et supprimable par l'administrateur
-- (verrou du point de caisse de la 038b compris). Achat automatique et achat saisi à la main sur la même tournée : alerte
-- « achat manuel et automatique » (une par tournée).
-- Point de caisse de la tournée déjà validé (038b) : l'achat est enregistré, la dépense NON (alerte « à régulariser »).
-- Écritures du serveur (sans session) et de la collaboratrice : jamais traitées (comportement de la 041 / 042 inchangé).
--
-- AUTRES AJOUTS (ne changent rien tant qu'on ne les appelle pas) :
--   * fournisseur_prix.par_defaut (un seul par référence) : fournisseur choisi par l'achat automatique ;
--   * public.liv_auto_actif() : état de l'interrupteur, lisible par toute session de l'appli (rien d'autre) ;
--   * public.liv_benefice_jour(p_date) : BÉNÉFICE DU JOUR, ADMINISTRATEUR SEULEMENT — par commande livrée :
--       prix TTC ÷ (1 + TVA) × (1 − taux de charges) − coût d'achat HT (marge de la 041 : coûts figés, prix de revient de la
--       039 pour le dépôt). TVA = réglage drop_tva_pct ; taux de charges = réglage benefice_taux_charges_pct (VIDE par
--       défaut = bénéfice « non calculé, réglage manquant »). Commande au coût inconnu = « incomplet », jamais comptée à zéro ;
--       commande GLS (province) = « non calculée » à part ;
--   * public.liv_liste_matin(p_tournee_id) : « Au dépôt : … » / « À acheter chez <fournisseur> : … » / « À régulariser » pour
--     une tournée (son livreur, l'administrateur, la collaboratrice) — AUCUN prix.
--
-- AUCUNE valeur commerciale dans ce fichier (dépôt public) : prix, taux, fournisseurs sont dans la base.
--
-- ORDRE DE MISE EN SERVICE : 041 et 042 appliquées (contrôle section 0) → CETTE 044 (interrupteur éteint) → l'appli v7.5.212
-- → recette avec une commande d'essai → GO de Borhen → interrupteur allumé :
--     update public.parametres set valeur = '1' where cle = 'livreur_auto_actif';
--
-- RETOUR ARRIÈRE (à exécuter tel quel dans l'éditeur SQL ; aucune commande, aucun stock, aucune dépense n'est supprimé ; joué en
-- entier par outils/test-044-pglite.js et outils/test-044-concurrence.js, puis la 044 réappliquée) — ordre : déclencheurs,
-- fonctions publiques, fonctions internes, contrainte :
--   begin;
--   update public.parametres set valeur = '0' where cle = 'livreur_auto_actif';   -- suffit à revenir au comportement d'avant
--   -- 1) déclencheurs
--   drop trigger if exists commandes_auto_044 on public.commandes;
--   drop trigger if exists commandes_auto_044_apres on public.commandes;
--   drop trigger if exists depenses_auto_044 on public.depenses;
--   -- 2) fonctions publiques (appelées par l'appli)
--   drop function if exists public.liv_auto_actif(), public.liv_benefice_jour(text), public.liv_liste_matin(text),
--     public.liv_achats_auto(text), public.liv_achat_auto_corriger(bigint, numeric, text), public.liv_achat_auto_annuler(bigint, text),
--     public.liv_fournisseur_par_defaut(bigint), public.liv_cloture_non_confirmee(text, numeric);
--   -- 3) fonctions internes (appelantes d'abord, puis celles qu'elles appellent)
--   drop function if exists interne.l044_avant_livre(), interne.l044_apres_livre(), interne.l044_depense_auto_garde();
--   drop function if exists interne.l044_preparer(text), interne.l044_declarer(bigint, text), interne.l044_deroger(text, text),
--     interne.l044_payer(bigint, text), interne.l044_regulariser(bigint, text, text, boolean), interne.l044_caisse_validee(bigint);
--   drop function if exists interne.l044_choix(text, text, text, text, integer, integer, text[]), interne.l044_camion_libres(text, text, text),
--     interne.l044_dispo(text, text, text[]), interne.l044_tampon(text, text), interne.l044_fournisseur(text), interne.l044_marque(boolean),
--     interne.l044_auto();
--   -- 4) types d'alerte : les alertes « a_regulariser » / « auto_manuel » déjà créées restent ; la contrainte d'avant est remise
--   --    sans revérifier les lignes existantes :
--   alter table public.drop_alertes drop constraint if exists drop_alertes_type_check;
--   alter table public.drop_alertes add constraint drop_alertes_type_check check (type in ('ecart_prix', 'ticket_manquant',
--     'manque_depot', 'camion_ancien', 'livre_sans_confirmation', 'tampon_ancien', 'tampon_epuise')) not valid;
--   -- la colonne fournisseur_prix.par_defaut, son index et les réglages peuvent rester (lus par rien d'autre ; la 044 se réapplique)
--   commit;
--   puis revenir à l'appli v7.5.211.

begin;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 0. Prérequis : 041 et 042 en place
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('public.commande_pieces') is null or to_regclass('public.achats_fournisseur') is null
     or to_regclass('public.fournisseur_prix') is null or to_regclass('public.drop_derogations') is null
     or to_regclass('public.pieces_couts') is null or to_regclass('public.drop_alertes') is null
     or to_regprocedure('public.drop_confirmer_livraison(text, jsonb)') is null
     or to_regprocedure('interne.l041_concernee(text, text, text)') is null
     or to_regprocedure('interne.l041_decomposer(jsonb, text, jsonb)') is null
     or to_regprocedure('interne.l041_marge(text)') is null
     or to_regprocedure('interne.l042_pieces_jamais_declarees(text)') is null
     or to_regprocedure('interne.l042_deduire_041(text)') is null
     or to_regprocedure('interne.l038b_validee(text)') is null then
    raise exception 'Contrôle 044 : migrations 041 et 042 absentes — les appliquer d''abord. Migration annulée.';
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 1. Réglages (aucune valeur commerciale) et fournisseur par défaut
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
insert into public.parametres (cle, valeur) values
  ('livreur_auto_actif', '0'),               -- INTERRUPTEUR : '1' = provenance et achat déclarés par la base au « livré »
  ('benefice_taux_charges_pct', '')          -- taux de charges (%) du bénéfice du jour : VIDE = bénéfice non calculé
on conflict (cle) do nothing;

create or replace function interne.l044_auto() returns boolean
language sql stable security definer set search_path = public, pg_catalog as $$
  select coalesce((select lower(btrim(coalesce(valeur, ''))) in ('1', 'oui', 'true', 'on') from public.parametres
                    where cle = 'livreur_auto_actif'), false) $$;
revoke all on function interne.l044_auto() from public, anon, authenticated;

create or replace function public.liv_auto_actif() returns boolean
language sql stable security definer set search_path = public, interne, pg_catalog as $$
  select case when public.session_role() in ('admin', 'collab', 'livreur') then interne.l044_auto() end $$;
revoke all on function public.liv_auto_actif() from public, anon, authenticated;
grant execute on function public.liv_auto_actif() to anon;   -- session vérifiée DANS la fonction

alter table public.fournisseur_prix add column if not exists par_defaut boolean not null default false;
create unique index if not exists fournisseur_prix_par_defaut_idx on public.fournisseur_prix (produit_id) where par_defaut;

-- types d'alerte ajoutés : « a_regulariser » (coût inconnu, article sans fournisseur, refus contourné par dérogation
-- automatique) et « auto_manuel » (achat automatique et achat saisi à la main sur la même tournée)
alter table public.drop_alertes drop constraint if exists drop_alertes_type_check;
alter table public.drop_alertes add constraint drop_alertes_type_check check (type in ('ecart_prix', 'ticket_manquant',
  'manque_depot', 'camion_ancien', 'livre_sans_confirmation', 'tampon_ancien', 'tampon_epuise', 'a_regulariser', 'auto_manuel'));

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 2. Disponibilité au dépôt et fournisseur par défaut (lecture seule)
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- unités du produit encore libres au dépôt pour la commande p_cmd : stock − pièces LIVRÉES d'autres commandes dont le stock
-- n'est pas encore retiré (même filtre que la déduction de la 041) − pièces de p_cmd déjà servies par le dépôt (non livrées)
-- − (relecture sur df3004e, a) unités d'ORIGINE DÉPÔT encore dans un camion (n'importe quel livreur : chargées, gardées, réservées
-- ou non — le stock ne baisse qu'à la livraison), sauf les lignes chargées AUJOURD'HUI, non réservées, des commandes p_exclure
-- (la commande en cours, ou celles de la tournée pour la liste du matin : ces unités sont leurs propres articles du dépôt)
drop function if exists interne.l044_dispo(text, text);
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
          -- (10e retour, point 1) MÊME règle que l044_camion_libres : une ligne sans produit ne compte que si son libellé désigne UNE
          -- seule fiche ; libellé ambigu = ni repris ni décompté, signalé (alerte « camion_ambigu », liste du matin)
          and (s.produit_id = p_produit or (s.produit_id is null
               and btrim(coalesce(s.produit_libelle, '')) = btrim(coalesce((select nom from public.produits where id = p_produit), ''))
               and (select count(*) from public.produits x where btrim(coalesce(x.nom, '')) = btrim(coalesce(s.produit_libelle, ''))) = 1))
          and not (coalesce(s.source_cmd_id = any (coalesce(p_exclure, '{}'::text[])), false) and s.utilise_par_piece is null
                   and s.charge_at::timestamptz >= date_trunc('day', now()))))::integer $$;
revoke all on function interne.l044_dispo(text, text, text[]) from public, anon, authenticated;

-- fournisseur d'un lot du stock tampon encore libre pour ce produit (premier entré, premier sorti), ou NULL
create or replace function interne.l044_tampon(p_produit text, p_cmd text) returns bigint
language sql stable security definer set search_path = public, interne, pg_catalog as $$
  select l.fournisseur_id from (
    select fournisseur_id, sum(quantite_restante) as r, min(date_achat) as d, min(id) as i
      from public.stock_tampon_lots where produit_id = p_produit and quantite_restante > 0 group by fournisseur_id) l
   where l.r - (select count(*) from public.commande_pieces q join public.commandes c on c.id = q.cmd_id
                  where q.produit_id = p_produit and q.fournisseur_id = l.fournisseur_id
                    and interne.l041_du_tampon(q.provenance, q.origine, q.fournisseur_id)
                    and ((q.cmd_id = p_cmd and q.livraison is null)
                         or (q.cmd_id is distinct from p_cmd and q.livraison = 'livree'
                             and not exists (select 1 from public.tampon_sorties ts where ts.piece_id = q.id and ts.cycle = q.cycle)))) >= 1
   order by l.d, l.i limit 1 $$;
revoke all on function interne.l044_tampon(text, text) from public, anon, authenticated;

-- fournisseur par défaut d'un produit : par_defaut, sinon le moins cher, puis le plus ancien (fournisseur et prix actifs)
create or replace function interne.l044_fournisseur(p_produit text, out fournisseur_id bigint, out prix_ht numeric, out nom text, out adresse text)
language sql stable security definer set search_path = public, pg_catalog as $$
  select fp.fournisseur_id, fp.prix_achat_ht, f.nom, f.adresse from public.fournisseur_prix fp join public.fournisseurs f on f.id = fp.fournisseur_id
   where fp.produit_id = p_produit and fp.actif and f.actif
   order by fp.par_defaut desc, fp.prix_achat_ht, fp.fournisseur_id limit 1 $$;
revoke all on function interne.l044_fournisseur(text) from public, anon, authenticated;

-- (relecture sur 3d08ddf) unités LIBRES du camion d'un livreur pour une pièce : même règle que « Déjà dans le camion » de la
-- 041 (interne.l041_piece_json / drop_declarer) — en camion, non réservée, de CE livreur, même produit OU, pour une ligne
-- chargée par l'appli sans identifiant de produit, même libellé ; achetée, ou chargée avant aujourd'hui. Ordre de reprise :
-- unité achetée d'abord, puis la plus ancienne.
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
   order by (s.achat_id is null), s.charge_at, s.id $$;
revoke all on function interne.l044_camion_libres(text, text, text) from public, anon, authenticated;

-- (relecture sur 3d08ddf) CHOIX D'UNE PIÈCE NON DÉCLARÉE — UNE SEULE LOGIQUE pour la préparation au « livré »
-- (interne.l044_declarer) et pour la liste du matin (public.liv_liste_matin). Ordre : 1. unité libre du camion de ce livreur ;
-- 2. unité libre au dépôt ; 3. achat chez le fournisseur par défaut ; 4. « à régulariser ». p_pris_camion / p_pris_depot =
-- unités déjà attribuées et PAS ENCORE ÉCRITES par l'appelant (liste du matin : arrêts précédents ; préparation : 0, chaque
-- choix étant écrit tout de suite). Lecture seule.
drop function if exists interne.l044_choix(text, text, text, text, integer, integer);
create or replace function interne.l044_choix(p_produit text, p_libelle text, p_cmd text, p_livreur text, p_pris_camion integer, p_pris_depot integer,
  p_exclure text[], out source text, out raison text, out stock_camion_id uuid, out fournisseur_id bigint, out prix_ht numeric, out nom text, out adresse text)
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare fr record;
begin
  if p_produit is null or not exists (select 1 from public.produits where id = p_produit) then
    source := 'a_regulariser'; raison := 'hors_catalogue'; return;
  end if;
  if (select coalesce(sum(coalesce(c.quantite, 1)), 0) from interne.l044_camion_libres(p_produit, p_libelle, p_livreur) c) - coalesce(p_pris_camion, 0) >= 1 then
    source := 'camion';
    select c.id into stock_camion_id from interne.l044_camion_libres(p_produit, p_libelle, p_livreur) c limit 1;
    return;
  end if;
  if interne.l044_dispo(p_produit, p_cmd, p_exclure) - coalesce(p_pris_depot, 0) >= 1 then source := 'depot'; return; end if;
  select * into fr from interne.l044_fournisseur(p_produit);
  if fr.fournisseur_id is null then source := 'a_regulariser'; raison := 'sans_fournisseur'; return; end if;
  source := 'acheter'; fournisseur_id := fr.fournisseur_id; prix_ht := fr.prix_ht; nom := fr.nom; adresse := fr.adresse;
end $$;
revoke all on function interne.l044_choix(text, text, text, text, integer, integer, text[]) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 3. Déclaration automatique d'une pièce (provenance, achat payé, dépense de la tournée)
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- pièce « à régulariser » : notée livrée (jamais bloquante), coût figé inconnu, stock non touché, alerte administrateur.
-- p_fournisseur : vrai = article du catalogue à zéro sans fournisseur (notée provenance fournisseur, sans achat : la
-- déduction ne la retire pas) ; faux = article non relié au catalogue (sans provenance ; la déduction le signale introuvable)
create or replace function interne.l044_regulariser(p_piece bigint, p_raison text, p_message text, p_fournisseur boolean)
returns void language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare p record;
begin
  select * into p from public.commande_pieces where id = p_piece;
  update public.commande_pieces set provenance = case when p_fournisseur then 'fournisseur' end,
         origine = case when p_fournisseur then 'fournisseur' end, fournisseur_id = null, achat_id = null,
         stock_camion_id = null, stock_camion_demande = null,
         declare_par = 'auto:' || interne.l041_acteur(), declare_at = now(),
         livraison = 'livree', livraison_par = 'auto:' || interne.l041_acteur(), livraison_at = now()
   where id = p.id;
  insert into public.pieces_couts (piece_id, cycle, cmd_id, cout_ht, source) values (p.id, p.cycle, p.cmd_id, null, 'inconnu')
  on conflict (piece_id, cycle) do nothing;
  perform interne.l041_alerte('a_regulariser', 'piece:' || p.id || ':' || p.cycle, p.cmd_id, p.id, null,
    'À régulariser : ' || p.libelle || ' (' || p.cmd_id || ') — ' || p_message, null);
  perform interne.l041_journal('auto_a_regulariser', p.cmd_id, p.id, null, null, jsonb_build_object('raison', p_raison));
end $$;
revoke all on function interne.l044_regulariser(bigint, text, text, boolean) from public, anon, authenticated;

-- (relecture sur 39a0b84, point 4) DÉPENSES AUTOMATIQUES (« auto-<achat> ») : écrites SEULEMENT par les fonctions de la 044
-- (l044_payer, liv_achat_auto_corriger, liv_achat_auto_annuler, qui posent la marque l044.fonction le temps de l'écriture). Toute
-- autre écriture d'une SESSION de l'appli (administrateur compris : modification, suppression, envoi complet « merge-duplicates »,
-- file hors ligne rejouée) est REFUSÉE « DEPENSE_AUTOMATIQUE » : l'achat, son coût et le bénéfice ne sont jamais désaccordés.
-- Écritures du serveur et maintenance (sans session) : permises.
create or replace function interne.l044_marque(p_on boolean) returns void
language plpgsql volatile set search_path = pg_catalog as $$
begin perform set_config('l044.fonction', case when p_on then '1' else '' end, true); end $$;
revoke all on function interne.l044_marque(boolean) from public, anon, authenticated;
create or replace function interne.l044_depense_auto_garde() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
begin
  if public.session_role() is null or coalesce(current_setting('l044.fonction', true), '') = '1' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if (tg_op in ('UPDATE', 'DELETE') and coalesce(old.id, '') like 'auto-%') or (tg_op in ('INSERT', 'UPDATE') and coalesce(new.id, '') like 'auto-%') then
    raise exception using errcode = 'P0001',
      message = 'DEPENSE_AUTOMATIQUE : dépense créée par un achat automatique — elle se corrige ou s''annule par son achat (page Encaissements)',
      hint = 'liv_achat_auto_corriger / liv_achat_auto_annuler (administrateur)';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function interne.l044_depense_auto_garde() from public, anon, authenticated;
drop trigger if exists depenses_auto_044 on public.depenses;
create trigger depenses_auto_044 before insert or update or delete on public.depenses
  for each row execute function interne.l044_depense_auto_garde();

-- achat PAYÉ EN ESPÈCES au prix du fournisseur + dépense de la tournée (tout ou rien pour la dépense : point de caisse validé
-- = achat enregistré sans dépense, alerte « à régulariser »)
create or replace function interne.l044_payer(p_achat bigint, p_libelle text) returns void
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare a record; f record; v_tva numeric := interne.l041_tva(); v_ttc numeric; v_dep text; v_lib text;
begin
  select * into a from public.achats_fournisseur where id = p_achat for update;
  if not found or a.statut <> 'prevu' then return; end if;
  select nom into f from public.fournisseurs where id = a.fournisseur_id;
  v_ttc := interne.l041_ttc(a.prix_prevu_ht, v_tva);
  update public.achats_fournisseur set statut = 'paye', montant_paye_ht = a.prix_prevu_ht, montant_paye_ttc = v_ttc, tva_pct = v_tva,
         mode = 'especes', paye_par = 'auto:' || interne.l041_acteur(), paye_at = now() where id = a.id;
  v_dep := 'auto-' || a.id;
  v_lib := '[AUTO] Achat ' || a.cmd_id || ' — ' || coalesce(f.nom, '?') || ' — ' || coalesce(p_libelle, '') || ' (' || a.prix_prevu_ht || ' € HT)';
  begin
    perform interne.l044_marque(true);
    insert into public.depenses (id, date_depense, cat, montant, livreur, comment, mode_paie, tournee_id)
    values (v_dep, to_char(current_date, 'YYYY-MM-DD'), 'Achat fournisseur', v_ttc, coalesce(a.livreur, ''), v_lib, 'Espèces', a.tournee_id);
    perform interne.l044_marque(false);
    update public.achats_fournisseur set depense_id = v_dep where id = a.id;
  exception when others then
    perform interne.l044_marque(false);
    perform interne.l041_alerte('a_regulariser', 'depense:' || a.id, a.cmd_id, a.piece_id, a.id,
      'À régulariser : achat automatique ' || a.cmd_id || ' (' || coalesce(p_libelle, '') || ') enregistré SANS dépense de tournée ('
      || case when sqlerrm like '%POINT_CAISSE_VALIDE%' then 'point de caisse déjà validé' else left(sqlerrm, 120) end || ')', v_ttc);
    v_dep := null;
  end;
  -- achat saisi à la main sur la même tournée (dépense d'achat qui n'est pas automatique) : l'administrateur doit le voir
  if a.tournee_id is not null and exists (select 1 from public.depenses d where d.tournee_id = a.tournee_id
       and d.id not like 'auto-%' and (lower(coalesce(d.cat, '')) like '%achat%' or lower(coalesce(d.cat, '')) like '%fournisseur%')) then
    perform interne.l041_alerte('auto_manuel', 'tournee:' || a.tournee_id, a.cmd_id, null, null,
      'Achat automatique ET achat saisi à la main sur la tournée ' || a.tournee_id || ' : vérifier qu''il n''y a pas de double compte', null);
  end if;
  perform interne.l041_journal('auto_achat_paye', a.cmd_id, a.piece_id, a.id, a.prix_prevu_ht,
    jsonb_build_object('montant_paye_ttc', v_ttc, 'tva_pct', v_tva, 'mode', 'especes', 'depense_id', v_dep, 'tournee_id', a.tournee_id));
end $$;
revoke all on function interne.l044_payer(bigint, text) from public, anon, authenticated;

create or replace function interne.l044_declarer(p_piece bigint, p_livreur text) returns text
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare p record; v_f bigint; fr record; v_tournee text; v_achat bigint; sc record; v_unite uuid; ch record; v_essai integer := 0; amb record;
begin
  select * into p from public.commande_pieces where id = p_piece for update;
  -- choix par la logique PARTAGÉE avec la liste du matin (interne.l044_choix) ; l'unité du camion choisie est verrouillée puis
  -- revérifiée (prise entre-temps par une autre pièce : nouveau choix, trois essais au plus)
  loop
    v_essai := v_essai + 1;
    select * into ch from interne.l044_choix(p.produit_id, p.libelle, p.cmd_id, p_livreur, 0, 0, array[p.cmd_id]);
    exit when ch.source <> 'camion';
    select * into sc from public.stock_camion where id = ch.stock_camion_id for update;
    exit when found and sc.status = 'en_camion' and sc.utilise_par_piece is null and coalesce(sc.quantite, 1) >= 1;
    if v_essai >= 3 then ch.source := 'depot_ou_achat'; exit; end if;
  end loop;
  -- (relecture sur bf1368b, d) ligne du camion sans produit dont le libellé est COMMUN à plusieurs fiches : non reprise, signalée
  if ch.source <> 'camion' then
    for amb in select s.id, s.produit_libelle from public.stock_camion s
                where s.status = 'en_camion' and s.produit_id is null and s.utilise_par_piece is null
                  and upper(coalesce(s.livreur, '')) = upper(coalesce(p_livreur, '')) and btrim(coalesce(s.produit_libelle, '')) = btrim(coalesce(p.libelle, ''))
                  and (select count(*) from public.produits x where btrim(coalesce(x.nom, '')) = btrim(coalesce(s.produit_libelle, ''))) > 1 loop
      perform interne.l041_alerte('a_regulariser', 'camion_ambigu:' || amb.id, p.cmd_id, p.id, null,
        'Ligne du camion « ' || amb.produit_libelle || ' » sans produit : libellé commun à plusieurs fiches, NON reprise (' || p.cmd_id || ') — à rattacher à sa fiche', null);
    end loop;
  end if;
  if ch.source = 'a_regulariser' and ch.raison = 'hors_catalogue' then
    perform interne.l044_regulariser(p.id, 'hors_catalogue', 'article non relié au catalogue : provenance et coût inconnus', false);
    return 'a_regulariser';
  end if;
  -- (relecture sur 80cc1a7, P1) une unité DÉJÀ DANS LE CAMION de ce livreur (article acheté non livré — report, annulation après
  -- livraison — ou unité gardée d'un jour précédent, y compris une ligne chargée par l'appli sans identifiant de produit) est
  -- reprise EN PREMIER : jamais de second achat ni de seconde dépense pour un article déjà payé ; une ligne de plusieurs unités
  -- est découpée, une unité réservée (comme drop_declarer)
  if ch.source = 'camion' then
    perform interne.l041_camion_fonction(true);
    if sc.achat_id is null and coalesce(sc.quantite, 1) > 1 then
      update public.stock_camion set quantite = quantite - 1 where id = sc.id;
      insert into public.stock_camion (livreur, produit_libelle, quantite, source_cmd_id, source_tournee_id, charge_at, charge_par,
                                       status, produit_id, piece_id, utilise_par_piece, scinde_de, reservee_une_fois, tampon_fournisseur_id)
      values (sc.livreur, sc.produit_libelle, 1, sc.source_cmd_id, sc.source_tournee_id, sc.charge_at, sc.charge_par,
              'en_camion', sc.produit_id, sc.piece_id, p.id, sc.id, true, sc.tampon_fournisseur_id)
      returning id into v_unite;
    else
      update public.stock_camion set utilise_par_piece = p.id, reservee_une_fois = true where id = sc.id;
      v_unite := sc.id;
    end if;
    update public.achats_fournisseur set statut = 'annule' where id = p.achat_id and statut = 'prevu';
    update public.commande_pieces set provenance = 'camion', origine = case when sc.achat_id is not null then 'fournisseur' else 'depot' end,
           fournisseur_id = case when sc.achat_id is null then sc.tampon_fournisseur_id end, achat_id = null,
           stock_camion_id = v_unite, stock_camion_demande = sc.id,
           declare_par = 'auto:' || interne.l041_acteur(), declare_at = now() where id = p.id;
    perform interne.l041_journal('auto_provenance', p.cmd_id, p.id, sc.achat_id, null,
      jsonb_build_object('provenance', 'camion', 'stock_camion_id', v_unite, 'ligne_camion', sc.id));
    return 'camion';
  end if;
  if ch.source = 'depot' or (ch.source = 'depot_ou_achat' and interne.l044_dispo(p.produit_id, p.cmd_id, array[p.cmd_id]) >= 1) then
    v_f := interne.l044_tampon(p.produit_id, p.cmd_id);
    update public.commande_pieces set provenance = case when v_f is null then 'depot' else 'tampon' end, origine = 'depot',
           fournisseur_id = v_f, achat_id = null, stock_camion_id = null, stock_camion_demande = null,
           declare_par = 'auto:' || interne.l041_acteur(), declare_at = now() where id = p.id;
    perform interne.l041_journal('auto_provenance', p.cmd_id, p.id, null, null,
      jsonb_build_object('provenance', case when v_f is null then 'depot' else 'tampon' end, 'fournisseur_id', v_f));
    return case when v_f is null then 'depot' else 'tampon' end;
  end if;
  select * into fr from interne.l044_fournisseur(p.produit_id);
  if fr.fournisseur_id is null then
    perform interne.l044_regulariser(p.id, 'sans_fournisseur', 'plus en stock et aucun fournisseur ni prix d''achat en base : coût inconnu', true);
    return 'a_regulariser';
  end if;
  -- (relecture sur df3004e, e) tournée de la dépense : celle de CE livreur au JOUR de livraison de la commande ; à défaut, la plus
  -- récente qui contient la commande
  -- (relecture sur a9535a9, point 1) seulement une tournée du LIVREUR DE LA COMMANDE qui la contient (celle du jour de livraison
  -- d'abord) ; aucune : achat et dépense sans tournée, alerte explicite (jamais la tournée d'un autre livreur)
  select t.id into v_tournee from public.tournees t
   where t.stops::jsonb @> jsonb_build_array(jsonb_build_object('cmdId', p.cmd_id))
     and coalesce(btrim(p_livreur), '') <> '' and upper(coalesce(t.livreur, '')) = upper(p_livreur)
   order by (t.date_tournee = (select date_livraison from public.commandes where id = p.cmd_id)) desc, t.date_tournee desc, t.id limit 1;
  if v_tournee is null then
    perform interne.l041_alerte('a_regulariser', 'sans_tournee:' || p.id || ':' || p.cycle, p.cmd_id, p.id, null,
      'À régulariser : achat automatique ' || p.cmd_id || ' (' || p.libelle || ') sans tournée de son livreur — dépense à rattacher à la bonne tournée', null);
  end if;
  update public.achats_fournisseur set statut = 'annule' where id = p.achat_id and statut = 'prevu';
  insert into public.achats_fournisseur (piece_id, cmd_id, fournisseur_id, livreur, tournee_id, prix_prevu_ht)
  values (p.id, p.cmd_id, fr.fournisseur_id, p_livreur, v_tournee, fr.prix_ht) returning id into v_achat;
  update public.commande_pieces set provenance = 'fournisseur', origine = 'fournisseur', fournisseur_id = fr.fournisseur_id,
         achat_id = v_achat, stock_camion_id = null, stock_camion_demande = null,
         declare_par = 'auto:' || interne.l041_acteur(), declare_at = now() where id = p.id;
  perform interne.l041_journal('auto_provenance', p.cmd_id, p.id, v_achat, fr.prix_ht,
    jsonb_build_object('provenance', 'fournisseur', 'fournisseur_id', fr.fournisseur_id));
  perform interne.l044_payer(v_achat, p.libelle);
  return 'fournisseur';
end $$;
revoke all on function interne.l044_declarer(bigint, text) from public, anon, authenticated;

-- dérogation automatique du cycle en cours (jamais bloquant) + alerte « à régulariser »
create or replace function interne.l044_deroger(p_cmd text, p_raison text) returns void
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare v_cycle integer;
begin
  select coalesce(max(cycle), 1) into v_cycle from public.commande_pieces where cmd_id = p_cmd;
  insert into public.drop_derogations (cmd_id, cycle, motif, acteur)
  values (p_cmd, v_cycle, left('Automatique (044) : ' || coalesce(p_raison, 'refus'), 500), 'auto:' || interne.l041_acteur())
  on conflict (cmd_id, cycle) do nothing;
  perform interne.l041_alerte('a_regulariser', 'cmd:' || p_cmd || ':' || v_cycle, p_cmd, null, null,
    'À régulariser : ' || p_cmd || ' livrée sans contrôle complet des pièces (' || coalesce(p_raison, 'refus') || ') — dérogation automatique', null);
  perform interne.l041_journal('auto_derogation', p_cmd, null, null, null, jsonb_build_object('raison', p_raison, 'cycle', v_cycle));
end $$;
revoke all on function interne.l044_deroger(text, text) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 4. Préparation d'une commande au passage « livré » (découpage, provenances, achats, confirmation de la 041)
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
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
-- 5. Déclencheurs : AVANT la garde du « livré » (préparation) et APRÈS l'écriture (retrait du stock)
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function interne.l044_avant_livre() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare v_role text := public.session_role(); v_err text;
begin
  if tg_op <> 'UPDATE' or v_role is null or v_role not in ('admin', 'livreur') then return new; end if;
  if coalesce(new.statut, '') not in ('livré', 'livre') or coalesce(old.statut, '') in ('livré', 'livre') then return new; end if;
  if not interne.l044_auto() then return new; end if;          -- INTERRUPTEUR ÉTEINT : rien ne change
  if not (interne.l041_concernee(old.transporteur, old.livreur, old.id) or interne.l041_concernee(new.transporteur, new.livreur, old.id)) then
    return new;
  end if;
  -- (relecture sur 80cc1a7, P2) lignes / produit / quantité CHANGÉS dans la MÊME écriture que le « livré » (administrateur ; pour
  -- un livreur, la garde de la 019 remet les lignes d'avant, la préparation sur la ligne enregistrée est donc la bonne) : la
  -- préparation lirait l'ancienne ligne. Elle est faite APRÈS l'enregistrement (déclencheur commandes_auto_044_apres, sur les
  -- lignes effectivement écrites) ; pour que la garde du « livré » laisse passer cette écriture, une dérogation du cycle en
  -- cours est posée, motivée et journalisée (pas d'alerte : ce n'est pas une anomalie). Les pièces sont ensuite toutes
  -- préparées et confirmées comme d'habitude.
  -- (relecture sur bf1368b, a) TOUTE la classe des colonnes lues par la préparation : lignes, produit, quantité, livreur,
  -- transporteur (remis à l'ancienne valeur pour un livreur par la garde de la 019) et date de livraison (tous rôles)
  if (v_role <> 'livreur' and (new.lignes is distinct from old.lignes or new.produit is distinct from old.produit or new.qte is distinct from old.qte
                               or new.livreur is distinct from old.livreur or new.transporteur is distinct from old.transporteur))
     or new.date_livraison is distinct from old.date_livraison then
    insert into public.drop_derogations (cmd_id, cycle, motif, acteur)
    values (old.id, coalesce((select max(cycle) from public.commande_pieces where cmd_id = old.id), 1),
            'Automatique (044) : commande modifiée et « livré » dans la même écriture — pièces préparées après l''enregistrement',
            'auto:' || interne.l041_acteur())
    on conflict (cmd_id, cycle) do nothing;
    perform interne.l041_journal('auto_preparation_differee', old.id, null, null, null, jsonb_build_object('raison', 'lignes_modifiees'));
    perform set_config('l044.prep', coalesce(nullif(current_setting('l044.prep', true), ''), '|') || old.id || '|', true);
    perform set_config('l044.cmd', coalesce(nullif(current_setting('l044.cmd', true), ''), '|') || old.id || '|', true);
    return new;
  end if;
  begin
    perform interne.l044_preparer(old.id);
  exception when others then
    -- jamais bloquant : tout ce que la préparation a écrit est défait, dérogation automatique à la place
    v_err := left(sqlerrm, 200);
    begin
      perform interne.l044_deroger(old.id, 'erreur : ' || v_err);
    exception when others then
      raise warning '044 : préparation et dérogation impossibles pour % (%)', old.id, v_err;   -- la garde de la 041 décide
    end;
  end;
  perform set_config('l044.cmd', coalesce(nullif(current_setting('l044.cmd', true), ''), '|') || old.id || '|', true);
  return new;
end $$;
revoke all on function interne.l044_avant_livre() from public, anon, authenticated;
drop trigger if exists commandes_auto_044 on public.commandes;
create trigger commandes_auto_044 before update of statut on public.commandes
  for each row execute function interne.l044_avant_livre();

create or replace function interne.l044_apres_livre() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare v jsonb; v_err text;
begin
  if position('|' || new.id || '|' in coalesce(current_setting('l044.cmd', true), '')) = 0 then return null; end if;
  perform set_config('l044.cmd', replace(current_setting('l044.cmd', true), '|' || new.id || '|', '|'), true);
  -- préparation différée (lignes modifiées dans la même écriture) : sur les lignes ENREGISTRÉES, jamais bloquante
  if position('|' || new.id || '|' in coalesce(current_setting('l044.prep', true), '')) > 0 then
    perform set_config('l044.prep', replace(current_setting('l044.prep', true), '|' || new.id || '|', '|'), true);
    begin
      perform interne.l044_preparer(new.id);
    exception when others then
      v_err := left(sqlerrm, 200);
      begin perform interne.l044_deroger(new.id, 'erreur : ' || v_err);
      exception when others then raise warning '044 : préparation différée impossible pour % (%)', new.id, v_err; end;
    end;
  end if;
  begin
    v := public.deduire_stock_livraison(new.id)::jsonb;
    if not coalesce((v ->> 'ok')::boolean, false) then
      perform interne.l041_journal('auto_deduction_refusee', new.id, null, null, null, v);
      perform interne.l041_alerte('a_regulariser', 'deduction:' || new.id, new.id, null, null,
        'À régulariser : ' || new.id || ' livrée, stock NON retiré (' || coalesce(v ->> 'erreur', 'refus') || ')', null);
    end if;
  exception when others then
    v := jsonb_build_object('erreur', left(sqlerrm, 200));
    perform interne.l041_journal('auto_deduction_erreur', new.id, null, null, null, v);
    perform interne.l041_alerte('a_regulariser', 'deduction:' || new.id, new.id, null, null,
      'À régulariser : ' || new.id || ' livrée, stock NON retiré (erreur : ' || (v ->> 'erreur') || ')', null);
  end;
  return null;
end $$;
revoke all on function interne.l044_apres_livre() from public, anon, authenticated;
drop trigger if exists commandes_auto_044_apres on public.commandes;
create trigger commandes_auto_044_apres after update of statut on public.commandes
  for each row execute function interne.l044_apres_livre();

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 6. Bénéfice du jour (ADMINISTRATEUR SEULEMENT)
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.liv_benefice_jour(p_date text) returns json
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare v_tva numeric := interne.l041_tva(); v_taux numeric := interne.l041_reglage('benefice_taux_charges_pct');
  r record; m jsonb; v_b numeric; v_cmds jsonb := '[]'::jsonb; v_prov jsonb := '[]'::jsonb; v_total numeric := 0; v_n integer := 0;
  v_inc integer := 0; v_ventes numeric := 0; v_couts numeric := 0; v_etat text; v_adj numeric; v_ann integer;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if p_date is null or p_date !~ '^\d{4}-\d{2}-\d{2}$' then return json_build_object('ok', false, 'erreur', 'date_invalide'); end if;
  if v_taux is not null and (v_taux < 0 or v_taux >= 100) then v_taux := null; end if;
  for r in select id, client, prix, transporteur from public.commandes
            where date_livraison = p_date and coalesce(statut, '') in ('livré', 'livre') and id not like '#TEST%' order by id loop
    if upper(coalesce(nullif(btrim(r.transporteur), ''), 'RANOU')) <> 'RANOU' then
      v_prov := v_prov || jsonb_build_array(jsonb_build_object('cmd_id', r.id, 'client', r.client, 'vente_ttc', coalesce(r.prix, 0),
        'transporteur', r.transporteur, 'etat', 'non_calculee'));
      continue;
    end if;
    m := interne.l041_marge(r.id);
    -- (6 bis) achat automatique corrigé par l'administrateur : son montant HT remplace le coût figé ; annulé : coût inconnu (« incomplet »)
    select coalesce(sum(case when a.statut = 'paye' then a.montant_paye_ht - pc.cout_ht else -pc.cout_ht end), 0),
           count(*) filter (where a.statut <> 'paye') into v_adj, v_ann
      from public.commande_pieces q join public.pieces_couts pc on pc.piece_id = q.id and pc.cycle = q.cycle
      join public.achats_fournisseur a on a.id = pc.achat_id
     where q.cmd_id = r.id and coalesce(q.livraison, 'livree') = 'livree' and pc.source in ('achat', 'achat_camion') and pc.cout_ht is not null
       and (a.statut <> 'paye' or a.montant_paye_ht is distinct from pc.cout_ht);
    m := m || jsonb_build_object('cout_ht', round((m ->> 'cout_ht')::numeric + v_adj, 2), 'cout_inconnu', (m ->> 'cout_inconnu')::integer + v_ann);
    if coalesce((m ->> 'cout_inconnu')::integer, 0) > 0 then v_etat := 'incomplet'; v_b := null;
    elsif v_taux is null then v_etat := 'reglage_manquant'; v_b := null;
    else
      v_etat := case when coalesce((m ->> 'cout_estime')::boolean, false) then 'estime' else 'complet' end;
      v_b := round((m ->> 'vente_ht')::numeric * (1 - v_taux / 100) - (m ->> 'cout_ht')::numeric, 2);
      v_total := v_total + v_b; v_n := v_n + 1;
      v_ventes := v_ventes + (m ->> 'vente_ht')::numeric; v_couts := v_couts + (m ->> 'cout_ht')::numeric;
    end if;
    if v_etat = 'incomplet' then v_inc := v_inc + 1; end if;
    v_cmds := v_cmds || jsonb_build_array(jsonb_build_object('cmd_id', r.id, 'client', r.client, 'vente_ttc', coalesce(r.prix, 0),
      'vente_ht', (m ->> 'vente_ht')::numeric, 'cout_ht', (m ->> 'cout_ht')::numeric, 'cout_inconnu', (m ->> 'cout_inconnu')::integer,
      'benefice', v_b, 'etat', v_etat, 'livraison_partielle', (m ->> 'livraison_partielle')::boolean));
  end loop;
  return json_build_object('ok', true, 'date', p_date, 'tva_pct', v_tva, 'taux_charges_pct', v_taux,
    'reglage_manquant', v_taux is null, 'benefice', case when v_taux is not null then round(v_total, 2) end,
    'commandes_comptees', v_n, 'commandes_incompletes', v_inc, 'ventes_ht_comptees', round(v_ventes, 2), 'couts_ht_comptes', round(v_couts, 2),
    'commandes', v_cmds::json, 'province_non_calculee', v_prov::json);
end $$;
revoke all on function public.liv_benefice_jour(text) from public, anon, authenticated;
grant execute on function public.liv_benefice_jour(text) to anon;   -- rôle administrateur vérifié DANS la fonction


-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 6 bis. FIN DE JOURNÉE (ADMINISTRATEUR SEULEMENT, décision de Borhen du 03/12 : tout est automatique au « livré », le calcul se
-- lit en fin de journée) : achats automatiques du jour et anomalies, correction du montant ou annulation d'un achat
-- automatique SANS écriture SQL (bouton de la carte « Bénéfice du jour », page Encaissements). Un achat saisi à la main (041)
-- ne passe pas par ici (« pas_automatique »). Point de caisse de la tournée validé (038b) : refus, rien n'est changé.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- (relecture sur 1f67490, point 1) point de caisse VALIDÉ de la tournée de l'achat ou de sa dépense (038b) : vérifié
-- explicitement — un achat SANS dépense (caisse déjà validée au « livré ») n'est protégé par aucun déclencheur de depenses
create or replace function interne.l044_caisse_validee(p_achat bigint) returns boolean
language sql volatile security definer set search_path = public, interne, pg_catalog as $$
  select coalesce(interne.l038b_validee(a.tournee_id), false)
      or coalesce(interne.l038b_validee((select d.tournee_id from public.depenses d where d.id = a.depense_id)), false)
    from public.achats_fournisseur a where a.id = p_achat $$;
revoke all on function interne.l044_caisse_validee(bigint) from public, anon, authenticated;

-- (relecture sur 1f67490, point 4) fournisseur par défaut d'une référence changé en UNE transaction (ancien retiré, nouveau posé)
create or replace function public.liv_fournisseur_par_defaut(p_prix_id bigint) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare fp record;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  select * into fp from public.fournisseur_prix where id = p_prix_id;
  if not found then return json_build_object('ok', false, 'erreur', 'prix_fournisseur_absent'); end if;
  perform 1 from public.fournisseur_prix where produit_id = fp.produit_id order by id for update;
  update public.fournisseur_prix set par_defaut = false where produit_id = fp.produit_id and par_defaut and id <> fp.id;
  update public.fournisseur_prix set par_defaut = true where id = fp.id and not par_defaut;
  return json_build_object('ok', true, 'produit_id', fp.produit_id, 'fournisseur_id', fp.fournisseur_id);
end $$;
revoke all on function public.liv_fournisseur_par_defaut(bigint) from public, anon, authenticated;
grant execute on function public.liv_fournisseur_par_defaut(bigint) to anon;   -- rôle administrateur vérifié DANS la fonction

-- (relecture sur bf1368b, c) tournée CLÔTURÉE HORS LIGNE par le livreur avec un montant d'espèces NON CONFIRMÉ (dépenses non relues) :
-- l'appli l'envoie dès le retour du réseau ; alerte « à régulariser » pour le bureau (une par tournée). Livreur de la tournée ou
-- administrateur.
create or replace function public.liv_cloture_non_confirmee(p_tournee_id text, p_montant numeric) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare t record;
begin
  if public.session_role() is null or public.session_role() not in ('admin', 'livreur') then return json_build_object('ok', false, 'erreur', 'session_requise'); end if;
  select id, livreur into t from public.tournees where id = p_tournee_id;
  if not found or (public.session_role() = 'livreur' and upper(coalesce(t.livreur, '')) is distinct from public.session_livreur()) then
    return json_build_object('ok', false, 'erreur', 'tournee_introuvable'); end if;
  perform interne.l041_alerte('a_regulariser', 'cloture_nc:' || t.id, null, null, null,
    'Tournée ' || t.id || ' (' || coalesce(t.livreur, '?') || ') clôturée HORS LIGNE : espèces à remettre annoncées ' || coalesce(round(p_montant, 2)::text, '?')
    || ' € NON CONFIRMÉES (dépenses automatiques non relues) — vérifier au point de caisse', p_montant);
  perform interne.l041_journal('cloture_non_confirmee', null, null, null, p_montant, jsonb_build_object('tournee_id', t.id));
  return json_build_object('ok', true);
end $$;
revoke all on function public.liv_cloture_non_confirmee(text, numeric) from public, anon, authenticated;
grant execute on function public.liv_cloture_non_confirmee(text, numeric) to anon;   -- session vérifiée DANS la fonction

create or replace function public.liv_achats_auto(p_date text) returns json
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if p_date is null or p_date !~ '^\d{4}-\d{2}-\d{2}$' then return json_build_object('ok', false, 'erreur', 'date_invalide'); end if;
  return json_build_object('ok', true, 'date', p_date,
    'achats', coalesce((select json_agg(json_build_object('id', a.id, 'cmd_id', a.cmd_id, 'libelle', q.libelle, 'fournisseur', f.nom,
                  'prix_prevu_ht', a.prix_prevu_ht, 'montant_paye_ht', a.montant_paye_ht, 'montant_paye_ttc', a.montant_paye_ttc,
                  'statut', a.statut, 'depense_id', a.depense_id, 'tournee_id', a.tournee_id, 'livreur', a.livreur, 'paye_at', a.paye_at) order by a.id)
                from public.achats_fournisseur a left join public.commande_pieces q on q.id = a.piece_id
                left join public.fournisseurs f on f.id = a.fournisseur_id left join public.commandes c on c.id = a.cmd_id
               where coalesce(a.paye_par, '') like 'auto:%' and (c.date_livraison = p_date or a.paye_at::date = p_date::date)), '[]'::json),
    'alertes', coalesce((select json_agg(json_build_object('id', x.id, 'type', x.type, 'cle', x.cle, 'cmd_id', x.cmd_id, 'message', x.message,
                  'montant', x.montant, 'cree_at', x.cree_at) order by x.cree_at desc)
                from public.drop_alertes x where x.vue_at is null and x.type in ('a_regulariser', 'auto_manuel')), '[]'::json));
end $$;
revoke all on function public.liv_achats_auto(text) from public, anon, authenticated;
grant execute on function public.liv_achats_auto(text) to anon;   -- rôle administrateur vérifié DANS la fonction

create or replace function public.liv_achat_auto_corriger(p_achat bigint, p_montant_ttc numeric, p_motif text) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare a record; v_tva numeric; v_ttc numeric; v_ht numeric; v_motif text := btrim(coalesce(p_motif, '')); v_dep text;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if length(v_motif) < 5 or length(v_motif) > 500 then return json_build_object('ok', false, 'erreur', 'motif_requis'); end if;
  if p_montant_ttc is null or p_montant_ttc <= 0 or p_montant_ttc > 5000 then return json_build_object('ok', false, 'erreur', 'montant_invalide'); end if;
  select * into a from public.achats_fournisseur where id = p_achat for update;
  if not found then return json_build_object('ok', false, 'erreur', 'achat_introuvable'); end if;
  if coalesce(a.paye_par, '') not like 'auto:%' then return json_build_object('ok', false, 'erreur', 'pas_automatique'); end if;
  if a.statut <> 'paye' then return json_build_object('ok', false, 'erreur', 'achat_annule'); end if;
  if interne.l044_caisse_validee(a.id) then return json_build_object('ok', false, 'erreur', 'point_caisse_valide'); end if;
  v_tva := coalesce(a.tva_pct, interne.l041_tva()); v_ttc := round(p_montant_ttc, 2); v_ht := interne.l041_ht(v_ttc, v_tva);
  begin
    update public.achats_fournisseur set montant_paye_ttc = v_ttc, montant_paye_ht = v_ht where id = a.id;
    perform interne.l044_marque(true);
    if a.depense_id is not null then update public.depenses set montant = v_ttc where id = a.depense_id;
    else
      -- (relecture sur 90d6c81, point 2) achat payé SANS dépense (insertion en échec au « livré ») : la dépense de la tournée est
      -- CRÉÉE ici, au montant corrigé (point de caisse validé : refusé plus haut)
      v_dep := 'auto-' || a.id;
      insert into public.depenses (id, date_depense, cat, montant, livreur, comment, mode_paie, tournee_id)
      values (v_dep, to_char(coalesce(a.paye_at, now()), 'YYYY-MM-DD'), 'Achat fournisseur', v_ttc, coalesce(a.livreur, ''),
              '[AUTO] Achat ' || a.cmd_id || ' — dépense créée à la correction (' || v_motif || ')', 'Espèces', a.tournee_id);
      update public.achats_fournisseur set depense_id = v_dep where id = a.id;
      update public.drop_alertes set vue_par = interne.l041_acteur(), vue_at = now() where type = 'a_regulariser' and cle = 'depense:' || a.id;
    end if;
    perform interne.l044_marque(false);
  exception when others then
    perform interne.l044_marque(false);
    return json_build_object('ok', false, 'erreur', case when sqlerrm like '%POINT_CAISSE_VALIDE%' then 'point_caisse_valide' else 'refus_base' end,
                             'detail', left(sqlerrm, 200));
  end;
  perform interne.l041_journal('auto_achat_corrige', a.cmd_id, a.piece_id, a.id, v_ht,
    jsonb_build_object('motif', v_motif, 'avant_ttc', a.montant_paye_ttc, 'avant_ht', a.montant_paye_ht, 'apres_ttc', v_ttc, 'apres_ht', v_ht,
                       'depense_id', coalesce(a.depense_id, v_dep), 'depense_creee', v_dep is not null));
  return json_build_object('ok', true, 'montant_paye_ttc', v_ttc, 'montant_paye_ht', v_ht, 'depense_creee', v_dep is not null);
end $$;
revoke all on function public.liv_achat_auto_corriger(bigint, numeric, text) from public, anon, authenticated;
grant execute on function public.liv_achat_auto_corriger(bigint, numeric, text) to anon;   -- rôle administrateur vérifié DANS la fonction

create or replace function public.liv_achat_auto_annuler(p_achat bigint, p_motif text) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare a record; v_lib text; v_motif text := btrim(coalesce(p_motif, ''));
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if length(v_motif) < 5 or length(v_motif) > 500 then return json_build_object('ok', false, 'erreur', 'motif_requis'); end if;
  select * into a from public.achats_fournisseur where id = p_achat for update;
  if not found then return json_build_object('ok', false, 'erreur', 'achat_introuvable'); end if;
  if coalesce(a.paye_par, '') not like 'auto:%' then return json_build_object('ok', false, 'erreur', 'pas_automatique'); end if;
  if a.statut <> 'paye' then return json_build_object('ok', true, 'deja', true); end if;
  if interne.l044_caisse_validee(a.id) then return json_build_object('ok', false, 'erreur', 'point_caisse_valide'); end if;
  select libelle into v_lib from public.commande_pieces where id = a.piece_id;
  begin
    perform interne.l044_marque(true);
    if a.depense_id is not null then delete from public.depenses where id = a.depense_id; end if;
    perform interne.l044_marque(false);
    update public.achats_fournisseur set statut = 'annule' where id = a.id;
  exception when others then
    perform interne.l044_marque(false);
    return json_build_object('ok', false, 'erreur', case when sqlerrm like '%POINT_CAISSE_VALIDE%' then 'point_caisse_valide' else 'refus_base' end,
                             'detail', left(sqlerrm, 200));
  end;
  perform interne.l041_alerte('a_regulariser', 'annule:' || a.id, a.cmd_id, a.piece_id, a.id,
    'Achat automatique annulé par l''administrateur : ' || coalesce(v_lib, '?') || ' (' || a.cmd_id || ') — coût à revoir, stock non modifié (' || v_motif || ')', a.montant_paye_ttc);
  perform interne.l041_journal('auto_achat_annule', a.cmd_id, a.piece_id, a.id, a.montant_paye_ht,
    jsonb_build_object('motif', v_motif, 'depense_id', a.depense_id, 'montant_paye_ttc', a.montant_paye_ttc));
  return json_build_object('ok', true, 'deja', false);
end $$;
revoke all on function public.liv_achat_auto_annuler(bigint, text) from public, anon, authenticated;
grant execute on function public.liv_achat_auto_annuler(bigint, text) to anon;   -- rôle administrateur vérifié DANS la fonction

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 7. Liste du matin d'une tournée (aucun prix) : même règle que la préparation, dans l'ordre des arrêts
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.liv_liste_matin(p_tournee_id text) returns json
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare t record; s record; c record; p record; ch record; a record; v_cmds text[]; v_src text; v_fid bigint; v_fnom text; v_fadr text;
  v_lignes jsonb := '[]'::jsonb; v_role text := public.session_role(); v_emp text; v_k text;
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
        v_fid := null; v_fnom := null; v_fadr := null; v_src := null;
        select x.id, x.statut, x.fournisseur_id, f.nom, f.adresse into a
          from public.achats_fournisseur x left join public.fournisseurs f on f.id = x.fournisseur_id where x.id = p.achat_id;
        if p.provenance = 'camion' or (p.provenance = 'fournisseur' and a.id is not null and a.statut = 'paye') then
          v_src := 'camion';                                         -- unité réservée, ou article déjà acheté et payé
        elsif p.provenance = 'fournisseur' and a.id is not null and a.statut = 'prevu' then
          v_src := 'acheter'; v_fid := a.fournisseur_id; v_fnom := a.nom; v_fadr := a.adresse;   -- payé au « livré » (préparation)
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
          if v_src = 'camion' then v_cam := v_cam || jsonb_build_object(p.produit_id, coalesce((v_cam ->> p.produit_id)::integer, 0) + 1); end if;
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
        if ch.source = 'camion' then v_cam := v_cam || jsonb_build_object(p.produit_id, coalesce((v_cam ->> p.produit_id)::integer, 0) + 1); end if;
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
grant execute on function public.liv_liste_matin(text) to anon;   -- session vérifiée DANS la fonction

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 8. Auto-contrôle (rien n'est écrit) : déclencheurs branchés, interrupteur présent, ordre des déclencheurs AVANT
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
do $$
begin
  if not exists (select 1 from public.parametres where cle = 'livreur_auto_actif') then
    raise exception 'Auto-contrôle 044 : réglage livreur_auto_actif absent. Migration annulée.'; end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.commandes'::regclass and tgname = 'commandes_auto_044' and not tgisinternal)
     or not exists (select 1 from pg_trigger where tgrelid = 'public.commandes'::regclass and tgname = 'commandes_auto_044_apres' and not tgisinternal)
     or not exists (select 1 from pg_trigger where tgrelid = 'public.commandes'::regclass and tgname = 'commandes_livre_garde' and not tgisinternal) then
    raise exception 'Auto-contrôle 044 : déclencheurs absents. Migration annulée.'; end if;
  -- PostgreSQL exécute les déclencheurs AVANT d'une même table dans l'ordre alphabétique de leur nom
  if not ('commandes_auto_044' < 'commandes_livre_garde') then
    raise exception 'Auto-contrôle 044 : la préparation ne passerait pas avant la garde du livré. Migration annulée.'; end if;
end $$;

commit;
