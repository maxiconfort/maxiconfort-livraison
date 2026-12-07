-- 046 (07/12/2026 ; appli v7.5.213 inchangée sauf le libellé « reconstitué ») : CORRECTIFS DU BÉNÉFICE GLS (la 045 est appliquée : elle n'est pas modifiée ; ses fonctions
-- concernées sont remplacées ici, même nom, même signature).
--
-- 1. REPRISE (public.liv_gls_reprendre) : vérifie et répare la livraison ET le retour avant de fermer l'alerte. Livraison
--    confirmée sans événement « livre » : inscrite ; retour, litige ouvert ou annulation sans événement « retour » après cette
--    livraison : retrait inscrit. L'alerte n'est fermée que si les deux sont en ordre. Une livraison inscrite à la reprise est
--    marquée « reconstituée » (valeurs lues au moment de la reprise, pas à la livraison) : jamais en silence.
-- 2. RÉGULARISATION (interne.l045_gls_completer) : pièce dont le coût figé est simplement INCONNU (pieces_couts coût vide, par ex.
--    pièce du dépôt sans prix de revient ce jour-là) : la source ACTUELLE est consultée (interne.l041_cout_piece). Les coûts connus
--    ne changent jamais ; un achat ANNULÉ reste inconnu.
-- 3. ÉVÉNEMENT DE SECOURS (le calcul a échoué au moment de la livraison) : ce qui est disponible à l'échec est conservé (prix de
--    la commande, coûts pièce par pièce, colis, réglages), chaque élément dans sa propre protection ; ce qui manque est noté dans
--    la nouvelle colonne « secours » (erreur, éléments manquants). La régularisation ne complète plus un élément manquant avec les
--    valeurs actuelles en silence : l'événement devient « reconstitue » et la colonne secours dit quels éléments l'ont été.
--    État « reconstitue » : compté dans le bénéfice, affiché « reconstitué (valeurs actuelles) ».
--    (PR 35, 1er avis) le marqueur PERSISTE : un élément reconstitué (secours.reconstitue_avec), à la reprise ou lors d'une
--    régularisation qui n'a pas pu finir, garde l'état « reconstitue » à toutes les régularisations suivantes, jusqu'à l'affichage.
--    (PR 35, 1er avis) le prix TTC connu à l'échec est TOUJOURS figé, même si la conversion HT échoue : la régularisation calcule
--    le HT depuis ce TTC figé (signalé « vente_ht ») et ne relit le prix actuel que si le TTC lui-même manquait.
-- 4. (PR 35, avis 1 à 4) CYCLE GLS RÉPARÉ EN ENTIER : une seule règle (interne.l046_appliquer) pour le déclencheur et la
--    reprise. Une écriture en panne met en FILE ce qu'elle attendait (gls_suivi_erreur : « attendu », « applique ») ; tant que la
--    file n'est pas reprise, les écritures suivantes y sont ajoutées dans l'ordre (gls_suivi_differe) sans toucher au registre.
--    La reprise rejoue la file dans l'ordre des identifiants du journal (jamais des horodatages), chaque entrée au jour où elle a
--    été apprise, puis note le point atteint (« jusqu_a ») et seulement alors ferme l'alerte (7e avis : seulement
--    si c'est CERTAIN, sinon « cycle_incertain », voir point 7). Chaque nouvelle panne ou mise en file ROUVRE
--    l'alerte gls_suivi:<commande>, même message identique (les autres alertes de la 041 ne changent pas).
-- 5. (PR 35, 5e avis) VALEURS FIGÉES, toutes passées en revue (vente TTC, vente HT, coûts, colis, taux GLS, coût par colis,
--    lignes, jour) : une valeur du jour PERDUE (erreur de lecture d'un réglage, prix absent, calcul en panne) est déclarée
--    manquante (secours.manquant) et, complétée par une valeur actuelle, signalée « reconstitue » (secours.reconstitue_avec). Un
--    réglage simplement ABSENT ce jour-là suit la règle de la 045 (complété quand il est saisi). Commande sans prix : plus de
--    vente figée à 0. Lecture actuelle en erreur pendant la régularisation : rien d'inventé, pas d'interruption.
-- 6. (PR 35, 6e avis) UNE SEULE inscription (interne.l046_livre_inscrire) pour le chemin normal, le secours et la reprise ; vente
--    reconnue (prorata des pièces livrées de interne.l041_marge) par interne.l046_vente_ht, aussi pour reconstruire le HT ; état
--    et bénéfice par interne.l046_etat / interne.l046_benefice ; réglages GLS par interne.l046_reglage_gls. Contrôle de la
--    reprise sur le DERNIER événement du cycle (colonne suivi_etat : retrait par retour de colis ou par litige) ; alerte ouverte
--    même si la trace est perdue.
-- 7. (PR 35, 7e avis) CERTITUDE AVANT TOUT : la reprise ne conclut (écrit, ferme l'alerte) que si le cycle est reconstitué avec
--    certitude. Doute — trace perdue (drop_alertes.trace_perdue, posé par le déclencheur quand le journal ne s'écrit pas),
--    journal d'avant la 046, ou registre rejoué incompatible avec l'état du suivi — : rien n'est écrit, alerte gardée, réponse
--    « cycle_incertain » avec le motif, correction manuelle. Prorata de la vente reconnue calculé depuis les POIDS (ou les NOMBRES)
--    de pièces, arrondi une seule fois (interne.l046_vente_ht, parité avec interne.l041_marge vérifiée par le banc).
-- Aucune valeur commerciale ici (dépôt public).
--
-- RETOUR ARRIÈRE (à exécuter tel quel ; aucune commande, aucun événement n'est supprimé ; joué par outils/test-046-pglite.js) :
--   begin;
--   -- rejouer, tels quels, les blocs « create or replace function interne.l045_gls_suivi », « create or replace function
--   -- interne.l045_gls_completer » et « create or replace function public.liv_gls_reprendre » de la 045 (et leurs « revoke » /
--   -- « grant ») ;
--   -- ensuite seulement :
--   drop function if exists interne.l046_cout_piece_regul(bigint), interne.l046_gls_secours(text, numeric, jsonb, date, text),
--     interne.l046_gls_secours(text, numeric, jsonb, date, text, jsonb), interne.l046_appliquer(text, text[], date, text[], jsonb),
--     interne.l046_appliquer(text, text[], date, text[], jsonb, text), interne.l046_attente(text), interne.l046_point_repris(text),
--     interne.l046_livre_inscrire(text, date, text, text, jsonb), interne.l046_vente_ht(text, numeric), interne.l046_reglage_gls(text),
--     interne.l046_etat(boolean, numeric, numeric, boolean, boolean), interne.l046_benefice(text, numeric, numeric, numeric, integer, numeric);
--   -- les colonnes gls_benefice_evenements.secours, suivi_etat et drop_alertes.trace_perdue peuvent rester (lues par rien d'autre)
--   commit;

begin;

do $$
begin
  if to_regprocedure('interne.l045_gls_livre_inserer(text, date)') is null or to_regprocedure('interne.l045_cout_piece(bigint)') is null
     or to_regprocedure('public.liv_gls_reprendre(text)') is null then
    raise exception 'Contrôle 046 : migration 045 absente — l''appliquer d''abord. Migration annulée.';
  end if;
end $$;

-- éléments perdus ou reconstitués d'un événement : { erreur, manquant: [...], reconstitue_avec: [...], reprise, at }
alter table public.gls_benefice_evenements add column if not exists secours jsonb;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 2. Coût d'une pièce pour la RÉGULARISATION : coût effectif (045) ; s'il est simplement inconnu, la source actuelle
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function interne.l046_cout_piece_regul(p_piece bigint, out cout numeric, out source text)
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare h record;
begin
  select * into h from interne.l045_cout_piece(p_piece);
  cout := h.cout; source := h.source;
  if cout is not null or source = 'achat_annule' then return; end if;   -- connu, ou achat annulé : jamais remplacé
  select * into h from interne.l041_cout_piece(p_piece);                 -- inconnu : achat payé, tampon, camion, revient ACTUELS
  cout := h.cout; source := h.source;
end $$;
revoke all on function interne.l046_cout_piece_regul(bigint) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 3. INSCRIPTION D'UNE LIVRAISON GLS : UNE SEULE fonction pour le chemin normal, le secours et la reprise (PR 35, 6e avis : plus
--    aucune règle recopiée). Mêmes sources que la 045 : vente reconnue de interne.l041_marge (prorata des pièces livrées),
--    lignes (interne.l045_lignes), coûts pièce par pièce (interne.l045_pieces_figer), colis (interne.l045_colis), réglages GLS
--    (interne.l046_reglage_gls). Chaque élément est protégé ; une ERREUR sur un élément le déclare manquant (secours.manquant).
--    p_err nul (chemin normal, reprise) : une erreur fait échouer l'inscription (le déclencheur passe alors au secours, journalisé
--    et alerté ; la reprise est refusée, file intacte). p_err non nul (secours) : inscription « incomplet » avec ce qui reste.
--    Prix absent : vente manquante (jamais 0), sans erreur.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
drop function if exists interne.l046_gls_secours(text, numeric, jsonb, date, text);
drop function if exists interne.l046_gls_secours(text, numeric, jsonb, date, text, jsonb);
-- état du suivi GLS au moment de l'événement (« livre », « retour »…) : distingue un retrait par retour de colis (une
-- relivraison est alors possible) d'un retrait par litige ou annulation (colis toujours chez le client)
alter table public.gls_benefice_evenements add column if not exists suivi_etat text;
-- (PR 35, 7e avis) l'alerte GLS porte la perte d'une trace (journal en panne) : la reprise ne conclut jamais sur un cycle incertain
alter table public.drop_alertes add column if not exists trace_perdue boolean;

-- réglage GLS avec les bornes de la 045 (absent, illisible ou hors bornes → null) ; une ERREUR de lecture remonte à l'appelant
create or replace function interne.l046_reglage_gls(p_cle text) returns numeric
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare v numeric := interne.l041_reglage(p_cle);
begin
  if p_cle = 'benefice_taux_charges_gls_pct' and v is not null and (v < 0 or v >= 100) then return null; end if;
  if p_cle = 'gls_cout_colis_ht' and v is not null and v < 0 then return null; end if;
  return v;
end $$;
revoke all on function interne.l046_reglage_gls(text) from public, anon, authenticated;

-- vente HT RECONNUE pour un prix TTC (PR 35, 7e avis : prorata calculé depuis les POIDS ou les NOMBRES de pièces, AVANT tout
-- arrondi). Règle de interne.l041_marge, au calcul près : HT = interne.l041_ht(TTC, TVA de la 041) ; commande non découpée : tout
-- le HT ; découpée : HT × poids des pièces livrées / poids de toutes (poids = prix catalogue > 0 du produit), à défaut
-- HT × pièces livrées / pièces, arrondi UNE fois au centime. Même résultat que interne.l041_marge pour le prix courant (épreuve
-- de parité du banc 046, section 19) ; pour un TTC figé, même règle appliquée à ce TTC. TTC inconnu : null.
create or replace function interne.l046_vente_ht(p_cmd text, p_ttc numeric) returns numeric
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare v_ht numeric; v_poids_tot numeric := 0; v_poids_liv numeric := 0; v_n_tot integer := 0; v_n_liv integer := 0; p record; v_w numeric;
begin
  if p_ttc is null then return null; end if;
  v_ht := interne.l041_ht(p_ttc, coalesce(interne.l041_reglage('drop_tva_pct'), 20));   -- TVA : expression de interne.l041_marge
  for p in select q.produit_id, q.livraison from public.commande_pieces q where q.cmd_id = p_cmd loop
    v_w := coalesce((select x.prix from public.produits x where x.id = p.produit_id and x.prix > 0), 0);
    v_poids_tot := v_poids_tot + v_w; v_n_tot := v_n_tot + 1;
    if coalesce(p.livraison, 'livree') = 'livree' then v_poids_liv := v_poids_liv + v_w; v_n_liv := v_n_liv + 1; end if;
  end loop;
  return case when v_n_tot = 0 then v_ht
              when v_poids_tot > 0 then round(v_ht * v_poids_liv / v_poids_tot, 2)
              else round(v_ht * v_n_liv / v_n_tot, 2) end;
end $$;
revoke all on function interne.l046_vente_ht(text, numeric) from public, anon, authenticated;

-- ÉTAT et BÉNÉFICE d'une livraison GLS : une seule écriture de la règle (inscription et régularisation)
create or replace function interne.l046_etat(p_incomplet boolean, p_tx numeric, p_ch numeric, p_reconstitue boolean, p_estime boolean) returns text
language sql immutable set search_path = pg_catalog as $$
  select case when p_incomplet then 'incomplet' when p_tx is null then 'reglage_manquant' when p_ch is null then 'reglage_gls_manquant'
              when p_reconstitue then 'reconstitue' when p_estime then 'estime' else 'complet' end $$;
revoke all on function interne.l046_etat(boolean, numeric, numeric, boolean, boolean) from public, anon, authenticated;
create or replace function interne.l046_benefice(p_etat text, p_vht numeric, p_tx numeric, p_cout numeric, p_colis integer, p_ch numeric) returns numeric
language sql immutable set search_path = pg_catalog as $$
  select case when p_etat in ('complet', 'estime', 'reconstitue') then round(p_vht * (1 - p_tx / 100) - p_cout - p_colis * p_ch, 2) end $$;
revoke all on function interne.l046_benefice(text, numeric, numeric, numeric, integer, numeric) from public, anon, authenticated;

create or replace function interne.l046_livre_inscrire(p_cmd text, p_jour date, p_err text, p_suivi text, p_trace jsonb) returns bigint
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare v_vttc numeric; v_vht numeric; b0 jsonb; v_lignes jsonb; v_pieces jsonb; v_cout numeric; v_inc integer; v_nb integer;
  v_tx numeric; v_ch numeric; v_manque text[] := '{}'; v_erreurs text[] := '{}'; v_etat text; v_id bigint; v_estime boolean := false;
begin
  select prix into v_vttc from public.commandes where id = p_cmd;
  if v_vttc is null then v_manque := array_append(v_manque, 'vente');   -- donnée absente, pas une erreur
  else
    begin v_vht := interne.l046_vente_ht(p_cmd, v_vttc);
    exception when others then v_vht := null; v_manque := array_append(v_manque, 'vente_ht'); v_erreurs := array_append(v_erreurs, 'vente_ht : ' || sqlerrm); end;
  end if;
  begin b0 := interne.l045_benefice_cmd(p_cmd, 0, 0); v_estime := b0 ->> 'etat' = 'estime';
  exception when others then v_erreurs := array_append(v_erreurs, 'estimation : ' || sqlerrm); end;
  begin v_lignes := interne.l045_lignes(p_cmd);
  exception when others then v_lignes := null; v_manque := array_append(v_manque, 'lignes'); v_erreurs := array_append(v_erreurs, 'lignes : ' || sqlerrm); end;
  begin v_pieces := interne.l045_pieces_figer(p_cmd, v_lignes);
    select coalesce(round(sum((x ->> 'cout')::numeric), 2), 0), count(*) filter (where x ->> 'cout' is null) into v_cout, v_inc from jsonb_array_elements(v_pieces) x;
  exception when others then v_pieces := null; v_cout := null; v_inc := null; v_manque := array_append(v_manque, 'couts'); v_erreurs := array_append(v_erreurs, 'couts : ' || sqlerrm); end;
  begin v_nb := interne.l045_colis(v_lignes, null, null);
  exception when others then v_nb := null; v_manque := array_append(v_manque, 'colis'); v_erreurs := array_append(v_erreurs, 'colis : ' || sqlerrm); end;
  -- réglage ABSENT : règle de la 045 (complété quand il est saisi) ; ERREUR de lecture : valeur du jour perdue, déclarée manquante
  begin v_tx := interne.l046_reglage_gls('benefice_taux_charges_gls_pct');
  exception when others then v_tx := null; v_manque := array_append(v_manque, 'taux'); v_erreurs := array_append(v_erreurs, 'taux : ' || sqlerrm); end;
  begin v_ch := interne.l046_reglage_gls('gls_cout_colis_ht');
  exception when others then v_ch := null; v_manque := array_append(v_manque, 'colis_ht'); v_erreurs := array_append(v_erreurs, 'colis_ht : ' || sqlerrm); end;
  if p_err is null and cardinality(v_erreurs) > 0 then
    raise exception 'inscription GLS de % : %', p_cmd, array_to_string(v_erreurs, ' ; ');   -- chemin normal : le secours prend le relais
  end if;
  v_etat := interne.l046_etat(p_err is not null or v_vht is null or v_inc is null or v_inc > 0 or v_nb is null, v_tx, v_ch, false, v_estime);
  insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht,
                                              benefice, etat, couts_pieces, lignes_figees, suivi_etat, secours)
  values (p_cmd, 'livre', p_jour, v_vttc, v_vht, v_cout, v_inc, v_nb,
          case when v_ch is not null and v_nb is not null then round(v_nb * v_ch, 2) end, v_tx, v_ch,
          interne.l046_benefice(v_etat, v_vht, v_tx, v_cout, v_nb, v_ch),
          v_etat, v_pieces, v_lignes, p_suivi,
          case when p_err is not null or cardinality(v_manque) > 0
               then jsonb_build_object('erreur', coalesce(p_err, 'prix absent'), 'manquant', to_jsonb(v_manque), 'at', now()) end)
  returning id into v_id;
  if p_trace is not null then   -- reprise : valeurs lues À LA REPRISE, marquées « reconstitue », jamais en silence
    update public.gls_benefice_evenements set etat = case when etat in ('complet', 'estime') then 'reconstitue' else etat end,
           secours = coalesce(secours, '{}'::jsonb) || p_trace || jsonb_build_object('reprise', true,
                       'reconstitue_avec', jsonb_build_array('vente', 'couts', 'colis', 'reglages'), 'reconstitue_at', now())
     where id = v_id;
  end if;
  return v_id;
end $$;
revoke all on function interne.l046_livre_inscrire(text, date, text, text, jsonb) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- (PR 35, 4e avis) FILE DU CYCLE GLS : une seule règle, appliquée À L'IDENTIQUE par le déclencheur et par la reprise.
-- Chaque écriture de la commande donne une liste ORDONNÉE d'événements attendus (« attendu ») :
--   « livre »             : passage du suivi à « livre » ;
--   « retour »            : passage à « retour », ouverture (ou réouverture) d'un litige, annulation ;
--   « retour_avec_livre » : litige DÉJÀ ouvert quand la livraison est confirmée (retrait seulement si la livraison est inscrite).
-- interne.l046_appliquer applique cette liste au registre : livraison inscrite seulement si le dernier événement n'est pas une
-- livraison ; retrait seulement si le dernier événement est une livraison (valeurs FIGÉES de celle-ci).
-- PANNE : la liste non appliquée est journalisée (gls_suivi_erreur, avec « applique » si le secours a inscrit la livraison).
-- Tant qu'une entrée reste à appliquer (interne.l046_attente), les écritures suivantes n'écrivent RIEN au registre : leur liste
-- est mise en file (gls_suivi_differe), dans l'ordre des identifiants du journal (jamais des horodatages). La reprise rejoue la
-- file dans cet ordre, chaque entrée datée du jour où elle a été apprise, puis note le point atteint (gls_suivi_repris,
-- « jusqu_a »). Ainsi livraison, retour, relivraison, pannes à chaque étape et reprise à tout moment donnent le même registre
-- que sans panne (banc 046, section 16 : toutes les séquences énumérées).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
drop function if exists interne.l046_appliquer(text, text[], date, text[], jsonb);
create or replace function interne.l046_appliquer(p_cmd text, p_attendu text[], p_jour date, p_deja text[], p_trace jsonb, p_suivi text) returns integer[]
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
-- p_deja : éléments déjà appliqués par le secours (comptés, pas réécrits) ; p_trace non nul = reprise (livraison « reconstitue ») ;
-- p_suivi : état du suivi GLS de l'écriture d'origine (noté sur l'événement)
declare d record; n text; v_l integer := 0; v_r integer := 0; v_livre_ici boolean := false;
begin
  foreach n in array coalesce(p_attendu, '{}'::text[]) loop
    if n = any (coalesce(p_deja, '{}'::text[])) then
      if n = 'livre' then v_livre_ici := true; end if;
      continue;
    end if;
    select * into d from public.gls_benefice_evenements where cmd_id = p_cmd order by id desc limit 1;
    if n = 'livre' then
      if d.nature is distinct from 'livre' then
        perform interne.l046_livre_inscrire(p_cmd, p_jour, null, p_suivi, p_trace); v_l := v_l + 1; v_livre_ici := true;
      end if;
    elsif n = 'retour' or (n = 'retour_avec_livre' and v_livre_ici) then
      if d.nature = 'livre' then
        insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht, benefice, etat, suivi_etat)
        values (p_cmd, 'retour', p_jour, d.vente_ttc, d.vente_ht, d.cout_ht, d.cout_inconnu, d.colis, d.gls_ht, d.taux_pct, d.colis_ht, d.benefice, d.etat, p_suivi);
        v_r := v_r + 1;
      end if;
    end if;
  end loop;
  return array[v_l, v_r];
end $$;
revoke all on function interne.l046_appliquer(text, text[], date, text[], jsonb, text) from public, anon, authenticated;

-- point atteint par la dernière reprise (identifiant du journal), 0 sinon
create or replace function interne.l046_point_repris(p_cmd text) returns bigint
language sql stable security definer set search_path = public, interne, pg_catalog as $$
  select coalesce(max((j.details ->> 'jusqu_a')::bigint), 0) from public.drop_journal j
   where j.action = 'gls_suivi_repris' and j.cmd_id = p_cmd and j.details ? 'jusqu_a' $$;
revoke all on function interne.l046_point_repris(text) from public, anon, authenticated;

-- une entrée de la file reste-t-elle à appliquer ? (journal d'avant la 046, sans « attendu » : seulement s'il n'y a aucune
-- livraison inscrite). Lecture seule.
create or replace function interne.l046_attente(p_cmd text) returns boolean
language sql stable security definer set search_path = public, interne, pg_catalog as $$
  select exists (select 1 from public.drop_journal j
                  where j.cmd_id = p_cmd and j.action in ('gls_suivi_erreur', 'gls_suivi_differe') and j.id > interne.l046_point_repris(p_cmd)
                    and ((jsonb_typeof(j.details -> 'attendu') = 'array'
                          and exists (select 1 from jsonb_array_elements_text(j.details -> 'attendu') x
                                       where not coalesce(j.details -> 'applique', '[]'::jsonb) ? x))
                         or (not coalesce(j.details, '{}'::jsonb) ? 'attendu'
                             and not exists (select 1 from public.gls_benefice_evenements e where e.cmd_id = p_cmd and e.nature = 'livre')))) $$;
revoke all on function interne.l046_attente(text) from public, anon, authenticated;

-- déclencheur GLS (045) : même règle que la 045, appliquée par interne.l046_appliquer ; file d'attente ; secours (point 3)
create or replace function interne.l045_gls_suivi() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
-- RÈGLE : le suivi GLS ne bloque JAMAIS l'enregistrement d'une livraison (045). Tout est dans des blocs protégés.
declare v_jour date := (now() at time zone 'Europe/Paris')::date;
  v_fermes text[] := array['indemnise','refuse','clos','close','cloture','resolu','termine','ferme']; v_err text;
  v_livre_tr boolean; v_retour_tr boolean; v_attendu text[] := '{}'; v_attente boolean; v_applique text[] := '{}'; v_trace_ok boolean := false;
begin
  if upper(coalesce(nullif(btrim(new.transporteur), ''), 'RANOU')) <> 'GLS' then return null; end if;
  v_livre_tr := coalesce(new.gls_livraison_etat, '') = 'livre' and coalesce(old.gls_livraison_etat, '') <> 'livre';
  v_retour_tr := (coalesce(new.gls_livraison_etat, '') = 'retour' and coalesce(old.gls_livraison_etat, '') <> 'retour')
         or (coalesce(new.litige_statut, '') <> '' and lower(new.litige_statut) <> all (v_fermes)
             and (coalesce(old.litige_statut, '') = '' or lower(old.litige_statut) = any (v_fermes)))
         or (coalesce(new.statut, '') in ('annulé', 'annule') and coalesce(old.statut, '') not in ('annulé', 'annule'));
  if v_livre_tr then v_attendu := array_append(v_attendu, 'livre'); end if;
  if v_retour_tr then v_attendu := array_append(v_attendu, 'retour');
  elsif v_livre_tr and coalesce(new.litige_statut, '') <> '' and lower(new.litige_statut) <> all (v_fermes) then
    v_attendu := array_append(v_attendu, 'retour_avec_livre');   -- litige DÉJÀ ouvert à la livraison
  end if;
  if cardinality(v_attendu) = 0 then return null; end if;
  begin
    v_attente := interne.l046_attente(new.id);
    if v_attente then
      -- une entrée attend sa reprise : rien n'est écrit au registre (l'ordre serait faux) ; mise en file, alerte (ré)ouverte
      perform interne.l041_journal('gls_suivi_differe', new.id, null, null, null,
        jsonb_build_object('attendu', to_jsonb(v_attendu), 'suivi', new.gls_livraison_etat));
      update public.drop_alertes set vue_par = null, vue_at = null, cree_at = now()
       where type = 'a_regulariser' and cle = 'gls_suivi:' || new.id and vue_at is not null;
    else
      perform interne.l046_appliquer(new.id, v_attendu, v_jour, null, null, new.gls_livraison_etat);
    end if;
  exception when others then
    v_err := left(sqlerrm, 200);
    -- SECOURS (pas de file en attente) : livraison inscrite « incomplète » avec ce qui est disponible
    begin
      if v_attente is false and 'livre' = any (v_attendu)
         and (select nature from public.gls_benefice_evenements where cmd_id = new.id order by id desc limit 1) is distinct from 'livre' then
        perform interne.l046_livre_inscrire(new.id, v_jour, v_err, new.gls_livraison_etat, null);   -- MÊME fonction que le chemin normal
        v_applique := array['livre'];
      end if;
    exception when others then
      raise warning '046 : secours GLS de % non enregistré (%)', new.id, v_err;   -- jamais bloquant ; la file le répare
    end;
    begin   -- trace dans la file (ce qui reste à appliquer)
      perform interne.l041_journal('gls_suivi_erreur', new.id, null, null, null,
        jsonb_build_object('erreur', v_err, 'attendu', to_jsonb(v_attendu), 'applique', to_jsonb(v_applique), 'suivi', new.gls_livraison_etat));
      v_trace_ok := true;
    exception when others then raise warning '046 : trace du suivi GLS de % impossible (%)', new.id, v_err;
    end;
    begin   -- (PR 35, 6e avis) alerte dans son PROPRE bloc : ouverte même si la trace n'a pas pu s'écrire ; (ré)ouverte même message (3e avis)
      perform interne.l041_alerte('a_regulariser', 'gls_suivi:' || new.id, new.id, null, null,
        'À régulariser : suivi GLS de ' || new.id || ' non calculé (' || v_err || ') — livraison enregistrée ; bouton « Reprendre »', null);
      -- (PR 35, 7e avis) trace PERDUE (journal en panne) : l'alerte le porte (trace_perdue) ; la reprise refusera alors de
      -- conclure (cycle incertain, correction manuelle). Alerte déjà vue : rouverte avec l'état de CETTE panne ; encore ouverte : cumul.
      update public.drop_alertes set trace_perdue = case when vue_at is not null then not v_trace_ok else coalesce(trace_perdue, false) or not v_trace_ok end,
             cree_at = case when vue_at is not null then now() else cree_at end, vue_par = null, vue_at = null
       where type = 'a_regulariser' and cle = 'gls_suivi:' || new.id;
    exception when others then raise warning '046 : alerte du suivi GLS de % impossible (%)', new.id, v_err;
    end;
  end;
  return null;
