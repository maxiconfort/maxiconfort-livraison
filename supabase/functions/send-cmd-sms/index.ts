// ════════════════════════════════════════════════════════════════════
// Edge Function : send-cmd-sms (v3 — 10/06/2026)
// ════════════════════════════════════════════════════════════════════
// Envoie un SMS automatique au client pour une commande, selon le type :
//   - "veille"     : SMS la veille — confirme livraison demain (NOUVEAU v3)
//   - "depart"     : SMS départ tournée (RANOU) — accepte heureArrivee optionnelle
//   - "route"      : SMS livreur en route vers ce client (RANOU)
//   - "proche"     : SMS livreur à <1km
//   - "expedition" : SMS expédition + n° tracking (GLS)
//
// Dedupe via commandes.sms_envoyes (ne renvoie pas 2 fois le même type).
//
// Body attendu :
//   { cmdId: string,
//     type: "depart"|"route"|"proche"|"expedition",
//     heureArrivee?: string (HH:MM, optionnel pour depart) }
//
// v3.3 (07/12/2026, migration 047, revue Codex #36) : FACTURE + AVIS et garde-fous de TOUS les SMS d'avis.
//   1. Famille avis (avis, avis-relance, avis-relance2), quel que soit l'interrupteur et l'appelant : les exclusions d'avis
//      (evaluerAvis : litige, « PAS D AVIS », SAV lié, non payé, GLS…) sont RELUES sur la commande juste avant l'envoi ; les SAV
//      liés sont lus en un seul appel filtré sur la commande (_shared/lecture-ciblee.ts). Exclusion ou lecture incomplète =
//      AUCUN SMS ({ skipped, reason: 'avis_bloque_relecture', reporte }). Relances : litige ou SAV même clos = aucune relance.
//   2. Facture : { cmdId, type:"avis", avecFacture:true }, appel interne seulement (sms-avis). Ajoutée si l'interrupteur
//      parametres.facture_sms_auto vaut 'actif', si l'attestation facture_sms_jarvis_a_jour est posée (jarvis-action remis à
//      niveau) et si la commande relue est admissible (_shared/facture-auto.ts) ; sinon le SMS d'avis part seul (facture:false +
//      motif). Historique illisible à cette relecture = aucun SMS. Une ligne d'historique en échec CERTAIN ne compte pas.
//   3. Type « avis » : RÉSERVATION atomique (reserver_sms, tout ou rien) AVANT l'appel OVH des clés « avis:<commande> »
//      (définitive), « tel:<numéro> » (60 jours) et, avec la facture, « facture:<commande> » (définitive, partagée avec l'envoi
//      manuel de JARVIS). Commande ou numéro déjà pris = aucun SMS ; facture déjà prise par un autre parcours = SMS d'avis seul ;
//      réservation non vérifiable = aucun SMS. Clés gardées si envoyé ou indéterminé, libérées après un refus CERTAIN d'OVH.
//      Fonction absente AVÉRÉE (047 non appliquée) : l'avis seul part comme avant, jamais de facture.
//   4. Résultat OVH : seul un refus explicite d'OVH est un échec (refus_ovh_certain:true) ; sinon indetermine:true. Après un
//      envoi indéterminé, les marques sont posées (indetermine:true) : jamais de second envoi automatique.
//
// Secrets requis :
//   - Secrets OVH (OVH_APP_KEY/SECRET, OVH_CONSUMER_KEY, OVH_SMS_SERVICE,
//     OVH_SMS_SENDER) — voir _shared/ovh-sms.ts
//   - SUPABASE_SERVICE_ROLE_KEY (auto)
//   - SUPABASE_URL (auto)
// ════════════════════════════════════════════════════════════════════

