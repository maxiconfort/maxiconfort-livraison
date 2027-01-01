-- Retour arrière de la 062. Les stocks déjà retirés et les livreurs déjà attribués restent en place.
-- interne.l062_signalements est GARDÉE : elle peut contenir des alertes pas encore transmises (à lire avant de la supprimer).
-- _paiement_verrou : rejouer 029_paiement_avant_livraison.sql (fonction d'origine).
-- l041_deduire_040 : rien à faire. Sans ses déclencheurs, le rôle « serveur » n'est plus jamais posé.
select cron.unschedule(jobname) from cron.job where jobname = 'reprise-062';
drop trigger if exists commandes_gls_stock_062 on public.commandes;
drop trigger if exists tournees_062_controle on public.tournees;
drop function if exists interne.l062_gls_livre();
drop function if exists interne.l062_tournee();
drop function if exists interne.l062_reprendre();
drop function if exists interne.l062_attribuer(text[], boolean);
drop function if exists interne.l062_livreur_de(text);
drop function if exists interne.l062_signaler(text, text, text, numeric);
drop function if exists interne.l062_montant(jsonb);
