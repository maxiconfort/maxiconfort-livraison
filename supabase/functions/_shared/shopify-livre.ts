// Fonctions PURES (sans Deno ni réseau) pour l'événement « livré » envoyé à Shopify (testées par outils/test-shopify-livre.js).
// Un événement « delivered » sur une expédition Shopify déclenche, côté Shopify, le mail « Livré » de la boutique (si ce mail y est activé).
// DANS L'ÉTAT, RIEN N'EST ENVOYÉ : l'événement n'est posté que si le secret SHOPIFY_EVENEMENT_LIVRE vaut « oui » (éteint par défaut).

export function evenementLivreActif(valeur: unknown): boolean {
  return String(valeur ?? '').trim().toLowerCase() === 'oui';
}

// Expéditions Shopify d'une commande qui n'ont pas encore reçu « livré » : celles à qui il faut poster l'événement.
// Une expédition annulée ou en échec n'est jamais touchée ; une déjà « delivered » non plus (pas de doublon de mail).
export function expeditionsAMarquerLivrees(fulfillments: any): string[] {
  const liste = Array.isArray(fulfillments) ? fulfillments : [];
  const ids: string[] = [];
  for (const f of liste) {
    if (!f || f.id === undefined || f.id === null) continue;
    const etat = String(f.status || '').toLowerCase();
    if (etat !== 'success') continue;
    const livraison = String(f.shipment_status || '').toLowerCase();
    if (livraison === 'delivered') continue;
    ids.push(String(f.id));
  }
  return ids;
}

// Garde contre deux passages simultanés sur la MÊME commande dans la même instance de la fonction (appel manuel pendant la tâche planifiée).
// Limite connue et assumée : deux instances distinctes ne se voient pas ; la relecture des expéditions juste avant chaque envoi réduit la fenêtre
// (et l'événement n'est de toute façon jamais posté deux fois sur une expédition déjà « delivered »).
const enCours = new Set<string>();
export function prendreVerrou(id: unknown): boolean {
  const k = String(id ?? '');
  if (!k || enCours.has(k)) return false;
  enCours.add(k);
  return true;
}
export function rendreVerrou(id: unknown): void { enCours.delete(String(id ?? '')); }

// Résultat extérieur d'un passage : un événement « livré » en échec n'est JAMAIS présenté comme un succès complet.
export function resultatGlobal(expeditionCreee: boolean, evenement: any): { ok: boolean; avertissement?: string } {
  if (!expeditionCreee) return { ok: false };
  if (evenement && evenement.error) return { ok: false, avertissement: 'expedition creee, evenement livre en echec : sera retente au prochain passage' };
  return { ok: true };
}

// Restreint les expéditions à marquer à une liste d'identifiants (celle qu'on vient de créer), pour ne pas toucher aux autres.
export function limiterAuxIdentifiants(ids: string[], permis: string[] | null): string[] {
  if (!permis) return ids;
  const p = new Set(permis.map(String));
  return ids.filter((i) => p.has(String(i)));
}

// Reconstitue, à chaque passage, les expéditions Shopify QUI SONT CELLES DE CETTE LIVRAISON (pas une autre expédition de la même commande) :
//  - GLS : le numéro de suivi de l'expédition figure parmi les colis de la commande ;
//  - livraison Maxiconfort (Ranou) : le lien de suivi contient le jeton de suivi de la commande.
// Toute autre expédition (autre transporteur, autre colis) n'est jamais marquée livrée par cette fonction.
export function expeditionsDeLaCommande(fulfillments: any, cmd: any): any[] {
  const liste = Array.isArray(fulfillments) ? fulfillments : [];
  const colis = String(cmd?.tracking_transporteur ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const jeton = String(cmd?.tracking_token ?? '').trim();
  return liste.filter((f) => {
    if (!f) return false;
    const nums = ([] as any[]).concat(f.tracking_numbers ?? [], f.tracking_number ?? []).map((x) => String(x).trim()).filter(Boolean);
    if (colis.length && nums.some((n) => colis.includes(n))) return true;
    const urls = ([] as any[]).concat(f.tracking_urls ?? [], f.tracking_url ?? []).map((x) => String(x));
    return !!jeton && urls.some((u) => u.includes(jeton));
  });
}
