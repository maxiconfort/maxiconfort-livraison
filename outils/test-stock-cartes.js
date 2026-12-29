// Banc de la page Stock en cartes repliées (v7.5.248) : classement ruptures / stock bas / dropshipping, état conservé, échappement.
// Usage : node outils/test-stock-cartes.js — valeurs FICTIVES (dépôt PUBLIC).
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
const i = html.indexOf('// STOCK-CARTES —'), j = html.indexOf('// STOCK-CARTES-FIN');
if (i < 0 || j < i) { console.error('bloc STOCK-CARTES introuvable'); process.exit(2); }
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };
const ctx = vm.createContext({ Date });
vm.runInContext(html.slice(i, j), ctx);
const rendre = (a, d, o) => { ctx.__a = a; ctx.__d = d; ctx.__o = o; return vm.runInContext('stkAlertesHtml(__a, __d, __o)', ctx); };
const P = (id, nom, stock, seuil) => ({ id, nom, stock, seuil });
const A = [P('a1', 'Matelas fictif A', 0, 2), P('a2', 'Sommier fictif B', 1, 2), P('d1', 'Lit coffre fictif (dropshipping)', 0, 2), P('a3', 'Matelas fictif C', 0, 2)];
const D = { d1: true };

console.log('\n1. CLASSEMENT');
let h = rendre(A, D, {});
const compte = (re) => (h.match(re) || []).length;
test('trois cartes : ruptures (2), stock bas (1), dropshipping (1)', /Ruptures à réapprovisionner<\/span><span>2 ▾/.test(h) && /Stock bas<\/span><span>1 ▾/.test(h) && /Dropshipping — acheté au jour le jour<\/span><span>1 ▾/.test(h), h.slice(0, 200));
test('le lit en dropshipping à 0 n\'est PAS dans les ruptures', (() => { const r = h.split('<details')[1]; return !r.includes('Lit coffre fictif') && r.includes('Matelas fictif A') && r.includes('Matelas fictif C'); })());
test('le lit en dropshipping est dans la carte grise avec la note « 0 est normal »', (() => { const g = h.split('<details')[3]; return g.includes('Lit coffre fictif') && /0 » est normal/.test(g) && /var\(--bg2\)/.test(g); })());
test('aucune alerte rouge pour le dropshipping seul : pas de carte « Ruptures » s\'il n\'y a que du dropshipping', (() => { const x = rendre([P('d1', 'Lit fictif', 0, 2)], D, {}); return !/Ruptures à réapprovisionner/.test(x) && /Dropshipping/.test(x); })());
test('aucune alerte : rien d\'affiché', rendre([], D, {}) === '');
test('sans liste de dropshipping connue (lecture en échec) : tout reste classé comme avant (rupture / stock bas)', (() => { const x = rendre(A, null, {}); return /Ruptures à réapprovisionner<\/span><span>3 ▾/.test(x) && !/Dropshipping/.test(x); })());

console.log('\n2. REPLIÉ PAR DÉFAUT, ÉTAT CONSERVÉ');
test('toutes les cartes repliées par défaut', compte(/<details open/g) === 0 && compte(/<details/g) === 3);
test('carte « rup » ouverte si l\'état le dit, les autres restent repliées', (() => { const x = rendre(A, D, { rup: true }); return (x.match(/<details open/g) || []).length === 1 && /^<details open/.test(x); })());
test('l\'état est mémorisé AU CLIC (synchrone), sans ontoggle', /onclick="_stkOuverts\.rup = !this\.parentNode\.open"/.test(h) && !/ontoggle/.test(h));
test('le clic met à jour l\'état partagé', (() => { ctx._stkOuverts.rup = false; vm.runInContext('(function(){ _stkOuverts.rup = !this.parentNode.open }).call({ parentNode: { open: false } })', ctx); const a = ctx._stkOuverts.rup; vm.runInContext('(function(){ _stkOuverts.rup = !this.parentNode.open }).call({ parentNode: { open: true } })', ctx); return a === true && ctx._stkOuverts.rup === false; })());

