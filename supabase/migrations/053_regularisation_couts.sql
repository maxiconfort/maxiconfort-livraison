-- 053 (19/12/2026) : RÉGULARISATION SÛRE DES COÛTS « INCONNUS » des commandes livrées par nos livreurs (Ranou).
-- Problème : à la livraison, une pièce dont le produit n'était pas relié au catalogue (ou sans prix de revient) a un coût FIGÉ vide
-- (pieces_couts, source « inconnu »). La table est « ajout seul » (déclencheur de la 041) : le coût restait inconnu pour toujours,
-- la commande « incomplète » dans le bénéfice du jour, même une fois la fiche reliée et son prix de revient connu.
--
-- Cette migration (ADMINISTRATEUR SEUL) ajoute UNE fonction et RELÂCHE le déclencheur d'UN seul cas :
--   * public.liv_regulariser_couts(p_depuis text, p_appliquer boolean default false) :
--       - APERÇU par défaut (p_appliquer = false) : n'écrit RIEN, renvoie commande par commande ce qui serait fait ;
--       - p_appliquer = true : complète, et ne complète QUE les pièces livrées dont le coût figé est « inconnu » (coût vide) ;
--         jamais un coût connu ; jamais avant le 08/12/2026 (inventaire de départ) ; jamais GLS (son bouton « Régulariser ») ;
--         coût = interne.l041_cout_piece (même règle que la 041 : prix de revient de la fiche reliée, achat payé, camion) ;
--         un coût « tampon » (lot du moment, pas celui de la livraison), un produit non relié, une fiche sans prix : laissés
--         tels quels et listés (« à vérifier ») ;
--       - IDEMPOTENTE : une pièce complétée n'est plus « inconnue », un second passage ne change rien ;
--       - JOURNAL avant/après pour chaque pièce (drop_journal, action « regularisation_cout ») + une ligne de lot.
--   * déclencheur pieces_couts_fige : mêmes interdictions (ni suppression, ni modification) SAUF la modification faite par cette
--     fonction (marqueur l053.regul posé le temps de l'écriture) d'un coût VIDE « inconnu » vers un coût connu. Aucune autre
--     colonne ne bouge ; un coût connu ne peut JAMAIS être changé, même par la fonction.
--   * public.liv_relier_pieces(p_liens jsonb, p_appliquer boolean default false) : liaison EXPLICITE (pièce par pièce, choisie par l'administrateur) d'une pièce livrée sans produit vers une fiche existante ; aperçu par défaut ; journal « liaison_piece ».
--   * public.liv_regulariser_cout_manuel(p_piece, p_cout_ht, p_motif, p_appliquer default false) : coût saisi par l'administrateur (motif obligatoire) pour UNE pièce que la règle ne peut pas chiffrer ; mêmes gardes ; journal.
-- Rien n'est appliqué par ce fichier : il ne crée que la fonction et le déclencheur. Aucune donnée n'est touchée à l'installation.
--
-- RETOUR ARRIÈRE : supabase/retours/053_regularisation_couts_retour.sql (supprime la fonction, remet le déclencheur d'origine).
-- Les coûts déjà complétés sont dans drop_journal (action « regularisation_cout », details.avant / details.apres) : les remettre
-- à « inconnu » est une opération de maintenance (déclencheur désactivé le temps de l'opération), jamais automatique.

do $$ begin
  if to_regclass('public.pieces_couts') is null or to_regclass('public.produits_revient') is null
     or to_regprocedure('interne.l041_cout_piece(bigint)') is null or to_regprocedure('interne.l041_marge(text)') is null
     or to_regprocedure('interne.l041_journal(text, text, bigint, bigint, numeric, jsonb)') is null
     or to_regprocedure('interne.l041_reglage(text)') is null or to_regprocedure('interne.l041_tva()') is null then
    raise exception '053 : la 041 (et la 044) doivent être appliquées d''abord';
  end if;
end $$;

create or replace function interne.l053_pieces_couts_garde() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  -- le marqueur n'a d'effet que pour le PROPRIÉTAIRE de la table : une fonction « security definer » de cette migration s'exécute sous ce rôle ;
  -- une session de l'appli ou de l'API (anon, authenticated, service) qui poserait le marqueur à la main reste refusée
  if tg_op = 'UPDATE' and current_setting('l053.regul', true) = '1'
     and current_user = (select pg_get_userbyid(c.relowner) from pg_class c where c.oid = tg_relid)
     and old.cout_ht is null and old.source = 'inconnu'
     and new.cout_ht is not null and new.source in ('revient', 'revient_camion', 'achat', 'achat_camion')
     and new.piece_id = old.piece_id and new.cycle = old.cycle and new.cmd_id = old.cmd_id
     and new.lot_id is not distinct from old.lot_id and new.fige_at = old.fige_at then
    return new;
  end if;
  raise exception '% : ajout seul (ni modification ni suppression)', tg_table_name;
end $$;
revoke all on function interne.l053_pieces_couts_garde() from public, anon, authenticated;
drop trigger if exists pieces_couts_fige on public.pieces_couts;
create trigger pieces_couts_fige before update or delete on public.pieces_couts
  for each row execute function interne.l053_pieces_couts_garde();

create or replace function public.liv_regulariser_couts(p_depuis text, p_appliquer boolean default false) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare
  v_taux numeric := interne.l041_reglage('benefice_taux_charges_pct');
  c record; rp record; k record; m jsonb;
  v_pieces jsonb; v_cmds jsonb := '[]'::jsonb; v_sans jsonb := '[]'::jsonb;
  v_ajout numeric; v_adj numeric; v_ann integer; v_w integer; v_res integer; v_rest integer; v_inc integer; v_st text; v_b numeric;
  v_t_pieces integer := 0; v_t_rest integer := 0; v_t_cout numeric := 0; v_t_ecrites integer := 0; v_t_b numeric := 0; v_t_bn integer := 0;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if p_depuis is null or p_depuis !~ '^\d{4}-\d{2}-\d{2}$' then return json_build_object('ok', false, 'erreur', 'date_invalide'); end if;
  begin perform p_depuis::date; exception when others then return json_build_object('ok', false, 'erreur', 'date_invalide'); end;
  if p_depuis < '2026-12-08' then return json_build_object('ok', false, 'erreur', 'avant_inventaire', 'detail', 'inventaire de départ : 08/12/2026'); end if;
  if v_taux is not null and (v_taux < 0 or v_taux >= 100) then v_taux := null; end if;

  -- écriture : verrou des coûts concernés, dans l'ordre (deux passages simultanés s'attendent, le second ne trouve plus rien)
  if p_appliquer then
    lock table public.produits_revient in share mode;
    perform 1 from public.commande_pieces q0 where exists (select 1 from public.pieces_couts pc0 where pc0.piece_id = q0.id and pc0.cycle = q0.cycle and pc0.cout_ht is null and pc0.source = 'inconnu')
       and exists (select 1 from public.commandes cc0 where cc0.id = q0.cmd_id and cc0.date_livraison >= p_depuis and coalesce(cc0.statut, '') in ('livré', 'livre') and cc0.id not like '#TEST%'
                      and upper(coalesce(nullif(btrim(cc0.transporteur), ''), 'RANOU')) = 'RANOU') order by q0.id for update;
    perform 1 from public.pieces_couts pc
     where pc.cout_ht is null and pc.source = 'inconnu'
       and exists (select 1 from public.commande_pieces q join public.commandes cc on cc.id = q.cmd_id
                    where q.id = pc.piece_id and q.cycle = pc.cycle and coalesce(q.livraison, 'livree') = 'livree'
                      and cc.date_livraison >= p_depuis and coalesce(cc.statut, '') in ('livré', 'livre') and cc.id not like '#TEST%'
                      and upper(coalesce(nullif(btrim(cc.transporteur), ''), 'RANOU')) = 'RANOU')
     order by pc.piece_id for update;
  end if;

  for c in select cc.id, cc.client, cc.date_livraison, cc.prix from public.commandes cc
            where cc.date_livraison >= p_depuis and coalesce(cc.statut, '') in ('livré', 'livre') and cc.id not like '#TEST%'
              and upper(coalesce(nullif(btrim(cc.transporteur), ''), 'RANOU')) = 'RANOU'
              and exists (select 1 from public.commande_pieces q join public.pieces_couts pc on pc.piece_id = q.id and pc.cycle = q.cycle
                           where q.cmd_id = cc.id and coalesce(q.livraison, 'livree') = 'livree' and pc.cout_ht is null and pc.source = 'inconnu')
            order by cc.date_livraison, cc.id loop
    m := interne.l041_marge(c.id);
    -- achat automatique corrigé ou annulé par l'administrateur : même ajustement que liv_benefice_jour
    select coalesce(sum(case when a.statut = 'paye' then a.montant_paye_ht - pc.cout_ht else -pc.cout_ht end), 0), count(*) filter (where a.statut <> 'paye') into v_adj, v_ann
      from public.commande_pieces q join public.pieces_couts pc on pc.piece_id = q.id and pc.cycle = q.cycle
      join public.achats_fournisseur a on a.id = pc.achat_id
     where q.cmd_id = c.id and coalesce(q.livraison, 'livree') = 'livree' and pc.source in ('achat', 'achat_camion') and pc.cout_ht is not null
       and (a.statut <> 'paye' or a.montant_paye_ht is distinct from pc.cout_ht);
    v_pieces := '[]'::jsonb; v_ajout := 0; v_res := 0; v_rest := 0;
    for rp in select x.id, x.libelle, x.produit_id, x.provenance, x.cycle from public.commande_pieces x
               join public.pieces_couts pc on pc.piece_id = x.id and pc.cycle = x.cycle
              where x.cmd_id = c.id and coalesce(x.livraison, 'livree') = 'livree' and pc.cout_ht is null and pc.source = 'inconnu'
              order by x.ligne_idx, x.piece_idx loop
      select null::numeric as cout, null::text as source, null::bigint as achat into k;
      if rp.produit_id is null then v_st := 'produit_non_relie';
      else
        select * into k from interne.l041_cout_piece(rp.id);
        if k.cout is null then v_st := 'toujours_inconnu';
        elsif k.source not in ('revient', 'revient_camion', 'achat', 'achat_camion') then v_st := 'a_verifier_' || coalesce(k.source, 'inconnu');
        else v_st := 'regularisable'; end if;
      end if;
      if v_st = 'regularisable' and p_appliquer then
        perform set_config('l053.regul', '1', true);
        update public.pieces_couts set cout_ht = k.cout, source = k.source, achat_id = coalesce(k.achat, achat_id)
         where piece_id = rp.id and cycle = rp.cycle and cout_ht is null and source = 'inconnu';
        get diagnostics v_w = row_count;
        perform set_config('l053.regul', '', true);
        if v_w = 1 then
          perform interne.l041_journal('regularisation_cout', c.id, rp.id, k.achat, k.cout,
            jsonb_build_object('depuis', p_depuis, 'cycle', rp.cycle, 'libelle', rp.libelle, 'produit_id', rp.produit_id,
              'avant', jsonb_build_object('cout_ht', null, 'source', 'inconnu'),
              'apres', jsonb_build_object('cout_ht', k.cout, 'source', k.source)));
          v_t_ecrites := v_t_ecrites + 1;
        else v_st := 'deja_complete'; end if;   -- rempli entre-temps par une autre session : rien n'est compté ni journalisé
      end if;
      if v_st = 'regularisable' then
        v_res := v_res + 1; v_ajout := v_ajout + k.cout;
      else v_rest := v_rest + 1; end if;
      v_pieces := v_pieces || jsonb_build_array(jsonb_build_object('piece_id', rp.id, 'libelle', rp.libelle, 'produit_id', rp.produit_id,
        'provenance', rp.provenance, 'avant', jsonb_build_object('cout_ht', null, 'source', 'inconnu'),
        'apres', case when v_st = 'regularisable' then jsonb_build_object('cout_ht', k.cout, 'source', k.source) end, 'statut', v_st));
    end loop;
    -- achat annulé : coût redevenu inconnu (comme liv_benefice_jour, qui l'ajoute au compte des inconnus)
    v_inc := coalesce((m ->> 'cout_inconnu')::integer, 0) + v_ann - v_res;
    v_b := case when v_inc = 0 and v_taux is not null
                then round((m ->> 'vente_ht')::numeric * (1 - v_taux / 100) - ((m ->> 'cout_ht')::numeric + v_adj + v_ajout), 2) end;
    v_t_pieces := v_t_pieces + v_res; v_t_rest := v_t_rest + v_rest; v_t_cout := v_t_cout + v_ajout;
    if v_b is not null then v_t_b := v_t_b + v_b; v_t_bn := v_t_bn + 1; end if;
    v_cmds := v_cmds || jsonb_build_array(jsonb_build_object('cmd_id', c.id, 'client', c.client, 'date_livraison', c.date_livraison,
      'vente_ttc', coalesce(c.prix, 0), 'vente_ht', (m ->> 'vente_ht')::numeric, 'cout_connu_ht', round((m ->> 'cout_ht')::numeric + v_adj, 2),
      'cout_inconnu_avant', (m ->> 'cout_inconnu')::integer + v_ann, 'cout_ajoute_ht', round(v_ajout, 2), 'cout_inconnu_apres', v_inc,
      'benefice_avant', null, 'benefice_apres', v_b,
      'etat_apres', case when v_inc > 0 then 'toujours_incomplet' when v_taux is null then 'reglage_manquant' else 'complet' end,
      'pieces', v_pieces));
  end loop;

  -- information seule : commandes SANS pièces découpées au coût encore inconnu (estimé au prix de revient ACTUEL : il se
  -- complète tout seul dès que la fiche est reliée et son prix connu ; rien à régulariser ici)
  for c in select cc.id, cc.client from public.commandes cc
            where cc.date_livraison >= p_depuis and coalesce(cc.statut, '') in ('livré', 'livre') and cc.id not like '#TEST%'
              and upper(coalesce(nullif(btrim(cc.transporteur), ''), 'RANOU')) = 'RANOU'
              and not exists (select 1 from public.commande_pieces q where q.cmd_id = cc.id) order by cc.id loop
    m := interne.l041_marge(c.id);
    if coalesce((m ->> 'cout_inconnu')::integer, 0) > 0 then
      v_sans := v_sans || jsonb_build_array(jsonb_build_object('cmd_id', c.id, 'client', c.client, 'cout_inconnu', (m ->> 'cout_inconnu')::integer));
    end if;
  end loop;

  if p_appliquer then
    perform interne.l041_journal('regularisation_couts_lot', null, null, null, v_t_cout,
      jsonb_build_object('depuis', p_depuis, 'pieces_completees', v_t_ecrites, 'pieces_restantes', v_t_rest, 'commandes', jsonb_array_length(v_cmds)));
  end if;
  return json_build_object('ok', true, 'mode', case when p_appliquer then 'applique' else 'apercu' end, 'depuis', p_depuis,
    'taux_charges_pct', v_taux, 'commandes', v_cmds::json, 'commandes_sans_pieces_incompletes', v_sans::json,
    'pieces_regularisables', v_t_pieces, 'pieces_ecrites', v_t_ecrites, 'pieces_restantes', v_t_rest, 'cout_ajoute_ht', round(v_t_cout, 2),
    'commandes_completes_apres', v_t_bn, 'benefice_apres_total', case when v_t_bn > 0 then round(v_t_b, 2) end);
end $$;
revoke all on function public.liv_regulariser_couts(text, boolean) from public, anon, authenticated;
grant execute on function public.liv_regulariser_couts(text, boolean) to anon;   -- rôle administrateur vérifié dans la fonction


-- LIAISON EXPLICITE de pièces livrées sans produit (produit_id NULL) : l'administrateur donne lui-même, pièce par pièce, la fiche
-- (p_liens = [{"piece_id": 1, "produit_id": "pr10"}, …]) ; rien n'est deviné. Aperçu par défaut (n'écrit rien) ; application :
-- ne relie QUE une pièce livrée (Ranou, depuis le 08/12/2026) dont le produit est VIDE, vers une fiche existante ; journal
-- (action « liaison_piece »). Le coût se complète ensuite par liv_regulariser_couts (jamais ici).
create or replace function public.liv_relier_pieces(p_liens jsonb, p_appliquer boolean default false) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare l jsonb; v_id bigint; v_prod text; q record; v_nom text; v_rev numeric; v_st text; v_out jsonb := '[]'::jsonb; v_n integer := 0; v_ref integer := 0; v_w integer;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if p_liens is null or jsonb_typeof(p_liens) <> 'array' or jsonb_array_length(p_liens) = 0 or jsonb_array_length(p_liens) > 50 then
    return json_build_object('ok', false, 'erreur', 'liens_invalides'); end if;
  for l in select x from jsonb_array_elements(p_liens) x loop
    if jsonb_typeof(l) <> 'object' or coalesce(l ->> 'piece_id', '') !~ '^\d{1,15}$' or coalesce(l ->> 'produit_id', '') = '' then
      return json_build_object('ok', false, 'erreur', 'liens_invalides'); end if;
  end loop;
  for l in select x from jsonb_array_elements(p_liens) x loop
    v_id := (l ->> 'piece_id')::bigint; v_prod := l ->> 'produit_id';
    select qq.id, qq.cmd_id, qq.libelle, qq.produit_id, qq.provenance, qq.livraison, c.statut, c.date_livraison, c.transporteur into q
      from public.commande_pieces qq join public.commandes c on c.id = qq.cmd_id where qq.id = v_id;
    select nom into v_nom from public.produits where id = v_prod;
    v_st := case when q.id is null then 'piece_introuvable'
                 when q.produit_id is not null then 'deja_reliee'
                 when v_nom is null then 'fiche_introuvable'
                 when coalesce(q.livraison, 'livree') <> 'livree' or coalesce(q.statut, '') not in ('livré', 'livre')
                      or q.cmd_id like '#TEST%' or q.date_livraison is null or q.date_livraison < '2026-12-08'
                      or upper(coalesce(nullif(btrim(q.transporteur), ''), 'RANOU')) <> 'RANOU' then 'hors_perimetre'
                 else 'reliable' end;
    v_rev := null;
    if v_st = 'reliable' and (q.provenance is null or q.provenance = 'depot') then
      select prix_revient_ht into v_rev from public.produits_revient where produit_id = v_prod; end if;
    if v_st = 'reliable' then
      if p_appliquer then
        update public.commande_pieces set produit_id = v_prod where id = v_id and produit_id is null;
        get diagnostics v_w = row_count;
        if v_w = 1 then
          v_n := v_n + 1;
          perform interne.l041_journal('liaison_piece', q.cmd_id, v_id, null, null,
            jsonb_build_object('avant', jsonb_build_object('produit_id', null), 'apres', jsonb_build_object('produit_id', v_prod, 'nom', v_nom), 'libelle', q.libelle));
        else
          -- liée entre-temps par une autre session : rien n'est écrit ni journalisé, la liaison existante est conservée
          v_st := 'deja_reliee'; v_ref := v_ref + 1;
        end if;
      else v_n := v_n + 1; end if;
    else v_ref := v_ref + 1; end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object('piece_id', v_id, 'cmd_id', q.cmd_id, 'libelle', q.libelle, 'produit_avant', q.produit_id,
      'produit_apres', case when v_st = 'reliable' then v_prod end, 'fiche', v_nom, 'prix_revient_ht', v_rev, 'statut', v_st));
  end loop;
  if p_appliquer then
    perform interne.l041_journal('liaison_pieces_lot', null, null, null, null, jsonb_build_object('reliees', v_n, 'refusees', v_ref));
  end if;
  return json_build_object('ok', true, 'mode', case when p_appliquer then 'applique' else 'apercu' end, 'reliables', v_n, 'refusees', v_ref, 'pieces', v_out::json);
end $$;
revoke all on function public.liv_relier_pieces(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.liv_relier_pieces(jsonb, boolean) to anon;   -- rôle administrateur vérifié dans la fonction


-- COÛT SAISI PAR L'ADMINISTRATEUR pour UNE pièce livrée au coût figé vide que la règle automatique ne peut pas chiffrer (ensemble
-- matelas + sommier en une seule pièce, ligne de frais à 0, sommier acheté à la commande à prix de grille) : coût + MOTIF obligatoires,
-- mêmes gardes que ci-dessus (coût vide « inconnu » seulement, Ranou, livrée, depuis le 08/12/2026), aperçu par défaut, journal
-- (action « regularisation_cout_manuel », avec le motif). Source posée « revient » ; le motif au journal dit qu'il est saisi.
create or replace function public.liv_regulariser_cout_manuel(p_piece bigint, p_cout_ht numeric, p_motif text, p_appliquer boolean default false) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare q record; k record; v_prod text; v_st text; v_n integer;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if p_piece is null or p_cout_ht is null or p_cout_ht < 0 or p_cout_ht > 100000 or length(btrim(coalesce(p_motif, ''))) < 5 then
    return json_build_object('ok', false, 'erreur', 'parametres_invalides', 'detail', 'pièce, coût HT (≥ 0) et motif (5 caractères au moins) obligatoires'); end if;
  -- écriture : la pièce, son coût figé et le prix de revient de sa fiche sont VERROUILLÉS avant de relire la règle automatique : une liaison
  -- ou un prix qui arriverait entre la vérification et l'écriture attend, puis la règle est revérifiée sur l'état à jour
  if p_appliquer then
    -- ORDRE DES VERROUS (identique dans les deux fonctions) : prix de revient (table, couvre aussi l'absence de ligne : aucun prix ne peut
    -- être ajouté ni changé pendant l'écriture), puis la pièce, puis son coût figé
    lock table public.produits_revient in share mode;
    perform 1 from public.commande_pieces where id = p_piece for update;
    perform 1 from public.pieces_couts where piece_id = p_piece for update;
  end if;
  select qq.id, qq.cmd_id, qq.libelle, qq.cycle, qq.livraison, c.statut, c.date_livraison, c.transporteur, pc.cout_ht, pc.source into q
    from public.commande_pieces qq join public.commandes c on c.id = qq.cmd_id
    left join public.pieces_couts pc on pc.piece_id = qq.id and pc.cycle = qq.cycle where qq.id = p_piece;
  select qq.produit_id into v_prod from public.commande_pieces qq where qq.id = p_piece;
  select null::numeric as cout, null::text as source, null::bigint as achat into k;
  if v_prod is not null then select * into k from interne.l041_cout_piece(p_piece); end if;
  v_st := case when q.id is null then 'piece_introuvable'
               when q.source is null then 'sans_cout_fige'
               when not (q.cout_ht is null and q.source = 'inconnu') then 'cout_deja_connu'
               when coalesce(q.livraison, 'livree') <> 'livree' or coalesce(q.statut, '') not in ('livré', 'livre') or q.cmd_id like '#TEST%'
                    or q.date_livraison is null or q.date_livraison < '2026-12-08' or upper(coalesce(nullif(btrim(q.transporteur), ''), 'RANOU')) <> 'RANOU' then 'hors_perimetre'
               when v_prod is not null and k.cout is not null and k.source in ('revient', 'revient_camion', 'achat', 'achat_camion') then 'regle_automatique_possible'
               else 'saisissable' end;
  if v_st = 'saisissable' and p_appliquer then
    perform set_config('l053.regul', '1', true);
    update public.pieces_couts set cout_ht = p_cout_ht, source = 'revient' where piece_id = q.id and cycle = q.cycle and cout_ht is null and source = 'inconnu';
    get diagnostics v_n = row_count;
    perform set_config('l053.regul', '', true);
    if v_n <> 1 then v_st := 'cout_deja_connu';   -- rempli entre-temps par une autre session : rien n'est journalisé
    else
      perform interne.l041_journal('regularisation_cout_manuel', q.cmd_id, q.id, null, p_cout_ht,
        jsonb_build_object('motif', btrim(p_motif), 'libelle', q.libelle, 'cycle', q.cycle,
          'avant', jsonb_build_object('cout_ht', null, 'source', 'inconnu'), 'apres', jsonb_build_object('cout_ht', p_cout_ht, 'source', 'revient', 'saisi_par_admin', true)));
    end if;
  end if;
  return json_build_object('ok', true, 'mode', case when p_appliquer then 'applique' else 'apercu' end, 'piece_id', p_piece, 'cmd_id', q.cmd_id, 'libelle', q.libelle,
    'statut', v_st, 'cout_ht_propose', case when v_st = 'saisissable' then p_cout_ht end, 'motif', btrim(p_motif));
end $$;
revoke all on function public.liv_regulariser_cout_manuel(bigint, numeric, text, boolean) from public, anon, authenticated;
grant execute on function public.liv_regulariser_cout_manuel(bigint, numeric, text, boolean) to anon;   -- rôle administrateur vérifié dans la fonction

do $$ begin
  if to_regprocedure('public.liv_regulariser_couts(text, boolean)') is null or to_regprocedure('public.liv_relier_pieces(jsonb, boolean)') is null or to_regprocedure('public.liv_regulariser_cout_manuel(bigint, numeric, text, boolean)') is null then raise exception '053 : fonction absente'; end if;
end $$;
