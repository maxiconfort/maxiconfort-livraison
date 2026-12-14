// ════════════════════════════════════════════════════════════════════
// Module partagé : FACTURE AUTOMATIQUE PAR SMS APRÈS LIVRAISON (07/12/2026, migration 047)
// ════════════════════════════════════════════════════════════════════
// Demande du propriétaire : dès qu'une commande est livrée ET payée, le client reçoit le lien de SA facture (facture.html, page
// publique lue par le jeton de suivi, mention « acquittée » si payée). Choix retenu : le SMS d'avis du lendemain (sms-avis →
// send-cmd-sms type « avis ») devient « facture + demande d'avis » (deux liens, compté comme DEUX SMS au plus). Les relances
// d'avis restent inchangées, sans la facture.
//
// INTERRUPTEUR : parametres.facture_sms_auto
//   'eteint' (défaut, et toute valeur inconnue ou illisible) : rien ne change, le SMS d'avis part comme avant ;
//   'apercu' : le SMS d'avis part comme avant (SANS la facture) ; la réponse de sms-avis et le réglage
//              facture_sms_auto_dernier_apercu listent les commandes qui l'auraient reçue et les motifs d'exclusion ;
//   'actif'  : la facture est ajoutée au SMS d'avis des commandes admissibles.
//
// EXCLUSIONS (une seule suffit) : commande non livrée, non payée, annulée, SAV, sans jeton de facture, sans portable 06 / 07
// valide (refus repris tels quels de factureSms, jarvis-action-logique.ts), TikTok Shop et marketplaces qui facturent
// elles-mêmes, facture déjà envoyée par SMS (une seule fois : marque « facture » de sms_envoyes OU lien de CETTE facture déjà
// présent dans l'historique SMS, envoi manuel par JARVIS compris).
//
// RELECTURE AVANT ENVOI (send-cmd-sms, revue Codex #36) : les exclusions d'AVIS (litige ouvert, note « PAS D AVIS », SAV lié
// ouvert…) sont réappliquées sur la commande relue ; une exclusion, un historique SMS ou des SAV illisibles, ou une réservation
// impossible à vérifier BLOQUENT tout le SMS (ni facture, ni avis : la commande est reprise au passage suivant).
// RÉSERVATION COMMUNE ET ATOMIQUE (migration 047, table sms_reservation, reserver_sms tout ou rien) AVANT l'appel OVH : clés
// « avis:<commande> » (définitive), « tel:<numéro> » (60 jours) et « facture:<commande> » (définitive, partagée avec l'envoi manuel
// de JARVIS) ; gardées si l'envoi réussit ou est indéterminé, libérées seulement après un refus CERTAIN d'OVH.
// ORDRE DE MISE EN SERVICE IMPOSÉ PAR LE CODE : 'actif' n'ajoute aucune facture sans l'attestation facture_sms_jarvis_a_jour.
//
// Fonctions pures, sauf reserverAvis / libererAvis / reserverFactureManuelle (un appel RPC chacune, client fourni) : testé par
// supabase/tests/facture-auto.test.mjs et supabase/tests/facture-auto-bout-en-bout.test.mjs.
// ════════════════════════════════════════════════════════════════════
// deno-lint-ignore-file no-explicit-any
import { factureSms, mesureSms } from './jarvis-action-logique.ts';
import { sansAccents } from './ovh-sms.ts';
import { telCle } from './avis-garde.ts';

export const CLE_FACTURE_AUTO = 'facture_sms_auto';
export const CLE_FACTURE_DERNIER_APERCU = 'facture_sms_auto_dernier_apercu';
/** Revue Codex #36 (9e retour) : ATTESTATION que jarvis-action a été redéployé avec la réservation partagée de la facture.
 *  Tant que parametres.facture_sms_jarvis_a_jour ne vaut pas EXACTEMENT ATTESTATION_JARVIS, le mode 'actif' n'ajoute AUCUNE facture
 *  (le SMS d'avis part seul) : l'envoi manuel par JARVIS ne peut donc pas croiser l'envoi automatique. La migration 047 ne pose PAS ce
 *  réglage ; Borhen le pose après la remise à niveau de jarvis-action (voir la migration, MISE EN SERVICE). */