// deno-lint-ignore-file no-explicit-any
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { envoyerSMSOVH, envoyerSMSOVHDetail } from '../_shared/ovh-sms.ts';
import { appelInterne, appelApp, refus, EN_TETES_AUTORISES } from '../_shared/controle-appelant.ts';
import { texteConfirmation, expeditionAutorisee } from '../_shared/sms-garde.ts';
import { envoyerAvecReservation, phraseIndetermine, insererHistorique, cmdIdHistorique } from '../_shared/sms-prevenir.ts';
import { STATUT_ENVOYE, STATUT_ECHEC, STATUT_INDETERMINE } from '../_shared/ovh-resultat.ts';
import { admissibiliteFacture, CLE_FACTURE_AUTO, CLE_FACTURE_JARVIS, MOTIF_JARVIS, reglagesFacture, libererAvis, marquesAvisFacture, motifHistorique, ORS_STATUTS_QUI_COMPTENT, reserverAvis, texteAvisFacture } from '../_shared/facture-auto.ts';
import { evaluerAvis } from '../_shared/avis-garde.ts';
import { savDeCommande } from '../_shared/lecture-ciblee.ts';

const SB_URL    = Deno.env.get('SUPABASE_URL') || '';
const SB_SR_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const APP_BASE  = 'https://livraison.maxiconfort.fr';
// Lien d'avis Google Business Profile Maxiconfort (fiche creee le 23/06/2026).
// SMS post-livraison "avis" : demande d'avis HONNETE, sans condition ni recompense
// (un cadeau lie a un avis = interdit Google + illegal FR). Pas d'emoji (sinon UCS-2
// = 70 car/segment) ni d'accent (sansAccents applique par le helper OVH).
const LIEN_AVIS = 'https://g.page/r/CbtQ5liS28rbEBM/review';

