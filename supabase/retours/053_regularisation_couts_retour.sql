-- Retour arrière de la 053 : supprime la fonction de régularisation et remet le déclencheur d'origine (ajout seul, sans exception).
-- Les coûts déjà complétés RESTENT (journal : drop_journal, action « regularisation_cout », details.avant / details.apres).
drop function if exists public.liv_regulariser_couts(text, boolean);
drop function if exists public.liv_relier_pieces(jsonb, boolean);
drop function if exists public.liv_regulariser_cout_manuel(bigint, numeric, text, boolean);
drop trigger if exists pieces_couts_fige on public.pieces_couts;
create trigger pieces_couts_fige before update or delete on public.pieces_couts
  for each row execute function interne.l041_journal_fige();
drop function if exists interne.l053_pieces_couts_garde();