export const CLE_FACTURE_JARVIS = 'facture_sms_jarvis_a_jour';
export const ATTESTATION_JARVIS = 'reservation-facture-v1';
export function jarvisAJour(valeur: unknown): boolean { return String(valeur ?? '').trim() === ATTESTATION_JARVIS; }
/** Lecture des deux réglages (une seule requête). Illisible = éteint. Pur sur les lignes. */
export function reglagesFacture(lignes: { cle?: unknown; valeur?: unknown }[] | null | undefined): { mode: ModeFacture; jarvis: boolean } {
  const v = (k: string) => (lignes || []).find((l) => l && l.cle === k)?.valeur;
  return { mode: modeFacture(v(CLE_FACTURE_AUTO)), jarvis: jarvisAJour(v(CLE_FACTURE_JARVIS)) };
}
export const MOTIF_JARVIS = 'JARVIS pas encore à jour (réglage facture_sms_jarvis_a_jour absent) : facture non ajoutée';
export type ModeFacture = 'eteint' | 'apercu' | 'actif';
/** Nombre maximal de SMS facturés pour « facture + avis » (deux liens). Au-delà, la facture n'est pas ajoutée. */
export const MAX_SMS_AVIS_FACTURE = 2;

/** Lecture de l'interrupteur : seules les valeurs exactes 'actif' et 'apercu' (ou 'aperçu') changent quelque chose. */
export function modeFacture(valeur: unknown): ModeFacture {
  const s = String(valeur ?? '').trim().toLowerCase();
  if (s === 'actif') return 'actif';
  if (s === 'apercu' || s === 'aperçu') return 'apercu';
  return 'eteint';
}

/** Canaux qui facturent EUX-MÊMES le client (origine, mode de paiement ou source de paiement de la commande). Leboncoin, le site,
 *  les ventes directes et les réseaux sociaux (paiement direct) n'en font pas partie : la facture vient de nous. */
export const CANAUX_FACTURANT_EUX_MEMES = [
  'tiktok shop', 'amazon', 'cdiscount', 'fnac darty', 'rakuten', 'rue du commerce', 'ubaldi', 'manomano', 'conforama', 'but',
  'la redoute', 'maison du monde', 'boulanger', 'leroy merlin', 'ebay', 'wish', 'aliexpress', 'autre plateforme',
];
const norme = (v: unknown) => sansAccents(String(v ?? '')).toLowerCase().replace(/[\s_-]+/g, ' ').trim();

/** Nom du canal qui facture lui-même cette commande, ou null. La liste vaut pour les QUATRE champs (origine, paie, mode_paie,
 *  payment_source : revue Codex #36, 2e retour) ; « tiktok » seul en payment_source = TikTok Shop. Casse, accents, tirets et
 *  soulignés ignorés (« FNAC_DARTY » = « Fnac Darty »). */
export function canalFacturant(c: Record<string, unknown>): string | null {
  for (const champ of ['origine', 'paie', 'mode_paie', 'payment_source']) {
    const v = norme(c[champ]);
    if (v && CANAUX_FACTURANT_EUX_MEMES.includes(v)) return String(c[champ]).trim();
  }
  if (norme(c.payment_source) === 'tiktok') return 'TikTok Shop';
  return null;
}

/** Marque « facture » déjà posée dans sms_envoyes (envoyée, ou envoi au résultat indéterminé). */
export function factureMarquee(c: Record<string, unknown>): boolean {
  const l = Array.isArray(c.sms_envoyes) ? c.sms_envoyes : [];
  return l.some((e: any) => e && e.type === 'facture');
}

export type Admissibilite = { ok: true; tel: string; lien: string } | { ok: false; motif: string };

/** La commande peut-elle recevoir SA facture par SMS ? (hors vérification de l'historique SMS, faite par l'appelant avec
 *  motifHistorique). L'ordre des refus est fixe ; le premier trouvé est renvoyé. */
export function admissibiliteFacture(c: Record<string, unknown> | null): Admissibilite {
  if (!c) return { ok: false, motif: 'commande introuvable' };
  if (String(c.statut || '') === 'annulé') return { ok: false, motif: 'commande annulée' };
  if (String(c.statut || '') !== 'livré') return { ok: false, motif: 'non livrée (' + (c.statut || '?') + ')' };
  if (c.stpaie !== 'Payé') return { ok: false, motif: 'non payée (' + (c.stpaie || '?') + ')' };
  const canal = canalFacturant(c);
  if (canal) return { ok: false, motif: 'facturée par ' + canal };
  if (factureMarquee(c)) return { ok: false, motif: 'facture déjà envoyée par SMS' };
  const f = factureSms(c); // annulée, SAV, numéro invalide, sans jeton, jeton trop long, sans portable 06 / 07
  if ('erreur' in f) return { ok: false, motif: f.erreur };
  return { ok: true, tel: f.tel, lien: f.lien };
}