console.log('\n3. SÛRETÉ');
test('nom ou identifiant piégé : échappé, aucun HTML injecté', (() => { const x = rendre([P("x'\"<b>", '<img src=x onerror=alert(1)>', 0, 2)], {}, {}); return !/<img/.test(x) && !/<b>/.test(x) && /&lt;img/.test(x); })());
test('bouton « Ajuster » : l\'identifiant passe par data-id, AUCUN JavaScript construit avec lui', /data-id="a1" onclick="ouvrirAjustement\(this\.dataset\.id\)"/.test(h));
test('identifiant piégé : absent de tout attribut onclick, et le clic reçoit la valeur BRUTE (décodée) sans sortir de la chaîne', (() => {
  const piege = "x');alert(1);('"; const x = rendre([P(piege, 'Fiche fictive', 0, 2)], {}, {});
  const onclicks = x.match(/onclick="[^"]*"/g) || [];
  const m = /data-id="([^"]*)" onclick="([^"]*)"/.exec(x); if (!m) return false;
  const decode = (v) => v.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  let recu = null; const c3 = vm.createContext({ ouvrirAjustement: (v) => { recu = v; } });
  vm.runInContext('(function(){ ' + decode(m[2]) + ' }).call({ dataset: { id: ' + JSON.stringify(decode(m[1])) + ' } })', c3);
  return onclicks.every((o) => !o.includes('alert')) && recu === piege;
})());
test('plus de gros bouton « Réapprovisionner » répété à chaque ligne', !/Réapprovisionner<\/button>/.test(h));

