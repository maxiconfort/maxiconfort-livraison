-- Retour arrière de la 062. Les stocks déjà retirés et les livreurs déjà attribués restent en place.
-- _paiement_verrou : rejouer 029_paiement_avant_livraison.sql (fonction d'origine).
-- l041_deduire_040 : rien à faire. Sans ses déclencheurs, le rôle « serveur » n'est plus jamais posé.
drop trigger if exists commandes_gls_stock_062 on public.commandes;
drop trigger if exists tournees_062_controle on public.tournees;
drop function if exists interne.l062_gls_livre();
drop function if exists interne.l062_tournee();
drop function if exists interne.l062_montant(jsonb);