end $$;
revoke all on function interne.l045_gls_suivi() from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 2 et 3. Régularisation : complète l'INCONNU (source actuelle), garde le connu, signale tout élément reconstitué
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function interne.l045_gls_completer(p_livre bigint) returns void
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare e record; v_est boolean; v_tx numeric; v_ch numeric; v_cout numeric := 0; v_inc integer := 0; v_vht numeric; v_vttc numeric; v_colis integer;
  v_etat text; v_neuves jsonb := '[]'::jsonb; v_p jsonb; v_c numeric; v_pid text; v_pc record; v_lignes jsonb; v_pieces jsonb;
  v_recon text[] := '{}'; v_recon_avant text[] := '{}';
begin
  select * into e from public.gls_benefice_evenements where id = p_livre and nature = 'livre' for update;
  if not found or e.benefice is not null then return; end if;
  -- (PR 35) éléments DÉJÀ reconstitués (reprise, régularisation précédente) : le marqueur persiste jusqu'à l'affichage
  if jsonb_typeof(e.secours -> 'reconstitue_avec') = 'array' then
    select coalesce(array_agg(x), '{}') into v_recon_avant from jsonb_array_elements_text(e.secours -> 'reconstitue_avec') x;
  end if;
  -- réglages : valeur figée ; sinon réglage ACTUEL (règle de la 045 pour un réglage absent ce jour-là). (PR 35, 5e avis) Valeur
  -- du jour PERDUE (erreur de lecture au secours, secours.manquant) : complétée mais SIGNALÉE « reconstitué ». Lecture actuelle
  -- en erreur : rien n'est inventé (reste « réglage manquant »), la régularisation ne s'arrête pas.
  v_tx := e.taux_pct;
  if v_tx is null then
    begin v_tx := interne.l046_reglage_gls('benefice_taux_charges_gls_pct'); exception when others then v_tx := null; end;
    if v_tx is not null and coalesce(e.secours -> 'manquant', '[]'::jsonb) ? 'taux' then v_recon := array_append(v_recon, 'taux'); end if;
  end if;
  v_ch := e.colis_ht;
  if v_ch is null then
    begin v_ch := interne.l046_reglage_gls('gls_cout_colis_ht'); exception when others then v_ch := null; end;
    if v_ch is not null and coalesce(e.secours -> 'manquant', '[]'::jsonb) ? 'colis_ht' then v_recon := array_append(v_recon, 'colis_ht'); end if;
  end if;
  v_lignes := e.lignes_figees;
  if v_lignes is null then v_lignes := interne.l045_lignes(e.cmd_id); v_recon := array_append(v_recon, 'lignes'); end if;
  v_vht := e.vente_ht; v_vttc := e.vente_ttc;
  if v_vht is null and v_vttc is not null then   -- (PR 35) TTC FIGÉ : HT RECONNU calculé depuis lui (même fonction que l'inscription :
    -- TVA et prorata des pièces livrées de interne.l041_marge, 6e avis), signalé ; jamais le prix actuel
    begin v_vht := interne.l046_vente_ht(e.cmd_id, v_vttc); exception when others then v_vht := null; end;
    if v_vht is not null then v_recon := array_append(v_recon, 'vente_ht'); end if;
  elsif v_vht is null then   -- vente non figée du tout : prix ACTUEL (même fonction), signalé ; toujours sans prix : rien d'inventé
    select prix into v_vttc from public.commandes where id = e.cmd_id;
    begin v_vht := interne.l046_vente_ht(e.cmd_id, v_vttc); exception when others then v_vht := null; end;
    if v_vht is null then v_vttc := null; end if;
    if v_vht is not null then v_recon := array_append(v_recon, 'vente'); end if;
  end if;
  v_colis := coalesce(e.colis, interne.l045_colis(v_lignes, null, null));
  if e.colis is null and v_colis is not null and coalesce(e.secours -> 'manquant', '[]'::jsonb) ? 'colis' then v_recon := array_append(v_recon, 'colis'); end if;
  v_pieces := e.couts_pieces;
  if v_pieces is null then v_pieces := interne.l045_pieces_figer(e.cmd_id, v_lignes); v_recon := array_append(v_recon, 'couts'); end if;
  for v_p in select x.value from jsonb_array_elements(v_pieces) x loop
    if v_p ->> 'cout' is null then
      v_c := null;
      if v_p ->> 'piece_id' is not null then
        select * into v_pc from interne.l046_cout_piece_regul((v_p ->> 'piece_id')::bigint); v_c := v_pc.cout;   -- (046, 2)
      else
        v_pid := coalesce(v_p ->> 'produit_id', interne.l045_produit_sur(null, v_p ->> 'libelle'));
        if v_pid is not null then
          select case when count(*) filter (where y ->> 'cout' is null) = 0 then sum((y ->> 'cout')::numeric) end into v_c
            from jsonb_array_elements(interne.l045_couts_pieces_de(jsonb_build_array(jsonb_build_object('produitId', v_pid, 'qte', 1)))) y;
          v_c := v_c * greatest(coalesce((v_p ->> 'qte')::integer, 1), 1);
        end if;
      end if;
      if v_c is not null then v_p := v_p || jsonb_build_object('cout', v_c, 'complete', true); end if;
    end if;
    if v_p ->> 'cout' is null then v_inc := v_inc + 1; else v_cout := v_cout + (v_p ->> 'cout')::numeric; end if;
    v_neuves := v_neuves || jsonb_build_array(v_p);
  end loop;
  v_cout := round(v_cout, 2);
  begin v_est := e.etat = 'estime' or interne.l045_benefice_cmd(e.cmd_id, 0, 0) ->> 'etat' = 'estime';
  exception when others then v_est := e.etat = 'estime'; end;
  v_etat := interne.l046_etat(v_inc > 0 or v_colis is null or v_vht is null, v_tx, v_ch,
                              cardinality(v_recon) > 0 or cardinality(v_recon_avant) > 0 or e.etat = 'reconstitue', v_est);
  update public.gls_benefice_evenements set vente_ttc = v_vttc, vente_ht = v_vht, colis = v_colis, cout_ht = v_cout, cout_inconnu = v_inc,
         couts_pieces = v_neuves, taux_pct = v_tx, colis_ht = v_ch, gls_ht = case when v_ch is not null and v_colis is not null then round(v_colis * v_ch, 2) end,
         benefice = interne.l046_benefice(v_etat, v_vht, v_tx, v_cout, v_colis, v_ch),
         etat = v_etat,
         secours = case when cardinality(v_recon) > 0 then coalesce(e.secours, '{}'::jsonb)
                          || jsonb_build_object('reconstitue_avec', (select to_jsonb(array_agg(distinct x)) from unnest(v_recon_avant || v_recon) x),
                                                'reconstitue_at', now()) else e.secours end
   where id = e.id;
  perform interne.l041_journal('gls_benefice_complete', e.cmd_id, null, null, null,
    jsonb_build_object('evenement', e.id, 'avant', to_jsonb(e), 'apres', (select to_jsonb(x) from public.gls_benefice_evenements x where x.id = e.id),
                       'reconstitue_avec', to_jsonb(v_recon)))
   where (select to_jsonb(x) from public.gls_benefice_evenements x where x.id = e.id) is distinct from to_jsonb(e);
  update public.gls_benefice_evenements x set vente_ttc = l.vente_ttc, vente_ht = l.vente_ht, colis = l.colis, cout_ht = l.cout_ht, cout_inconnu = l.cout_inconnu,
         taux_pct = l.taux_pct, colis_ht = l.colis_ht, gls_ht = l.gls_ht, benefice = l.benefice, etat = l.etat
    from public.gls_benefice_evenements l
   where l.id = e.id and x.cmd_id = e.cmd_id and x.nature = 'retour' and x.id > e.id and x.benefice is null
     and not exists (select 1 from public.gls_benefice_evenements y where y.cmd_id = e.cmd_id and y.nature = 'livre' and y.id > e.id and y.id < x.id);
