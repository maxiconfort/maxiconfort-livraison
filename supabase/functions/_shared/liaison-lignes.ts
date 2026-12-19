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
  // Identité d'une ligne : libellé, quantité ET prix unitaire identiques à ceux de Shopify (l'appli ne conserve pas d'identifiant de ligne).
  const memeLigne = (l: any, li: any) => String(l?.produit || '') === nomShopify(li) && Number(l?.qte) === (Number(li?.quantity) || 1) && Number(l?.prixUnit) === (Number(li?.price) || 0);
  if (lignes.length !== items.length || lignes.some((l, i) => !memeLigne(l, items[i]))) {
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
export function variantesNonReliees(lineItems: any[], corr: Correspondance, _numeroShopify: string): { cle: string; message: string }[] {
  const jour = new Date().toISOString().slice(0, 10);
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
      // Message STABLE par variante (pas de numéro de commande) : au plus une réouverture par jour, jamais une par commande.
      message: 'Variante Shopify non reliée au catalogue : « ' + nomShopify(li) + ' »' + (vid ? ' (variante ' + vid + ')' : ' (ligne sans variante)') +
        ' — vue le ' + jour + '. Aucune liaison automatique par le nom : valider la fiche dans stock_correspondance.',
    });
  }
  return sortie;
}

/** Deux lignes Shopify de même libellé mais de variantes différentes : l'alignement par position est ambigu. */
export function alignementAmbigu(lineItems: any[]): boolean {
  const vu = new Map<string, string>();
  for (const li of Array.isArray(lineItems) ? lineItems : []) {
    const n = nomShopify(li), v = String(li?.variant_id ?? '');
    if (vu.has(n) && vu.get(n) !== v) return true;
    vu.set(n, v);
  }
  return false;
}

export type EtatReliaison = { etat: 'rien' | 'fait' | 'perdu' | 'erreur'; reliees: string[]; message?: string };

/**
 * Écrit la re-liaison d'une commande existante (client base passé en paramètre : testable avec une base simulée).
 * Une modification de l'appli entre lecture et écriture fait perdre la course : relecture + 3 essais, puis « perdu »
 * (l'appelant ne fait PAS avancer le curseur). Erreur de base : « erreur » (même consigne).
 */
export async function appliquerReliaison(sb: any, enBase: any, lineItems: any[], corr: Correspondance, relire: () => Promise<any | null>, dryRun = false): Promise<EtatReliaison> {
  let cible = enBase;
  let rl = relierLignesExistantes(cible, lineItems, corr);
  if (!rl.modifie) return { etat: 'rien', reliees: [], message: rl.raison || (rl.restantes.length ? 'variante sans correspondance certaine' : undefined) };
  if (alignementAmbigu(lineItems)) return { etat: 'rien', reliees: [], message: 'alignement ambigu (libellés identiques, variantes différentes) : non relié' };
  if (dryRun) {
    // Aperçu : mêmes lectures que le passage réel (pièces déjà découpées), seule l'écriture est sautée.
    const { data: pa, error: eA } = await sb.from('commande_pieces').select('id').eq('cmd_id', cible.id).limit(1);
    if (eA) return { etat: 'erreur', reliees: [], message: String(eA.message || eA) };
    if (pa && pa.length) return { etat: 'rien', reliees: [], message: 'pièces déjà découpées (provenance/achat) : re-liaison différée, à régulariser avec le découpage' };
    return { etat: 'fait', reliees: rl.reliees };
  }
  for (let essai = 0; essai < 3; essai++) {
    // Pièces déjà découpées (provenance/achat déclarés) : l'empreinte des lignes changerait et invaliderait le découpage
    // (041 « decoupage_perime ») : re-liaison différée, à régulariser à la main avec le découpage.
    const { data: pcs, error: ep } = await sb.from('commande_pieces').select('id').eq('cmd_id', cible.id).limit(1);
    if (ep) return { etat: 'erreur', reliees: [], message: String(ep.message || ep) };
    if (pcs && pcs.length) return { etat: 'rien', reliees: [], message: 'pièces déjà découpées (provenance/achat) : re-liaison différée, à régulariser avec le découpage' };
    const { data, error } = await sb.from('commandes').update({ lignes: rl.lignes, updated_at: new Date().toISOString() })
      .eq('id', cible.id).eq('updated_at', cible.updated_at).or('stock_deduit.is.null,stock_deduit.eq.false')
      .not('statut', 'in', '("livré","livre","annulé","annule")').select('id');
    if (error) return { etat: 'erreur', reliees: [], message: String(error.message || error) };
    if (data && data.length) return { etat: 'fait', reliees: rl.reliees };
    let relu: any = null;
    try { relu = await relire(); } catch (e: any) { return { etat: 'erreur', reliees: [], message: String(e?.message || e) }; }
    if (!relu) return { etat: 'perdu', reliees: [] };
    cible = relu;
    rl = relierLignesExistantes(cible, lineItems, corr);
    if (!rl.modifie) return { etat: 'rien', reliees: [], message: rl.raison || (rl.restantes.length ? 'variante sans correspondance certaine' : undefined) };
  }
  return { etat: 'perdu', reliees: [] };
}

/** Alerte « À régulariser » : même clé et même message = rien ; message nouveau = alerte (ré)ouverte. true si écrite ou déjà à jour. */
export async function ecrireAlerte(sb: any, cle: string, message: string, cmdId: string | null): Promise<boolean> {
  try {
    const { data: ex, error: e1 } = await sb.from('drop_alertes').select('message').eq('type', 'a_regulariser').eq('cle', cle).limit(1);
    if (e1) return false;
    if (ex && ex.length && ex[0].message === message) return true;
    const { error } = await sb.from('drop_alertes').upsert({ type: 'a_regulariser', cle, cmd_id: cmdId, message, cree_at: new Date().toISOString(), vue_par: null, vue_at: null }, { onConflict: 'type,cle' });
    return !error;
  } catch (_e) { return false; }
}

export type BilanExistante = { reliee: string | null; erreur: string | null; nonEligible: string | null; aReessayer: boolean };

/**
 * Traitement complet d'une commande DÉJÀ importée (re-liaison + alertes), base et alerteur passés en paramètres
 * pour être testables. `aReessayer` vrai = le curseur de synchronisation ne doit pas avancer.
 * Les alertes sont calculées sur les VARIANTES Shopify (jamais sur l'état des lignes de l'app).
 */
export async function traiterCommandeExistante(sb: any, enBase: any, o: any, corr: Correspondance, relire: () => Promise<any | null>,
  alerter: (cle: string, message: string, cmdId: string | null) => Promise<boolean>, dryRun: boolean): Promise<BilanExistante> {
  const b: BilanExistante = { reliee: null, erreur: null, nonEligible: null, aReessayer: false };
  const lib = `${enBase.id} (site ${o.name})`;
  const rl = await appliquerReliaison(sb, enBase, o.line_items || [], corr, relire, dryRun);
  if (rl.etat === 'fait') b.reliee = `${lib} : ` + rl.reliees.join(' ; ');
  else if (rl.etat === 'erreur') { b.erreur = `${o.name}: re-liaison : ${rl.message}`; b.aReessayer = true; }
  else if (rl.etat === 'perdu') { b.aReessayer = true; b.nonEligible = `${lib} : modifiée entre-temps, re-liaison reportée au prochain passage`; }
  else if (rl.message) b.nonEligible = `${lib} : ${rl.message}`;
  for (const v of variantesNonReliees(o.line_items || [], corr, String(o.name || o.id))) {
    if (!(await alerter(v.cle, v.message, enBase.id))) b.aReessayer = true;
  }
  return b;
}
