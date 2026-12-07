-- 047 (07/12/2026) : FACTURE AUTOMATIQUE PAR SMS APRÈS LIVRAISON — INTERRUPTEUR, ÉTEINT PAR DÉFAUT.
-- (La 046 est réservée au lot GLS.)
--
-- Demande du propriétaire : dès qu'une commande est livrée ET payée, le client reçoit le lien de SA facture
-- (facture.html?t=<jeton de suivi>, mention « acquittée » si payée). Le SMS d'avis du lendemain (sms-avis → send-cmd-sms,
-- type « avis ») devient « facture + demande d'avis » (deux liens, deux SMS au plus) ; les relances d'avis ne changent pas.
-- La logique est dans les fonctions (supabase/functions/_shared/facture-auto.ts, sms-avis v2.6, send-cmd-sms v3.3) ; cette
-- migration crée le réglage (ÉTEINT) et la RÉSERVATION ATOMIQUE des SMS d'avis (revue Codex #36), sans déclencheur.
--
-- Réglage parametres.facture_sms_auto :
--   'eteint' (valeur posée ici ; toute valeur inconnue vaut 'eteint') : AUCUN SMS de facture ne part ;
--   'apercu' : le SMS d'avis part SEUL ; sms-avis liste chaque jour les commandes qui auraient reçu leur facture
--              (réglage facture_sms_auto_dernier_apercu, numéros de commande et motifs seulement, écrit par la fonction) ;
--   'actif'  : la facture est ajoutée au SMS d'avis des commandes admissibles.
-- Le réglage n'est lisible que par l'administrateur et le serveur (politique sess_parametres_lecture de la 019 inchangée).
--
-- RÉSERVATION COMMUNE À TOUS LES SMS D'AVIS (revue Codex #36, 3e retour) : avant l'appel OVH, send-cmd-sms réserve le SMS d'avis
-- de la commande — avis seul OU « facture + avis », quel que soit le réglage — par une INSERTION UNIQUE (clé primaire cmd_id)
-- dans sms_avis_envoi : deux envois simultanés (avis seul contre facture + avis compris) ne peuvent pas l'obtenir tous les deux ;
-- une réservation déjà prise ou non vérifiable = AUCUN envoi. Elle est GARDÉE si l'envoi réussit ou si son résultat est
-- indéterminé (même quand l'historique SMS et les marques de la commande ne s'écrivent pas : aucun renvoi possible), et libérée
-- SEULEMENT après un refus certain d'OVH (rien n'est parti : la demande d'avis reste due, reprise au passage suivant). Les relances
-- (avis-relance, avis-relance2) n'utilisent pas cette réservation. Table interne : RLS active SANS politique, aucun droit pour
-- anon / authenticated, fonctions réservées au serveur (service_role). Aucune donnée client : numéro de commande, date, facture oui/non.
--
-- ORDRE DE MISE EN PLACE : 1) appliquer CETTE migration (réglage 'eteint') ; 2) déployer send-cmd-sms ; 3) déployer sms-avis ;
-- 4) aperçu puis actif sur GO. Fonctions déployées AVANT la migration : fonction absente AVÉRÉE (« fonction introuvable ») = le
-- SMS d'avis part exactement comme avant, et aucune facture ne peut partir. Migration appliquée : tout SMS d'avis passe par la
-- réservation (toute autre erreur de la base = aucun SMS d'avis, reprise au passage suivant).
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
-- (Sans le réglage, les fonctions lisent 'eteint' : aucun SMS de facture. La table et les fonctions de réservation sont GARDÉES :
--  elles empêchent tout second SMS d'avis pour les commandes déjà servies. Les supprimer seulement après avoir redéployé les
--  fonctions d'avant ET vérifié qu'elles ne servent plus :
--  drop function if exists public.reserver_avis_sms(text, boolean); drop function if exists public.liberer_avis_sms(text);
--  drop table if exists public.sms_avis_envoi;)

begin;

insert into public.parametres (cle, valeur) values
  ('facture_sms_auto', 'eteint')   -- INTERRUPTEUR : 'eteint' | 'apercu' | 'actif'
on conflict (cle) do nothing;

-- Réservation du SMS d'avis : UNE ligne par commande, jamais deux (clé primaire).
create table if not exists public.sms_avis_envoi (
  cmd_id   text        primary key check (length(cmd_id) between 1 and 40),
  facture  boolean     not null default false,   -- SMS « facture + avis » (vrai) ou avis seul (faux)
  cree_at  timestamptz not null default now()
);
alter table public.sms_avis_envoi enable row level security;
revoke all on table public.sms_avis_envoi from public, anon, authenticated;

-- Réserve le SMS d'avis de la commande. Retourne {reserve:true} (cet appel l'a) ou {reserve:false} (déjà réservé).
create or replace function public.reserver_avis_sms(p_cmd text, p_facture boolean)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_catalog as $$
begin
  if p_cmd is null or length(p_cmd) = 0 or length(p_cmd) > 40 or p_facture is null then
    raise exception 'parametres invalides';
  end if;
  insert into public.sms_avis_envoi (cmd_id, facture) values (p_cmd, p_facture) on conflict (cmd_id) do nothing;
  if found then return jsonb_build_object('reserve', true); end if;
  return jsonb_build_object('reserve', false);
end $$;

-- Libère la réservation (après un refus CERTAIN d'OVH seulement). TRUE si une ligne a bien été supprimée.
create or replace function public.liberer_avis_sms(p_cmd text)
returns boolean language plpgsql volatile security definer set search_path = public, pg_catalog as $$
declare n integer;
begin
  delete from public.sms_avis_envoi where cmd_id = p_cmd;
  get diagnostics n = row_count;
  return n > 0;
end $$;

revoke all on function public.reserver_avis_sms(text, boolean) from public, anon, authenticated;
revoke all on function public.liberer_avis_sms(text) from public, anon, authenticated;
grant execute on function public.reserver_avis_sms(text, boolean) to service_role;
grant execute on function public.liberer_avis_sms(text) to service_role;

do $$
begin
  if not exists (select 1 from public.parametres where cle = 'facture_sms_auto') then
    raise exception 'Auto-contrôle 047 : réglage facture_sms_auto absent. Migration annulée.';
  end if;
  if to_regclass('public.sms_avis_envoi') is null
     or to_regprocedure('public.reserver_avis_sms(text, boolean)') is null
     or to_regprocedure('public.liberer_avis_sms(text)') is null then
    raise exception 'Auto-contrôle 047 : réservation des SMS d''avis absente. Migration annulée.';
  end if;
end $$;

commit;
