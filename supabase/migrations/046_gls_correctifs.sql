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
-- Aucune valeur commerciale ici (dépôt public).
--
-- RETOUR ARRIÈRE (à exécuter tel quel ; aucune commande, aucun événement n'est supprimé ; joué par outils/test-046-pglite.js) :
--   begin;
--   -- rejouer, tels quels, les blocs « create or replace function interne.l045_gls_suivi », « create or replace function
--   -- interne.l045_gls_completer » et « create or replace function public.liv_gls_reprendre » de la 045 (et leurs « revoke » /
--   -- « grant ») ;
--   -- ensuite seulement :
--   drop function if exists interne.l046_cout_piece_regul(bigint), interne.l046_gls_secours(text, numeric, jsonb, date, text);
--   -- la colonne gls_benefice_evenements.secours peut rester (lue par rien d'autre)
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
-- 3. Événement de SECOURS : tout ce qui est disponible à l'échec, chaque élément protégé ; le reste est déclaré manquant
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function interne.l046_gls_secours(p_cmd text, p_prix numeric, p_lignes jsonb, p_jour date, p_err text) returns void
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare v_vht numeric; v_pieces jsonb; v_cout numeric; v_inc integer; v_colis integer; v_tx numeric; v_ch numeric; v_manque text[] := '{}';
begin
  begin v_vht := interne.l041_ht(p_prix, interne.l041_tva()); exception when others then v_vht := null; end;
  if p_prix is null or v_vht is null then v_manque := array_append(v_manque, 'vente'); end if;
  begin v_pieces := interne.l045_pieces_figer(p_cmd, p_lignes); exception when others then v_pieces := null; end;
  if v_pieces is null then v_manque := array_append(v_manque, 'couts');
  else select coalesce(round(sum((x ->> 'cout')::numeric), 2), 0), count(*) filter (where x ->> 'cout' is null) into v_cout, v_inc
         from jsonb_array_elements(v_pieces) x;
  end if;
  begin v_colis := interne.l045_colis(p_lignes, null, null); exception when others then v_colis := null; v_manque := array_append(v_manque, 'colis'); end;
  begin v_tx := interne.l041_reglage('benefice_taux_charges_gls_pct'); if v_tx is not null and (v_tx < 0 or v_tx >= 100) then v_tx := null; end if;
  exception when others then v_tx := null; end;
  begin v_ch := interne.l041_reglage('gls_cout_colis_ht'); if v_ch is not null and v_ch < 0 then v_ch := null; end if;
  exception when others then v_ch := null; end;
  if p_lignes is null then v_manque := array_append(v_manque, 'lignes'); end if;
  insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht,
                                              etat, couts_pieces, lignes_figees, secours)
  values (p_cmd, 'livre', p_jour, case when v_vht is not null then p_prix end, v_vht, v_cout, v_inc, v_colis,
          case when v_ch is not null and v_colis is not null then round(v_colis * v_ch, 2) end, v_tx, v_ch,
          'incomplet', v_pieces, p_lignes,
          jsonb_build_object('erreur', p_err, 'manquant', to_jsonb(v_manque), 'at', now()));
end $$;
revoke all on function interne.l046_gls_secours(text, numeric, jsonb, date, text) from public, anon, authenticated;

-- déclencheur GLS (045) : identique, sauf l'événement de secours (point 3)
create or replace function interne.l045_gls_suivi() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
-- RÈGLE : le suivi GLS ne bloque JAMAIS l'enregistrement d'une livraison (045). 046 : à l'échec, l'événement de secours garde
-- tout ce qui est disponible et déclare ce qui manque (colonne secours).
declare v_der record; v_jour date := (now() at time zone 'Europe/Paris')::date;
  v_fermes text[] := array['indemnise','refuse','clos','close','cloture','resolu','termine','ferme']; v_err text; v_lignes jsonb;
begin
  if upper(coalesce(nullif(btrim(new.transporteur), ''), 'RANOU')) <> 'GLS' then return null; end if;
  begin
    select * into v_der from public.gls_benefice_evenements where cmd_id = new.id order by id desc limit 1;
    if coalesce(new.gls_livraison_etat, '') = 'livre' and coalesce(old.gls_livraison_etat, '') <> 'livre' and v_der.nature is distinct from 'livre' then
      perform interne.l045_gls_livre_inserer(new.id, v_jour);
      select * into v_der from public.gls_benefice_evenements where cmd_id = new.id order by id desc limit 1;
      if coalesce(new.litige_statut, '') <> '' and lower(new.litige_statut) <> all (v_fermes) then
        insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht, benefice, etat)
        values (new.id, 'retour', v_jour, v_der.vente_ttc, v_der.vente_ht, v_der.cout_ht, v_der.cout_inconnu, v_der.colis, v_der.gls_ht, v_der.taux_pct, v_der.colis_ht, v_der.benefice, v_der.etat);
        return null;
      end if;
    end if;
    if v_der.nature = 'livre' and ((coalesce(new.gls_livraison_etat, '') = 'retour' and coalesce(old.gls_livraison_etat, '') <> 'retour')
         or (coalesce(new.litige_statut, '') <> '' and lower(new.litige_statut) <> all (v_fermes)
             and (coalesce(old.litige_statut, '') = '' or lower(old.litige_statut) = any (v_fermes)))
         or (coalesce(new.statut, '') in ('annulé', 'annule') and coalesce(old.statut, '') not in ('annulé', 'annule'))) then
      insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht, benefice, etat)
      values (new.id, 'retour', v_jour, v_der.vente_ttc, v_der.vente_ht, v_der.cout_ht, v_der.cout_inconnu, v_der.colis, v_der.gls_ht, v_der.taux_pct, v_der.colis_ht, v_der.benefice, v_der.etat);
    end if;
  exception when others then
    v_err := left(sqlerrm, 200);
    begin
      perform interne.l041_journal('gls_suivi_erreur', new.id, null, null, null, jsonb_build_object('erreur', v_err));
      perform interne.l041_alerte('a_regulariser', 'gls_suivi:' || new.id, new.id, null, null,
        'À régulariser : suivi GLS de ' || new.id || ' non calculé (' || v_err || ') — livraison enregistrée ; bouton « Reprendre »', null);
    exception when others then raise warning '046 : trace du suivi GLS de % impossible (%)', new.id, v_err;
    end;
    begin
      if coalesce(new.gls_livraison_etat, '') = 'livre' and coalesce(old.gls_livraison_etat, '') <> 'livre'
         and not exists (select 1 from public.gls_benefice_evenements where cmd_id = new.id and nature = 'livre'
                           and id > coalesce((select max(id) from public.gls_benefice_evenements where cmd_id = new.id and nature = 'retour'), 0)) then
        v_lignes := case when jsonb_typeof(new.lignes) = 'array' and jsonb_array_length(new.lignes) > 0 then new.lignes
                         else jsonb_build_array(jsonb_build_object('produit', new.produit, 'qte', new.qte)) end;
        perform interne.l046_gls_secours(new.id, new.prix, v_lignes, v_jour, v_err);
      end if;
    exception when others then
      raise warning '046 : suivi GLS de % non enregistré (%)', new.id, v_err;   -- jamais bloquant ; « Reprendre » le répare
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
declare e record; b jsonb; v_tx numeric; v_ch numeric; v_cout numeric := 0; v_inc integer := 0; v_vht numeric; v_vttc numeric; v_colis integer;
  v_etat text; v_neuves jsonb := '[]'::jsonb; v_p jsonb; v_c numeric; v_pid text; v_pc record; v_lignes jsonb; v_pieces jsonb;
  v_recon text[] := '{}';
