-- 047 (07/12/2026) : FACTURE AUTOMATIQUE PAR SMS APRÈS LIVRAISON — INTERRUPTEUR, ÉTEINT PAR DÉFAUT.
-- (La 046 est réservée au lot GLS.)
--
-- Demande du propriétaire : dès qu'une commande est livrée ET payée, le client reçoit le lien de SA facture
-- (facture.html?t=<jeton de suivi>, mention « acquittée » si payée). Le SMS d'avis du lendemain (sms-avis → send-cmd-sms,
-- type « avis ») devient « facture + demande d'avis » (deux liens, deux SMS au plus) ; les relances d'avis ne changent pas.
-- Toute la logique est dans les fonctions (supabase/functions/_shared/facture-auto.ts, sms-avis v2.6, send-cmd-sms v3.3) :
-- cette migration ne crée QUE le réglage, sans table, sans fonction, sans déclencheur.
--
-- Réglage parametres.facture_sms_auto :
--   'eteint' (valeur posée ici ; toute valeur inconnue vaut 'eteint') : AUCUN SMS de facture ne part, rien ne change ;
--   'apercu' : le SMS d'avis part SEUL, comme avant ; sms-avis liste chaque jour les commandes qui auraient reçu leur facture
--              (réglage facture_sms_auto_dernier_apercu, numéros de commande et motifs seulement, écrit par la fonction) ;
--   'actif'  : la facture est ajoutée au SMS d'avis des commandes admissibles.
-- Le réglage n'est lisible que par l'administrateur et le serveur (politique sess_parametres_lecture de la 019 inchangée).
--
-- MISE EN SERVICE (après déploiement de send-cmd-sms PUIS de sms-avis) :
--     update public.parametres set valeur = 'apercu' where cle = 'facture_sms_auto';   -- quelques jours d'aperçu
--     select valeur from public.parametres where cle = 'facture_sms_auto_dernier_apercu'; -- relire la liste du jour
--     update public.parametres set valeur = 'actif' where cle = 'facture_sms_auto';     -- sur GO du propriétaire
--
-- RETOUR ARRIÈRE (à exécuter tel quel ; aucune commande ni aucun historique SMS n'est touché) :
--   begin;
--   update public.parametres set valeur = 'eteint' where cle = 'facture_sms_auto';   -- suffit à tout arrêter
--   delete from public.parametres where cle in ('facture_sms_auto', 'facture_sms_auto_dernier_apercu');
--   commit;
-- (Sans le réglage, les fonctions lisent 'eteint' : aucun SMS de facture.)

begin;

insert into public.parametres (cle, valeur) values
  ('facture_sms_auto', 'eteint')   -- INTERRUPTEUR : 'eteint' | 'apercu' | 'actif'
on conflict (cle) do nothing;

do $$
begin
  if not exists (select 1 from public.parametres where cle = 'facture_sms_auto') then
    raise exception 'Auto-contrôle 047 : réglage facture_sms_auto absent. Migration annulée.';
  end if;
end $$;

commit;
