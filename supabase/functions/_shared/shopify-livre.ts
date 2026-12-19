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
