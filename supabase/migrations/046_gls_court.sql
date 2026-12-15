-- 046 (07/12/2026) : BÉNÉFICE GLS, CORRECTIF COURT. La 045 est appliquée et n'est pas modifiée : trois de ses fonctions sont
-- remplacées, ainsi que la fonction du déclencheur GLS (même nom, même signature), et liv_benefice_jour est enveloppée.
--
-- 0. COLIS DES LITS COFFRES : 2 colis seuls, 3 avec matelas (la 045 en comptait 1 et 2 : bénéfice trop haut d'un colis). Les
--    livraisons déjà inscrites ne sont pas recalculées.
--
-- 1. FONCTIONNEMENT NORMAL — pièce GLS confirmée livrée (drop_confirmer_livraison) alors que son prix de revient manque : la 041
--    fige un coût VIDE (pieces_couts, source « inconnu »). La 045 relisait ce vide pour toujours : « Régulariser » ne complétait
--    jamais cette livraison, exclue du bénéfice sans fin. Désormais un coût figé SIMPLEMENT INCONNU est relu à sa source actuelle
--    (interne.l041_cout_piece : achat payé, tampon, camion, prix de revient) ; un coût connu, un achat corrigé ou annulé ne
--    changent pas. Le bénéfice de nos livreurs (interne.l041_marge) n'est pas touché. Ce prix actuel n'est pas celui connu à la
--    livraison : la livraison qui le compte porte une marque DURABLE (colonne cout_relu, posée par la base, jamais levée) et ses
--    jours restent PARTIELS, ligne marquée cout_relu (compteur gls_couts_relus) : mention PROPRE, distincte d'un secours ou
--    d'une reprise (2 e), car le coût a pu être relu le jour même de la livraison.
-- 2. PANNES DU SUIVI GLS (aucun mécanisme de reprise nouveau) : jamais une alerte fermée ni un chiffre faux présenté comme sûr.
--    a. « Reprendre » (public.liv_gls_reprendre) : livraison DÉJÀ inscrite (secours, ou panne d'un retour, d'une relivraison) :
--       rien n'est écrit, l'alerte reste ouverte, réponse « cycle_a_verifier » (l'administrateur vérifie, corrige, puis marque
--       l'alerte vue). Livraison absente : inscrite comme en 045, mais « Reprendre » ne ferme JAMAIS l'alerte : le journal
--       des pannes peut lui-même être incomplet, il ne prouve pas le cycle. Seul l'administrateur la marque vue. Aucune panne
--       journalisée : jour réel de livraison inconnu → reprise REFUSÉE (« date_inconnue »), rien n'est écrit. Retrait repris :
--       inscrit au jour de sa trace datée « retrait incertain » ; sans cette trace, reprise REFUSÉE de même. Le jour de la
--       reprise (journal gls_suivi_repris) compte aussi parmi les jours du cycle incertain (f). Chaque erreur journalisée porte le
--       TYPE de la transition en échec (details.transition : livre, retour, annule, litige, autre ; livre_main pour « livré » à
--       la main) ; la livraison reprise est datée par la plus ancienne erreur de type « livre » ; aucune (erreurs d'un autre
--       type, ou sans type car écrites avant ce correctif) : reprise REFUSÉE (« date_inconnue »). Reprise seulement sur UN cycle
--       établi : une seule livraison perdue et, si la commande est retirée, un seul retrait tracé après elle (aucun sinon) ;
--       plusieurs livraisons ou retours perdus : REFUSÉE (« cycle_a_verifier »), rien n'est écrit, dates jamais mélangées.
--    b. toute panne du suivi rouvre son alerte, même au message identique, et même si le journal est en panne (en 045 le
--       journal et l'alerte partageaient un bloc : sans journal, pas d'alerte). Si c'est l'ALERTE qui échoue, la panne
--       journalisée rend PARTIEL le bénéfice de son jour ET de chaque jour où la commande a un événement GLS (jour de livraison
--       d'un retour perdu, par exemple) : gls_pannes_sans_alerte. Chaque panne journalisée dit si SA propre alerte a été
--       écrite (details.alerte) : une alerte rouverte plus tard par une autre panne ne la couvre jamais.
--       AUCUNE TRACE DURABLE (ni journal, ni livraison de secours) : la mise à jour de la commande est REFUSÉE (erreur), même si
--       l'alerte s'écrit (avis Codex sur 2824a9e : une alerte vue ne dit plus rien) ; elle est à refaire. REPRISE PAR gls-sync
--       (avis Codex sur c5747d1, 2 ; établie à la LECTURE du code du dépôt, gls-sync v15, ni exécutée ni comparée à la version
--       déployée) : livraison refusée → commande toujours non « livré », relue à chaque passage (aucun curseur, aucun plafond de
--       tentatives ; index.ts 402-408, 448-449 : échec compté « update_failed » au journal gls_sync_logs) ; retour d'une commande
--       livrée refusé → relu tant que la confirmation date de 30 jours au plus (523-563, « retour_apres_livraison_echec »), puis
--       plus jamais ; autre état non livré refusé → réécrit à chaque passage mais l'échec n'est PAS journalisé (484-491) ;
--       annulation et litige ne sont pas écrits par gls-sync : refusés, ils sont à refaire à la main. La livraison de secours ne
--       suffit pas quand un retrait est dû en même temps (litige ouvert,
--       annulation) : sans journal, refusée. Retrait sans livraison inscrite dont la trace (f) échoue : refusé aussi.
--    d. commande GLS marquée « livré » à la main, sans confirmation du suivi : alerte (vente non comptée) ; si ni l'alerte ni le
--       journal ne s'écrivent, la mise à jour est REFUSÉE. À l'application, toutes celles déjà « livrées » ainsi sont signalées,
--       y compris celles modifiées avant le 01/12 (message « date de livraison incertaine »).
--    c. tant qu'une alerte du suivi GLS est ouverte, liv_benefice_jour répond benefice_partiel = vrai (gls_alertes_ouvertes) :
--       l'écran affiche « Bénéfice PARTIEL ».
--    e. livraison notée EN SECOURS (sans les valeurs du jour) : marquée (colonne secours, durable). « Régulariser » la complète
--       avec les valeurs ACTUELLES, qui ne sont pas celles de la livraison : ses jours (livraison et retrait) restent PARTIELS
--       et la ligne porte valeurs_regularisation = vrai (gls_valeurs_regularisation = nombre de commandes concernées). Même
--       marquage pour une livraison inscrite par « Reprendre » (valeurs du jour de la reprise), alerte vue ou non. Aucune
--       exception par préfixe d'identifiant (« #TEST… » compris) : une commande « #TEST… » marquée (régularisation ou cycle
--       incertain) est comptée ET a sa ligne, ajoutée hors bilan (hors_bilan = vrai, montant non compté) avec sa mention.
--    f. CYCLE INCERTAIN (durable, alerte vue ou non) : une commande qui a, à n'importe quel moment, une livraison de secours ou
--       reprise, ou un retrait sans livraison inscrite après une panne (journal gls_suivi_retrait_incertain), garde PARTIELS tous
--       ses jours : événements, pannes journalisées, retraits incertains (gls_cycles_incertains, ligne cycle_incertain = vrai).
--       Une LIVRAISON perdue (livraison et secours en échec, alerte et journal écrits) rend PARTIEL le jour de la panne, tant
--       qu'aucune livraison n'est inscrite après la panne À CE JOUR-LÀ (alerte vue ou non) : une livraison réussie un autre jour
--       ne régularise pas le jour de la panne ; de même un retrait en échec tant qu'aucun retrait n'est inscrit après la panne À CE JOUR-LÀ.
--       Une livraison confirmée en même temps qu'un retrait DÛ (annulée, litige ouvert) dont l'écriture échoue est journalisée
--       comme panne de livraison ET de retrait (details.retrait) : chacune est suivie à part, et seul un retrait inscrit après la
--       panne à ce jour-là règle le retrait (une livraison, de secours ou refaite, ne le règle jamais).
--       Une relivraison de secours ne masque donc plus une livraison et un retour perdus avant elle. Une panne que seule
--       l'alerte pourrait signaler (journal et secours en panne) est refusée (b) : jamais de cycle sans trace durable.
--
-- RETOUR ARRIÈRE : exécuter tel quel supabase/retours/046_gls_court_retour.sql (complet ; aucune donnée supprimée).

begin;

do $$ begin
  if to_regprocedure('interne.l045_cout_piece(bigint)') is null or to_regprocedure('public.liv_gls_reprendre(text)') is null
     or (to_regprocedure('public.liv_benefice_jour(text)') is null and to_regprocedure('interne.l045_benefice_jour(text)') is null) then
    raise exception 'Contrôle 046 : migration 045 absente — l''appliquer d''abord. Migration annulée.'; end if; end $$;

-- 0. NOMBRE DE COLIS : la règle 045 (1 par article, 2 par ensemble) ; un lit coffre (fiche de catégorie « Lit coffre », seule
--    ou composant d'un ensemble) compte UN colis de plus : coffre seul = 2, coffre + matelas = 3.
create or replace function interne.l045_colis(p_lignes jsonb, p_produit text, p_qte integer) returns integer
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare v_lignes jsonb; l jsonb; v_pid text; v_n integer := 0; v_ens boolean; v_coffres integer;
begin
  if jsonb_typeof(p_lignes) = 'array' and jsonb_array_length(p_lignes) > 0 then v_lignes := p_lignes;
  else v_lignes := jsonb_build_array(jsonb_build_object('produit', p_produit, 'qte', p_qte)); end if;
  for l in select x.value from jsonb_array_elements(v_lignes) x loop
    if jsonb_typeof(l) <> 'object' then continue; end if;
    v_pid := interne.l045_produit_ligne(l ->> 'produitId', coalesce(nullif(l ->> 'nom', ''), l ->> 'produit'));
    if v_pid is null then return null; end if;   -- article non reconnu : nombre de colis INCONNU (complété plus tard)
    v_ens := false; v_coffres := 0;
    select jsonb_typeof(composants) = 'array' and jsonb_array_length(composants) > 0,
           case when cat = 'Lit coffre' then 1 else 0 end into v_ens, v_coffres from public.produits where id = v_pid;
    if coalesce(v_ens, false) then
      select coalesce(v_coffres, 0) + coalesce(sum(interne.l040_qte(c.value -> 'qte')), 0)::integer into v_coffres
        from public.produits p cross join lateral jsonb_array_elements(p.composants) c
        join public.produits f on f.id = c.value ->> 'id'
       where p.id = v_pid and f.cat = 'Lit coffre';
    end if;
    v_n := v_n + interne.l040_qte(l -> 'qte') * (case when coalesce(v_ens, false) then 2 else 1 end + coalesce(v_coffres, 0));
  end loop;
  return v_n;
end $$;
revoke all on function interne.l045_colis(jsonb, text, integer) from public, anon, authenticated;

-- 1. coût EFFECTIF d'une pièce (même source pour la livraison GLS figée et sa régularisation) : la 045, sauf le coût figé vide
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
    if f.cout_ht is not null or f.source is distinct from 'inconnu' then cout := f.cout_ht; source := f.source; return; end if;
    -- 046 : coût figé VIDE de source « inconnu » seulement : relu ci-dessous à sa source actuelle
  end if;
  select * into v from interne.l041_cout_piece(p_piece); cout := v.cout; source := v.source;
end $$;
revoke all on function interne.l045_cout_piece(bigint) from public, anon, authenticated;

-- 2 e. livraison notée en SECOURS ou inscrite par « Reprendre » (valeurs du jour de la reprise, pas de la livraison) : marquage
--      durable ; celles écrites avant la 046 sont repérées (vente vide, complément ou reprise retrouvés au journal)
alter table public.gls_benefice_evenements add column if not exists secours boolean not null default false, add column if not exists cout_relu boolean not null default false;
update public.gls_benefice_evenements e set secours = true
 where e.nature = 'livre' and not e.secours
   and (e.vente_ttc is null or exists (select 1 from public.drop_journal j where j.details ->> 'evenement' = e.id::text
          and (j.action = 'gls_suivi_repris' or (j.action = 'gls_benefice_complete' and j.details -> 'avant' ->> 'vente_ttc' is null))));
-- (avis Codex sur eeb4e92) marque posée À LA CRÉATION par la base elle-même : toute livraison inscrite SANS vente (secours, 045 ou
-- 046) est marquée « secours ». Ce déclencheur RESTE après le retour arrière : un secours créé sous la 045 puis régularisé avant
-- la réapplication garde sa marque, même si le journal de la régularisation est introuvable. Une vente inconnue au calcul est
-- marquée aussi (incertaine : jour PARTIEL, jamais un faux « complet »).
-- (avis Codex sur 82ea965, 1) même déclencheur, à l'écriture ET à la régularisation : une pièce au coût figé VIDE (041, source
-- « inconnu ») comptée au prix ACTUEL (1.) n'a pas le coût connu à la livraison → marque DURABLE cout_relu (jamais levée) : ses
-- jours restent PARTIELS et la ligne porte cout_relu (pas valeurs_regularisation : ni secours ni reprise), même après relecture
create or replace function interne.l046_secours_marque() returns trigger language plpgsql as $$
begin if tg_op = 'INSERT' and new.nature = 'livre' and new.vente_ttc is null then new.secours := true; end if;
  new.cout_relu := new.cout_relu or exists (select 1 from jsonb_array_elements(coalesce(new.couts_pieces, '[]')) x join public.commande_pieces q on q.id = (x ->> 'piece_id')::bigint
    join public.pieces_couts pc on pc.piece_id = q.id and pc.cycle = q.cycle where x ->> 'cout' is not null and pc.cout_ht is null and pc.source = 'inconnu'); return new; end $$;
revoke all on function interne.l046_secours_marque() from public, anon, authenticated;
drop trigger if exists gls_secours_marque on public.gls_benefice_evenements;
create trigger gls_secours_marque before insert or update on public.gls_benefice_evenements for each row execute function interne.l046_secours_marque();

-- 2 a. REPRISE : n'écrit que ce que la 045 savait écrire, et ne ferme l'alerte que sur une certitude ; la livraison inscrite est
--      marquée « secours » (valeurs actuelles) : ses jours restent PARTIELS même une fois l'alerte vue
create or replace function public.liv_gls_reprendre(p_cmd text) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare c record; v_id bigint; v_ret bigint; v_jour date; v_jret date; v_der record; v_err text; v_retire boolean; v_cycle boolean;
  v_fermes text[] := array['indemnise','refuse','clos','close','cloture','resolu','termine','ferme'];
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  select * into c from public.commandes where id = p_cmd for update;
  if not found then return json_build_object('ok', false, 'erreur', 'commande_introuvable'); end if;
  if upper(coalesce(nullif(btrim(c.transporteur), ''), 'RANOU')) <> 'GLS' then return json_build_object('ok', false, 'erreur', 'pas_gls'); end if;
  if exists (select 1 from public.gls_benefice_evenements where cmd_id = p_cmd and nature = 'livre') then
    perform interne.l041_journal('gls_suivi_reprise_refusee', p_cmd, null, null, null, jsonb_build_object('motif', 'livraison_deja_inscrite'));
    return json_build_object('ok', false, 'erreur', 'cycle_a_verifier', 'detail', 'livraison déjà inscrite : vérifier retour / relivraison dans le détail, corriger, puis marquer l''alerte vue');
  end if;
  if coalesce(c.gls_livraison_etat, '') not in ('livre', 'retour') then return json_build_object('ok', false, 'erreur', 'livraison_non_confirmee'); end if;
  v_retire := coalesce(c.gls_livraison_etat, '') = 'retour' or coalesce(c.statut, '') in ('annulé', 'annule')
              or (coalesce(c.litige_statut, '') <> '' and lower(c.litige_statut) <> all (v_fermes));
  -- jour réel de la LIVRAISON : l'erreur dont la transition en échec est la livraison (avis Codex sur c234086 ; une erreur d'un autre
  -- type ou sans type ne date jamais la livraison) ; jour réel du RETRAIT : sa trace datée « retrait incertain » (avis Codex sur
  -- 6853f01). (avis Codex sur 8b16235) UN SEUL cycle établi : exactement une livraison perdue et, si la commande est retirée,
  -- exactement un retrait tracé APRÈS elle (aucun sinon) ; plusieurs cycles perdus → les dates seraient prises dans des cycles différents
  select min((j.cree_at at time zone 'Europe/Paris')::date) filter (where j.action = 'gls_suivi_erreur'), max((j.cree_at at time zone 'Europe/Paris')::date) filter (where j.action <> 'gls_suivi_erreur'),
         count(*) filter (where j.action = 'gls_suivi_erreur') = 1 and count(*) filter (where j.action <> 'gls_suivi_erreur') = (case when v_retire then 1 else 0 end)
         and coalesce(min(j.id) filter (where j.action <> 'gls_suivi_erreur') > min(j.id) filter (where j.action = 'gls_suivi_erreur'), true) into v_jour, v_jret, v_cycle
    from public.drop_journal j where j.cmd_id = p_cmd and (j.action = 'gls_suivi_retrait_incertain' or (j.action = 'gls_suivi_erreur' and j.details ->> 'transition' = 'livre'));
  -- (avis Codex sur 2469ff8 et 6853f01) jour réel de la livraison (aucune panne journalisée) ou du retrait (aucune trace datée)
  -- INCONNU : l'inscrire aujourd'hui laisserait le vrai jour affiché complet → refusée, alerte gardée (vérification à la main)
  if v_jour is null or (v_retire and v_jret is null) then perform interne.l041_journal('gls_suivi_reprise_refusee', p_cmd, null, null, null, jsonb_build_object('motif', 'date_inconnue'));
    return json_build_object('ok', false, 'erreur', 'date_inconnue', 'detail', 'jour réel de la livraison ou du retour inconnu (rien de journalisé) ; vérifier dans le suivi GLS, corriger, puis marquer l''alerte vue'); end if;
  if not v_cycle then perform interne.l041_journal('gls_suivi_reprise_refusee', p_cmd, null, null, null, jsonb_build_object('motif', 'cycle_non_etabli'));   -- rien d'écrit, alerte gardée
    return json_build_object('ok', false, 'erreur', 'cycle_a_verifier', 'detail', 'plusieurs livraisons ou retours perdus : dates non attribuables à un seul cycle ; vérifier dans le suivi GLS, corriger, puis marquer l''alerte vue'); end if;
  begin
    v_id := interne.l045_gls_livre_inserer(p_cmd, v_jour);
    update public.gls_benefice_evenements set secours = true where id = v_id;
    select * into v_der from public.gls_benefice_evenements where id = v_id;
    if v_retire then
      insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht, benefice, etat)
      values (p_cmd, 'retour', v_jret, v_der.vente_ttc, v_der.vente_ht, v_der.cout_ht, v_der.cout_inconnu, v_der.colis,
              v_der.gls_ht, v_der.taux_pct, v_der.colis_ht, v_der.benefice, v_der.etat)
      returning id into v_ret;
    end if;
  exception when others then
    v_err := left(sqlerrm, 200);
    perform interne.l041_journal('gls_suivi_reprise_echec', p_cmd, null, null, null, jsonb_build_object('erreur', v_err));
    return json_build_object('ok', false, 'erreur', 'reprise_impossible', 'detail', v_err);
  end;
  -- l'alerte reste ouverte dans tous les cas : le journal des pannes ne prouve pas que le cycle est complet
  perform interne.l041_journal('gls_suivi_repris', p_cmd, null, null, null,
    jsonb_build_object('evenement', v_id, 'retour', v_ret, 'jour', v_jour, 'etat', v_der.etat, 'alerte_fermee', false));
  return json_build_object('ok', true, 'evenement', v_id, 'jour', v_jour, 'etat', v_der.etat, 'retour', v_ret is not null, 'alerte_gardee', true);
