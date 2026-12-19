// ═════════════════════════════════════════════════════════════════
// Liaison des lignes de commandes du site aux fiches du catalogue (shopify-sync v7.1, 19/12/2026).
// Logique PURE (aucun réseau, aucune base) : testable sous Node (node >= 22 exécute directement ce .ts).
//
// RÈGLES (décision de Borhen : « jamais de déduction sur un produit supposé ») :
//   - une ligne n'est reliée QUE par l'identifiant de variante Shopify présent dans la correspondance « certaine » ;
//   - jamais par le nom (même ordre des mots changé, même nom identique) ;
//   - une ligne déjà reliée à une fiche valide n'est JAMAIS modifiée ;
//   - une commande livrée ou annulée, ou dont le stock a déjà été traité, n'est JAMAIS modifiée (stock et coût déjà
//     décidés : elles vont dans la liste de rattrapage, traitée à part, avec accord).
// ═════════════════════════════════════════════════════════════════
// deno-lint-ignore-file no-explicit-any

export type Correspondance = Map<string, string>;

const nomShopify = (li: any): string => (li?.title || '') + (li?.variant_title ? ' — ' + li.variant_title : '');
const ligneNonReliee = (l: any): boolean => !l || typeof l !== 'object' || !l.produitId || String(l.produitId).startsWith('_custom_');

export type ResultatLiaison = {
  lignes: any[];               // lignes à écrire (identiques aux lignes d'origine hors produitId relié)
  reliees: string[];           // « nom [produitId] » des lignes nouvellement reliées
  restantes: { produit: string; variantId: string | null }[];   // lignes qui restent sans fiche
  modifie: boolean;
  raison?: string;             // pourquoi rien n'a été relié (alignement impossible, commande non éligible…)
};

/** Commande de l'app éligible à une re-liaison : ni livrée, ni annulée, stock pas encore traité. */
export function commandeEligible(cmd: any): boolean {
  const st = String(cmd?.statut || '');
  return !!cmd && st !== 'livré' && st !== 'livre' && st !== 'annulé' && st !== 'annule' && cmd.stock_deduit !== true;
}

/**
 * Relie les lignes d'une commande EXISTANTE à partir des lignes Shopify de la même commande.
 * L'alignement exige : même nombre de lignes ET même libellé ligne par ligne (l'import écrit les lignes dans l'ordre de Shopify,
 * avec le libellé « titre — variante »). Sinon on ne touche à rien (raison « alignement impossible »).
 */
export function relierLignesExistantes(cmd: any, lineItems: any[], corr: Correspondance): ResultatLiaison {
  const lignes: any[] = Array.isArray(cmd?.lignes) ? cmd.lignes : [];
  const items: any[] = Array.isArray(lineItems) ? lineItems : [];
  const restantes = (ls: any[]) => ls.map((l, i) => ({ l, i })).filter((x) => ligneNonReliee(x.l))
    .map((x) => ({ produit: String(x.l?.produit || x.l?.nom || ''), variantId: items[x.i]?.variant_id != null ? String(items[x.i].variant_id) : null }));
  if (!commandeEligible(cmd)) return { lignes, reliees: [], restantes: restantes(lignes), modifie: false, raison: 'commande non éligible (livrée, annulée ou stock déjà traité)' };
  if (lignes.length !== items.length || lignes.some((l, i) => String(l?.produit || '') !== nomShopify(items[i]))) {
    return { lignes, reliees: [], restantes: restantes(lignes), modifie: false, raison: 'alignement impossible entre les lignes de l\'app et celles de Shopify' };
  }
  const reliees: string[] = [];
  const out = lignes.map((l, i) => {
    if (!ligneNonReliee(l)) return l;
    const vid = items[i]?.variant_id != null ? String(items[i].variant_id) : null;
    const pid = vid ? corr.get(vid) : undefined;
    if (!pid) return l;
    reliees.push(String(l.produit || '') + ' [' + pid + ']');
    return { ...l, produitId: pid };
  });
  return { lignes: out, reliees, restantes: restantes(out), modifie: reliees.length > 0 };
}

/** Variantes des lignes Shopify absentes de la correspondance « certaine » : une alerte par variante (clé stable). */
export function variantesNonReliees(lineItems: any[], corr: Correspondance, numeroShopify: string): { cle: string; message: string }[] {
  const vus = new Set<string>();
  const sortie: { cle: string; message: string }[] = [];
  for (const li of Array.isArray(lineItems) ? lineItems : []) {
    const vid = li?.variant_id != null ? String(li.variant_id) : null;
    if (vid && corr.has(vid)) continue;
    const cle = vid ? 'variante:' + vid : 'sans_variante:' + nomShopify(li).slice(0, 80);
    if (vus.has(cle)) continue;
    vus.add(cle);
    sortie.push({
      cle,
      message: 'Variante Shopify non reliée au catalogue : « ' + nomShopify(li) + ' »' + (vid ? ' (variante ' + vid + ')' : ' (ligne sans variante)') +
        ' — commande site ' + numeroShopify + '. Aucune liaison automatique par le nom : valider la fiche dans stock_correspondance.',
    });
  }
  return sortie;
}
