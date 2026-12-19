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
//  - GLS : l'expédition porte au moins un numéro ET TOUS ses numéros sont des colis de la commande (une expédition qui mélange d'autres colis n'est jamais marquée) ;
//  - livraison Maxiconfort (Ranou) : le lien de suivi a EXACTEMENT le paramètre t=<jeton de la commande> (pas le jeton « quelque part » dans l'adresse).
export function expeditionsDeLaCommande(fulfillments: any, cmd: any): any[] {
  const liste = Array.isArray(fulfillments) ? fulfillments : [];
  const colis = String(cmd?.tracking_transporteur ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const jeton = String(cmd?.tracking_token ?? '').trim();
  const jetonDuLien = (u: string): string => { try { return new URL(u).searchParams.get('t') ?? ''; } catch { return ''; } };
  return liste.filter((f) => {
    if (!f) return false;
    const nums = ([] as any[]).concat(f.tracking_numbers ?? [], f.tracking_number ?? []).map((x) => String(x).trim()).filter(Boolean);
    if (colis.length && nums.length && nums.every((n) => colis.includes(n))) return true;
    const urls = ([] as any[]).concat(f.tracking_urls ?? [], f.tracking_url ?? []).map((x) => String(x)).filter(Boolean);
    return !!jeton && urls.length > 0 && urls.every((u) => jetonDuLien(u) === jeton);
  });
}

// Pose l'événement « delivered » (réseau injecté pour être testé avec des réponses simulées).
// deps : { fetch, actif (interrupteur), avecEvenement (faux pour un appel manuel par commande : jamais d'événement, donc jamais de concurrence avec la tâche planifiée) }
export async function marquerLivreeAvec(deps: any, base: string, headers: any, shopId: string, cmd: any, seulement: string[] | null = null): Promise<any> {
  const f = deps.fetch;
  if (cmd?.statut !== 'livré') return { id: cmd?.id, shopId, skip: 'deja traitee' };
  if ((cmd.transporteur || 'RANOU') === 'GLS' && cmd.gls_livraison_etat !== 'livre') return { id: cmd.id, shopId, skip: 'gls non confirme livre' };
  const lire = async (): Promise<{ ok: boolean; fulfillments?: any[]; error?: string }> => {
    const r = await f(`${base}/orders/${shopId}/fulfillments.json`, { headers });
    if (!r.ok) return { ok: false, error: `GET fulfillments HTTP ${r.status}` };
    let j: any; try { j = await r.json(); } catch { return { ok: false, error: 'GET fulfillments : reponse illisible' }; }
    if (!j || !Array.isArray(j.fulfillments)) return { ok: false, error: 'GET fulfillments : reponse inattendue' };
    return { ok: true, fulfillments: j.fulfillments };
  };
  const l1 = await lire();
  if (!l1.ok) return { id: cmd.id, shopId, error: l1.error };
  const a = limiterAuxIdentifiants(expeditionsAMarquerLivrees(expeditionsDeLaCommande(l1.fulfillments, cmd)), seulement);
  if (!a.length) return { id: cmd.id, shopId, skip: 'deja traitee' };
  if (!deps.actif) return { id: cmd.id, shopId, skip: 'evenement livre eteint', a_marquer: a.length };
  if (!deps.avecEvenement) return { id: cmd.id, shopId, skip: 'appel manuel : evenement reserve a la tache planifiee', a_marquer: a.length };
  if (!prendreVerrou(cmd.id)) return { id: cmd.id, shopId, skip: 'deja en cours' };
  const faits: string[] = [];
  try {
    for (const fid of a) {
      // relecture juste avant l'envoi : si elle échoue, on N'ENVOIE PAS
      const l2 = await lire();
      if (!l2.ok) return { id: cmd.id, shopId, error: l2.error, faits };
      if (!expeditionsAMarquerLivrees(expeditionsDeLaCommande(l2.fulfillments, cmd)).includes(fid)) continue;
      const e = await f(`${base}/orders/${shopId}/fulfillments/${fid}/events.json`, { method: 'POST', headers, body: JSON.stringify({ event: { status: 'delivered' } }) });
      if (!e.ok) return { id: cmd.id, shopId, error: `POST event HTTP ${e.status}`, faits };
      faits.push(fid);
    }
  } finally { rendreVerrou(cmd.id); }
  return { id: cmd.id, shopId, ok: true, evenement_livre: faits };
}