end $$;
revoke all on function public.liv_gls_reprendre(text) from public, anon, authenticated;
grant execute on function public.liv_gls_reprendre(text) to anon;   -- rôle administrateur vérifié DANS la fonction

-- 2 b. panne du suivi GLS (déclencheur de la 045 remplacé, calcul inchangé) : alerte et journal écrits SÉPARÉMENT
create or replace function interne.l045_gls_suivi() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare v_der record; v_jour date := (now() at time zone 'Europe/Paris')::date;
  v_fermes text[] := array['indemnise','refuse','clos','close','cloture','resolu','termine','ferme']; v_err text; v_signale boolean := false; v_trace text; v_alerte boolean := false;
  -- (avis Codex sur 506493a) RETRAIT DÛ en même temps qu'une livraison confirmée : litige ouvert ou commande annulée
  v_du boolean := (coalesce(new.litige_statut, '') <> '' and lower(new.litige_statut) <> all (v_fermes)) or coalesce(new.statut, '') in ('annulé', 'annule');
begin
  if upper(coalesce(nullif(btrim(new.transporteur), ''), 'RANOU')) <> 'GLS' then return null; end if;
  -- 046 : « livré » posé SANS confirmation du suivi (gls-sync écrit les deux ensemble) : vente non comptée, donc signalée
  if coalesce(new.statut, '') = 'livré' and coalesce(old.statut, '') <> 'livré' and coalesce(new.gls_livraison_etat, '') <> 'livre' then
    begin
      if (select nature from public.gls_benefice_evenements where cmd_id = new.id order by id desc limit 1) is distinct from 'livre' then  -- dernier événement : après un retour, signalé aussi
        perform interne.l041_alerte('a_regulariser', 'gls_suivi:' || new.id, new.id, null, null,
          'À vérifier : ' || new.id || ' marquée livrée sans confirmation du suivi GLS — vente NON comptée dans le bénéfice', null);
        update public.drop_alertes set vue_at = null, vue_par = null, cree_at = now()
         where type = 'a_regulariser' and cle = 'gls_suivi:' || new.id;   -- redatée aussi quand elle est déjà ouverte
      end if;
    exception when others then
      v_err := left(sqlerrm, 200);
      begin
        perform interne.l041_journal('gls_suivi_erreur', new.id, null, null, null, jsonb_build_object('erreur', 'livrée à la main : ' || v_err, 'alerte', false, 'transition', 'livre_main'));
      exception when others then   -- ni alerte ni journal : jamais de « livré » silencieux, la mise à jour est refusée
        raise exception '046 : « livrée à la main » de % impossible à signaler (%) — mise à jour refusée, à refaire', new.id, v_err;
      end;
    end;
  end if;
  begin
    select * into v_der from public.gls_benefice_evenements where cmd_id = new.id order by id desc limit 1;
    if coalesce(new.gls_livraison_etat, '') = 'livre' and coalesce(old.gls_livraison_etat, '') <> 'livre' and v_der.nature is distinct from 'livre' then
      perform interne.l045_gls_livre_inserer(new.id, v_jour);           -- (10e avis, 2) même calcul que la reprise explicite
      select * into v_der from public.gls_benefice_evenements where cmd_id = new.id order by id desc limit 1;
      -- litige DÉJÀ ouvert ou commande DÉJÀ annulée (avis Codex sur a1b11b5) quand la livraison est confirmée : retirée aussitôt
      if v_du then
        insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht, benefice, etat)
        values (new.id, 'retour', v_jour, v_der.vente_ttc, v_der.vente_ht, v_der.cout_ht, v_der.cout_inconnu, v_der.colis, v_der.gls_ht, v_der.taux_pct, v_der.colis_ht, v_der.benefice, v_der.etat);
        return null;
      end if;
    end if;
    if ((coalesce(new.gls_livraison_etat, '') = 'retour' and coalesce(old.gls_livraison_etat, '') <> 'retour')
         or (coalesce(new.litige_statut, '') <> '' and lower(new.litige_statut) <> all (v_fermes)
             and (coalesce(old.litige_statut, '') = '' or lower(old.litige_statut) = any (v_fermes)))
         or (coalesce(new.statut, '') in ('annulé', 'annule') and coalesce(old.statut, '') not in ('annulé', 'annule'))) then
      if v_der.nature = 'livre' then
        insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht, benefice, etat)
        values (new.id, 'retour', v_jour, v_der.vente_ttc, v_der.vente_ht, v_der.cout_ht, v_der.cout_inconnu, v_der.colis, v_der.gls_ht, v_der.taux_pct, v_der.colis_ht, v_der.benefice, v_der.etat);
      -- 046 (avis Codex sur da9317e) : retrait sans livraison inscrite APRÈS une panne du suivi : la livraison a pu être perdue ; le
      -- jour du retrait est tracé (cycle incertain). Trace impossible : mise à jour REFUSÉE plus bas (avis Codex sur 2824a9e).
      elsif exists (select 1 from public.drop_journal where action = 'gls_suivi_erreur' and cmd_id = new.id)
            or exists (select 1 from public.drop_alertes where type = 'a_regulariser' and cle = 'gls_suivi:' || new.id) then
        begin
          perform interne.l041_journal('gls_suivi_retrait_incertain', new.id, null, null, null, jsonb_build_object('motif', 'aucune livraison inscrite'));
        exception when others then v_trace := left(sqlerrm, 200);
        end;
      end if;
    end if;
  exception when others then
    v_err := left(sqlerrm, 200);
    begin   -- 046 : l'ALERTE d'abord, dans son propre bloc (le journal peut être en panne), rouverte même au message identique
      perform interne.l041_alerte('a_regulariser', 'gls_suivi:' || new.id, new.id, null, null,
        'À régulariser : suivi GLS de ' || new.id || ' non calculé (' || v_err || ') — livraison enregistrée ; bouton « Reprendre »', null);
      update public.drop_alertes set vue_at = null, vue_par = null, cree_at = now()
       where type = 'a_regulariser' and cle = 'gls_suivi:' || new.id;   -- redatée à CHAQUE panne signalée, ouverte ou non
      -- l'alerte n'est PAS un signal durable (une fois vue, elle ne dit plus rien) : seuls le journal ou le secours comptent
      v_alerte := true;
    exception when others then raise warning '046 : alerte du suivi GLS de % impossible (%)', new.id, v_err;
    end;
    begin   -- (avis Codex sur 2469ff8) CHAQUE panne dit si SA propre alerte a été écrite : jamais déduit de la date de l'alerte
      -- (avis Codex sur 506493a) livraison confirmée avec un retrait DÛ (annulée, litige ouvert) : la panne est AUSSI une panne de
      -- retrait (retrait = vrai), suivie comme telle par liv_benefice_jour, même si la livraison (ou son secours) s'inscrit ensuite
      perform interne.l041_journal('gls_suivi_erreur', new.id, null, null, null, jsonb_build_object('erreur', v_err, 'alerte', v_alerte, 'retrait',
        v_du and coalesce(new.gls_livraison_etat, '') = 'livre' and coalesce(old.gls_livraison_etat, '') <> 'livre', 'transition',   -- TYPE de la transition en échec
        case when coalesce(new.gls_livraison_etat, '') = 'livre' and coalesce(old.gls_livraison_etat, '') <> 'livre' then 'livre' when coalesce(new.gls_livraison_etat, '') = 'retour' and coalesce(old.gls_livraison_etat, '') <> 'retour' then 'retour'
             when coalesce(new.statut, '') in ('annulé', 'annule') and coalesce(old.statut, '') not in ('annulé', 'annule') then 'annule' when coalesce(new.litige_statut, '') is distinct from coalesce(old.litige_statut, '') then 'litige' else 'autre' end));
      v_signale := true;
    exception when others then raise warning '046 : trace du suivi GLS de % impossible (%)', new.id, v_err;
    end;
    begin
      if coalesce(new.gls_livraison_etat, '') = 'livre' and coalesce(old.gls_livraison_etat, '') <> 'livre'
         and not exists (select 1 from public.gls_benefice_evenements where cmd_id = new.id and nature = 'livre'
                           and id > coalesce((select max(id) from public.gls_benefice_evenements where cmd_id = new.id and nature = 'retour'), 0)) then
        insert into public.gls_benefice_evenements (cmd_id, nature, jour, etat, lignes_figees, secours) values (new.id, 'livre', v_jour, 'incomplet',
          (select case when jsonb_typeof(new.lignes) = 'array' and jsonb_array_length(new.lignes) > 0 then new.lignes
                       else jsonb_build_array(jsonb_build_object('produit', new.produit, 'qte', new.qte)) end), true);
        -- livraison « incomplète » : son jour est PARTIEL ; mais elle ne signale PAS un retrait dû (litige ouvert, annulation) :
        -- dans ce cas seul le journal vaut signal (avis Codex sur 8b15ad3 et 2824a9e)
        v_signale := v_signale or not v_du;
      end if;
    exception when others then
      raise warning '045 : suivi GLS de % non enregistré (%)', new.id, v_err;
    end;
    -- AUCUNE TRACE DURABLE (ni journal, ni livraison de secours ; l'alerte seule ne suffit pas) : valider la mise à jour
    -- cacherait une vente ou un retour une fois l'alerte vue → refusée (alerte comprise), à refaire
    if not v_signale then
      raise exception '046 : panne du suivi GLS de % impossible à tracer durablement (%) — mise à jour refusée, à refaire', new.id, v_err;
    end if;
  end;
  if v_trace is not null then
    raise exception '046 : retrait sans livraison inscrite de % impossible à tracer (%) — mise à jour refusée, à refaire', new.id, v_trace;
  end if;
  return null;
end $$;
revoke all on function interne.l045_gls_suivi() from public, anon, authenticated;

-- 2 c. bénéfice du jour : celui de la 045 (déplacé, inchangé), signalé PARTIEL tant qu'une alerte du suivi GLS est ouverte
do $$ begin if to_regprocedure('interne.l045_benefice_jour(text)') is null then
    alter function public.liv_benefice_jour(text) rename to l045_benefice_jour; alter function public.l045_benefice_jour(text) set schema interne; end if; end $$;
revoke all on function interne.l045_benefice_jour(text) from public, anon, authenticated;
create or replace function public.liv_benefice_jour(p_date text) returns json
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare r jsonb := interne.l045_benefice_jour(p_date)::jsonb; n integer; p integer; v_reg text[]; v_cyc text[]; v_regid bigint[]; v_ids bigint[]; v_test jsonb; v_rel text[]; v_relid bigint[];
begin
  if (r ->> 'ok') is distinct from 'true' then return r::json; end if;
  select count(*) into n from public.drop_alertes where type = 'a_regulariser' and cle like 'gls_suivi:%' and vue_at is null;
  -- panne journalisée sans alerte (écriture de l'alerte en échec) : PARTIELS le jour de la panne ET tout jour où la commande a un
  -- événement GLS (un retour perdu laisse incertain le jour de sa livraison)
  select count(*) into p from public.drop_journal j
   where j.action = 'gls_suivi_erreur'
     and (to_char(j.cree_at at time zone 'Europe/Paris', 'YYYY-MM-DD') = p_date
          or exists (select 1 from public.gls_benefice_evenements e where e.cmd_id = j.cmd_id and e.jour = p_date::date))
     -- (avis Codex sur 2469ff8) chaque panne porte la preuve de SA propre alerte ; une alerte redatée par une panne ultérieure ne
     -- couvre jamais une panne antérieure : celle-ci reste PARTIELLE, alerte vue ou non. Lignes sans cette preuve (avant ce
     -- correctif) : ancienne règle, alerte (ré)écrite APRÈS la panne
     and case when j.details ? 'alerte' then (j.details ->> 'alerte') is distinct from 'true'
              else not exists (select 1 from public.drop_alertes a where a.type = 'a_regulariser' and a.cle = 'gls_suivi:' || j.cmd_id
                                 and a.cree_at >= j.cree_at) end;
  -- livraison de SECOURS ou reprise (et ses retraits) : valeurs de régularisation, pas celles de la livraison → jour PARTIEL, ligne
  -- marquée ; AUCUNE exception par préfixe d'identifiant
  -- (revue Codex sur 509a01f) marque portée par l'ÉVÉNEMENT (le secours et SES retraits), jamais par une livraison ordinaire
  -- ultérieure de la même commande ; (avis Codex sur 82ea965, 1) coût figé vide relu au prix actuel (cout_relu) : jour PARTIEL aussi,
  -- mais (avis Codex sur 000d05d) marque PROPRE (ligne cout_relu, compteur gls_couts_relus) : ni secours ni reprise, ses valeurs
  -- ont pu être lues le jour même de la livraison ; une livraison à la fois secours et coût relu porte les deux
  select array_agg(distinct e.cmd_id) filter (where m.secours), array_agg(e.id) filter (where m.secours), array_agg(distinct e.cmd_id) filter (where m.cout_relu),
         array_agg(e.id) filter (where m.cout_relu) into v_reg, v_regid, v_rel, v_relid from public.gls_benefice_evenements e
   cross join lateral (select l.secours, l.cout_relu from public.gls_benefice_evenements l   -- la livraison elle-même, ou celle que le retrait retire
                        where l.cmd_id = e.cmd_id and l.nature = 'livre' and l.id <= e.id order by l.id desc limit 1) m where e.jour = p_date::date;
  v_reg := coalesce(v_reg, '{}'); v_regid := coalesce(v_regid, '{}'); v_rel := coalesce(v_rel, '{}'); v_relid := coalesce(v_relid, '{}');
  -- CYCLE INCERTAIN (avis Codex sur da9317e), durable, alerte vue ou non : commande ayant une livraison de secours ou reprise, ou un
  -- retrait sans livraison inscrite, à N'IMPORTE QUEL moment de son cycle : chacun de ses jours (événement, panne journalisée,
  -- retrait incertain) reste PARTIEL ; une relivraison de secours ne masque donc pas une livraison et un retour perdus avant elle
  select array_agg(distinct x.cmd_id) into v_cyc from (
      select e.cmd_id from public.gls_benefice_evenements e where e.jour = p_date::date
      union select j.cmd_id from public.drop_journal j where j.action in ('gls_suivi_erreur', 'gls_suivi_retrait_incertain', 'gls_suivi_repris')
                                                         and to_char(j.cree_at at time zone 'Europe/Paris', 'YYYY-MM-DD') = p_date) x
   where exists (select 1 from public.gls_benefice_evenements s where s.cmd_id = x.cmd_id and s.secours)
      or exists (select 1 from public.drop_journal k where k.cmd_id = x.cmd_id and k.action = 'gls_suivi_retrait_incertain')
      -- (avis Codex sur 509a01f) retrait (retour, annulation, litige) en échec, PAS ENCORE CORRIGÉ (aucun retrait inscrit depuis) :
      -- incertain que l'alerte soit vue ou non ; redevient normal dès que le retrait est inscrit (au jour de la panne, voir plus bas)
      -- (avis Codex sur 6e01320) de même une LIVRAISON en échec (livraison et secours non écrits, alerte et journal écrits) : PARTIEL
      -- tant qu'aucune livraison n'est inscrite après la panne, alerte vue ou non (état réel, jamais l'alerte)
      -- (avis Codex sur c5747d1, 1) livraison perdue : seul le JOUR DE LA PANNE est incertain (la vente y manque), et il le reste tant
      -- qu'aucune livraison n'y est inscrite (« Reprendre » ou date corrigée) ; une livraison réussie un AUTRE jour (J2) ne le régularise
      -- pas, et J2 (vente bien comptée) n'est pas rendu incertain pour cette raison
      -- (avis Codex sur ae64256) MÊME règle, une seule expression, pour un RETRAIT perdu (retour, annulation, litige) : seul le jour de
      -- la panne J1 est incertain, tant qu'aucun retrait n'y est inscrit après elle ; un retrait inscrit à J2 ne régularise pas J1
      -- (avis Codex sur 506493a) une panne peut devoir DEUX écritures (livraison ET retrait dû, details.retrait) : chacune est suivie à
      -- part ; seul un RETRAIT inscrit après la panne à J1 règle le retrait, jamais une livraison (secours ou refaite)
      or exists (select 1 from public.drop_journal k cross join lateral (values ('livre', k.details ->> 'transition' = 'livre'), ('retour', k.details ->> 'transition' in ('retour', 'annule', 'litige') or k.details ->> 'retrait' = 'true')) d(nat, du)
                   where k.cmd_id = x.cmd_id and k.action = 'gls_suivi_erreur' and d.du and to_char(k.cree_at at time zone 'Europe/Paris', 'YYYY-MM-DD') = p_date
                     and not exists (select 1 from public.gls_benefice_evenements t where t.cmd_id = k.cmd_id and t.cree_at >= k.cree_at and t.jour = p_date::date and t.nature = d.nat));
  v_cyc := coalesce(v_cyc, '{}');
  -- (avis Codex sur 82ea965, 2) MÊME périmètre pour les marques et leur comptage : une commande « #TEST… » marquée (comptée, sans
  -- exception de préfixe) est absente des lignes de la 045 → sa ligne est AJOUTÉE, hors bilan (montant « — », jamais compté) ;
  -- v_ids = événements de ces lignes, dans le même ordre (lignes de la 045, même filtre et même tri, puis celles-ci)
  select coalesce(array_agg(e.id order by e.cmd_id like '#TEST%', e.id), '{}'), coalesce(jsonb_agg(jsonb_build_object('cmd_id', e.cmd_id, 'gls', e.nature, 'vente_ht', e.vente_ht,
           'cout_ht', e.cout_ht, 'cout_inconnu', e.cout_inconnu, 'benefice', null, 'etat', coalesce(e.etat, 'incomplet'), 'transporteur', 'GLS', 'hors_bilan', true) order by e.id) filter (where e.cmd_id like '#TEST%'), '[]')
    into v_ids, v_test from public.gls_benefice_evenements e where e.jour = p_date::date and (e.cmd_id not like '#TEST%' or e.id = any (v_regid || v_relid) or e.cmd_id = any (v_cyc));
  if cardinality(v_reg) + cardinality(v_rel) + cardinality(v_cyc) > 0 then
    r := r || jsonb_build_object('gls', (select coalesce(jsonb_agg(x
             || case when v_ids[i::int] = any (v_regid) then jsonb_build_object('valeurs_regularisation', true) else '{}'::jsonb end
             || case when v_ids[i::int] = any (v_relid) then jsonb_build_object('cout_relu', true) else '{}'::jsonb end
             || case when x ->> 'cmd_id' = any (v_cyc) then jsonb_build_object('cycle_incertain', true) else '{}'::jsonb end order by i), '[]'::jsonb)
             from jsonb_array_elements((r -> 'gls') || v_test) with ordinality g(x, i)));
  end if;
  return (r || jsonb_build_object('gls_alertes_ouvertes', n, 'gls_pannes_sans_alerte', p, 'gls_valeurs_regularisation', cardinality(v_reg),
                                  'gls_cycles_incertains', cardinality(v_cyc), 'gls_couts_relus', cardinality(v_rel),
                                  'benefice_partiel', coalesce((r ->> 'benefice_partiel')::boolean, false) or n > 0 or p > 0
                                                      or cardinality(v_reg) > 0 or cardinality(v_rel) > 0 or cardinality(v_cyc) > 0))::json;
end $$;
revoke all on function public.liv_benefice_jour(text) from public, anon, authenticated;
grant execute on function public.liv_benefice_jour(text) to anon;   -- rôle administrateur vérifié DANS la fonction 045

-- 2 d. commandes GLS DÉJÀ « livrées » sans livraison inscrite en dernier : alerte, une fois.
--      Un colis retourné resté « livré » est signalé aussi : la base ne dit pas s'il a été remis « livré » à la main ensuite.
--      (avis Codex sur 8b16235) dernière modification AVANT le 01/12 : signalée AUSSI (cette date ne prouve pas que la livraison
--      est antérieure au départ du 01/12 ; ignorée, sa vente manquerait sans alerte), message distinct « date incertaine »
insert into public.drop_alertes (type, cle, cmd_id, message)
select 'a_regulariser', 'gls_suivi:' || c.id, c.id, 'À vérifier : ' || c.id || case when c.gls_livraison_etat = 'retour'
    then ' livrée mais GLS indique un retour — si relivrée, vente NON comptée dans le bénéfice' else ' marquée livrée sans confirmation du suivi GLS — vente NON comptée dans le bénéfice' end
  || case when coalesce(c.updated_at, c.created_at) < timestamptz '2026-12-01 00:00 Europe/Paris' then ' (modifiée avant le 01/12 : date de livraison incertaine, vérifier si elle est du 01/12 ou après)' else '' end
  from public.commandes c where upper(btrim(coalesce(c.transporteur, ''))) = 'GLS' and c.statut = 'livré' and coalesce(c.gls_livraison_etat, '') <> 'livre'
   and (select e.nature from public.gls_benefice_evenements e where e.cmd_id = c.id order by e.id desc limit 1) is distinct from 'livre' on conflict (type, cle) do nothing;

-- Auto-contrôle (rien n'est écrit)
do $$ begin
  if position('046' in (select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'interne' and p.proname = 'l045_cout_piece')) = 0 then
    raise exception 'Auto-contrôle 046 : coût figé vide non relu. Migration annulée.'; end if;
  if position('046' in (select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'interne' and p.proname = 'l045_gls_suivi')) = 0
     or to_regprocedure('interne.l045_benefice_jour(text)') is null then
    raise exception 'Auto-contrôle 046 : alerte ou bénéfice du jour non branchés. Migration annulée.'; end if;
  if position('v_signale' in (select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'interne' and p.proname = 'l045_gls_suivi')) = 0
     or position('valeurs_regularisation' in (select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'liv_benefice_jour')) = 0
     or position('cycle_incertain' in (select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'liv_benefice_jour')) = 0
     or position('gls_suivi_retrait_incertain' in (select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'interne' and p.proname = 'l045_gls_suivi')) = 0 then
    raise exception 'Auto-contrôle 046 : triple panne ou valeurs de régularisation non branchées. Migration annulée.'; end if; end $$;

commit;
