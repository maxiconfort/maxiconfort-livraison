// Événement « livré » vers Shopify (shopify-fulfill) : fonctions pures + garde-fous du code de la fonction.
const fs = require('fs'), path = require('path');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' ' + JSON.stringify(d) : '')); } };
(async () => {
  const m = await import(require('url').pathToFileURL(path.join(__dirname, '..', 'supabase', 'functions', '_shared', 'shopify-livre.ts')).href);
  test('éteint par défaut (secret absent, vide, « non »)', !m.evenementLivreActif(undefined) && !m.evenementLivreActif('') && !m.evenementLivreActif('non') && !m.evenementLivreActif('1'));
  test('allumé seulement par « oui »', m.evenementLivreActif('oui') && m.evenementLivreActif(' OUI '));
  test('expédition réussie non livrée : à marquer', JSON.stringify(m.expeditionsAMarquerLivrees([{ id: 11, status: 'success', shipment_status: null }])) === '["11"]');
  test('expédition en transit : à marquer', m.expeditionsAMarquerLivrees([{ id: 12, status: 'success', shipment_status: 'in_transit' }]).length === 1);
  test('déjà « delivered » : jamais deux fois (pas de doublon de mail)', m.expeditionsAMarquerLivrees([{ id: 13, status: 'success', shipment_status: 'delivered' }]).length === 0);
  test('expédition annulée ou en échec : jamais touchée', m.expeditionsAMarquerLivrees([{ id: 14, status: 'cancelled' }, { id: 15, status: 'failure' }]).length === 0);
  test('entrées illisibles : aucune expédition, pas d\'erreur', m.expeditionsAMarquerLivrees(undefined).length === 0 && m.expeditionsAMarquerLivrees('x').length === 0 && m.expeditionsAMarquerLivrees([null, {}]).length === 0);
  test('plusieurs expéditions : seules les non livrées', JSON.stringify(m.expeditionsAMarquerLivrees([{ id: 1, status: 'success', shipment_status: 'delivered' }, { id: 2, status: 'success' }])) === '["2"]');
  test('verrou : un 2e passage simultané sur la même commande est refusé, puis possible après libération', m.prendreVerrou('#1') === true && m.prendreVerrou('#1') === false && (m.rendreVerrou('#1'), m.prendreVerrou('#1') === true) && (m.rendreVerrou('#1'), true));
  test('verrou : identifiant vide refusé', m.prendreVerrou('') === false && m.prendreVerrou(undefined) === false);
  test('événement en échec après création : résultat NON ok, avec avertissement', (() => { const g = m.resultatGlobal(true, { error: 'POST event HTTP 500' }); return g.ok === false && /retente/.test(g.avertissement); })());
  test('événement réussi ou éteint après création : ok', m.resultatGlobal(true, { ok: true }).ok === true && m.resultatGlobal(true, { skip: 'evenement livre eteint' }).ok === true);
  test('création échouée : jamais ok', m.resultatGlobal(false, null).ok === false);
  test('seule l\'expédition créée est marquée (livraison partielle : les autres restent)', JSON.stringify(m.limiterAuxIdentifiants(['1', '2', '3'], ['2'])) === '["2"]' && m.limiterAuxIdentifiants(['1', '2'], null).length === 2);
  const FA = { id: 1, status: 'success', tracking_numbers: ['6101'], tracking_urls: ['https://gls-group.eu/x?match=6101'] };
  const FB = { id: 2, status: 'success', tracking_numbers: ['9999'], tracking_urls: ['https://autre.example/9999'] };
  const FR = { id: 3, status: 'success', tracking_urls: ['https://livraison.maxiconfort.fr/track.html?t=tok123'] };
  test('Ranou : retrouvée par le jeton de suivi dans le lien', JSON.stringify(m.expeditionsDeLaCommande([FB, FR], { tracking_token: 'tok123' }).map((f) => f.id)) === '[3]');
  test('aucun identifiant connu sur la commande : aucune expédition marquée (prudence)', m.expeditionsDeLaCommande([FA, FB, FR], {}).length === 0);
  test('deux passages successifs : l\'autre expédition en transit n\'est jamais marquée', (() => { const cmd = { tracking_transporteur: '6101' }; const p1 = m.expeditionsAMarquerLivrees(m.expeditionsDeLaCommande([FA, FB], cmd)); const p2 = m.expeditionsAMarquerLivrees(m.expeditionsDeLaCommande([{ ...FA, shipment_status: 'delivered' }, FB], cmd)); return JSON.stringify(p1) === '["1"]' && p2.length === 0; })());
  test('passage suivant : seule l\'expédition de CETTE livraison est retrouvée', JSON.stringify(m.expeditionsDeLaCommande([FA, FB], { tracking_transporteur: '6101,6102' }).map((f) => f.id)) === '[1]');
  test('expédition mêlant un colis étranger : JAMAIS retenue', m.expeditionsDeLaCommande([{ id: 9, status: 'success', tracking_numbers: ['6101', '7777'] }], { tracking_transporteur: '6101' }).length === 0);
  test('jeton seulement « quelque part » dans l\'adresse : JAMAIS retenu', m.expeditionsDeLaCommande([{ id: 8, status: 'success', tracking_urls: ['https://x.example/a/tok123/b'] }], { tracking_token: 'tok123' }).length === 0);
  // Réseau simulé
  const mk = (reponses, journal) => async (url, opt) => { journal.push((opt && opt.method || 'GET') + ' ' + url); const r = reponses.shift(); return typeof r === 'function' ? r() : r; };
  const rep = (corps, ok = true, status = 200) => ({ ok, status, json: async () => { if (corps === 'ILLISIBLE') throw new Error('x'); return corps; } });
  const CMD = { id: '#1', statut: 'livré', transporteur: 'GLS', gls_livraison_etat: 'livre', tracking_transporteur: '6101' };
  const F1 = { id: 1, status: 'success', tracking_numbers: ['6101'] };
  const dep = (reponses, j, o = {}) => ({ fetch: mk(reponses, j), actif: true, avecEvenement: true, ...o });
  {
    const j = []; const r = await m.marquerLivreeAvec(dep([rep({ fulfillments: [F1] }), rep({ fulfillments: [F1] }), rep({}, true, 201)], j), 'B', {}, '55', CMD);
    test('chemin heureux : un seul événement posté', r.ok === true && j.filter((x) => x.startsWith('POST')).length === 1, j);
  }
  {
    const j = []; const r = await m.marquerLivreeAvec(dep([rep({ fulfillments: [F1] }), rep({}, false, 500)], j), 'B', {}, '55', CMD);
    test('relecture en échec : AUCUN événement envoyé, erreur remontée', !!r.error && j.filter((x) => x.startsWith('POST')).length === 0, [r, j]);
  }
  {
    const j = []; const r = await m.marquerLivreeAvec(dep([rep('ILLISIBLE')], j), 'B', {}, '55', CMD);
    test('réponse Shopify illisible : erreur à retenter (pas « déjà traitée »)', !!r.error && !r.skip, r);
  }
  {
    const j = []; const r = await m.marquerLivreeAvec(dep([rep({ nope: 1 })], j), 'B', {}, '55', CMD);
    test('réponse sans liste d\'expéditions : erreur à retenter', !!r.error, r);
  }
  {
    const j = []; const r = await m.marquerLivreeAvec(dep([rep({ fulfillments: [F1] })], j, { actif: false }), 'B', {}, '55', CMD);
    test('interrupteur éteint : aucun POST', r.skip === 'evenement livre eteint' && j.filter((x) => x.startsWith('POST')).length === 0);
  }
  {
    const j = []; const r = await m.marquerLivreeAvec(dep([rep({ fulfillments: [F1] })], j, { avecEvenement: false }), 'B', {}, '55', CMD);
    test('appel manuel par commande : jamais d\'événement (pas de concurrence avec la tâche planifiée)', /appel manuel/.test(r.skip) && j.filter((x) => x.startsWith('POST')).length === 0);
  }
  {
    const j = []; const [p1, p2] = await Promise.all([
      m.marquerLivreeAvec(dep([rep({ fulfillments: [F1] }), rep({ fulfillments: [F1] }), () => new Promise((ok) => setTimeout(() => ok(rep({}, true, 201)), 30))], j), 'B', {}, '55', CMD),
      m.marquerLivreeAvec(dep([rep({ fulfillments: [F1] }), rep({ fulfillments: [F1] }), rep({}, true, 201)], j), 'B', {}, '55', CMD)]);
    test('deux passages simultanés, même commande : un seul événement', j.filter((x) => x.startsWith('POST')).length === 1 && [p1, p2].some((x) => x.skip === 'deja en cours'), j);
  }
  {
    const j = []; const r = await m.marquerLivreeAvec(dep([rep({ fulfillments: [{ ...F1, shipment_status: 'delivered' }] })], j), 'B', {}, '55', CMD);
    test('déjà delivered : aucun POST', r.skip === 'deja traitee' && j.filter((x) => x.startsWith('POST')).length === 0);
  }
  {
    const j = []; const r = await m.marquerLivreeAvec(dep([rep({ fulfillments: [F1] }), rep({ fulfillments: [F1] }), rep({}, false, 500)], j), 'B', {}, '55', CMD);
    test('événement en échec : erreur remontée', !!r.error && /POST event/.test(r.error), r);
  }
  const src = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', 'shopify-fulfill', 'index.ts'), 'utf8').replace(/\r\n/g, '\n');
  test('RANOU : toujours notify_customer faux (le SMS suffit), pas de mail doublon à la création', /notify = false;/.test(src));
  test('création d\'expédition : existait déjà et n\'est PAS gouvernée par l\'interrupteur (seul l\'événement l\'est)', /POST fulfillment HTTP/.test(src) && !/EVENEMENT_LIVRE[^\n]*fulfillments\.json/.test(src));
  console.log('\n' + ok + ' OK, ' + ko + ' échec(s)'); process.exit(ko ? 1 : 0);
})();
