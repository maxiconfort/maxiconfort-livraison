-- 047 (07/12/2026) : FACTURE AUTOMATIQUE PAR SMS APRÈS LIVRAISON — INTERRUPTEUR, ÉTEINT PAR DÉFAUT.
-- (La 046 est réservée au lot GLS.)
--
-- Demande du propriétaire : dès qu'une commande est livrée ET payée, le client reçoit le lien de SA facture
-- (facture.html?t=<jeton de suivi>, mention « acquittée » si payée). Le SMS d'avis du lendemain (sms-avis → send-cmd-sms,
-- type « avis ») devient « facture + demande d'avis » (deux liens, deux SMS au plus) ; les relances d'avis ne changent pas.
-- La logique est dans les fonctions (supabase/functions/_shared/facture-auto.ts, sms-avis v2.6, send-cmd-sms v3.3) ; cette
-- migration crée le réglage (ÉTEINT) et la RÉSERVATION ATOMIQUE de l'envoi (revue Codex #36), sans déclencheur.
--
-- Réglage parametres.facture_sms_auto :
--   'eteint' (valeur posée ici ; toute valeur inconnue vaut 'eteint') : AUCUN SMS de facture ne part, rien ne change ;
--   'apercu' : le SMS d'avis part SEUL, comme avant ; sms-avis liste chaque jour les commandes qui auraient reçu leur facture
--              (réglage facture_sms_auto_dernier_apercu, numéros de commande et motifs seulement, écrit par la fonction) ;
--   'actif'  : la facture est ajoutée au SMS d'avis des commandes admissibles.
-- Le réglage n'est lisible que par l'administrateur et le serveur (politique sess_parametres_lecture de la 019 inchangée).
--
-- RÉSERVATION (revue Codex #36) : avant l'appel OVH, send-cmd-sms réserve la facture de la commande par une INSERTION UNIQUE
-- (clé primaire cmd_id) dans sms_facture_envoi : deux passages simultanés ne peuvent pas l'obtenir tous les deux ; une réservation
-- refusée ou non vérifiable (base injoignable, fonction absente) = AUCUN envoi. Elle est GARDÉE si l'envoi réussit ou si son
-- résultat est indéterminé (même quand l'historique SMS et les marques de la commande ne s'écrivent pas : aucun renvoi possible),
-- et libérée SEULEMENT après un refus certain d'OVH (rien n'est parti). Table interne : RLS active SANS politique, aucun droit
-- pour anon / authenticated, fonctions réservées au serveur (service_role). Aucune donnée client : numéro de commande et date.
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
--   drop function if exists public.reserver_facture_sms(text);
--   drop function if exists public.liberer_facture_sms(text);
--   commit;
-- (Sans le réglage, les fonctions lisent 'eteint' : aucun SMS de facture ; sans la fonction de réservation, aucune facture ne
--  part même si le réglage était rallumé. La table sms_facture_envoi ET la lecture facture_sms_reservee sont GARDÉES : elles
--  prouvent quelles factures sont déjà parties et continuent d'empêcher un second SMS d'avis pour ces commandes. Les supprimer
--  seulement après avoir vérifié qu'elles ne servent plus :
--  drop function if exists public.facture_sms_reservee(text); drop table if exists public.sms_facture_envoi;)
--
-- ORDRE DE MISE EN PLACE (revue Codex #36, 2e retour) : 1) appliquer CETTE migration (interrupteur 'eteint') ; 2) déployer
-- send-cmd-sms ; 3) déployer sms-avis ; 4) aperçu puis actif sur GO. Déployer les fonctions AVANT la migration reste sans
-- risque : fonction de lecture absente (erreur « fonction introuvable » avérée) = SMS d'avis comme avant ; aucune facture ne part
-- tant que reserver_facture_sms n'existe pas. Toute autre erreur de lecture de la réservation = aucun SMS d'avis (reprise plus tard).

begin;

insert into public.parametres (cle, valeur) values
  ('facture_sms_auto', 'eteint')   -- INTERRUPTEUR : 'eteint' | 'apercu' | 'actif'
on conflict (cle) do nothing;

-- Réservation de l'envoi de la facture : UNE ligne par commande, jamais deux (clé primaire).
create table if not exists public.sms_facture_envoi (
  cmd_id   text        primary key check (length(cmd_id) between 1 and 40),
  cree_at  timestamptz not null default now()
);
alter table public.sms_facture_envoi enable row level security;
revoke all on table public.sms_facture_envoi from public, anon, authenticated;

-- Réserve la facture de la commande. Retourne {reserve:true} (cet appel l'a) ou {reserve:false} (déjà réservée).
create or replace function public.reserver_facture_sms(p_cmd text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_catalog as $$
begin
  if p_cmd is null or length(p_cmd) = 0 or length(p_cmd) > 40 then
    raise exception 'parametres invalides';
  end if;
  insert into public.sms_facture_envoi (cmd_id) values (p_cmd) on conflict (cmd_id) do nothing;
  if found then return jsonb_build_object('reserve', true); end if;
  return jsonb_build_object('reserve', false);
end $$;

-- Lecture seule : une réservation existe-t-elle pour cette commande ? Consultée avant TOUT SMS d'avis (avis seul compris).
create or replace function public.facture_sms_reservee(p_cmd text)
returns boolean language sql stable security definer set search_path = public, pg_catalog as $$
  select exists (select 1 from public.sms_facture_envoi where cmd_id = p_cmd);
$$;

-- Libère la réservation (après un refus CERTAIN d'OVH seulement). TRUE si une ligne a bien été supprimée.
create or replace function public.liberer_facture_sms(p_cmd text)
returns boolean language plpgsql volatile security definer set search_path = public, pg_catalog as $$
declare n integer;
begin
  delete from public.sms_facture_envoi where cmd_id = p_cmd;
  get diagnostics n = row_count;
  return n > 0;
end $$;

revoke all on function public.reserver_facture_sms(text) from public, anon, authenticated;
revoke all on function public.liberer_facture_sms(text) from public, anon, authenticated;
revoke all on function public.facture_sms_reservee(text) from public, anon, authenticated;
grant execute on function public.reserver_facture_sms(text) to service_role;
grant execute on function public.liberer_facture_sms(text) to service_role;
grant execute on function public.facture_sms_reservee(text) to service_role;

do $$
begin
  if not exists (select 1 from public.parametres where cle = 'facture_sms_auto') then
    raise exception 'Auto-contrôle 047 : réglage facture_sms_auto absent. Migration annulée.';
  end if;
  if to_regclass('public.sms_facture_envoi') is null
     or to_regprocedure('public.reserver_facture_sms(text)') is null
     or to_regprocedure('public.liberer_facture_sms(text)') is null
     or to_regprocedure('public.facture_sms_reservee(text)') is null then
    raise exception 'Auto-contrôle 047 : réservation de la facture absente. Migration annulée.';
  end if;
end $$;

commit;
