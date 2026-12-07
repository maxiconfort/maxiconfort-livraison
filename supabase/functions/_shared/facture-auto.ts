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
// RÉSERVATION ATOMIQUE (migration 047, table sms_facture_envoi) : posée AVANT l'appel OVH, une seule par commande ; gardée si
// l'envoi réussit ou si son résultat est indéterminé, libérée seulement après un refus CERTAIN d'OVH.
//
// Fonctions pures, sauf reserverFacture / libererFacture (un appel RPC chacune, client fourni par l'appelant) : testé par
// supabase/tests/facture-auto.test.mjs et supabase/tests/facture-auto-bout-en-bout.test.mjs.
// ════════════════════════════════════════════════════════════════════
// deno-lint-ignore-file no-explicit-any
import { factureSms, mesureSms } from './jarvis-action-logique.ts';
import { sansAccents } from './ovh-sms.ts';

export const CLE_FACTURE_AUTO = 'facture_sms_auto';
export const CLE_FACTURE_DERNIER_APERCU = 'facture_sms_auto_dernier_apercu';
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

/** Statut d'historique = échec CERTAIN (refus explicite d'OVH : rien n'est parti). « indéterminé (peut-être parti) », « envoyé »,
 *  un statut vide ou inconnu ne le sont PAS (le SMS est peut-être parti). Pur. */
export function echecCertainHistorique(statut: unknown): boolean {
  return /^echec\b/.test(sansAccents(String(statut ?? '')).trim().toLowerCase());
}

/** Motif ajouté quand le lien de CETTE facture figure déjà dans un SMS de l'historique (une seule fois, tous canaux). Les lignes
 *  en échec CERTAIN sont ignorées (revue Codex #36 : rien n'est parti, la facture reste à envoyer). Accepte des lignes
 *  { msg, statut } ou de simples textes (statut inconnu = compté comme parti). */
export function motifHistorique(lignes: (string | { msg?: unknown; statut?: unknown } | null | undefined)[], lien: string): string | null {
  return lignes.some((l) => {
    const msg = typeof l === 'string' ? l : l?.msg;
    if (!String(msg || '').includes(lien)) return false;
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

/** Champs d'un détail de sms-avis qui portent une donnée client (nom, téléphone, nom Google). */
export const CHAMPS_CLIENT = ['client', 'to', 'tel', 'nomGoogle'];
/** Réponse en mode aperçu ou dryRun (revue Codex #36) : chaque détail est renvoyé SANS nom ni téléphone. Pur. */
export function detailsSansClient(details: Record<string, unknown>[]): Record<string, unknown>[] {
  return details.map((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !CHAMPS_CLIENT.includes(k))));
}

/** Réservation ATOMIQUE de l'envoi de la facture de cette commande (RPC reserver_facture_sms, migration 047), AVANT l'appel OVH.
 *  'reserve' = cet appel a la réservation ; 'deja' = une autre requête l'a (envoi fait, en cours ou indéterminé) ; 'indisponible' =
 *  réservation non vérifiable (base injoignable, migration absente, réponse inattendue) : RIEN ne doit partir. Jamais d'exception. */
export async function reserverFacture(sb: any, cmdId: string): Promise<{ etat: 'reserve' } | { etat: 'deja' } | { etat: 'indisponible'; raison: string }> {
  try {
    const { data, error } = await sb.rpc('reserver_facture_sms', { p_cmd: String(cmdId) });
    if (error) return { etat: 'indisponible', raison: String(error.message || error.code || 'erreur base').slice(0, 120) };
    if (data && data.reserve === true) return { etat: 'reserve' };
    if (data && data.reserve === false) return { etat: 'deja' };
    return { etat: 'indisponible', raison: 'réponse inattendue de la base' };
  } catch (e) { return { etat: 'indisponible', raison: String((e as Error)?.message || e).slice(0, 120) }; }
}

/** Erreur « fonction absente » AVÉRÉE (migration 047 non appliquée) : PostgREST PGRST202 ou Postgres 42883. Tout autre code
 *  (droits, connexion, délai…) n'en est PAS une. Sans code, le message doit décrire une fonction introuvable. Pur. */
export function fonctionAbsente(erreur: { code?: unknown; message?: unknown } | null | undefined): boolean {
  if (!erreur) return false;
  const code = String(erreur.code ?? '');
  if (code) return code === 'PGRST202' || code === '42883';
  const m = String(erreur.message ?? '').toLowerCase();
  return /could not find the function/.test(m) || /function [\w.]*facture_sms_reservee\S* does not exist/.test(m);
}

/** Une réservation de facture existe-t-elle pour cette commande (RPC facture_sms_reservee, migration 047) ? Lue avant TOUT SMS
 *  d'avis de la commande, quel que soit le mode (revue Codex #36, 2e retour) :
 *  'reservee'      = facture + avis déjà parti, en cours ou indéterminé → AUCUN nouveau SMS d'avis ;
 *  'libre'         = aucune réservation ;
 *  'sans_migration'= fonction absente AVÉRÉE (047 non appliquée) : aucune réservation ne peut exister → comportement d'avant ;
 *  'illisible'     = toute autre erreur ou réponse inattendue → RIEN n'est envoyé. Jamais d'exception. */
export async function lireReservationFacture(sb: any, cmdId: string): Promise<{ etat: 'reservee' | 'libre' | 'sans_migration' } | { etat: 'illisible'; raison: string }> {
  try {
    const { data, error } = await sb.rpc('facture_sms_reservee', { p_cmd: String(cmdId) });
    if (error) return fonctionAbsente(error) ? { etat: 'sans_migration' } : { etat: 'illisible', raison: String(error.message || error.code || 'erreur base').slice(0, 120) };
    if (data === true) return { etat: 'reservee' };
    if (data === false) return { etat: 'libre' };
    return { etat: 'illisible', raison: 'réponse inattendue de la base' };
  } catch (e) { return { etat: 'illisible', raison: String((e as Error)?.message || e).slice(0, 120) }; }
}

/** Libère la réservation après un refus CERTAIN d'OVH (rien n'est parti). true seulement si la base confirme la suppression ;
 *  false = réservation gardée (la facture ne repartira pas toute seule : l'appelant le signale). */
export async function libererFacture(sb: any, cmdId: string): Promise<boolean> {
  try { const { data, error } = await sb.rpc('liberer_facture_sms', { p_cmd: String(cmdId) }); return !error && data === true; } catch { return false; }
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
