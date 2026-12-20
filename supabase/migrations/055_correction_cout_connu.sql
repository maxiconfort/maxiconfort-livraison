-- 055 (20/12/2026) : CORRECTION EXPLICITE d'UN coût figé « estimé » (prix de revient de la grille) quand le VRAI coût d'achat est connu
-- (ex. dropshipping : commande livrée alors qu'il n'y avait plus de stock propre ; la pièce a été figée au revient de la grille).
-- La 053 ne complète que les coûts VIDES ; un coût connu restait donc faux pour toujours.
-- Cette migration (ADMINISTRATEUR SEUL) ajoute UNE fonction et RELÂCHE le déclencheur d'UN seul cas supplémentaire :
--   * public.liv_corriger_cout_connu(p_piece, p_cout_ht, p_motif, p_appliquer default false) :
--       - APERÇU par défaut : n'écrit rien, renvoie l'avant / après ;
--       - UNE pièce à la fois (jamais en masse), commande LIVRÉE et livraison Ranou (GLS : son propre circuit), motif de 5 caractères au moins ;
--       - ne corrige QUE un coût dont la source est « revient » ou « revient_camion » (estimation de la grille) : jamais un coût « achat »
--         (corrigé par le montant de l'achat), « tampon » ou « inconnu » (053) ;
--       - nouvelle source = « achat » (coût réel d'achat), les autres colonnes ne bougent pas ;
--       - JOURNAL avant / après (drop_journal, action « correction_cout »), idempotente (un second appel avec la même valeur ne change rien).
--   * déclencheur pieces_couts_fige : même garde que la 053 + ce seul cas (marqueur l055.corr posé le temps de l'écriture, propriétaire de la table seulement).
-- Aucune donnée n'est modifiée à l'installation. RETOUR ARRIÈRE : supabase/retours/055_correction_cout_connu_retour.sql (remet la garde de la 053).

do $$ begin
  if to_regprocedure('public.liv_regulariser_cout_manuel(bigint, numeric, text, boolean)') is null or to_regprocedure('interne.l041_journal(text, text, bigint, bigint, numeric, jsonb)') is null then
    raise exception '055 : la 053 doit être appliquée d''abord';
  end if;
end $$;

create or replace function interne.l053_pieces_couts_garde() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if tg_op = 'UPDATE' and current_setting('l053.regul', true) = '1'
     and current_user = (select pg_get_userbyid(c.relowner) from pg_class c where c.oid = tg_relid)
     and old.cout_ht is null and old.source = 'inconnu'
     and new.cout_ht is not null and new.source in ('revient', 'revient_camion', 'achat', 'achat_camion')
     and new.piece_id = old.piece_id and new.cycle = old.cycle and new.cmd_id = old.cmd_id
     and new.lot_id is not distinct from old.lot_id and new.fige_at = old.fige_at then
    return new;
  end if;
  -- 055 : correction explicite d'un coût de la grille par le coût réel d'achat (une pièce, administrateur, fonction de la 055)
  if tg_op = 'UPDATE' and current_setting('l055.corr', true) = '1'
     and current_user = (select pg_get_userbyid(c.relowner) from pg_class c where c.oid = tg_relid)
     and old.cout_ht is not null and old.source in ('revient', 'revient_camion')
     and new.cout_ht is not null and new.source = 'achat'
     and new.piece_id = old.piece_id and new.cycle = old.cycle and new.cmd_id = old.cmd_id
     and new.lot_id is not distinct from old.lot_id and new.achat_id is not distinct from old.achat_id and new.fige_at = old.fige_at then
    return new;
  end if;
  raise exception '% : ajout seul (ni modification ni suppression)', tg_table_name;
end $$;
revoke all on function interne.l053_pieces_couts_garde() from public, anon, authenticated;

create or replace function public.liv_corriger_cout_connu(p_piece bigint, p_cout_ht numeric, p_motif text, p_appliquer boolean default false) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare q record; v_st text; v_n integer;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  if p_piece is null or p_cout_ht is null or p_cout_ht < 0 or p_cout_ht > 100000 or length(btrim(coalesce(p_motif, ''))) < 5 then
    return json_build_object('ok', false, 'erreur', 'parametres_invalides', 'detail', 'pièce, coût HT (≥ 0) et motif (5 caractères au moins) obligatoires'); end if;
  if p_appliquer then
    -- la COMMANDE est verrouillée AVANT de vérifier son statut et son transporteur (un changement simultané attend, puis le périmètre est revérifié)
    perform 1 from public.commandes where id = (select cmd_id from public.commande_pieces where id = p_piece) for update;
    perform 1 from public.commande_pieces where id = p_piece for update;
    perform 1 from public.pieces_couts where piece_id = p_piece for update;
  end if;
  select qq.id, qq.cmd_id, qq.libelle, qq.cycle, qq.livraison, c.statut, c.transporteur, pc.cout_ht, pc.source into q
    from public.commande_pieces qq join public.commandes c on c.id = qq.cmd_id
    left join public.pieces_couts pc on pc.piece_id = qq.id and pc.cycle = qq.cycle where qq.id = p_piece;
  v_st := case when q.id is null then 'piece_introuvable'
               when q.source is null then 'sans_cout_fige'
               when coalesce(q.livraison, 'livree') <> 'livree' or coalesce(q.statut, '') not in ('livré', 'livre') or q.cmd_id like '#TEST%'
                    or upper(coalesce(nullif(btrim(q.transporteur), ''), 'RANOU')) <> 'RANOU' then 'hors_perimetre'
               when q.source in ('revient', 'revient_camion') then 'corrigeable'   -- même à coût égal : la SOURCE devient « achat » (coût réel confirmé)
               when q.source = 'achat' and q.cout_ht = p_cout_ht then 'deja_a_cette_valeur'
               else 'source_non_corrigeable' end;
  if v_st = 'corrigeable' and p_appliquer then
    perform set_config('l055.corr', '1', true);
    update public.pieces_couts set cout_ht = p_cout_ht, source = 'achat' where piece_id = q.id and cycle = q.cycle and source in ('revient', 'revient_camion') and cout_ht = q.cout_ht;
    get diagnostics v_n = row_count;
    perform set_config('l055.corr', '', true);
    if v_n <> 1 then v_st := 'modifie_entre_temps';
    else
      perform interne.l041_journal('correction_cout', q.cmd_id, q.id, null, p_cout_ht,
        jsonb_build_object('motif', btrim(p_motif), 'libelle', q.libelle, 'cycle', q.cycle,
          'avant', jsonb_build_object('cout_ht', q.cout_ht, 'source', q.source), 'apres', jsonb_build_object('cout_ht', p_cout_ht, 'source', 'achat', 'saisi_par_admin', true)));
    end if;
  end if;
  return json_build_object('ok', true, 'mode', case when p_appliquer then 'applique' else 'apercu' end, 'piece_id', p_piece, 'cmd_id', q.cmd_id, 'libelle', q.libelle,
    'statut', v_st, 'cout_ht_avant', q.cout_ht, 'source_avant', q.source, 'cout_ht_apres', case when v_st in ('corrigeable', 'deja_a_cette_valeur') then p_cout_ht end, 'motif', btrim(p_motif));
end $$;
revoke all on function public.liv_corriger_cout_connu(bigint, numeric, text, boolean) from public, anon, authenticated;
grant execute on function public.liv_corriger_cout_connu(bigint, numeric, text, boolean) to anon;   -- rôle administrateur vérifié dans la fonction
