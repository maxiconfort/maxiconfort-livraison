-- 056 (21/12/2026) : RÉGULARISATION EXPLICITE du coût d'UNE livraison GLS dont le coût figé est resté VIDE (bilan du jour « incomplet »).
-- La 053 règle les pièces des tournées RANOU et exclut GLS par construction : le coût d'une livraison GLS est figé dans
-- public.gls_benefice_evenements (colonnes cout_ht, cout_inconnu, couts_pieces, benefice, etat), pas dans pieces_couts.
-- Cette migration (ADMINISTRATEUR SEUL) ajoute UNE fonction et UNE table de sauvegarde :
--   * public.liv_regulariser_couts_gls(p_cmd, p_couts, p_motif, p_appliquer default false) :
--       - APERÇU par défaut : n'écrit RIEN, renvoie l'avant / après (coût, bénéfice, état) et le détail pièce par pièce ;
--       - UNE commande à la fois (jamais en masse), transporteur GLS, dernière entrée de son suivi = une LIVRAISON encore à valeurs
--         manquantes (bénéfice vide) ; une commande retirée (retour, annulation, litige) ou déjà complète est REFUSÉE ;
--       - p_couts = [{ "position": n, "cout_ht": x }] : position = rang (à partir de 0) de la pièce dans couts_pieces de la livraison ;
--         seule une pièce au coût VIDE est complétée (jamais un coût déjà connu écrasé) et seulement si elle n'est reliée à aucune
--         pièce de la 041 (piece_id absent : sinon, c'est la 053 / la 055) ; tout coût vide restant garde le bilan « incomplet » ;
--       - motif de 5 caractères au moins ; coût HT de 0 à 100 000 ;
--       - bénéfice recalculé avec LA MÊME formule que la 045 (vente HT × (1 − taux) − coût − colis × coût du colis), valeurs déjà
--         figées (vente, colis, taux, coût du colis) JAMAIS modifiées ; réglage manquant → l'état le dit, le bénéfice reste vide ;
--       - répétition d'un appel déjà appliqué (mêmes coûts) : « deja_applique », rien écrit ; seul p_appliquer = true écrit (NULL = aperçu) ; une valeur déjà figée mais invalide (taux, coût du colis, colis) : REFUS, jamais effacée ;
--       - SAUVEGARDE avant écriture (public.sauv_couts_gls, ligne entière de la livraison) ET JOURNAL avant / après
--         (drop_journal, action « regularisation_cout_gls ») ; idempotente : un second appel ne trouve plus rien à faire.
-- Aucune donnée n'est modifiée à l'installation. RETOUR ARRIÈRE : supabase/retours/056_regularisation_couts_gls_retour.sql
-- (remet les livraisons modifiées dans leur état d'avant, depuis la sauvegarde, puis retire la fonction).
begin;

do $$ begin
  if to_regclass('public.gls_benefice_evenements') is null
     or to_regprocedure('interne.l041_journal(text, text, bigint, bigint, numeric, jsonb)') is null
     or to_regprocedure('interne.l041_reglage(text)') is null
     or to_regprocedure('interne.l045_benefice_cmd(text, numeric, numeric)') is null
     or to_regprocedure('interne.l045_colis(jsonb, text, integer)') is null
     or to_regprocedure('interne.l045_lignes(text)') is null then
    raise exception '056 : la 045 (suivi GLS) doit être appliquée d''abord';
  end if;
end $$;

create table if not exists public.sauv_couts_gls (
  id bigint generated always as identity primary key,
  sauv_at timestamptz not null default now(),
  evenement_id bigint not null,
  cmd_id text not null,
  avant jsonb not null,
  motif text,
  annule_at timestamptz   -- posé par le retour arrière : une sauvegarde annulée n'est plus jamais utilisée (un nouveau cycle repart de son propre état)
);
alter table public.sauv_couts_gls add column if not exists annule_at timestamptz;
alter table public.sauv_couts_gls enable row level security;
revoke all on public.sauv_couts_gls from public, anon, authenticated;

create or replace function public.liv_regulariser_couts_gls(p_cmd text, p_couts jsonb, p_motif text, p_appliquer boolean default false) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare v_app boolean := coalesce(p_appliquer, false);   -- NULL = aperçu : seul « true » écrit
  e record; c record; b jsonb; el jsonb; v_p jsonb; v_neuves jsonb := '[]'::jsonb; v_n integer; v_i integer := 0; v_pos integer;
  v_cout numeric; v_vus integer[] := '{}'; v_inc integer := 0; v_somme numeric := 0; v_tx numeric; v_ch numeric; v_colis integer; v_vht numeric;
  v_vttc numeric; v_etat text; v_ben numeric; v_gls numeric; v_detail jsonb := '[]'::jsonb; v_apres jsonb; v_deja integer := 0;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if p_cmd is null or p_couts is null or jsonb_typeof(p_couts) <> 'array' or jsonb_array_length(p_couts) < 1 or jsonb_array_length(p_couts) > 20
     or length(btrim(coalesce(p_motif, ''))) < 5 then
    return json_build_object('ok', false, 'erreur', 'parametres_invalides',
      'detail', 'commande, liste [{position, cout_ht}] (1 à 20 pièces) et motif (5 caractères au moins) obligatoires'); end if;
  for el in select x.value from jsonb_array_elements(p_couts) x loop
    if jsonb_typeof(el) <> 'object' or coalesce(el ->> 'position', '') !~ '^\d{1,3}$' or coalesce(el ->> 'cout_ht', '') !~ '^\d{1,6}(\.\d{1,4})?$'
       or (el ->> 'cout_ht')::numeric > 100000 or (el ->> 'position')::integer = any (v_vus) then
      return json_build_object('ok', false, 'erreur', 'parametres_invalides', 'detail', 'chaque pièce : position entière unique et cout_ht de 0 à 100000');
    end if;
    v_vus := v_vus || (el ->> 'position')::integer;
  end loop;
  if v_app then
    -- la COMMANDE est verrouillée AVANT de lire son suivi (un changement simultané attend, puis le périmètre est revérifié)
    perform 1 from public.commandes where id = p_cmd for update;
  end if;
  select id, transporteur, statut into c from public.commandes where id = p_cmd;
  if not found then return json_build_object('ok', true, 'mode', case when v_app then 'applique' else 'apercu' end, 'statut', 'commande_introuvable'); end if;
  if upper(btrim(coalesce(c.transporteur, ''))) <> 'GLS' then
    return json_build_object('ok', true, 'mode', case when v_app then 'applique' else 'apercu' end, 'statut', 'hors_perimetre', 'detail', 'commande non GLS (c''est la 053)'); end if;
  if v_app then
    select * into e from public.gls_benefice_evenements where cmd_id = p_cmd order by id desc limit 1 for update;
  else
    select * into e from public.gls_benefice_evenements where cmd_id = p_cmd order by id desc limit 1;
  end if;
  if not found then return json_build_object('ok', true, 'mode', case when v_app then 'applique' else 'apercu' end, 'statut', 'aucune_livraison_inscrite'); end if;
  if e.nature <> 'livre' then
    return json_build_object('ok', true, 'mode', case when v_app then 'applique' else 'apercu' end, 'statut', 'commande_retiree', 'detail', 'dernière entrée du suivi = retrait'); end if;
  if e.benefice is not null then
    return json_build_object('ok', true, 'mode', case when v_app then 'applique' else 'apercu' end, 'statut', 'deja_complete', 'benefice', e.benefice, 'etat', e.etat); end if;
  if e.couts_pieces is null or jsonb_typeof(e.couts_pieces) <> 'array' or jsonb_array_length(e.couts_pieces) = 0 then
    return json_build_object('ok', true, 'mode', case when v_app then 'applique' else 'apercu' end, 'statut', 'pieces_absentes'); end if;
  v_n := jsonb_array_length(e.couts_pieces);
  if exists (select 1 from unnest(v_vus) u where u >= v_n) then
    return json_build_object('ok', true, 'mode', case when v_app then 'applique' else 'apercu' end, 'statut', 'position_invalide', 'pieces', v_n); end if;

  for v_p in select x.value from jsonb_array_elements(e.couts_pieces) with ordinality as x(value, o) order by x.o loop
    if v_i = any (v_vus) then
      select (y.value ->> 'cout_ht')::numeric into v_cout from jsonb_array_elements(p_couts) y where (y.value ->> 'position')::integer = v_i;
      if v_p ->> 'cout' is not null then
        -- MÊME valeur déjà posée par cette fonction (répétition d'un appel) : rien à refaire (idempotence) ; toute autre valeur connue n'est jamais écrasée
        if coalesce((v_p ->> 'manuel')::boolean, false) and (v_p ->> 'cout')::numeric = v_cout then
          v_deja := v_deja + 1; v_somme := v_somme + v_cout; v_neuves := v_neuves || jsonb_build_array(v_p); v_i := v_i + 1; continue; end if;
        return json_build_object('ok', true, 'mode', case when v_app then 'applique' else 'apercu' end, 'statut', 'cout_deja_connu', 'position', v_i); end if;
      if v_p ->> 'piece_id' is not null then
        return json_build_object('ok', true, 'mode', case when v_app then 'applique' else 'apercu' end, 'statut', 'piece_reliee_ailleurs', 'position', v_i,
          'detail', 'pièce rattachée à une pièce de la 041 : à régler par la 053 / la 055'); end if;
      select (y.value ->> 'cout_ht')::numeric into v_cout from jsonb_array_elements(p_couts) y where (y.value ->> 'position')::integer = v_i;
      v_detail := v_detail || jsonb_build_array(jsonb_build_object('position', v_i, 'libelle', v_p ->> 'libelle', 'cout_avant', null, 'cout_apres', v_cout));
      v_p := v_p || jsonb_build_object('cout', v_cout, 'complete', true, 'manuel', true);
    end if;
    if v_p ->> 'cout' is null then v_inc := v_inc + 1; else v_somme := v_somme + (v_p ->> 'cout')::numeric; end if;
    v_neuves := v_neuves || jsonb_build_array(v_p);
    v_i := v_i + 1;
  end loop;
  if v_deja = cardinality(v_vus) then
    return json_build_object('ok', true, 'mode', case when v_app then 'applique' else 'apercu' end, 'statut', 'deja_applique', 'detail', 'ces coûts sont déjà posés : rien à faire'); end if;
  v_somme := round(v_somme, 2);

  -- mêmes valeurs figées et même formule que interne.l045_gls_completer (045) : une valeur déjà figée n'est JAMAIS modifiée
  -- une valeur DÉJÀ figée mais invalide n'est jamais effacée ni remplacée : la fonction refuse et le dit (à corriger à part)
  if (e.taux_pct is not null and (e.taux_pct < 0 or e.taux_pct >= 100)) or (e.colis_ht is not null and e.colis_ht < 0) or (e.colis is not null and e.colis < 0) then
    return json_build_object('ok', true, 'mode', case when v_app then 'applique' else 'apercu' end, 'statut', 'valeur_figee_invalide',
      'detail', 'taux, coût du colis ou nombre de colis figé hors bornes : rien n''est écrit'); end if;
  v_tx := coalesce(e.taux_pct, interne.l041_reglage('benefice_taux_charges_gls_pct'));
  if v_tx is not null and (v_tx < 0 or v_tx >= 100) then v_tx := null; end if;   -- réglage ACTUEL invalide (valeur non figée) : état « réglage manquant »
  v_ch := coalesce(e.colis_ht, interne.l041_reglage('gls_cout_colis_ht'));
  if v_ch is not null and v_ch < 0 then v_ch := null; end if;
  b := interne.l045_benefice_cmd(e.cmd_id, 0, 0);
  v_vht := coalesce(e.vente_ht, (b ->> 'vente_ht')::numeric); v_vttc := coalesce(e.vente_ttc, (b ->> 'vente_ttc')::numeric);
  v_colis := coalesce(e.colis, interne.l045_colis(coalesce(e.lignes_figees, interne.l045_lignes(e.cmd_id)), null, null));
  v_etat := case when v_inc > 0 or v_colis is null or v_vht is null then 'incomplet' when v_tx is null then 'reglage_manquant'
                 when v_ch is null then 'reglage_gls_manquant' when e.etat = 'estime' or b ->> 'etat' = 'estime' then 'estime' else 'complet' end;
  v_gls := case when v_ch is not null and v_colis is not null then round(v_colis * v_ch, 2) end;
  v_ben := case when v_etat in ('complet', 'estime') then round(v_vht * (1 - v_tx / 100) - v_somme - v_colis * v_ch, 2) end;

  if not v_app then
    return json_build_object('ok', true, 'mode', 'apercu', 'statut', 'regularisable', 'evenement', e.id, 'jour', e.jour, 'motif', p_motif,
      'pieces', v_detail,
      'avant', json_build_object('cout_ht', e.cout_ht, 'cout_inconnu', e.cout_inconnu, 'etat', e.etat, 'benefice', e.benefice),
      'apres', json_build_object('cout_ht', v_somme, 'cout_inconnu', v_inc, 'etat', v_etat, 'benefice', v_ben, 'colis', v_colis, 'gls_ht', v_gls, 'vente_ht', v_vht));
  end if;

  insert into public.sauv_couts_gls (evenement_id, cmd_id, avant, motif) values (e.id, e.cmd_id, to_jsonb(e), p_motif);
  update public.gls_benefice_evenements set vente_ttc = v_vttc, vente_ht = v_vht, colis = v_colis, cout_ht = v_somme, cout_inconnu = v_inc,
         couts_pieces = v_neuves, taux_pct = v_tx, colis_ht = v_ch, gls_ht = v_gls, benefice = v_ben, etat = v_etat
   where id = e.id;
  select to_jsonb(x) into v_apres from public.gls_benefice_evenements x where x.id = e.id;
  perform interne.l041_journal('regularisation_cout_gls', e.cmd_id, null, null, v_somme,
    jsonb_build_object('evenement', e.id, 'motif', p_motif, 'pieces', v_detail, 'avant', to_jsonb(e), 'apres', v_apres));
  return json_build_object('ok', true, 'mode', 'applique', 'statut', 'regularisable', 'evenement', e.id, 'jour', e.jour, 'pieces', v_detail,
    'avant', json_build_object('cout_ht', e.cout_ht, 'cout_inconnu', e.cout_inconnu, 'etat', e.etat, 'benefice', e.benefice),
    'apres', json_build_object('cout_ht', v_somme, 'cout_inconnu', v_inc, 'etat', v_etat, 'benefice', v_ben));
end $$;
revoke all on function public.liv_regulariser_couts_gls(text, jsonb, text, boolean) from public, anon, authenticated;
grant execute on function public.liv_regulariser_couts_gls(text, jsonb, text, boolean) to anon;   -- rôle administrateur vérifié DANS la fonction

-- Auto-contrôle (rien n'est écrit)
do $$ begin
  if to_regprocedure('public.liv_regulariser_couts_gls(text, jsonb, text, boolean)') is null or to_regclass('public.sauv_couts_gls') is null then
    raise exception 'Auto-contrôle 056 : fonction ou table de sauvegarde absente. Migration annulée.'; end if;
end $$;

commit;
