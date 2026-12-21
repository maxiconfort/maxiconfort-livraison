// Banc « Optimiser tournée : ordre enregistré / proposition » (v7.5.242, 21/12/2026). Usage : node outils/test-optim-comparaison.js
// Extrait le VRAI code de maxiconfort-v7.html dans un bac à sable. VALEURS FICTIVES (dépôt PUBLIC). La comparaison est en LECTURE SEULE.
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' — ' + JSON.stringify(d).slice(0, 400) : '')); } };
const tr = (d, f) => { const i = html.indexOf(d), j = html.indexOf(f, i); if (i < 0 || j < 0) throw new Error('introuvable ' + d); return html.slice(i, j); };
const el = { innerHTML: '' };
const ctx = vm.createContext({ document: { getElementById: (id) => (id === 'optim-comparaison' ? el : null) }, console, optimStopsOrig: [], optimStops: [] });
vm.runInContext(tr('function arrEsc(', '\n') + '\n' + tr('function optimCleStop(', '// ── RENDER ──'), ctx);
const S = (id, client, admin) => ({ cmdId: id, client, adresse: 'Rue fictive ' + id, ordreAdmin: !!admin });
const run = (orig, prop) => { ctx.optimStopsOrig = orig; ctx.optimStops = prop; vm.runInContext('optimRendreComparaison()', ctx); return el.innerHTML; };

console.log('\n1. MÊME ORDRE');
const A = [S('c1', 'Client A', true), S('c2', 'Client B', true), S('c3', 'Client C', true)];
let h = run(A, A.map(s => Object.assign({}, s)));
test('message « même ordre » et aucune ligne différente', h.includes('même ordre') && !h.includes('place(s) différente'), h.slice(0, 200));
test('ordre figé par l\'administrateur signalé', h.includes('choisi par l\'administrateur : l\'ordre automatique'));

console.log('\n2. ORDRE DIFFÉRENT (T-196 fictive : 6 arrêts, la proposition déplace deux arrêts)');
const T = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].map((id, i) => S(id, 'Client ' + 'ABCDEF'[i], true));
const P = [T[0], T[2], T[1], T[3], T[5], T[4]].map(s => Object.assign({}, s));
h = run(T, P);
test('4 places différentes annoncées', h.includes('4 place(s) différente(s)'), h.slice(0, 300));
test('« l\'ordre enregistré reste en vigueur » affiché', h.includes('reste en vigueur'));
test('« était n° 2 » pour l\'arrêt déplacé', h.includes('était n° 2') && h.includes('était n° 3'));
test('les deux colonnes sont présentes', h.includes('Ordre enregistré (en vigueur)') && h.includes('Proposition'));

console.log('\n3. LECTURE SEULE');
const avant = JSON.stringify([ctx.optimStopsOrig, ctx.optimStops]);
run(ctx.optimStopsOrig, ctx.optimStops);
test('ni l\'ordre enregistré ni la proposition ne sont modifiés par l\'affichage', JSON.stringify([ctx.optimStopsOrig, ctx.optimStops]) === avant);
test('aucune sauvegarde ni appel réseau dans le code de comparaison', !/sbSave|fetch\(|localStorage|\.upsert/.test(tr('function optimCleStop(', '// ── RENDER ──')));

console.log('\n4. CAS LIMITES');
test('ordre non figé : message « peut le calculer »', run([S('c1', 'A', false), S('c2', 'B', false)], [S('c1', 'A'), S('c2', 'B')]).includes('peut le calculer'));
test('ordre figé en partie signalé', run([S('c1', 'A', true), S('c2', 'B', false)], [S('c1', 'A'), S('c2', 'B')]).includes('une partie des arrêts'));
test('tournée vide : rien d\'affiché', run([], []) === '');
test('un arrêt en plus dans la proposition ne plante pas', run([S('c1', 'A')], [S('c1', 'A'), S('c2', 'B')]).includes('1 place(s) différente(s)'));
h = run([S('c1', '<img src=x onerror=alert(1)>', false)], [S('c1', '<img src=x onerror=alert(1)>', false)]);
test('nom de client échappé (pas de balise injectée)', !h.includes('<img') && h.includes('&lt;img'));
test('arrêt sans identifiant : repéré par nom + adresse', run([{ client: 'X', adresse: 'a' }], [{ client: 'X', adresse: 'a' }]).includes('même ordre'));
test('le rendu de la page appelle la comparaison, dans un try/catch', /try \{ optimRendreComparaison\(\); \} catch/.test(html));
test('ordreAdmin transmis à chaque arrêt au chargement', html.includes('ordreAdmin: !!s.ordreAdmin'));
test('le conteneur existe dans la page', html.includes('id="optim-comparaison"'));
console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
process.exit(ko ? 1 : 0);
