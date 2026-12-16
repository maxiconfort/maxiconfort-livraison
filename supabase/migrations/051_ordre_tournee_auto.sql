-- 051 (16/12/2026) : ORDRE AUTOMATIQUE DE LA TOURNÉE DU JOUR (demande de Borhen).
-- NON APPLIQUÉE par la fusion : à appliquer sur GO de Borhen, APRÈS le déploiement de la fonction `tournee-ordre-auto`.
-- La fonction est protégée par l'interrupteur parametres.ordre_auto_actif (créé ici ÉTEINT : '0') : tant qu'il n'est pas à '1',
-- elle ne fait rien. Elle ne modifie que l'ordre des arrêts de la tournée du jour, tant qu'aucun arrêt n'est commencé.
-- Heures : deux passages (05:30 et 06:30 UTC) pour couvrir l'heure d'été et l'heure d'hiver de Paris ; la FONCTION elle-même ne travaille que
-- dans la fenêtre locale 06:00–07:45 (heure de Paris) : hiver 06:30 et 07:30, été 07:30 (le passage de 08:30 est refusé). Un passage déjà fait
-- n'est pas refait (mémoire de passe portée par les arrêts : ordreAutoRang / ordreAutoN / ordreAutoSig).
insert into public.parametres (cle, valeur) values ('ordre_auto_actif', '0') on conflict (cle) do nothing;
select cron.schedule('tournee-ordre-auto-0530', '30 5 * * *', $$select interne.appel_fonction('tournee-ordre-auto', '{}'::jsonb, 120000);$$);
select cron.schedule('tournee-ordre-auto-0630', '30 6 * * *', $$select interne.appel_fonction('tournee-ordre-auto', '{}'::jsonb, 120000);$$);