/** Statuts d'historique = échec CERTAIN (refus explicite d'OVH : rien n'est parti) — valeurs EXACTES écrites par les fonctions
 *  (STATUT_ECHEC « échec » ; « echec » sans accent par prudence). Tout autre statut (envoyé, indéterminé, vide, inconnu, autre
 *  casse) COMPTE comme peut-être parti. La même liste sert au filtre EN BASE et au contrôle ici (revue Codex #36, 3e retour). */
export const STATUTS_ECHEC_CERTAIN = ['échec', 'echec'];
export function echecCertainHistorique(statut: unknown): boolean {
  return typeof statut === 'string' && STATUTS_ECHEC_CERTAIN.includes(statut);
}
/** Filtre PostgREST (.or) des lignes d'historique qui COMPTENT : statut absent OU statut hors échecs certains. Appliqué EN BASE avant
 *  la limite : une seule ligne suffit, la recherche ne peut pas être masquée par des échecs (revue Codex #36, 3e retour). */
export const ORS_STATUTS_QUI_COMPTENT = 'statut.is.null,statut.not.in.(' + STATUTS_ECHEC_CERTAIN.map((s) => '"' + s + '"').join(',') + ')';

/** Motif ajouté quand le lien de CETTE facture figure déjà dans un SMS de l'historique (une seule fois, tous canaux). Les lignes
 *  en échec CERTAIN sont ignorées (revue Codex #36 : rien n'est parti, la facture reste à envoyer). Accepte des lignes
 *  { msg, statut } ou de simples textes (statut inconnu = compté comme parti). */
export function motifHistorique(lignes: (string | { msg?: unknown; statut?: unknown } | null | undefined)[], lien: string): string | null {
  return lignes.some((l) => {
    const msg = typeof l === 'string' ? l : l?.msg;
    // revue Codex #36 (9e retour) : comparaison SANS la casse, comme la recherche ILIKE en base (une ligne trouvée compte toujours)
    if (!String(msg || '').toLowerCase().includes(String(lien).toLowerCase())) return false;
    return !(l && typeof l === 'object' && echecCertainHistorique(l.statut));
  }) ? 'facture déjà envoyée par SMS (historique)' : null;
}

/** Prénom pour le SMS : sans civilité, PREMIER MOT QUI CONTIENT UNE LETTRE une fois nettoyé (lettres / tiret / apostrophe
 *  seulement : un emoji ou un signe isolé en tête est sauté), 20 caractères au plus. */
