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
// Module PUR (aucun accès base ni réseau) : testé par supabase/tests/facture-auto.test.mjs.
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
const norme = (v: unknown) => sansAccents(String(v ?? '')).toLowerCase().replace(/\s+/g, ' ').trim();

/** Nom du canal qui facture lui-même cette commande, ou null. */
export function canalFacturant(c: Record<string, unknown>): string | null {
  for (const champ of ['origine', 'paie', 'mode_paie']) {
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

/** Motif ajouté quand le lien de CETTE facture figure déjà dans un SMS de l'historique (une seule fois, tous canaux). */
export function motifHistorique(msgs: (string | null | undefined)[], lien: string): string | null {
  return msgs.some((m) => String(m || '').includes(lien)) ? 'facture déjà envoyée par SMS (historique)' : null;
}

/** Prénom pour le SMS : sans civilité, premier mot, lettres / tiret / apostrophe seulement, 20 caractères au plus. */
export function prenomSms(client: unknown): string {
  const premier = sansAccents(String(client || '')).replace(/^\s*(M\.|Mme\.?|Mr\.?|Mlle\.?|Monsieur|Madame)\s+/i, '').trim().split(/\s+/)[0] || '';
  return premier.replace(/[^A-Za-z'-]/g, '').slice(0, 20);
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
