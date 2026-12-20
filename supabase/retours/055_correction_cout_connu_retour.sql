-- RETOUR ARRIÈRE de la 055 : retire la fonction et remet la garde de la 053 (sans le cas « correction explicite »).
-- Les coûts déjà corrigés restent (journal drop_journal, action « correction_cout », details.avant / details.apres).
drop function if exists public.liv_corriger_cout_connu(bigint, numeric, text, boolean);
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
  raise exception '% : ajout seul (ni modification ni suppression)', tg_table_name;
end $$;
revoke all on function interne.l053_pieces_couts_garde() from public, anon, authenticated;
