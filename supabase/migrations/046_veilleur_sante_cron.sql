-- Migration 046 (11/12/2026, audit) : tâche planifiée du veilleur de santé (toutes les 15 minutes).
-- NON APPLIQUÉE par la fusion : à appliquer sur GO de Borhen, APRÈS le déploiement de la fonction `veilleur-sante`.
-- La fonction ne fait que lire et prévenir sur Telegram ; elle ne modifie aucune commande.
select cron.schedule('veilleur-sante', '*/15 * * * *', $$select interne.appel_fonction('veilleur-sante', '{}'::jsonb, 30000);$$);