console.log('\n4. DANS L\'APPLI');
test('stkRender utilise stkAlertesHtml avec la liste du dropshipping', /stk-alertes-wrap'\)\.innerHTML = stkAlertesHtml\(alertList, _stkDrop\.ids, _stkOuverts\)/.test(html));
test('le KPI « Ruptures » ne compte plus le dropshipping', /const ruptures = physiques\.filter\(p => p\.stock === 0 && !_stkDrop\.ids\[p\.id\]\)\.length/.test(html));
test('relecture du dropshipping : table drop_produits seulement (colonnes produit_id, actif)', /dropLire\('drop_produits', 'select=produit_id,actif'\)/.test(html));

console.log('\n4 bis. BARRES DE STOCK (v7.5.249)');
{
  const a = html.indexOf("var encStockCat = '';"), z = html.indexOf('function encSimpleRendre() {', a);
  const el = { innerHTML: '', sc: null, querySelector() { if (!/class="enc-barres"/.test(this.innerHTML)) return null; return this.sc && this.sc.de === this.innerHTML ? this.sc : (this.sc = { de: this.innerHTML, scrollLeft: 0 }); } };
  let absent = false, erreurs = 0;
  const cb = vm.createContext({ Date, console: { error: () => { erreurs++; } }, document: { getElementById: (id) => (id === 'stk-barres-wrap' && !absent ? el : null) } });
  vm.runInContext(html.slice(a, z) + '\nvar dropEchap = stkEchappe;\n' + html.slice(i, j), cb);
  const L = [{ id: 'm1', nom: 'Matelas fictif 90x190', cat: 'Matelas', stock: 8, seuil: 2 }, { id: 'm2', nom: 'Matelas fictif 140x190', cat: 'Matelas', stock: 0, seuil: 2 }, { id: 's1', nom: 'Sommier fictif 90x190', cat: 'Sommier', stock: 1, seuil: 2 },
    { id: 'd1', nom: 'Lit fictif 140x190', cat: 'Lit', stock: 0, seuil: 2 }, { id: 'd2', nom: 'Lit fictif 160x200', cat: 'Lit', stock: 5, seuil: 2 }, { id: 'e1', nom: 'Ensemble fictif', cat: 'Ensemble', stock: 3, seuil: 1, composants: [{ id: 'm1' }] }];
  const avant = JSON.stringify(L);
  const tracer = (l) => { cb.__l = l; vm.runInContext('stkBarresRendre(__l)', cb); return el.innerHTML; };
  const nb = (x) => (x.match(/flex:0 0 92px/g) || []).length;
  let x = tracer(L);
  test('une barre par produit physique, ensembles écartés', nb(x) === 5, nb(x));
  test('dropshipping pas encore lu : classement d\'origine (2 ruptures)', /2 en rupture/.test(x) && !/en dropshipping/.test(x));
  vm.runInContext('_stkDrop.ids = { d1: true, d2: true }', cb); x = tracer(L);
  test('dropshipping à 0 : gris, compté à part, plus dans les ruptures (même règle que le compteur du haut)', /1 en rupture/.test(x) && /1 sous le seuil/.test(x) && />1 en dropshipping</.test(x));
  test('dropshipping avec du stock : barre verte normale', (x.match(/background:#34C759/g) || []).length === 2 && (x.match(/background:#C7C7CC/g) || []).length === 1);
  [1, 2].forEach((q) => { const y = tracer([{ id: 'd1', nom: 'Lit fictif 140x190', cat: 'Lit', stock: q, seuil: 2 }]);
    test('dropshipping avec ' + q + ' en stock pour un seuil de 2 : barre VERTE, ni orange ni gris, ni « sous le seuil » ni « en dropshipping »', /background:#34C759/.test(y) && !/#FF9500|#C7C7CC|sous le seuil|en dropshipping/.test(y));
    test('… et absent des cartes d\'alerte (stock ' + q + ')', rendre([P('d1', 'Lit fictif', q, 2)], D, {}) === ''); });
  test('même stock sans dropshipping : reste orange, sous le seuil', (() => { const y = tracer([{ id: 'zz', nom: 'Lit fictif', cat: 'Lit', stock: 1, seuil: 2 }]); return /background:#FF9500/.test(y) && /1 sous le seuil/.test(y); })());
  test('compteurs du haut : même règle (en stock dès 1 pièce, jamais « stock bas »)', (() => {
    const deb = html.indexOf('  const dispo    = physiques'), fin = html.indexOf('\n', html.indexOf('  const ruptures = physiques')); if (deb < 0 || fin < deb) return false;
    const f = new Function('physiques', '_stkDrop', 'stkChargerDrop', html.slice(deb, fin) + '\nreturn [dispo, alertes, ruptures].join();');
    return f([P('d1', '', 1, 2), P('d2', '', 0, 2), P('a', '', 1, 2), P('b', '', 0, 2), P('c', '', 9, 2)], { ids: { d1: true, d2: true } }, () => {}) === '2,1,1'; })());
  test('pas de second filtre de catégorie, pas de lien vers la page où l\'on est déjà', !/<select/.test(x) && !/Ouvrir l'inventaire/.test(x));
  test('balises équilibrées (la carte est bien fermée)', (x.match(/<div/g) || []).length === (x.match(/<\/div>/g) || []).length);
  test('Encaissements : même règle du dropshipping, filtre et lien gardés', (() => { cb.__l = L; const e = vm.runInContext("encStockBarresHtml(__l, '', { drop: _stkDrop.ids })", cb); return /<select/.test(e) && /Ouvrir l'inventaire/.test(e) && /1 en rupture/.test(e) && />1 en dropshipping</.test(e) && (e.match(/<div/g) || []).length === (e.match(/<\/div>/g) || []).length; })());
  el.querySelector('.enc-barres').scrollLeft = 240; tracer(L);
  test('défilement horizontal gardé quand la page se redessine', el.querySelector('.enc-barres').scrollLeft === 240);
  x = tracer([L[5]]);
  test('filtre « Ensemble » : message clair, aucune barre', nb(x) === 0 && /Les ensembles sont dans le tableau/.test(x));
  test('nom piégé échappé', !/<img/.test(tracer([{ id: 'p', nom: '<img src=x onerror=alert(1)>', cat: 'Lit', stock: 1, seuil: 1 }])));
  test('la liste n\'est jamais modifiée', JSON.stringify(L) === avant);
  absent = true; test('emplacement absent : aucune erreur', (() => { tracer(L); return erreurs === 0; })()); absent = false;
  vm.runInContext('encStockBarresHtml = function() { throw new Error("x"); }', cb);
  test('erreur d\'affichage : journalisée, l\'inventaire continue', tracer(L) === '' && erreurs === 1);
  test('branché dans stkRender sur la liste FILTRÉE, et présent dans la page Stock', /stkBarresRendre\(list\);/.test(html) && /id="stk-barres-wrap"/.test(html.slice(html.indexOf('id="p-stock"'), html.indexOf('id="p-arrivages"'))));
}

console.log('\n4 ter. VRAI stkRender : la recherche et la catégorie de la page changent les barres');
function pageStock(source) {
  const els = {}, el = (id) => els[id] || (els[id] = { value: '', innerHTML: '', textContent: '', style: {}, querySelector: () => null, after: () => {} });
  const cp = vm.createContext({ Date, console, document: { getElementById: (id) => (id === 'stk-footer' ? null : el(id)), createElement: () => ({ style: {} }), querySelectorAll: () => [] }, role: 'admin', commandes: [], ARR_ETAT: { entrant: {}, revients: {} }, stkMouvements: [],
    getStockDispo: (p) => p.stock, aoEst: () => false, venEst: () => true, aoBadge: () => '', venBadge: () => '', arrEsc: (s) => s, produitsRefusesAfficher: () => {},
    produits: [{ id: 'm1', nom: 'Matelas fictif 90x190', cat: 'Matelas', stock: 8, seuil: 2, prix: 1 }, { id: 'm2', nom: 'Matelas fictif 140x190', cat: 'Matelas', stock: 0, seuil: 2, prix: 1 }, { id: 's1', nom: 'Sommier fictif 90x190', cat: 'Sommier', stock: 1, seuil: 2, prix: 1 }, { id: 'x1', nom: 'Matelas masqué 90x190', cat: 'Matelas', stock: 4, seuil: 1, prix: 1, actif: false }] });
  const a = source.indexOf("var encStockCat = '';"), z = source.indexOf('function encSimpleRendre() {', a), r = source.indexOf('// STOCK-CARTES —'), f = source.indexOf('function stkFilter() {');
  if ([a, z, r, f].some((n) => n < 0)) throw new Error('extraction stkRender');
  vm.runInContext(source.slice(a, z) + source.slice(r, f) + 'function stkFilter() { stkRender(); }\nvar dropEchap = stkEchappe;', cp);
  return (recherche, categorie) => {
    el('stk-search').value = recherche; el('stk-cat-filter').value = categorie;
    try { vm.runInContext('stkFilter()', cp); } catch (e) { cp.derniereErreur = e; }
    return { noms: [...el('stk-barres-wrap').innerHTML.matchAll(/title="([^"]*?) — /g)].map((m) => m[1]).join(' | '), kpi: el('stk-kpi-total').textContent, rup: el('stk-kpi-rupture').textContent, err: cp.derniereErreur && cp.derniereErreur.message };
  };
}
{
  const p = pageStock(html); let r = p('', '');
  test('sans filtre : les 3 produits visibles, la fiche masquée écartée', r.noms === 'Matelas fictif 90x190 | Matelas fictif 140x190 | Sommier fictif 90x190', r);
  r = p('', 'Sommier'); test('catégorie « Sommier » : une seule barre', r.noms === 'Sommier fictif 90x190', r);
  r = p('90x190', ''); test('recherche « 90x190 » : les deux produits concernés', r.noms === 'Matelas fictif 90x190 | Sommier fictif 90x190', r);
  r = p('90X190', 'Matelas'); test('recherche ET catégorie ensemble', r.noms === 'Matelas fictif 90x190', r);
  test('les compteurs du haut restent sur TOUT le stock pendant un filtre (inchangé)', r.kpi === 3 && r.rup === 1, r);
  r = p('introuvable', ''); test('recherche sans résultat : aucune barre', r.noms === '', r);
  r = p('', ''); test('filtres effacés : toutes les barres reviennent', r.noms.split(' | ').length === 3, r);
  test('preuve par l\'erreur : si les barres recevaient la liste NON filtrée, le test le verrait', pageStock(html.replace('stkBarresRendre(list);', 'stkBarresRendre(visibles);'))('', 'Sommier').noms !== 'Sommier fictif 90x190');
  test('stkRender va au bout sans erreur', !r.err, r.err);
}

console.log('\n4 quater. PAGE ENCAISSEMENTS (v7.5.250) : carte redessinée seule quand la liste du dropshipping change');
(function() {
  const mk = () => ({ innerHTML: '', offsetParent: {}, sc: null, querySelector() { if (!/class="enc-barres"/.test(this.innerHTML)) return null; return this.sc && this.sc.de === this.innerHTML ? this.sc : (this.sc = { de: this.innerHTML, scrollLeft: 0 }); } });
  const els = { 'enc-stock-wrap': mk(), 'enc-simple': { innerHTML: 'CAISSE' } };
  const ce = vm.createContext({ Date, console: { error() {} }, document: { getElementById: (id) => els[id] || null }, stkRender() {}, produits: [{ id: 'd1', nom: 'Lit fictif 140x190', cat: 'Lit', stock: 0, seuil: 2 }, { id: 'm2', nom: 'Matelas fictif 90x190', cat: 'Matelas', stock: 0, seuil: 2 }] });
  const a = html.indexOf("var encStockCat = '';"), z = html.indexOf('function encSimpleRendre() {', a);
  vm.runInContext(html.slice(a, z) + html.slice(i, j) + '\nvar dropEchap = stkEchappe;', ce);
  const w = els['enc-stock-wrap'];
  vm.runInContext('encStockRedessiner()', ce);
  test('avant lecture : 2 en rupture', /2 en rupture/.test(w.innerHTML));
  w.querySelector('.enc-barres').scrollLeft = 90;
  vm.runInContext('_stkDrop.ids = { d1: true }; encStockRedessiner()', ce);
  test('après lecture : 1 en rupture, 1 en dropshipping', /1 en rupture/.test(w.innerHTML) && />1 en dropshipping</.test(w.innerHTML));
  test('défilement gardé, reste de la page Encaissements non touché', w.querySelector('.enc-barres').scrollLeft === 90 && els['enc-simple'].innerHTML === 'CAISSE');
  vm.runInContext("encStockCat = 'Matelas'; encStockRedessiner()", ce);
  test('la catégorie choisie est gardée', /1 produit · Matelas/.test(w.innerHTML) && !/en dropshipping/.test(w.innerHTML));
  delete els['enc-stock-wrap'];
  test('page Encaissements jamais ouverte : aucune erreur', (() => { try { vm.runInContext('encStockRedessiner()', ce); return true; } catch (e) { return false; } })());
  const enc = html.slice(html.indexOf('function encSimpleRendre() {'), html.indexOf('function dropBeneficeRelire()'));
  test('lecture demandée à l\'ouverture d\'Encaissements, seulement après le contrôle administrateur', enc.indexOf("role !== 'admin'") > 0 && enc.indexOf('stkChargerDrop()') > enc.indexOf("role !== 'admin'"));
})();

console.log('\n5. RELECTURE DU DROPSHIPPING (horloge simulée : calendrier RÉEL du chargement et des échéances)');
// Les minuteries et les réponses de la base passent par la même horloge : aucune date de lecture n'est modifiée à la main.
function banc() {
  let t0 = 1000000, n = 0, file = [];
  const b = { lectures: [], rendus: 0, latence: 100, rep: [{ produit_id: 'd1', actif: true }, { produit_id: 'd2', actif: false }], mode: 'ok', el: { offsetParent: {} } };
  const poser = (f, ms) => { file.push({ id: ++n, a: t0 + ms, f }); return n; };
  const c = vm.createContext({
    Date: { now: () => t0 }, setTimeout: poser, clearTimeout: (id) => { file = file.filter((x) => x.id !== id); },
    document: { getElementById: (id) => (id === 'stk-alertes-wrap' ? b.el : id === 'enc-stock-wrap' ? b.enc : id === 'tdb-contenu' ? b.tdb : null) }, chargeEnPause: () => !!b.pause, chargeOngletCache: () => !!b.cache, tdbVisible: () => !!(b.tdb && b.tdb.offsetParent),
    tdbRendre: () => { b.tdbRendus = (b.tdbRendus || 0) + 1; vm.runInContext('stkChargerDrop()', c); }, encStockRedessiner: () => { b.encRendus = (b.encRendus || 0) + 1; },
    stkRender: () => { b.rendus++; vm.runInContext('stkChargerDrop()', c); },
    dropLire: () => { b.lectures.push(t0); const rep = b.rep, mode = b.mode;
      return new Promise((ok2, non) => { if (mode === 'muet') return; poser(() => (mode === 'rejet' ? non(new Error('x')) : ok2(mode === 'echec' ? null : rep)), b.latence); }); }
  });
  vm.runInContext('var _chargeToutVol = false;' + html.slice(i, j), c);
  const vider = () => new Promise((r) => setImmediate(r));
  b.volComplet = (v) => vm.runInContext('_chargeToutVol = ' + v, c); b.refuse = () => vm.runInContext('stkProgrammer(30000, stkRelire)', c);
  b.t = () => t0; b.enAttente = () => file.length;
  b.ouvrir = async () => { vm.runInContext('stkChargerDrop()', c); await vider(); };
  b.avancer = async (ms) => { const fin = t0 + ms; for (;;) { file.sort((x, y) => x.a - y.a || x.id - y.id); if (!file.length || file[0].a > fin) break; const x = file.shift(); t0 = x.a; x.f(); await vider(); } t0 = fin; await vider(); };
  b.ids = () => JSON.stringify(vm.runInContext('_stkDrop.ids', c));
  return b;
}
(async () => {
  let b = banc(); const d = b.t(); await b.ouvrir(); await b.avancer(100);
  test('première lecture : seules les fiches ACTIVES sont retenues, page redessinée', b.lectures.length === 1 && b.ids() === '{"d1":true}' && b.rendus === 1);
  b.rep = [{ produit_id: 'd1', actif: false }];
  await b.avancer(299999);
  test('juste avant 5 min après la FIN de la lecture : aucune nouvelle lecture', b.lectures.length === 1, b.lectures);
  await b.avancer(1);
  test('5 min après la fin de la lecture : relue À CE MOMENT, pas au tour suivant (10 min)', b.lectures.length === 2 && b.lectures[1] === d + 100 + 300000, b.lectures);
  await b.avancer(100);
  test('référence DÉSACTIVÉE : prise en compte sans action de l\'utilisateur (reclassée en rupture)', b.ids() === '{}' && b.rendus === 2);
  await b.avancer(3600000);
  test('page ouverte une heure de plus : une lecture toutes les 5 min, aucun tour sauté', b.lectures.slice(1).every((x, k2) => x - b.lectures[k2] === 300100) && b.lectures.length === 13, b.lectures.length);
  test('une seule échéance en attente', b.enAttente() === 1, b.enAttente());

  b = banc(); await b.ouvrir(); await b.ouvrir(); await b.avancer(100); await b.ouvrir(); await b.avancer(200000); await b.ouvrir();
  test('redessins pendant ou après la lecture : aucune lecture en plus', b.lectures.length === 1);

  for (const mode of ['echec', 'rejet']) {
    b = banc(); await b.ouvrir(); await b.avancer(100); b.mode = mode; await b.avancer(300100);
    test('lecture en ' + mode + ' APRÈS un succès : liste VIDÉE et page redessinée', b.ids() === '{}' && b.rendus === 2);
    b.mode = 'ok'; await b.avancer(300100);
    test('après ' + mode + ' : relue 5 min plus tard, liste reconstruite', b.ids() === '{"d1":true}' && b.lectures.length === 3);
  }

  b = banc(); await b.ouvrir(); await b.avancer(100); b.mode = 'muet'; await b.avancer(300000 + 60000);
  test('base qui ne répond jamais : abandon après 1 min, liste vidée', b.lectures.length === 2 && b.ids() === '{}');
  b.mode = 'ok'; await b.avancer(300100);
  test('puis relecture normale 5 min plus tard (jamais bloquée)', b.lectures.length === 3 && b.ids() === '{"d1":true}');
  b = banc(); b.latence = 90000; await b.ouvrir(); await b.avancer(90000);
  test('réponse arrivée après l\'abandon : ignorée', b.ids() === '{}' && b.rendus === 0);

  b = banc(); await b.ouvrir(); await b.avancer(100); b.el.offsetParent = null; await b.avancer(3600000);
  test('page Stock non affichée : rien n\'est lu', b.lectures.length === 1);
  b.el.offsetParent = {}; await b.avancer(30000);
  test('page de nouveau affichée : relue sous 30 s', b.lectures.length === 2);
  b = banc(); b.el.offsetParent = null; b.enc = { offsetParent: {} }; await b.ouvrir(); await b.avancer(100);
  test('Encaissements : première lecture, sa carte est redessinée', b.encRendus === 1);
  b.rep = []; await b.avancer(300100);
  test('Encaissements seule à l\'écran : relue 5 min après aussi, carte redessinée', b.lectures.length === 2 && b.encRendus === 2);
  b.enc.offsetParent = null; await b.avancer(900000);
  test('aucune des deux pages à l\'écran : rien n\'est lu', b.lectures.length === 2);
  b = banc(); b.el.offsetParent = null; b.tdb = { offsetParent: {} }; await b.ouvrir(); await b.avancer(100);
  test('Tableau de bord affiché : redessiné une fois à l\'arrivée de la liste, sans boucle de lectures', b.tdbRendus === 1 && b.lectures.length === 1);
  await b.avancer(300100);
  test('liste identique 5 min après : relue, tableau NON redessiné pour rien', b.lectures.length === 2 && b.tdbRendus === 1);
  b.pause = true; await b.avancer(900000);
  test('base en pause (surcharge) : aucune lecture', b.lectures.length === 2);
  b.pause = false; await b.avancer(30000);
  test('fin de la pause : relue sous 30 s', b.lectures.length === 3);
  b.cache = true; await b.avancer(900000);
  test('onglet du navigateur caché : aucune lecture', b.lectures.length === 3);
  b.cache = false; await b.avancer(30000);
  test('onglet de nouveau visible : relue sous 30 s', b.lectures.length === 4);
  b.volComplet(true); await b.avancer(900000);
  test('chargement complet des commandes en cours : aucune lecture', b.lectures.length === 4);
  b.volComplet(false); await b.avancer(30000);
  test('chargement complet terminé : relue sous 30 s', b.lectures.length === 5);
  { // tout premier essai refusé parce que l'onglet est caché (réserve Codex sur 06f4b1d)
    const f = banc(); f.el.offsetParent = null; f.tdb = { offsetParent: {} }; f.cache = true; f.refuse(); await f.avancer(600000);
    test('premier essai refusé, onglet toujours caché : JAMAIS de lecture malgré le refus', f.lectures.length === 0);
    f.cache = false; await f.avancer(30000);
    test('puis onglet visible : première lecture sous 30 s', f.lectures.length === 1); }
  b.tdb.offsetParent = null; const nT = b.lectures.length; b.rep = []; await b.avancer(900000);
  test('Tableau de bord quitté : plus de lecture', b.lectures.length === nT);
  b = banc(); await b.ouvrir(); await b.avancer(100); b.el.offsetParent = null; await b.avancer(300000); b.el.offsetParent = {}; await b.avancer(30000);
  const el = b.el; b.el = null; await b.avancer(900000);
  test('élément absent : rien n\'est lu, aucune erreur', b.lectures.length === 2 && !!el);
  console.log('\n' + ok + ' OK, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
