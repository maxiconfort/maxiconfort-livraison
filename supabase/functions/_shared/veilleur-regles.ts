// Règles du veilleur de santé (11/12/2026, audit) — PURES : aucune lecture, aucun envoi. Testées par outils/test-veilleur-sante.js.
// Le veilleur prévient sur Telegram (canal INDÉPENDANT des SMS) quand : les SMS échouent en série, ou une synchronisation s'arrête.
// Aucune valeur de secret dans ce fichier (dépôt public).

export interface EtatSante {
  echecsSms: number;               // SMS en échec sur la dernière heure
  envoyesSms: number;              // SMS envoyés avec succès sur la même heure
  ageShopifyMin: number | null;    // minutes depuis la dernière synchro Shopify (null = illisible)
  ageTiktokMin: number | null;
  ageGlsMin: number | null;        // minutes depuis le dernier passage de gls-sync
}
export interface Alerte { type: string; cle: string; texte: string }

export const SEUILS = Object.freeze({ sms: 10, shopifyMin: 45, tiktokMin: 45, glsMin: 150 });

/** Jour (AAAA-MM-JJ) et bloc de 3 heures (0 à 7) à Paris : une même alerte n'est envoyée qu'une fois par bloc. */
export function creneauParis(maintenant: Date): { jour: string; bloc: number } {
  const p = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(maintenant);
  const v = (t: string) => p.find((x) => x.type === t)?.value || '00';
  return { jour: `${v('year')}-${v('month')}-${v('day')}`, bloc: Math.floor(Number(v('hour')) / 3) };
}

/** Minutes écoulées depuis une date ISO ; null si illisible. */
export function ageMinutes(iso: unknown, maintenant: Date): number | null {
  const t = Date.parse(String(iso || ''));
  return Number.isFinite(t) ? Math.max(0, Math.round((maintenant.getTime() - t) / 60000)) : null;
}

export function decider(e: EtatSante, bloc: number, seuils = SEUILS): Alerte[] {
  const out: Alerte[] = [];
  const cle = (t: string) => `${t}-b${bloc}`;
  // panne = au moins 10 échecs ET au moins la moitié des envois de l'heure (le bruit habituel est de 6 à 7 échecs par heure)
  if (e.echecsSms >= seuils.sms && e.echecsSms >= e.envoyesSms) {
    out.push({ type: 'sms_echecs', cle: cle('sms'), texte: `🚨 SMS EN PANNE : ${e.echecsSms} envois en échec sur la dernière heure sur ${e.echecsSms + e.envoyesSms} tentatives. Les confirmations, rapports et alertes par SMS ne partent peut-être plus. Cette alerte passe par Telegram.` });
  }
  const sync = (nom: string, type: string, age: number | null, max: number) => {
    if (age === null) out.push({ type: 'sync_' + type, cle: cle(type), texte: `⚠️ Synchro ${nom} : date du dernier passage illisible. À vérifier.` });
    else if (age > max) out.push({ type: 'sync_' + type, cle: cle(type), texte: `⚠️ Synchro ${nom} arrêtée : dernier passage il y a ${age} min (seuil ${max} min). Des commandes peuvent ne pas être importées.` });
  };
  sync('Shopify', 'shopify', e.ageShopifyMin, seuils.shopifyMin);
  sync('TikTok', 'tiktok', e.ageTiktokMin, seuils.tiktokMin);
  sync('GLS', 'gls', e.ageGlsMin, seuils.glsMin);
  return out;
}

/** Faut-il (ré)envoyer ? Nouvelle alerte (insertion réussie) : oui. Déjà enregistrée : seulement si son envoi n'a PAS abouti (Telegram en échec au passage précédent). */
export function doitEnvoyer(insertionReussie: boolean, envoyeAvant: boolean | null | undefined): boolean {
  return insertionReussie || envoyeAvant === false;
}
