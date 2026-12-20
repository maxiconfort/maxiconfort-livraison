-- RETOUR ARRIÈRE de la 054 (20/12/2026) : retire le déclencheur et les fonctions. Les lignes DÉJÀ reliées par le déclencheur gardent leur
-- produitId (c'est une liaison sûre, journalisée pour la fonction en attente) ; les alertes « a_regulariser » restent consultables.
drop trigger if exists commandes_l054_relier on public.commandes;
drop function if exists public.liv_relier_lignes_en_attente(boolean);
drop function if exists interne.l054_commandes_relier();
drop function if exists interne.l054_alerter(text, text, text);
drop function if exists interne.l054_libelle_ouvert(text, text);
drop function if exists interne.l054_verrou(text);
drop function if exists interne.l054_relier(jsonb);
drop function if exists interne.l054_pas_un_produit(text);
