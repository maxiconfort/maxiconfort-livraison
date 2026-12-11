-- 047 (07/12/2026) : FACTURE AUTOMATIQUE PAR SMS APRÈS LIVRAISON — INTERRUPTEUR, ÉTEINT PAR DÉFAUT.
-- (La 046 est réservée au lot GLS.)
--
-- Demande du propriétaire : dès qu'une commande est livrée ET payée, le client reçoit le lien de SA facture
-- (facture.html?t=<jeton de suivi>, mention « acquittée » si payée). Le SMS d'avis du lendemain (sms-avis → send-cmd-sms,
-- type « avis ») devient « facture + demande d'avis » (deux liens, deux SMS au plus) ; les relances d'avis ne changent pas.
-- La logique est dans les fonctions (supabase/functions/_shared/facture-auto.ts, sms-avis v2.6, send-cmd-sms v3.3) ; cette
-- migration crée le réglage (ÉTEINT) et la RÉSERVATION ATOMIQUE des SMS d'avis et de facture (revue Codex #36), sans déclencheur.
--
-- Réglage parametres.facture_sms_auto :
--   'eteint' (valeur posée ici ; toute valeur inconnue vaut 'eteint') : AUCUN SMS de facture ne part ;
--   'apercu' : le SMS d'avis part SEUL ; sms-avis liste chaque jour les commandes qui auraient reçu leur facture
--              (réglage facture_sms_auto_dernier_apercu, numéros de commande et motifs seulement, écrit par la fonction) ;
--   'actif'  : la facture est ajoutée au SMS d'avis des commandes admissibles.
-- Le réglage n'est lisible que par l'administrateur et le serveur (politique sess_parametres_lecture de la 019 inchangée).
--
-- RÉSERVATION COMMUNE DES SMS (revue Codex #36, 3e et 7e retours) : avant l'appel OVH, send-cmd-sms réserve en UNE opération
-- atomique (tout ou rien) les clés de son envoi dans sms_reservation : « avis:<commande> » (un seul SMS d'avis par commande, avis
-- seul OU facture + avis, quel que soit le réglage), « tel:<numéro> » (un seul SMS d'avis par numéro pendant 60 jours : deux
-- commandes du même client, même traitées par deux passages simultanés, n'en reçoivent qu'un) et, si la facture est ajoutée,
-- « facture:<commande> » (le lien de la facture ne part qu'une fois, clé prévue pour tous les parcours qui l'envoient). Une clé déjà
-- prise ou une réservation non vérifiable = AUCUN envoi. Les clés sont GARDÉES si l'envoi réussit ou si son résultat est
-- indéterminé (même quand l'historique SMS et les marques ne s'écrivent pas), et libérées SEULEMENT après un refus certain d'OVH
-- (rien n'est parti : la demande reste due). Règle d'expiration : « tel: » expire après 60 jours (même délai que l'anti-doublon
-- par numéro), « avis: » et « facture: » sont définitives (une seule demande d'avis et un seul envoi de facture par commande).
-- Les relances n'utilisent pas ces clés. Table interne : RLS active SANS politique, aucun droit pour anon / authenticated,
-- fonctions réservées au serveur. Aucune donnée client lisible : numéro de commande et 9 derniers chiffres du numéro (clé).
--
-- ORDRE DE MISE EN PLACE : 1) appliquer CETTE migration (réglage 'eteint') ; 2) déployer send-cmd-sms ; 3) déployer sms-avis ;
-- 4) aperçu ; 5) remettre à niveau jarvis-action (version du dépôt, qui réserve « facture:<commande> » avant d'envoyer une facture
-- à la main), sur GO, PUIS poser l'attestation facture_sms_jarvis_a_jour ; 6) actif sur GO. Revue Codex #36 (9e retour) : sans
-- l'attestation EXACTE, le mode 'actif' n'ajoute AUCUNE facture (SMS d'avis seul) — l'ordre est donc imposé par le code, pas
-- seulement par cette note. Fonctions déployées AVANT la migration : fonction absente AVÉRÉE (« fonction introuvable ») = le
-- SMS d'avis part exactement comme avant, et aucune facture ne peut partir. Migration appliquée : tout SMS d'avis passe par la
-- réservation (toute autre erreur de la base = aucun SMS d'avis, reprise au passage suivant).
--
-- MISE EN SERVICE (après déploiement de send-cmd-sms PUIS de sms-avis) :
--     update public.parametres set valeur = 'apercu' where cle = 'facture_sms_auto';   -- quelques jours d'aperçu
--     select valeur from public.parametres where cle = 'facture_sms_auto_dernier_apercu'; -- relire la liste du jour
--     -- après la remise à niveau de jarvis-action (vérifier la version en ligne), sur GO :
--     insert into public.parametres (cle, valeur) values ('facture_sms_jarvis_a_jour', 'reservation-facture-v1')
--       on conflict (cle) do update set valeur = excluded.valeur;
--     update public.parametres set valeur = 'actif' where cle = 'facture_sms_auto';     -- sur GO du propriétaire
--
-- RETOUR ARRIÈRE (à exécuter tel quel ; aucune commande ni aucun historique SMS n'est touché) :
--   begin;
--   update public.parametres set valeur = 'eteint' where cle = 'facture_sms_auto';   -- suffit à tout arrêter
--   delete from public.parametres where cle in ('facture_sms_auto', 'facture_sms_auto_dernier_apercu', 'facture_sms_jarvis_a_jour');
--   commit;
-- (Sans le réglage, les fonctions lisent 'eteint' : aucun SMS de facture. La table et les fonctions de réservation sont GARDÉES :
--  elles empêchent tout second SMS d'avis pour les commandes déjà servies. Les supprimer seulement après avoir redéployé les
--  fonctions d'avant ET vérifié qu'elles ne servent plus :
--  drop function if exists public.reserver_sms(text[], integer[]); drop function if exists public.liberer_sms(text[]);
--  drop table if exists public.sms_reservation;)

begin;

insert into public.parametres (cle, valeur) values
  ('facture_sms_auto', 'eteint')   -- INTERRUPTEUR : 'eteint' | 'apercu' | 'actif'
on conflict (cle) do nothing;

-- Réservations des SMS : UNE ligne par clé (clé primaire), jamais deux. Clés : « avis:<commande> » (le SMS d'avis de la commande),
-- « facture:<commande> » (le lien de SA facture, tous parcours), « tel:<9 derniers chiffres> » (demande d'avis à ce numéro).
-- expire_at NULL = définitive ; sinon la clé redevient libre à cette date (règle des 60 jours de l'anti-doublon par numéro).
create table if not exists public.sms_reservation (
  cle        text        primary key check (cle ~ '^(avis|facture|tel):[A-Za-z0-9#+-]{1,40}$'),
  expire_at  timestamptz,
  cree_at    timestamptz not null default now()
);
alter table public.sms_reservation enable row level security;
revoke all on table public.sms_reservation from public, anon, authenticated;

-- Réserve TOUTES les clés données, ou AUCUNE (atomique). p_jours[i] NULL = définitive, sinon durée en jours. Une clé expirée est
-- reprise. Retourne {reserve:true} ou {reserve:false, cle:<préfixe de la première clé déjà prise : avis | facture | tel>}.
-- Les clés sont prises dans l'ordre alphabétique (aucun interblocage entre deux appels simultanés).
create or replace function public.reserver_sms(p_cles text[], p_jours integer[])
returns jsonb language plpgsql volatile security definer set search_path = public, pg_catalog as $$
declare r record; v_cle text := null;
begin
  if p_cles is null or coalesce(array_length(p_cles, 1), 0) not between 1 and 5 or p_jours is null
     or coalesce(array_length(p_jours, 1), 0) <> array_length(p_cles, 1) then
    raise exception 'parametres invalides';
  end if;
  for r in select c, j from unnest(p_cles, p_jours) as u(c, j) loop
    if r.c is null or r.c !~ '^(avis|facture|tel):[A-Za-z0-9#+-]{1,40}$' or (r.j is not null and r.j not between 1 and 400) then
      raise exception 'parametres invalides';
    end if;
  end loop;
  begin
    for r in select c, j from unnest(p_cles, p_jours) as u(c, j) order by c loop
      v_cle := r.c;
      insert into public.sms_reservation (cle, expire_at) values (r.c, case when r.j is null then null else now() + make_interval(days => r.j) end)
        on conflict (cle) do update set expire_at = excluded.expire_at, cree_at = now()
        where public.sms_reservation.expire_at is not null and public.sms_reservation.expire_at <= now();
      if not found then raise exception using errcode = 'MX001', message = 'cle deja reservee'; end if;
    end loop;
  exception when sqlstate 'MX001' then
    return jsonb_build_object('reserve', false, 'cle', split_part(v_cle, ':', 1));   -- toutes les insertions de l'appel sont annulées
  end;
  return jsonb_build_object('reserve', true);
end $$;

-- Libère les clés données (après un refus CERTAIN d'OVH seulement). Retourne le nombre de clés supprimées.
create or replace function public.liberer_sms(p_cles text[])
returns integer language plpgsql volatile security definer set search_path = public, pg_catalog as $$
declare n integer;
begin
  delete from public.sms_reservation where cle = any (coalesce(p_cles, array[]::text[]));
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.reserver_sms(text[], integer[]) from public, anon, authenticated;
revoke all on function public.liberer_sms(text[]) from public, anon, authenticated;
grant execute on function public.reserver_sms(text[], integer[]) to service_role;
grant execute on function public.liberer_sms(text[]) to service_role;

do $$
begin
  if not exists (select 1 from public.parametres where cle = 'facture_sms_auto') then
    raise exception 'Auto-contrôle 047 : réglage facture_sms_auto absent. Migration annulée.';
  end if;
  if to_regclass('public.sms_reservation') is null
     or to_regprocedure('public.reserver_sms(text[], integer[])') is null
     or to_regprocedure('public.liberer_sms(text[])') is null then
    raise exception 'Auto-contrôle 047 : réservation des SMS absente. Migration annulée.';
  end if;
end $$;

commit;