end $$;
revoke all on function interne.l045_gls_completer(bigint) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 1. Reprise : TOUT le cycle réparé (file rejouée dans l'ordre, chaque entrée à son jour) avant de fermer l'alerte.
--    (PR 35, 7e avis) PRINCIPE : la reprise ne conclut que sur une CERTITUDE. En cas de doute — trace perdue (alerte marquée
--    trace_perdue), journal d'avant la 046 (sans « attendu »), ou registre rejoué qui ne correspond pas à l'état actuel du suivi
--    (événement manquant sans trace : relivraison, retour, livraison d'avant la 046) — elle n'écrit RIEN (rejeu annulé), garde
--    l'alerte ouverte et répond « cycle_incertain » avec le motif : correction manuelle (puis l'administrateur marque l'alerte vue).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.liv_gls_reprendre(p_cmd text) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare c record; j record; v_err text; v_retour_attendu boolean; v_point bigint; v_jusqu bigint; v_n integer[];
  v_livres integer := 0; v_retours integer := 0; v_entrees integer := 0; v_jour date; v_jret date; v_der record; v_liv record;
  v_motif text;
  v_fermes text[] := array['indemnise','refuse','clos','close','cloture','resolu','termine','ferme'];
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  select * into c from public.commandes where id = p_cmd for update;   -- sérialise avec le déclencheur (même ligne)
  if not found then return json_build_object('ok', false, 'erreur', 'commande_introuvable'); end if;
  if upper(coalesce(nullif(btrim(c.transporteur), ''), 'RANOU')) <> 'GLS' then return json_build_object('ok', false, 'erreur', 'pas_gls'); end if;
  v_retour_attendu := coalesce(c.gls_livraison_etat, '') = 'retour' or coalesce(c.statut, '') in ('annulé', 'annule')
                      or (coalesce(c.litige_statut, '') <> '' and lower(c.litige_statut) <> all (v_fermes));
  v_point := interne.l046_point_repris(p_cmd);
  -- doutes connus AVANT tout rejeu
  if exists (select 1 from public.drop_alertes where type = 'a_regulariser' and cle = 'gls_suivi:' || p_cmd and vue_at is null and trace_perdue) then
    v_motif := 'trace_perdue';
  elsif exists (select 1 from public.drop_journal x where x.cmd_id = p_cmd and x.action in ('gls_suivi_erreur', 'gls_suivi_differe') and x.id > v_point
                  and jsonb_typeof(x.details -> 'attendu') is distinct from 'array') then
    v_motif := 'journal_ancien';
  end if;
  if v_motif is not null then
    perform interne.l041_journal('gls_suivi_reprise_incertaine', p_cmd, null, null, null, jsonb_build_object('motif', v_motif));
    return json_build_object('ok', false, 'erreur', 'cycle_incertain', 'motif', v_motif);   -- rien rejoué, alerte gardée
  end if;
  begin
    -- la FILE, dans l'ordre du journal : même règle que le déclencheur, chaque entrée au jour où elle a été apprise
    for j in select x.id, x.cree_at, x.details from public.drop_journal x
              where x.cmd_id = p_cmd and x.action in ('gls_suivi_erreur', 'gls_suivi_differe') and x.id > v_point order by x.id loop
      v_n := interne.l046_appliquer(p_cmd,
               array(select jsonb_array_elements_text(j.details -> 'attendu')), (j.cree_at at time zone 'Europe/Paris')::date,
               array(select jsonb_array_elements_text(coalesce(j.details -> 'applique', '[]'::jsonb))), jsonb_build_object('journal', j.id),
               j.details ->> 'suivi');
      if v_n[1] > 0 then v_jour := (j.cree_at at time zone 'Europe/Paris')::date; end if;
      if v_n[2] > 0 then v_jret := (j.cree_at at time zone 'Europe/Paris')::date; end if;
      v_livres := v_livres + v_n[1]; v_retours := v_retours + v_n[2]; v_entrees := v_entrees + 1; v_jusqu := j.id;
    end loop;
    -- CONTRÔLE de cohérence du registre rejoué avec l'état actuel du suivi (dernier événement du cycle)
    select * into v_der from public.gls_benefice_evenements where cmd_id = p_cmd order by id desc limit 1;
    if coalesce(c.gls_livraison_etat, '') = 'livre' and v_der.nature is distinct from 'livre' then
      if v_der.id is null then v_motif := 'livraison_sans_trace';                          -- livrée, aucune livraison inscrite
      elsif v_der.suivi_etat = 'retour' then v_motif := 'relivraison_sans_trace';          -- colis revenu puis relivré
      elsif v_der.suivi_etat is null then v_motif := 'retrait_d_origine_inconnue';         -- événement d'avant ce correctif
      end if;                                                                               -- retrait par litige : colis chez le client
    elsif v_retour_attendu and v_der.nature = 'livre' then
      v_motif := 'retour_sans_trace';
    end if;
    if v_motif is not null then raise exception using errcode = 'P0001', message = 'gls_cycle_incertain', detail = v_motif; end if;
    if v_entrees = 0 and v_der.id is null and coalesce(c.gls_livraison_etat, '') not in ('livre', 'retour') then
      return json_build_object('ok', false, 'erreur', 'livraison_non_confirmee');   -- rien à réparer, alerte gardée
    end if;
  exception when others then
    v_err := left(sqlerrm, 200);
    if v_err = 'gls_cycle_incertain' then   -- rejeu ANNULÉ (aucune écriture), alerte gardée
      perform interne.l041_journal('gls_suivi_reprise_incertaine', p_cmd, null, null, null, jsonb_build_object('motif', v_motif));
      return json_build_object('ok', false, 'erreur', 'cycle_incertain', 'motif', v_motif);
    end if;
    perform interne.l041_journal('gls_suivi_reprise_echec', p_cmd, null, null, null, jsonb_build_object('erreur', v_err));
    return json_build_object('ok', false, 'erreur', 'reprise_impossible', 'detail', v_err);   -- alerte gardée, file intacte
  end;
  if v_entrees > 0 then
    perform interne.l041_journal('gls_suivi_repris', p_cmd, null, null, null,
      jsonb_build_object('jusqu_a', v_jusqu, 'entrees', v_entrees, 'livraisons', v_livres, 'retours', v_retours, 'jour', v_jour, 'jour_retour', v_jret));
  end if;
  -- CERTITUDE : registre conforme à l'état du suivi, file vide → l'alerte est fermée
  update public.drop_alertes set vue_par = interne.l041_acteur(), vue_at = now() where type = 'a_regulariser' and cle = 'gls_suivi:' || p_cmd and vue_at is null;
  select * into v_liv from public.gls_benefice_evenements where cmd_id = p_cmd and nature = 'livre' order by id desc limit 1;
  return json_build_object('ok', true, 'deja', v_livres = 0 and v_retours = 0, 'livraison_creee', v_livres > 0, 'retour_cree', v_retours > 0,
                           'livraisons_creees', v_livres, 'retours_crees', v_retours, 'entrees_rejouees', v_entrees,
                           'evenement', v_liv.id, 'jour', v_liv.jour, 'jour_retour', v_jret, 'etat', v_liv.etat);
end $$;
revoke all on function public.liv_gls_reprendre(text) from public, anon, authenticated;
grant execute on function public.liv_gls_reprendre(text) to anon;   -- rôle administrateur vérifié DANS la fonction

-- Auto-contrôle (rien n'est écrit)
do $$
begin
  if position('l046_livre_inscrire' in (select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'interne' and p.proname = 'l045_gls_suivi')) = 0 then
    raise exception 'Auto-contrôle 046 : déclencheur GLS non remplacé. Migration annulée.'; end if;
  if position('l046_cout_piece_regul' in (select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'interne' and p.proname = 'l045_gls_completer')) = 0 then
    raise exception 'Auto-contrôle 046 : régularisation non remplacée. Migration annulée.'; end if;
  if position('l046_point_repris' in (select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'liv_gls_reprendre')) = 0 then
    raise exception 'Auto-contrôle 046 : reprise non remplacée. Migration annulée.'; end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.commandes'::regclass and tgname = 'commandes_gls_045' and not tgisinternal) then
    raise exception 'Auto-contrôle 046 : déclencheur GLS absent. Migration annulée.'; end if;
end $$;

commit;
