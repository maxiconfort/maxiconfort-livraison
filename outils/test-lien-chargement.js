// Banc v7.5.254 : 1. une commande rouverte puis enregistrée garde le lien produit, le nom et le prix de ses lignes ;
// 2. toutes les commandes sont lues (pages par identifiant), sans doublon ni trou, et rien n'est perdu si une page échoue.
// Usage : node outils/test-lien-chargement.js   (MX_HTML=<fichier> : rejouer sur une autre version, le banc doit y échouer)
// Vrai code extrait de maxiconfort-v7.html, bac à sable, données fictives, aucune connexion.
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(process.env.MX_HTML || path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
const tranche = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i); if (i < 0 || j < 0) throw new Error('introuvable : ' + a); return html.slice(i, j); };
const fonction = (s) => { const i = html.indexOf(s); if (i < 0) throw new Error('introuvable : ' + s); return html.slice(i, html.indexOf('\n}\n', i) + 2); };
let ok = 0, ko = 0; const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' — ' + JSON.stringify(d) : '')); } };
const copie = (x) => JSON.parse(JSON.stringify(x)), egal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- 1. FORMULAIRE ----------
function formulaire(produits) {
  const divs = [];
  class Select { constructor(o) { this.options = o; this._i = 0; } get value() { return this.options[this._i] ? this.options[this._i].value : ''; }
    set value(v) { this._i = this.options.findIndex((o) => o.value === v); } get selectedOptions() { return this.options[this._i] ? [this.options[this._i]] : []; }
    appendChild(o) { this.options.push(o); if (o.selected) this._i = this.options.length - 1; let s = this; Object.defineProperty(o, 'selected', { set(v) { if (v) s._i = s.options.indexOf(o); }, get() { return s.options[s._i] === o; }, configurable: true }); } }
  const champs = { 'f-remise-val': { value: '0' }, 'f-remise-type': { value: 'pct' }, 'f-total-display': { textContent: '' }, 'f-remise-display': { textContent: '', style: {} }, 'lignes-produits': {} };
  const b = { console, Math, Date, JSON, parseFloat, parseInt, String, Array, Object, Number, isNaN, isFinite, window: {}, commandes: [], produits, ligneCount: 0 };
  b.document = { getElementById: (id) => champs[id] || null, createElement: () => ({ value: '', textContent: '', dataset: {}, selected: false }),
    querySelectorAll: () => divs, querySelector: (s) => { const d = divs[divs.length - 1], m = /:last-child (.+)$/.exec(s); return m ? d.querySelector(m[1]) : d; } };
  vm.createContext(b);
  vm.runInContext(tranche('// AO-DEBUT', '// AO-FIN') + tranche('// ARR-DEBUT', '// ARR-FIN'), b);
  vm.runInContext(fonction('function recalcTotal() {') + fonction('function getLignesData() {'), b);
  b.ajouterLigne = () => { const c = { '.ligne-produit': new Select([{ value: '', textContent: '—', dataset: {} }].concat(produits.filter((p) => !b.aoEst(p) && b.venEst(p, produits)).map((p) => ({ value: p.id, textContent: p.nom + ' — ' + p.prix + ' €', dataset: {} })))),
    '.ligne-qte': { value: '1' }, '.ligne-remise': { value: '0' }, '.ligne-remise-type': { value: 'pct' }, '.ligne-sous-total': { textContent: '', style: {} } }; divs.push({ _c: c, querySelector: (s) => c[s] || null }); };
  const bloc = tranche("  if (c.lignes && c.lignes.length) {\n    c.lignes.forEach(function(l) {\n      ajouterLigne();", '  } else {\n    // Commande ancienne sans lignes') + '}';
  vm.runInContext('function _ouvrir(c) {' + bloc + '\n}', b);
  return { ouvrir: (lignes) => { divs.length = 0; b._ouvrir({ lignes: copie(lignes) }); b.recalcTotal(); }, lire: () => copie(b.getLignesData()), choisir: (i, v) => { divs[i]._c['.ligne-produit'].value = v; }, champ: (i, s, v) => { divs[i]._c[s].value = v; },
    texte: (i) => divs[i]._c['.ligne-produit'].selectedOptions[0].textContent, total: () => champs['f-total-display'].textContent.replace(/\s/g, ''), b };
}
const L = (id, nom, pu, q, rem, type) => { q = q || 1; const brut = pu * q, r = rem ? (type === 'eur' ? rem : brut * rem / 100) : 0; return { produitId: id, produit: nom, qte: q, prixUnit: pu, prixBrut: brut, remiseLigne: r, remiseVal: rem || 0, remiseType: type || 'pct', sousTotal: brut - r }; };
const catalogue = [
  { id: 'p1', nom: 'Matelas Fictif 140x190', prix: 200, stock: 5 }, { id: 'p2', nom: 'Sommier Fictif 140', prix: 100, stock: 5 },
  { id: 'anc', nom: 'Ancien Pack Fictif', prix: 379, ancienneOffre: true }, { id: 'nv', nom: 'Taie Fictive', prix: 20, vendable: false },
  { id: 'm1', nom: 'Nom Mixte Fictif', prix: 50 }, { id: 'm2', nom: 'Nom Mixte Fictif', prix: 60, ancienneOffre: true },
  { id: 'd1', nom: 'Lit Double Nom', prix: 300 }, { id: 'd2', nom: 'Lit Double Nom', prix: 310 },
];
console.log('\n1. COMMANDE ROUVERTE PUIS ENREGISTRÉE SANS TOUCHER AUX LIGNES');
{
  const f = formulaire(catalogue);
  const intact = (nom, l) => { f.ouvrir([l]); const r = f.lire(); test(nom, r.length === 1 && egal(r[0], l), r[0]); };
  intact('lien valable, nom différent du catalogue : lien, nom et prix gardés', L('p1', 'Matelas 140 (nom de la plateforme)', 189));
  intact('lien valable, même nom, prix de la commande différent : prix de la commande gardé', L('p1', 'Matelas Fictif 140x190', 150, 2, 10));
  intact('remise en euros et quantité 3 : gardées', L('p2', 'Sommier', 95, 3, 15, 'eur'));
  intact('nom d’un autre produit : le lien enregistré l’emporte', L('p2', 'Matelas Fictif 140x190', 100));
  intact('ancienne offre reliée : inchangée', L('anc', 'Ancien Pack Fictif', 299));
  intact('ancienne offre reliée sous un autre nom : inchangée', L('anc', 'Pack du site', 299));
  intact('produit non vendable relié : inchangé', L('nv', 'Taie Fictive', 19.9));
  intact('deux produits du même nom : le bon lien est gardé', L('d2', 'Lit Double Nom', 280));
  intact('identifiant inconnu du catalogue : gardé tel quel', L('retire', 'Produit retiré', 80));
  intact('identifiant inconnu mais nom reconnu : identifiant jamais remplacé', L('retire', 'Matelas Fictif 140x190', 80));
  intact('produit hors catalogue : inchangé', L('_custom_Objet libre', 'Objet libre', 45));
  intact('sans lien, nom porté par deux produits : jamais deviné', L(null, 'Lit Double Nom', 280));
  f.ouvrir([L(null, 'Nom Mixte Fictif', 55)]); test('même nom, un seul des deux produits proposé : rien n’est deviné', !['m1', 'm2'].includes(f.lire()[0].produitId), f.lire()[0]);
  f.ouvrir([L(null, 'MATELAS  fictif 140×190', 170)]); let r = f.lire()[0];
  test('sans lien, nom reconnu : lien ajouté, nom et prix de la commande gardés', r.produitId === 'p1' && r.produit === 'MATELAS  fictif 140×190' && r.prixUnit === 170 && r.sousTotal === 170, r);
  f.ouvrir([L('p1', 'Matelas A', 189), L('p1', 'Matelas B', 150), L('p2', 'Sommier', 90)]); r = f.lire();
  test('trois lignes dont deux du même produit : chacune garde ses valeurs', r.length === 3 && r[0].prixUnit === 189 && r[1].prixUnit === 150 && r[1].produit === 'Matelas B' && r[2].produitId === 'p2', r);
  test('total affiché = prix de la commande', f.total() === '429€', f.total());
  const vide = formulaire([]); vide.ouvrir([L('p1', 'Matelas A', 189)]); r = vide.lire()[0];
  test('catalogue pas encore chargé : lien gardé', r && r.produitId === 'p1' && r.prixUnit === 189, r);
}
console.log('\n2. LIGNE MODIFIÉE');
{
  const f = formulaire(catalogue); f.ouvrir([L('p1', 'Matelas du site', 189)]); f.champ(0, '.ligne-qte', '2'); f.champ(0, '.ligne-remise', '10'); let r = f.lire()[0];
  test('quantité et remise changées : lien, nom et prix unitaire gardés, montants recalculés', r.produitId === 'p1' && r.produit === 'Matelas du site' && r.prixUnit === 189 && r.qte === 2 && r.prixBrut === 378 && Math.abs(r.sousTotal - 340.2) < 0.001, r);
  f.ouvrir([L('p1', 'Matelas du site', 189)]); f.choisir(0, 'p2'); r = f.lire()[0];
  test('autre produit choisi : nom et prix du catalogue, comme avant', r.produitId === 'p2' && r.produit === 'Sommier Fictif 140' && r.prixUnit === 100, r);
  f.ouvrir([L('p1', 'Matelas du site', 189)]); f.choisir(0, 'p1'); r = f.lire()[0];
  test('même produit rechoisi dans la liste : nom et prix du catalogue', r.produitId === 'p1' && r.produit === 'Matelas Fictif 140x190' && r.prixUnit === 200, r);
  f.ouvrir([L('retire', 'Produit retiré', 80)]); f.champ(0, '.ligne-qte', '2'); r = f.lire()[0];
  test('identifiant inconnu, quantité changée : identifiant et prix gardés', r.produitId === 'retire' && r.prixUnit === 80 && r.sousTotal === 160, r);
}