const sb = createClient(SB_URL, SB_SR_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

// ── Templates SMS (cibler ≤ 160 = 1 segment = 4,5 credits = 0,045 €) ────
// Le sender "Maxiconfort" identifie l'expediteur, donc pas besoin de le
// repeter dans le corps -> on gagne des caracteres.
const TPL = {
  // v7.5.68 : raccourci sous 160 caracteres = 1 seul SMS = 1 credit OVH (avant : ~2
  // segments = 2 credits par SMS veille). Le lien confirmer.html?t=<uuid> fait deja
  // ~86 car -> le corps doit rester court. Le sender "MAXICONFORT" identifie deja
  // l'expediteur ; le nom du produit et la phrase "appel 1h avant" sont retires
  // (l'info "1h avant" est rappelee par le SMS depart du jour J). dateFr = JJ/MM.
  veille: (p: any) =>
    `Bonjour ${p.prenom}, livraison prevue demain ${p.dateFr}. Serez-vous la ? ${p.lienConfirm}`,
  depart: (p: any) =>
    p.heureArrivee
      ? `Bonjour ${p.prenom}, livreur en route ! Arrivee prevue vers ${p.heureArrivee}. Suivi : ${p.lienSuivi}`
      : `Bonjour ${p.prenom}, votre livreur vient de partir. Suivi : ${p.lienSuivi}`,
  route: (p: any) =>
    `Bonjour ${p.prenom}, votre livreur arrive dans ~15 min. Soyez joignable. Suivi : ${p.lienSuivi}`,
  proche: (p: any) =>
    `Bonjour ${p.prenom}, votre livreur arrive ! Soyez pret. Suivi : ${p.lienSuivi}`,
  // v3.2 (24/06) : n'envoie que le 1er n° de suivi (suffit pour suivre tout l'envoi chez
  // GLS) + le nombre de colis -> SMS court = 1 seul credit OVH meme pour un envoi 10 colis
  // (avant : toute la liste des trackings = SMS de 2-3 segments + lien illisible).
  expedition: (p: any) =>
    `Bonjour ${p.prenom}, commande ${p.id} expediee par GLS${p.nbColis > 1 ? ' (' + p.nbColis + ' colis)' : ''}. Suivi colis ${p.tracking} : https://gls-group.eu/FR/fr/suivi-colis.html?match=${p.tracking}`,
  // v7.5.73 : SMS de confirmation envoye a la PRISE de commande (rassurer / fideliser
  // le client pour qu'il n'aille pas voir ailleurs). Avec date -> annonce la date de
  // livraison ; sans date -> message generique. <=160 car = 1 credit OVH.
  // 19/10/2026 : le texte annoncait « expediee / en cours d'acheminement » des la PRISE de
  // commande, avant toute remise au livreur ou a GLS (fausse expedition). On confirme
  // l'enregistrement et la date prevue, rien de plus ; l'expedition reelle a ses propres SMS
  // (depart pour le livreur, expedition pour GLS).
  // Aucune date dans ce SMS : a la creation, date_livraison n'est qu'une date saisie, pas une
  // date confirmee par le client (elle peut changer le jour meme). La date confirmee part avec
  // le SMS veille (lien « Serez-vous la ? »).
  confirmation: (p: any) => texteConfirmation(p.prenom, p.transporteur),
  // 23/06/2026 : SMS post-livraison -> demande d'avis Google honnete, SANS
  // condition ni recompense. ~149 car = 1 segment = 1 credit OVH.
  // 02/09/2026 (v2) : reecrit apres constat d'un taux de retour de ~4% sur 204
  // envois. Change : (1) suppression du "en 1 clic" MENSONGER (le lien ouvre
  // Google Maps, il faut etre connecte puis noter/publier = ~5 etapes) ;
  // (2) QUESTION ouverte au lieu d'une affirmation -> cree l'engagement ;
  // (3) plus court et plus direct.
  avis: (p: any) =>
    `Bonjour ${p.prenom}, votre livraison Maxiconfort s'est bien passee ? Votre avis nous aide beaucoup : ${p.lienAvis}`,
  // 02/09/2026 : relance unique J+7 pour les clients qui n'ont pas laisse d'avis.
  // Ton different (rappel bref et non insistant), une seule fois, jamais plus.
  'avis-relance': (p: any) =>
    `Bonjour ${p.prenom}, si vous avez 30 secondes, votre avis sur Maxiconfort compte beaucoup pour nous : ${p.lienAvis}`,
  // 16/09/2026 : 2e relance (demande Borhen "plus de relances"), ton encore plus
  // court, derniere sollicitation. Jamais de 3e.
  'avis-relance2': (p: any) =>
    `Bonjour ${p.prenom}, dernier petit rappel de l'equipe Maxiconfort : un avis, meme court, nous aide vraiment. Merci ! ${p.lienAvis}`,
};

function prenomDe(client: string): string {
  return (client || '').replace(/^(M\.|Mme|Mr\.?)\s*/i, '').split(' ')[0] || 'Bonjour';
}

async function logHistorique(c: any, type: string, contenu: string, statut: string) {
  try {
    await sb.from('sms_historique').insert({
      id: 'sms_' + Date.now() + '_' + Math.random().toString(36).slice(2,8),
      client: c.client || '',
      tel: c.tel || '',
      type_sms: type,
      msg: contenu,
      statut: statut,
      date_sms: new Date().toISOString().split('T')[0],
      heure: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
    });
  } catch (_e) { /* silent */ }
}

/** Journal STRICT du parcours « veille » (revue native Codex #20) : propage l'erreur de l'insertion (champ `error` de Supabase ou exception) au lieu de l'absorber, pour que
 *  envoyerAvecReservation positionne `journal_echoue` en production. Les autres types gardent `logHistorique` (silencieux) inchangé. */
async function logHistoriqueStrict(c: any, type: string, contenu: string, statut: string) {
  // revue Codex #20 : la COMMANDE est inscrite (cmd_id, migration 038) avec repli sans la colonne ; l'erreur finale est propagée (journal_echoue)
  const { erreur: error, sansCommande } = await insererHistorique(sb, {
    id: 'sms_' + Date.now() + '_' + Math.random().toString(36).slice(2,8),
    client: c.client || '',
    tel: c.tel || '',
    type_sms: type,
    msg: contenu,
    statut: statut,
    date_sms: new Date().toISOString().split('T')[0],
    heure: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
  }, cmdIdHistorique(c.id));
  if (sansCommande) console.warn('send-cmd-sms: historique écrit SANS la commande (colonne cmd_id absente : appliquer la migration 038)');
  if (error) throw new Error(error.message);
}

/** v3.3 : décision sur la commande RELUE juste avant l'envoi.
 *  { bloque } = AUCUN SMS (exclusion d'avis, SAV ou historique illisibles : reprise au passage suivant) ;
 *  { motif }  = la facture n'est pas ajoutée, le SMS d'avis part seul (interrupteur non actif, commande non admissible…) ;
 *  { texte }  = SMS « facture + avis » à envoyer (après réservation). */
async function decisionFacture(cmd: any): Promise<{ texte: string } | { motif: string } | { bloque: string }> {
  // (les exclusions d'avis ont déjà été relues pour TOUT SMS d'avis par exclusionAvisRelue, avant cette décision)
  const { data: p, error: eP } = await sb.from('parametres').select('cle,valeur').in('cle', [CLE_FACTURE_AUTO, CLE_FACTURE_JARVIS]);
  if (eP) return { motif: 'interrupteur illisible' };
  const reg = reglagesFacture(p as any[]);
  if (reg.mode !== 'actif') return { motif: 'interrupteur non actif (' + reg.mode + ')' };
  // revue Codex #36 (9e retour) : aucune facture tant que la remise à niveau de jarvis-action n'est pas attestée
  if (!reg.jarvis) return { motif: MOTIF_JARVIS };
  const a = admissibiliteFacture(cmd);
  if (!a.ok) return { motif: a.motif };
  // revue Codex #36 : historique illisible à la seconde vérification = AUCUN envoi (pas d'avis seul) ; échecs certains ignorés
  const { data: h, error: eH } = await sb.from('sms_historique').select('msg,statut').ilike('msg', '%' + a.lien + '%').or(ORS_STATUTS_QUI_COMPTENT).limit(1);
  if (eH) return { bloque: 'historique SMS illisible à la relecture' };
  const dejaH = motifHistorique((h || []) as any[], a.lien);
  if (dejaH) return { motif: dejaH };
  const t = texteAvisFacture(cmd.client, a.lien, LIEN_AVIS);
  return 'erreur' in t ? { motif: t.erreur } : { texte: t.texte };
}

/** Types de la famille « demande d'avis » : la relecture des exclusions s'applique à chacun d'eux, avant tout envoi. */
const TYPES_AVIS = ['avis', 'avis-relance', 'avis-relance2'];

/** Revue Codex #36 (4e retour) : relecture des exclusions d'AVIS sur la commande RELUE juste avant TOUT SMS de la famille avis
 *  (avis seul ou facture + avis, relances comprises), quel que soit l'interrupteur et le canal appelant. Renvoie le motif de
 *  blocage, ou null. Les SAV liés sont lus en UN SEUL appel filtré sur la commande (_shared/lecture-ciblee.ts : liste tronquée ou illisible = blocage).
 *  Relances : un litige ou un SAV, même clos, interdit toute relance (même règle que sms-avis-relance). */
async function exclusionAvisRelue(cmd: any, type: string): Promise<string | null> {
  const r = await savDeCommande(sb, String(cmd.id || ''));
  if ('erreur' in r) return 'SAV illisibles ou incomplets à la relecture (' + r.erreur + ')';
  const ev = evaluerAvis(cmd, r.idx);
  if (ev.bloque) return 'exclusion d’avis à la relecture : ' + ev.bloque;
  if (type !== 'avis' && ev.historique) return 'litige ou SAV (même clos) à la relecture : jamais de relance';
  return null;
}

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req: Request) => {
  // 27/09/2026 : controle d'appelant (crons/fonctions = x-cron-secret ou cle secrete ; app = x-app-secret + session PIN valide)
  if (req.method !== 'OPTIONS' && !appelInterne(req) && !(await appelApp(req, ['admin', 'collab', 'livreur']))) return refus();
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  let body: any;
  try { body = await req.json(); } catch { body = {}; }

  const { cmdId, type, heureArrivee } = body;
  if (!cmdId || !type) {
    return new Response(JSON.stringify({ error: 'cmdId et type requis' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } });
  }
  if (!['veille', 'depart', 'route', 'proche', 'expedition', 'confirmation', 'avis', 'avis-relance', 'avis-relance2'].includes(type)) {
    return new Response(JSON.stringify({ error: 'type doit être : veille, depart, route, proche, expedition, confirmation, avis, avis-relance, avis-relance2' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  // Lire la commande
  const { data: cmd, error: errCmd } = await sb
    .from('commandes')
    .select('*')
    .eq('id', cmdId)
    .maybeSingle();
  if (errCmd || !cmd) {
    return new Response(JSON.stringify({ error: 'commande introuvable', cmdId }),
      { status: 404, headers: { 'Content-Type': 'application/json' } });
  }

  // Vérifier non déjà envoyé (dedupe par type)
  const dejaEnvoyes: any[] = Array.isArray(cmd.sms_envoyes) ? cmd.sms_envoyes : [];
  if (dejaEnvoyes.some((e: any) => e.type === type)) {
    return new Response(JSON.stringify({ skipped: true, reason: 'deja envoye', type }),
      { headers: { 'Content-Type': 'application/json' } });
  }

  // 19/10/2026 : « expediee par GLS » seulement après preuve de prise en charge (envoyée par gls-sync).
  // Les appels à la création de l'étiquette ou à la saisie d'un numéro de suivi sont ignorés ici.
  if (type === 'expedition') {
    const g = expeditionAutorisee(body, cmd);
    if (!g.ok) {
      return new Response(JSON.stringify({ skipped: true, reason: g.raison, type }),
        { headers: { 'Content-Type': 'application/json' } });
    }
  }

  // Vérifier tel client présent
  if (!cmd.tel || cmd.tel.length < 8) {
    return new Response(JSON.stringify({ error: 'tel client invalide ou absent' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  // Construire le contenu
  const prenom = prenomDe(cmd.client);
  const lienSuivi = cmd.tracking_token
    ? `${APP_BASE}/track.html?t=${cmd.tracking_token}`
    : APP_BASE;
  // v3.1 : lien de confirmation de presence (SMS veille) -> confirmer.html
  const lienConfirm = cmd.tracking_token
    ? `${APP_BASE}/confirmer.html?t=${cmd.tracking_token}`
    : APP_BASE;
  // v3.2 : pour le SMS expedition, ne garder que le 1er n° de suivi (suffit chez GLS) +
  // compter les colis. Avant : toute la liste -> SMS long (2-3 credits) et lien illisible.
  const trackingList = String(cmd.tracking_transporteur || '')
    .split(',').map((s: string) => s.trim()).filter(Boolean);
  const tracking = trackingList[0] || '';
  const nbColis = trackingList.length;
  // v3 : params veille (date livraison FR + creneau)
  const dateLiv = cmd.date_livraison ? new Date(cmd.date_livraison + 'T12:00:00') : null;
  // v7.5.68 : date courte JJ/MM (avant "lundi 18 juin" ~13 car) pour tenir le SMS
  // veille sous 160 car. Le mot "demain" du template donne deja le contexte.
  const dateFr = dateLiv
    ? String(dateLiv.getDate()).padStart(2, '0') + '/' + String(dateLiv.getMonth() + 1).padStart(2, '0')
    : '';
  const produit = (cmd.produit || 'votre commande').substring(0, 60);
  const creneauDeb = body.creneauDeb || '08:00';
  const creneauFin = body.creneauFin || '17:00';
  const contenu = TPL[type as keyof typeof TPL]({
    prenom, lienSuivi, lienConfirm, tracking, nbColis, id: cmd.id, heureArrivee,
    dateFr, produit, creneauDeb, creneauFin, lienAvis: LIEN_AVIS,
    transporteur: cmd.transporteur || 'RANOU',
  });

  // 22/11/2026 : « un client n'est prévenu qu'UNE fois par jour », tous canaux. Le SMS « veille » passe par envoyerAvecReservation (parcours testé de bout en bout) :
  // réservation atomique AVANT l'envoi, libération (sur le jour réservé, avant la journalisation) si OVH refuse. Base injoignable : le SMS veille part comme avant (fail-open).
  let ok = false; let journalEchoue = false;
  // v3.3 : « facture + avis » — demandé par sms-avis (appel interne seulement), décidé ici sur la commande relue
  // revue Codex #36 (4e retour) : exclusions d'avis relues avant TOUT SMS de la famille avis (aucun SMS, commande reprise plus tard)
  if (TYPES_AVIS.includes(type)) {
    const exclu = await exclusionAvisRelue(cmd, type);
    if (exclu) return json({ skipped: true, reason: 'avis_bloque_relecture', motif: exclu, facture: false, reporte: true, type });
  }
  const factureDemandee = type === 'avis' && body.avecFacture === true && appelInterne(req);
  const dec = factureDemandee ? await decisionFacture(cmd) : null;
  if (dec && 'bloque' in dec) {
    // revue Codex #36 : aucun SMS (ni facture, ni avis) ; rien n'est marqué, la commande est reprise au passage suivant
    return json({ skipped: true, reason: 'facture_avis_bloque', motif: dec.bloque, facture: false, reporte: true, type });
  }
  if (type === 'avis') {
    // revue Codex #36 (3e retour) : RÉSERVATION COMMUNE ET ATOMIQUE à TOUS les SMS d'avis de la commande (avis seul OU facture + avis),
    // AVANT l'appel OVH : un avis seul et un « facture + avis » ne peuvent plus se croiser. Gardée si envoyé ou indéterminé,
    // libérée seulement après un refus CERTAIN d'OVH (reprise légitime au passage suivant ; les relances ne sont pas concernées).
    let avecFacture = !!(dec && 'texte' in dec);
    let texteAvis = dec && 'texte' in dec ? dec.texte : contenu;
    let resa = await reserverAvis(sb, String(cmd.id), avecFacture, cmd.tel);
    // relecture d'ensemble (9e retour) : facture déjà prise par un AUTRE parcours (envoi manuel JARVIS) → la demande d'avis reste due :
    // nouvelle réservation SANS la facture, le SMS d'avis part seul (avant : aucun SMS, la demande d'avis était perdue)
    let factureRetiree: string | null = null;
    if (resa.etat === 'deja' && resa.cle === 'facture' && avecFacture) {
      avecFacture = false; texteAvis = contenu; factureRetiree = 'facture déjà envoyée ou en cours par un autre parcours (réservation)';
      resa = await reserverAvis(sb, String(cmd.id), false, cmd.tel);
    }
    // revue Codex #36 (7e retour) : clé déjà prise = commande (avis), numéro (60 j, autre commande du même client) ou facture
    if (resa.etat === 'deja') return json({ skipped: true, reason: resa.cle === 'tel' ? 'numero_deja_reserve' : resa.cle === 'facture' ? 'facture_deja_reserve' : 'avis_deja_reserve', motif: 'SMS d’avis déjà envoyé, en cours ou au résultat indéterminé pour ' + (resa.cle === 'tel' ? 'ce numéro (60 jours)' : resa.cle === 'facture' ? 'cette facture' : 'cette commande') + ' (réservation)', facture: false, type });
    // migration 047 NON appliquée (fonction absente AVÉRÉE) : l'avis seul part EXACTEMENT comme avant (parcours historique plus bas) ;
    // la facture, elle, ne part jamais sans réservation
    const commeAvant = resa.etat === 'absente' && !avecFacture;
    if (resa.etat !== 'reserve' && !commeAvant) {
      const raison = resa.etat === 'absente' ? 'migration 047 non appliquée' : resa.raison;
      console.warn('send-cmd-sms: réservation d’avis NON vérifiable (cmd ' + cmd.id + ') : ' + raison + ' — rien n’est envoyé');
      return json({ skipped: true, reason: 'reservation_avis_impossible', motif: 'réservation non vérifiable (' + raison + ')', facture: false, reporte: true, type });
    }
    if (!commeAvant) {
      const r = await envoyerSMSOVHDetail(cmd.tel, texteAvis);
      const issue = r.ok ? STATUT_ENVOYE : (r.certain ? STATUT_ECHEC : STATUT_INDETERMINE);
      // refus CERTAIN : rien n'est parti, la réservation est libérée AVANT la journalisation (échec de libération signalé)
      const liberationEchouee = !r.ok && r.certain && resa.etat === 'reserve' ? !(await libererAvis(sb, resa.cles)) : false;
      if (liberationEchouee) console.warn('send-cmd-sms: réservation d’avis NON libérée après un refus certain (cmd ' + cmd.id + ') : l’avis ne repartira pas automatiquement');
      try { await logHistoriqueStrict(cmd, type, texteAvis, issue); } catch (_e) { journalEchoue = true; console.warn('send-cmd-sms: historique de l’avis NON écrit (cmd ' + cmd.id + ')'); }
      if (r.ok || !r.certain) {
        // envoyé, ou peut-être parti : marques posées (la réservation, elle, est déjà persistée en base)
        const at = new Date().toISOString();
        const marques = avecFacture ? marquesAvisFacture(at, !r.ok) : [{ type, at, ...(r.ok ? {} : { indetermine: true }) }];
        const { error: eM } = await sb.from('commandes').update({ sms_envoyes: [...dejaEnvoyes, ...marques] }).eq('id', cmdId);
        if (eM) console.warn('send-cmd-sms: marques de l’avis NON posées (cmd ' + cmd.id + ') : ' + eM.message + ' (réservation gardée : aucun renvoi)');
      }
      const drapeaux = { ...(journalEchoue ? { journal_echoue: true } : {}), ...(liberationEchouee ? { liberation_echouee: true } : {}) };
      const facture = avecFacture ? { facture: true } : factureRetiree ? { facture: false, factureMotif: factureRetiree } : (dec && 'motif' in dec ? { facture: false, factureMotif: dec.motif } : {});
      if (!r.ok) {
        return json({ error: r.certain ? 'envoi OVH échoué' : 'envoi OVH INDÉTERMINÉ : le SMS d’avis est peut-être parti, vérifier l’historique SMS', ...(r.certain ? { refus_ovh_certain: true } : { indetermine: true }), ...facture, ...drapeaux, ...(avecFacture ? {} : { contenu }) }, 502);
      }
      return json({ sent: true, type, cmdId, to: cmd.tel, ...(avecFacture ? {} : { contenu }), ...facture, ...drapeaux });
    }
  }
  if (type === 'veille') {
    const issue = await envoyerAvecReservation({
      sb, cmdId: String(cmd.id), canal: 'veille',
      envoyer: async () => { const r = await envoyerSMSOVHDetail(cmd.tel, contenu); return { ok: r.ok, certain: r.certain }; },   // revue Codex #20 : refus explicite d'OVH = certain ; exception / 5xx = INDÉTERMINÉ (réservation gardée)
      journaliser: async (i) => { await logHistoriqueStrict(cmd, type, contenu, i === 'envoye' ? STATUT_ENVOYE : i === 'echec_indetermine' ? STATUT_INDETERMINE : STATUT_ECHEC); },   // revue Codex #20 : l'indéterminé n'est pas un « échec »
    });
    if (issue.issue === 'deja') {
      return new Response(JSON.stringify({ skipped: true, reason: 'deja_prevenu_aujourdhui', type, detail: issue.raison }),
        { headers: { 'Content-Type': 'application/json' } });
    }
    ok = issue.issue === 'envoye'; journalEchoue = issue.journal_echoue === true;
    if (issue.journal_echoue) console.warn('send-cmd-sms: journalisation de l’envoi IMPOSSIBLE (cmd ' + cmd.id + ', issue ' + issue.issue + ') : aucune trace dans sms_historique, contrôler à la main');   // revue Codex #20 : signalé, trace dans les journaux de la fonction
    if (issue.issue === 'echec_indetermine') {
      return new Response(JSON.stringify({ error: 'envoi OVH INDÉTERMINÉ : le SMS est peut-être parti, vérifier l’historique SMS' + (issue.journal_echoue ? ' (ATTENTION : l’historique n’a pas pu être écrit, il ne contient donc aucune trace de cet envoi)' : '') + ' ; ' + phraseIndetermine(issue.jour), indetermine: true, ...(issue.journal_echoue ? { journal_echoue: true } : {}), contenu }),
        { status: 502, headers: { 'Content-Type': 'application/json' } });
    }
    if (issue.issue === 'echec_certain' && issue.liberation_echouee) console.warn('send-cmd-sms: réservation NON libérée après un échec certain (cmd ' + cmd.id + ') : client bloqué jusqu’à minuit');
  } else {
    // Envoi OVH (transactionnel — pas de clause STOP)
    if (TYPES_AVIS.includes(type)) {
      // revue Codex #36 (5e retour) : famille avis (relances, avis seul sans la migration 047) : un résultat INDÉTERMINÉ est dit comme
      // tel (historique « indéterminé », réponse indetermine:true) et n'est jamais présenté comme un échec (anti-doublon par numéro)
      const r = await envoyerSMSOVHDetail(cmd.tel, contenu);
      ok = r.ok;
      await logHistorique(cmd, type, contenu, r.ok ? STATUT_ENVOYE : (r.certain ? STATUT_ECHEC : STATUT_INDETERMINE));
      if (!r.ok && !r.certain) {
        return json({ error: 'envoi OVH INDÉTERMINÉ : le SMS est peut-être parti, vérifier l’historique SMS', indetermine: true, contenu }, 502);
      }
      // revue Codex #36 (6e retour) : seul ce refus EXPLICITE d'OVH est un échec certain pour les appelants (statutApresAppel)
      if (!r.ok) return json({ error: 'envoi OVH échoué', refus_ovh_certain: true, contenu }, 502);
    } else {
      ok = await envoyerSMSOVH(cmd.tel, contenu);
      await logHistorique(cmd, type, contenu, ok ? 'envoyé' : 'échec');
    }
  }

  if (!ok) {
    return new Response(JSON.stringify({ error: 'envoi OVH échoué', contenu, ...(journalEchoue ? { journal_echoue: true } : {}) }),
      { status: 502, headers: { 'Content-Type': 'application/json' } });
  }

  // Marquer comme envoyé
  const nouveauHistorique = [
    ...dejaEnvoyes,
    { type, at: new Date().toISOString() },
  ];
  await sb.from('commandes')
    .update({ sms_envoyes: nouveauHistorique })
    .eq('id', cmdId);

  return new Response(JSON.stringify({
    sent: true, type, cmdId, to: cmd.tel, contenu, ...(journalEchoue ? { journal_echoue: true } : {}),
    ...(dec && 'motif' in dec ? { facture: false, factureMotif: dec.motif } : {}),
  }), { headers: { 'Content-Type': 'application/json' } });
});