export function prenomSms(client: unknown): string {
  const mots = sansAccents(String(client || '')).replace(/^\s*(M\.|Mme\.?|Mr\.?|Mlle\.?|Monsieur|Madame)\s+/i, '').trim().split(/\s+/);
  for (const m of mots) {
    const p = m.replace(/[^A-Za-z'-]/g, '');
    if (/[A-Za-z]/.test(p)) return p.slice(0, 20);
  }
  return '';
}

/** Motifs d'exclusion de la facture → CODES fixes (revue Codex #36, 6e retour) : aucun texte libre (statut, canal, numéro) ne sort
 *  dans l'aperçu, le réglage facture_sms_auto_dernier_apercu ni la réponse. Motif inconnu = 'autre'. Pur. */
const CODES_MOTIF: [RegExp, string][] = [
  [/^commande introuvable/, 'introuvable'], [/^commande annul/, 'annulee'], [/^non livr/, 'non_livree'], [/^non pay/, 'non_payee'],
  [/^factur[ée]e par /, 'marketplace'], [/historique\)$/, 'deja_envoyee_historique'], [/^facture d[ée]j[àa] envoy/, 'deja_envoyee'],
  [/SAV/, 'sav'], [/jeton/, 'sans_jeton'], [/pas de num[ée]ro de t[ée]l[ée]phone/, 'sans_telephone'], [/portable/, 'pas_portable'],
  [/num[ée]ro de commande invalide/, 'numero_commande_invalide'], [/trop long/, 'texte_trop_long'], [/illisible/, 'lecture_illisible'],
  [/^JARVIS pas encore/, 'jarvis_non_a_jour'], [/^interrupteur non actif/, 'interrupteur_non_actif'],
];
export const CODES_MOTIF_CONNUS = [...CODES_MOTIF.map(([, c]) => c), 'autre'];
export function codeMotif(motif: unknown): string {
  const m = String(motif ?? '');
  for (const [re, code] of CODES_MOTIF) if (re.test(m)) return code;
  return 'autre';
}

/** Valeurs autorisées du champ « facture » d'un détail en aperçu / dryRun. */
const FACTURE_APERCU = /^(inclurait|demandee|envoyee|exclue:[a-z_]+)$/;
/** Codes (action, raison) : lettres minuscules, chiffres, « _ », « + » seulement (ex. skip_send, avis_deja_reserve, skip_attente_reprise_J+2). */
const CODE = /^[a-zA-Z0-9_+]{1,48}$/;
/** Réponse en mode aperçu ou dryRun (revue Codex #36, 6e retour) : chaque détail est RECONSTRUIT à partir d'une LISTE BLANCHE de
 *  champs (numéro de commande, origine, action codée, raison codée, facture codée) ; aucun motif en texte libre, aucun nom, aucun
 *  numéro de téléphone. Une valeur qui n'a pas la forme d'un code est remplacée par 'autre'. Pur. */
export function detailsApercu(details: Record<string, unknown>[]): Record<string, unknown>[] {
  const code = (v: unknown) => (CODE.test(String(v ?? '')) ? String(v) : 'autre');
  return details.map((d) => {
    const o: Record<string, unknown> = { id: /^#?[A-Za-z0-9-]{1,24}$/.test(String(d.id ?? '')) ? String(d.id) : 'autre', action: code(d.action) };
    if (d.source === 'livraison' || d.source === 'reprise') o.source = d.source;
    if (d.surValidation === true) o.surValidation = true;
    if (d.reason !== undefined) o.reason = code(d.reason);
    if (typeof d.facture === 'string') o.facture = FACTURE_APERCU.test(d.facture) ? d.facture : 'autre';
    return o;
  });
}

/** Erreur « fonction absente » AVÉRÉE (migration 047 non appliquée) : PostgREST PGRST202 ou Postgres 42883. Tout autre code
 *  (droits, connexion, délai…) n'en est PAS une. Sans code, le message doit décrire une fonction introuvable. Pur. */
export function fonctionAbsente(erreur: { code?: unknown; message?: unknown } | null | undefined): boolean {
  if (!erreur) return false;
  const code = String(erreur.code ?? '');
  if (code) return code === 'PGRST202' || code === '42883';
  const m = String(erreur.message ?? '').toLowerCase();
  return /could not find the function/.test(m) || /function [\w.]*reserver_sms\S* does not exist/.test(m);
}

/** Durée de la clé « tel: » = délai de l'anti-doublon par numéro (gardeHistorique). */
export const JOURS_CLE_NUMERO = 60;

/** Clés réservées pour un SMS d'avis (revue Codex #36, 7e retour) : « avis:<commande> » (définitive), « facture:<commande> »
 *  (définitive, seulement si la facture est ajoutée), « tel:<9 derniers chiffres> » (60 jours, si le numéro a 9 chiffres). Pur. */
export function clesAvis(cmdId: unknown, tel: unknown, avecFacture: boolean): { cles: string[]; jours: (number | null)[] } {
  const cles: string[] = ['avis:' + String(cmdId ?? '')]; const jours: (number | null)[] = [null];
  if (avecFacture) { cles.push('facture:' + String(cmdId ?? '')); jours.push(null); }
  const cle = telCle(String(tel ?? ''));   // même clé de numéro que l'anti-doublon (gardeHistorique) et les avis Google
  if (cle) { cles.push('tel:' + cle); jours.push(JOURS_CLE_NUMERO); }
  return { cles, jours };
}

/** Réservation COMMUNE et ATOMIQUE (tout ou rien) des clés d'un SMS d'avis — commande, numéro, facture — AVANT l'appel OVH (RPC
 *  reserver_sms, migration 047 ; revues Codex #36, 3e et 7e retours) : un avis seul ne croise plus un « facture + avis », deux
 *  commandes du même numéro ne reçoivent qu'un avis même traitées par deux passages simultanés.
 *  'reserve' = cet appel a toutes les clés ; 'deja' = une clé est déjà prise (cle = avis | facture | tel) ;
 *  'absente' = fonction absente AVÉRÉE (047 non appliquée) : l'avis seul part comme avant, jamais la facture ;
 *  'indisponible' = toute autre erreur ou réponse inattendue : RIEN ne part. Jamais d'exception. */
export async function reserverAvis(sb: any, cmdId: string, avecFacture: boolean, tel: unknown): Promise<{ etat: 'reserve'; cles: string[] } | { etat: 'deja'; cle: string } | { etat: 'absente' } | { etat: 'indisponible'; raison: string }> {
  const { cles, jours } = clesAvis(cmdId, tel, avecFacture);
  try {
    const { data, error } = await sb.rpc('reserver_sms', { p_cles: cles, p_jours: jours });
    if (error) return fonctionAbsente(error) ? { etat: 'absente' } : { etat: 'indisponible', raison: String(error.message || error.code || 'erreur base').slice(0, 120) };
    if (data && data.reserve === true) return { etat: 'reserve', cles };
    if (data && data.reserve === false) return { etat: 'deja', cle: ['avis', 'facture', 'tel'].includes(data.cle) ? data.cle : 'avis' };
    return { etat: 'indisponible', raison: 'réponse inattendue de la base' };
  } catch (e) { return { etat: 'indisponible', raison: String((e as Error)?.message || e).slice(0, 120) }; }
}

/** Libère les clés après un refus CERTAIN d'OVH (rien n'est parti : reprise légitime au passage suivant). true seulement si la base
 *  confirme la suppression de TOUTES les clés ; false = clés gardées (l'avis ne repartira pas tout seul : l'appelant le signale). */
export async function libererAvis(sb: any, cles: string[]): Promise<boolean> {
  try { const { data, error } = await sb.rpc('liberer_sms', { p_cles: cles }); return !error && data === cles.length; } catch { return false; }
}

/** Réservation de la SEULE clé « facture:<commande> » pour l'envoi MANUEL de la facture par JARVIS (revue Codex #36, 8e retour) :
 *  même clé que le « facture + avis » automatique, donc un seul des deux parcours envoie le lien. 'ok' = réservée ; 'deja' = prise
 *  (envoyée, en cours ou indéterminée) ; 'absente' = fonction absente AVÉRÉE (047 non appliquée : comportement d'avant) ;
 *  'erreur' = toute autre erreur (rien ne doit partir). Jamais d'exception. */
export async function reserverFactureManuelle(sb: any, cmdId: string): Promise<'ok' | 'deja' | 'absente' | 'erreur'> {
  try {
    const { data, error } = await sb.rpc('reserver_sms', { p_cles: ['facture:' + String(cmdId)], p_jours: [null] });
    if (error) return fonctionAbsente(error) ? 'absente' : 'erreur';
    if (data && data.reserve === true) return 'ok';
    if (data && data.reserve === false) return 'deja';
    return 'erreur';
  } catch { return 'erreur'; }
}

/** Texte « facture + avis » (deux lignes). Le texte réellement envoyé est mesuré APRÈS sansAccents (traitement du helper OVH) ;
 *  plus de MAX_SMS_AVIS_FACTURE SMS avec le prénom → sans prénom ; toujours trop long → refus (le SMS d'avis part seul). */
export function texteAvisFacture(client: unknown, lienFacture: string, lienAvis: string): { erreur: string } | { texte: string; sms: number; caracteres: number } {
  const compose = (p: string) => 'Bonjour' + (p ? ' ' + p : '') + ', merci pour votre confiance. Votre facture Maxiconfort : ' + lienFacture +
    '\nVotre avis nous aide beaucoup : ' + lienAvis;
  for (const p of [prenomSms(client), '']) {
    const t = sansAccents(compose(p));
    const m = mesureSms(t);
    if (m.codage === 'GSM-7' && m.sms <= MAX_SMS_AVIS_FACTURE) return { texte: t, sms: m.sms, caracteres: m.caracteres };
  }
  return { erreur: 'texte facture + avis trop long (plus de ' + MAX_SMS_AVIS_FACTURE + ' SMS)' };
}

/** Marques posées dans sms_envoyes après un envoi « facture + avis » (envoyé, ou résultat indéterminé : jamais de second envoi). */
export function marquesAvisFacture(at: string, indetermine = false): Record<string, unknown>[] {
  const x = indetermine ? { indetermine: true } : {};
  return [{ type: 'avis', at, facture: true, ...x }, { type: 'facture', at, canal: 'avis', ...x }];
}