// ---------- 2. CHARGEMENT ----------
// fausse base : applique le filtre id=gt., l'ordre, la limite et le plafond, comme PostgREST ; « avant » permet de la modifier entre deux pages
function base(lignes, o) {
  o = o || {}; const etat = { lignes: copie(lignes), pages: [], tournees: 0, minuteurs: 0 };
  const cache = o.cache ? { mx_commandes_cache: JSON.stringify(o.cache) } : {};
  const b = { console: { log() {}, warn() {} }, JSON, Math, Date, Number, String, Object, Array, parseFloat, parseInt, isNaN, isFinite, Promise, Error, encodeURIComponent, setTimeout: () => ++etat.minuteurs, clearTimeout() {},
    commandes: copie(o.memoire || []), tournees: [], caissesRemises: {}, nextCmdId: 1, CMD_SELECT_COLS: 'id,client,created_at,updated_at,statut', SUPABASE_URL: 'https://x.invalid', SUPABASE_KEY: 'k', toasts: [],
    localStorage: { getItem: (k) => cache[k] || null, setItem: (k, v) => { cache[k] = v; } }, AbortController: function () { this.signal = {}; this.abort = () => {}; },
    renderCmds() {}, renderDash() { b._vuPendant = b._vuPendant || []; b._vuPendant.push(b.commandes.length); }, renderTournees() {}, renderLivreur() {}, reconcilierTournees() { etat.reconcilie = true; }, document: { querySelector: () => null, getElementById: () => null },
    fetch: async (url) => {
      if (url.includes('/tournees?')) { etat.tournees++; return { ok: true, status: 200, headers: { get: () => null }, json: async () => [] }; }
      if (!url.includes('/commandes?')) return { ok: true, status: 200, headers: { get: () => null }, json: async () => [] };
      const n = etat.pages.length; etat.pages.push(url); if (o.avant) o.avant(n, etat, b);
      if (o.echec && o.echec[n]) { if (o.echec[n] === 'reseau') throw new Error('Failed to fetch'); return { ok: false, status: o.echec[n], headers: { get: () => null }, json: async () => ({ message: 'x' }) }; }
      const u = new URL(url), gt = u.searchParams.get('id'), ordre = u.searchParams.get('order');
      let l = etat.lignes.slice(); if (gt) l = l.filter((x) => x.id > gt.replace(/^gt\./, ''));
      l.sort(ordre === 'id.asc' ? (x, y) => (x.id < y.id ? -1 : 1) : (x, y) => (x.created_at < y.created_at ? 1 : -1));
      const total = l.length; l = copie(l.slice(0, Math.min(Number(u.searchParams.get('limit')) || 1e9, o.plafond || 1000)));
      return { ok: true, status: 200, headers: { get: (k) => (k === 'Content-Range' ? (l.length ? '0-' + (l.length - 1) : '*') + '/' + total : null) }, json: async () => l };
    } };
  b.toast = (t) => b.toasts.push(t); vm.createContext(b);
  vm.runInContext(tranche('var cmdTotalCount = 0;', 'var _pollingInterval = null;').replace(/^/, tranche('// CHARGE-DEBUT', '// CHARGE-FIN')), b);
  vm.runInContext(fonction('async function sbLoadAll() {'), b);
  b.cmdTempsReelStatut('SUBSCRIBED', 1); return { b, etat, cache };
}
const dateDe = (i) => new Date(Date.UTC(2026, 0, 1) + i * 3600000).toISOString();
const C = (i, s) => ({ id: '#' + i, client: 'Fictif ' + i, statut: s || (i % 50 ? 'livré' : 'en-attente'), created_at: dateDe(i), updated_at: dateDe(i) });
const N = (n) => Array.from({ length: n }, (_, k) => C(k + 1)), uniques = (l) => new Set(l.map((c) => c.id)).size;
(async () => {
  console.log('\n3. PLUS DE PLAFOND À 1 000 COMMANDES');
  for (const [n, pages] of [[0, 1], [1, 1], [999, 1], [1000, 1], [1001, 2], [1489, 2], [2000, 2], [2501, 3]]) {
    const { b, etat } = base(N(n)); await b.sbLoadAll();
    test(n + ' commandes : toutes lues en ' + pages + ' page(s), sans doublon', b.commandes.length === n && uniques(b.commandes) === n && etat.pages.length === pages && b.cmdChargementComplet === (n > 0), [b.commandes.length, etat.pages.length, b.cmdChargementComplet]);
  }
  { const { b, etat } = base(N(1489)); await b.sbLoadAll();
    test('ordre d’affichage gardé : la plus récente d’abord, la plus ancienne à la fin', b.commandes[0].id === '#1489' && (b.commandes[1488] || {}).id === '#1', [b.commandes[0].id]);
    test('total affiché = commandes lues, tout chargé, une seule lecture des tournées', b.cmdTotalCount === 1489 && b.cmdAllLoaded === true && etat.tournees === 1 && etat.reconcilie === true); }
  { const { b } = base(N(1489), { plafond: 400 }); await b.sbLoadAll(); test('base qui plafonne plus bas (400) : tout est lu quand même', b.commandes.length === 1489 && b.cmdChargementComplet === true, b.commandes.length); }
  { const l = N(1200); l.forEach((x) => { x.created_at = dateDe(1); }); const { b } = base(l); await b.sbLoadAll(); test('même date de création partout : ni doublon ni trou (départage par identifiant)', uniques(b.commandes) === 1200, uniques(b.commandes)); }

  console.log('\n4. LA BASE CHANGE PENDANT LA LECTURE');
  { const neuve = C(5000, 'en-attente'); const { b } = base(N(1489), { avant: (n, e, x) => { if (n === 1) { e.lignes.push(neuve); x.cmdRtRecu({ eventType: 'INSERT', new: neuve }); } } }); await b.sbLoadAll();
    test('commande créée entre deux pages : présente une seule fois, aucune autre perdue', b.commandes.length === 1490 && uniques(b.commandes) === 1490, b.commandes.length); }
  { const neuve = { ...C(3, 'en-attente'), id: '#0001' }; const { b } = base(N(1489), { avant: (n, e, x) => { if (n === 1) { e.lignes.push(neuve); x.cmdRtRecu({ eventType: 'INSERT', new: neuve }); } } }); await b.sbLoadAll();
    test('commande créée AVANT la position de lecture : ajoutée par le temps réel', b.commandes.length === 1490 && b.commandes.some((c) => c.id === '#0001'), b.commandes.length); }
  { const { b } = base(N(1489), { avant: (n, e, x) => { if (n === 1) { const p = e.lignes.find((c) => c.id === '#1'); e.lignes = e.lignes.filter((c) => c !== p); x.cmdRtRecu({ eventType: 'DELETE', old: { id: '#1' } }); } } }); await b.sbLoadAll();
    test('commande supprimée pendant la lecture : retirée, aucune autre sautée', b.commandes.length === 1488 && uniques(b.commandes) === 1488, b.commandes.length); }

  console.log('\n5. PAGE EN ÉCHEC : RIEN N’EST PERDU, LISTE NON DÉCLARÉE COMPLÈTE');
  for (const [nom, e] of [['base surchargée (503)', 503], ['refus (401)', 401], ['réseau coupé', 'reseau']]) {
    const mem = N(1489).map((c) => ({ ...c, _local: 1 })), { b, etat } = base(N(1489), { memoire: mem, cache: N(1000), echec: { 1: e } }); await b.sbLoadAll();
    test('2e page, ' + nom + ' : les 1 489 commandes en mémoire restent (ni copie de l’appareil, ni moitié de liste)', b.commandes.length === 1489 && b.commandes.every((c) => c._local === 1), b.commandes.length);
    test('2e page, ' + nom + ' : non complète, aucune tournée rapprochée', b.cmdChargementComplet === false && !etat.reconcilie && !b.toasts.some((t) => /chargée/.test(t)), b.toasts);
    if (e === 503) test('base surchargée : on s’arrête (tournées non demandées)', etat.tournees === 0);
  }
  { const { b } = base(N(1489), { memoire: N(1489), avant: (n, e) => { e.fige = true; } }); const vrai = b.fetch;
    b.fetch = (u) => vrai(u.replace(/&id=gt\.[^&]*/, '')); await b.sbLoadAll();
    test('filtre de page ignoré par la base : pas de boucle ni de doublon, commandes connues gardées, non complète', b.commandes.length === 1489 && uniques(b.commandes) === 1489 && b.cmdChargementComplet === false && b.cmdAllLoaded === false, [b.commandes.length, b.cmdAllLoaded]); }

  console.log('\n6. COPIE GARDÉE SUR L’APPAREIL');
  { const { b, cache } = base(N(1489)); await b.sbLoadAll(); const k = JSON.parse(cache.mx_commandes_cache);
    test('1 000 commandes au plus, dont TOUTES les non terminées (même anciennes)', k.length === 1000 && k.filter((c) => c.statut === 'en-attente').length === 29 && k.some((c) => c.id === '#50') && k[0].id === '#1489', k.length);
    test('la liste en mémoire n’est pas réduite', b.commandes.length === 1489);
    const d = base(N(1489), { cache: k }); await d.b.sbLoadAll(); test('démarrage : copie affichée d’abord, puis la liste entière', d.b._vuPendant[0] === 1000 && d.b.commandes.length === 1489, d.b._vuPendant);
    const e = base(N(1489), { cache: k, echec: { 0: 'reseau' } }); await e.b.sbLoadAll(); test('démarrage sans réseau : copie de l’appareil utilisée, non complète', e.b.commandes.length === 1000 && e.b.cmdChargementComplet === false); }
  { const { b } = base(N(1)), l = N(1300).map((c, i) => ({ id: c.id, statut: i % 10 ? 'en-attente' : 'livré' })), k = b.cmdPourCache(l);
    test('plus de 1 000 commandes non terminées : la copie ne dépasse jamais 1 000, les plus récentes gardées', k.length === 1000 && k.every((c) => c.statut === 'en-attente') && k[0].id === l[1].id, k.length); }
  test('toutes les écritures de la copie passent par la limite', !/setItem\('mx_commandes_cache', JSON\.stringify\(commandes\)\)/.test(html));
  console.log(`\nRÉSULTAT : ${ok} tests réussis, ${ko} échec(s)`); process.exitCode = ko ? 1 : 0;
})().catch((e) => { console.error('ERREUR :', e.stack || e.message); process.exit(1); });
