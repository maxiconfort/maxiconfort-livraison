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

console.log('\n5. RELECTURE DU DROPSHIPPING (succès, désactivation, échec, page laissée ouverte, limite 5 min)');
(async () => {
  const c2 = vm.createContext({ Date, _calls: 0 });
  let rep = [{ produit_id: 'd1', actif: true }, { produit_id: 'd2', actif: false }], rendus = 0, echec = false;
  c2.dropLire = () => { c2._calls++; return echec ? Promise.resolve(null) : Promise.resolve(rep); };
  c2.stkRender = () => { rendus++; };
  const el = { offsetParent: {} }; c2.document = { getElementById: (id) => (id === 'stk-alertes-wrap' ? el : null) };
  const mins = []; c2.setInterval = (f, ms) => { mins.push([f, ms]); return mins.length; };
  vm.runInContext(html.slice(i, j), c2);
  const lire = async () => { vm.runInContext('stkChargerDrop()', c2); await new Promise((r) => setTimeout(r, 20)); };
  const vieillir = () => vm.runInContext('_stkDrop.at = Date.now() - 301000', c2);
  const ids = () => JSON.stringify(vm.runInContext('_stkDrop.ids', c2));
  await lire();
  test('première lecture : seules les fiches ACTIVES sont retenues, page redessinée', c2._calls === 1 && ids() === '{"d1":true}' && rendus === 1);
  await lire();
  test('relecture dans les 5 minutes : aucune nouvelle lecture', c2._calls === 1);
  vm.runInContext('_stkDrop.at = Date.now() - 299000', c2); await lire();
  test('encore 299 s après la dernière lecture : toujours aucune nouvelle lecture (la limite est bien 5 minutes)', c2._calls === 1);
  vieillir(); rep = [{ produit_id: 'd1', actif: false }]; await lire();
  test('référence DÉSACTIVÉE dans la base : retirée de la liste, page redessinée (reclassée en rupture)', ids() === '{}' && rendus === 2);
  vieillir(); rep = [{ produit_id: 'd1', actif: true }]; await lire();
  test('référence réactivée : de nouveau classée dropshipping', ids() === '{"d1":true}' && rendus === 3);
  vieillir(); echec = true; await lire();
  test('lecture en échec APRÈS un succès : liste VIDÉE et page redessinée (retour au classement d\'avant)', ids() === '{}' && rendus === 4);
  vieillir(); echec = false; rep = [{ produit_id: 'd1', actif: true }]; await lire();
  test('retour du réseau : liste reconstruite', ids() === '{"d1":true}' && rendus === 5);
  vm.runInContext('stkMinuteur(); stkMinuteur();', c2);
  test('minuteur : un seul, toutes les 5 minutes', mins.length === 1 && mins[0][1] === 300000);
  vieillir(); rep = []; const nAv = c2._calls; mins[0][0](); await new Promise((r) => setTimeout(r, 20));
  test('page Stock laissée ouverte : le minuteur relit et la désactivation est prise en compte sans action de l\'utilisateur', c2._calls === nAv + 1 && ids() === '{}');
  el.offsetParent = null; vieillir(); const nM = c2._calls; mins[0][0]();
  test('page Stock non affichée : le minuteur ne lit rien', c2._calls === nM);
  c2.document = { getElementById: () => null }; vieillir(); mins[0][0]();
  test('page absente : rien non plus', c2._calls === nM);
  console.log('\n' + ok + ' OK, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