begin
  select * into e from public.gls_benefice_evenements where id = p_livre and nature = 'livre' for update;
  if not found or e.benefice is not null then return; end if;
  v_tx := coalesce(e.taux_pct, interne.l041_reglage('benefice_taux_charges_gls_pct'));
  if v_tx is not null and (v_tx < 0 or v_tx >= 100) then v_tx := null; end if;
  v_ch := coalesce(e.colis_ht, interne.l041_reglage('gls_cout_colis_ht'));
  if v_ch is not null and v_ch < 0 then v_ch := null; end if;
  v_lignes := e.lignes_figees;
  if v_lignes is null then v_lignes := interne.l045_lignes(e.cmd_id); v_recon := array_append(v_recon, 'lignes'); end if;
  v_vht := e.vente_ht; v_vttc := e.vente_ttc;
  if v_vht is null then   -- vente non figée (secours) : prix ACTUEL, signalé
    b := interne.l045_benefice_cmd(e.cmd_id, 0, 0);
    v_vht := (b ->> 'vente_ht')::numeric; v_vttc := (b ->> 'vente_ttc')::numeric;
    if v_vht is not null then v_recon := array_append(v_recon, 'vente'); end if;
  end if;
  v_colis := coalesce(e.colis, interne.l045_colis(v_lignes, null, null));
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
  v_etat := case when v_inc > 0 or v_colis is null or v_vht is null then 'incomplet' when v_tx is null then 'reglage_manquant'
                 when v_ch is null then 'reglage_gls_manquant' when cardinality(v_recon) > 0 or e.etat = 'reconstitue' then 'reconstitue'
                 when e.etat = 'estime' or coalesce(b, interne.l045_benefice_cmd(e.cmd_id, 0, 0)) ->> 'etat' = 'estime' then 'estime' else 'complet' end;
  update public.gls_benefice_evenements set vente_ttc = v_vttc, vente_ht = v_vht, colis = v_colis, cout_ht = v_cout, cout_inconnu = v_inc,
         couts_pieces = v_neuves, taux_pct = v_tx, colis_ht = v_ch, gls_ht = case when v_ch is not null and v_colis is not null then round(v_colis * v_ch, 2) end,
         benefice = case when v_etat in ('complet', 'estime', 'reconstitue') then round(v_vht * (1 - v_tx / 100) - v_cout - v_colis * v_ch, 2) end,
         etat = v_etat,
         secours = case when cardinality(v_recon) > 0 then coalesce(e.secours, '{}'::jsonb)
                          || jsonb_build_object('reconstitue_avec', to_jsonb(v_recon), 'reconstitue_at', now()) else e.secours end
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
-- 1. Reprise : livraison ET retour vérifiés et réparés avant de fermer l'alerte
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.liv_gls_reprendre(p_cmd text) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare c record; v_liv record; v_id bigint; v_ret bigint; v_jour date; v_jret date; v_err text; v_retour_attendu boolean;
  v_aujourdhui date := (now() at time zone 'Europe/Paris')::date;
  v_fermes text[] := array['indemnise','refuse','clos','close','cloture','resolu','termine','ferme'];
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  select * into c from public.commandes where id = p_cmd for update;
  if not found then return json_build_object('ok', false, 'erreur', 'commande_introuvable'); end if;
  if upper(coalesce(nullif(btrim(c.transporteur), ''), 'RANOU')) <> 'GLS' then return json_build_object('ok', false, 'erreur', 'pas_gls'); end if;
  v_retour_attendu := coalesce(c.gls_livraison_etat, '') = 'retour' or coalesce(c.statut, '') in ('annulé', 'annule')
                      or (coalesce(c.litige_statut, '') <> '' and lower(c.litige_statut) <> all (v_fermes));
  begin
    select * into v_liv from public.gls_benefice_evenements where cmd_id = p_cmd and nature = 'livre' order by id desc limit 1;
    if not found then
      if coalesce(c.gls_livraison_etat, '') not in ('livre', 'retour') then
        return json_build_object('ok', false, 'erreur', 'livraison_non_confirmee');   -- alerte gardée
      end if;
      v_jour := coalesce((select min((j.cree_at at time zone 'Europe/Paris')::date) from public.drop_journal j
                           where j.action = 'gls_suivi_erreur' and j.cmd_id = p_cmd), v_aujourdhui);
      v_id := interne.l045_gls_livre_inserer(p_cmd, v_jour);
      -- valeurs lues À LA REPRISE (pas au jour de la livraison) : marquées « reconstitue », jamais en silence
      update public.gls_benefice_evenements set etat = case when etat in ('complet', 'estime') then 'reconstitue' else etat end,
             secours = jsonb_build_object('reprise', true, 'reconstitue_avec', jsonb_build_array('vente', 'couts', 'colis', 'reglages'), 'reconstitue_at', now())
       where id = v_id;
      select * into v_liv from public.gls_benefice_evenements where id = v_id;
    end if;
    if v_retour_attendu and not exists (select 1 from public.gls_benefice_evenements where cmd_id = p_cmd and nature = 'retour' and id > v_liv.id) then
      v_jret := coalesce((select min((j.cree_at at time zone 'Europe/Paris')::date) from public.drop_journal j
                           where j.action = 'gls_suivi_erreur' and j.cmd_id = p_cmd and j.cree_at >= v_liv.cree_at), v_aujourdhui);
      insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, gls_ht, taux_pct, colis_ht, benefice, etat)
      values (p_cmd, 'retour', v_jret, v_liv.vente_ttc, v_liv.vente_ht, v_liv.cout_ht, v_liv.cout_inconnu, v_liv.colis,
              v_liv.gls_ht, v_liv.taux_pct, v_liv.colis_ht, v_liv.benefice, v_liv.etat)
      returning id into v_ret;
    end if;
  exception when others then
    v_err := left(sqlerrm, 200);
    perform interne.l041_journal('gls_suivi_reprise_echec', p_cmd, null, null, null, jsonb_build_object('erreur', v_err));
    return json_build_object('ok', false, 'erreur', 'reprise_impossible', 'detail', v_err);   -- alerte gardée
  end;
  if v_id is not null or v_ret is not null then
    perform interne.l041_journal('gls_suivi_repris', p_cmd, null, null, null,
      jsonb_build_object('livraison', v_id, 'retour', v_ret, 'jour', v_jour, 'jour_retour', v_jret, 'etat', v_liv.etat));
  end if;
  update public.drop_alertes set vue_par = interne.l041_acteur(), vue_at = now() where type = 'a_regulariser' and cle = 'gls_suivi:' || p_cmd and vue_at is null;
  return json_build_object('ok', true, 'deja', v_id is null and v_ret is null, 'livraison_creee', v_id is not null, 'retour_cree', v_ret is not null,
                           'evenement', v_liv.id, 'jour', v_liv.jour, 'etat', v_liv.etat);
end $$;
revoke all on function public.liv_gls_reprendre(text) from public, anon, authenticated;
grant execute on function public.liv_gls_reprendre(text) to anon;   -- rôle administrateur vérifié DANS la fonction

-- Auto-contrôle (rien n'est écrit)
do $$
begin
  if position('l046_gls_secours' in (select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'interne' and p.proname = 'l045_gls_suivi')) = 0 then
    raise exception 'Auto-contrôle 046 : déclencheur GLS non remplacé. Migration annulée.'; end if;
  if position('l046_cout_piece_regul' in (select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'interne' and p.proname = 'l045_gls_completer')) = 0 then
    raise exception 'Auto-contrôle 046 : régularisation non remplacée. Migration annulée.'; end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.commandes'::regclass and tgname = 'commandes_gls_045' and not tgisinternal) then
    raise exception 'Auto-contrôle 046 : déclencheur GLS absent. Migration annulée.'; end if;
end $$;

commit;
