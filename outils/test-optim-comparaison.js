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
console.log('\n5. ARRÊTS SANS IDENTIFIANT, MÊME NOM ET MÊME ADRESSE (avis chatgpt-review sur 78350cb)');
const J1 = { client: 'Jumeau', adresse: 'a', produit: 'P1' }, J2 = { client: 'Jumeau', adresse: 'a', produit: 'P2' }, Z = { client: 'Autre', adresse: 'b' };
vm.runInContext('1', ctx);
ctx.__c = vm.runInContext('optimComparerOrdres', ctx);
const cmp = (e, p) => ctx.__c(e, p);
let r = cmp([J1, J2, Z], [J1, J2, Z]);
test('mêmes arrêts jumeaux dans le même ordre : « même ordre »', r.identique, r);
r = cmp([J1, J2, Z], [Z, J1, J2]);
test('un arrêt jumeau et un autre permutés : détecté, anciens rangs distincts (1 puis 2)', !r.identique && r.lignes[1].etaitRang === 1 && r.lignes[2].etaitRang === 2, r.lignes.map(l => l.etaitRang));
r = cmp([J1, Z, J2], [J1, J2, Z]);
test('jumeaux séparés par un autre arrêt : différence détectée (2 places)', !r.identique && r.nbDifferents === 2, r.nbDifferents);
r = cmp([J1, J2], [J2, J1]);
test('deux arrêts de même nom et même adresse mais de PRODUITS différents, permutés : la permutation est DÉTECTÉE (avis chatgpt-review sur fbe96da)', !r.identique && r.nbDifferents === 2 && r.lignes[0].etaitRang === 2, r);
r = cmp([{ client: 'Jumeau', adresse: 'a', produit: 'P1', montant: 100 }, { client: 'Jumeau', adresse: 'a', produit: 'P1', montant: 100 }], [{ client: 'Jumeau', adresse: 'a', produit: 'P1', montant: 100 }, { client: 'Jumeau', adresse: 'a', produit: 'P1', montant: 100 }]);
test('deux arrêts strictement identiques (même nom, adresse, produit, montant) : indiscernables, sans erreur', r.identique, r);
r = cmp([{ client: 'Jumeau', adresse: 'a', produit: 'P1', montant: 100 }, { client: 'Jumeau', adresse: 'a', produit: 'P1', montant: 250 }], [{ client: 'Jumeau', adresse: 'a', produit: 'P1', montant: 250 }, { client: 'Jumeau', adresse: 'a', produit: 'P1', montant: 100 }]);
test('même produit mais montants différents, permutés : détecté', !r.identique, r);

console.log('\n5 bis. DEUX ARRÊTS D\'UNE MÊME COMMANDE (cmdId partagé, avis chatgpt-review sur 3918ac1)');
const K1 = { cmdId: 'C9', client: 'Client', adresse: 'a', produit: 'Matelas', montant: 100 }, K2 = { cmdId: 'C9', client: 'Client', adresse: 'a', produit: 'Sommier', montant: 100 };
r = cmp([K1, K2], [K2, K1]);
test('même cmdId, produits différents, permutés : permutation DÉTECTÉE, anciens rangs 2 puis 1', !r.identique && r.lignes[0].etaitRang === 2 && r.lignes[1].etaitRang === 1, r);
r = cmp([K1, K2], [K1, K2]);
test('même cmdId, même ordre : « même ordre »', r.identique, r);
r = cmp([K1, Z], [Z, K1]);
test('un arrêt à identifiant seul permuté avec un autre : détecté', !r.identique, r);

console.log('\n5 ter. SÉPARATEUR DANS LES NOMS (avis chatgpt-review sur 790987f)');
const B1 = { client: 'A|B', adresse: 'C' }, B2 = { client: 'A', adresse: 'B|C' };
r = cmp([B1, B2], [B2, B1]);
test('« A|B » / « C » et « A » / « B|C » permutés : permutation détectée (clés non ambiguës)', !r.identique && r.nbDifferents === 2, r);
r = cmp([B1, B2], [B1, B2]);
test('mêmes arrêts à séparateur, même ordre : « même ordre »', r.identique, r);

console.log('\n5 quater. IDENTITÉ PROPRE À CHAQUE ARRÊT (avis chatgpt-review sur 737e25b)');
const M1 = { idx: 0, cmdId: 'C9', client: 'Client', adresse: 'a', produit: 'P', montant: 100, instr: 'portail bleu' }, M2 = { idx: 1, cmdId: 'C9', client: 'Client', adresse: 'a', produit: 'P', montant: 100, instr: 'appeler avant' };
r = cmp([M1, M2], [M2, M1]);
test('deux arrêts identiques sauf leurs instructions, permutés : permutation DÉTECTÉE grâce à l\'identité d\'origine (idx), anciens rangs 2 puis 1', !r.identique && r.lignes[0].etaitRang === 2 && r.lignes[1].etaitRang === 1, r);
const N1 = { idx: 0, cmdId: 'C9', client: 'Client', adresse: 'a', produit: 'P', montant: 100 }, N2 = { idx: 1, cmdId: 'C9', client: 'Client', adresse: 'a', produit: 'P', montant: 100 };
r = cmp([N1, N2], [N2, N1]);
test('deux arrêts de contenu strictement identique mais d\'origines différentes, permutés : détecté (identité d\'origine)', !r.identique, r);
r = cmp([Object.assign({}, M1, { instr: 'x' }), Object.assign({}, M2, { instr: 'y' })].map(s => { delete s.idx; return s; }), [Object.assign({}, M2, { instr: 'y' }), Object.assign({}, M1, { instr: 'x' })].map(s => { delete s.idx; return s; }));
test('sans idx, les instructions entrent dans la clé de repli : permutation détectée', !r.identique, r);
r = cmp([M1, M2], [M1, M2]);
test('même ordre avec idx : « même ordre »', r.identique, r);

console.log('\n6. LA PAGE CALCULE TOUJOURS UNE PROPOSITION, MÊME QUAND L\'ORDRE EST FIGÉ (avis chatgpt-review sur 78350cb)');
const corpsCalcul = tr('async function optimCharger()', 'function optimSetStatus(') + tr('async function optimCalculer()', 'function optimCalculerETAs()');
test('ni le chargement ni le calcul de la page ne consultent « ordreAdmin » pour s\'arrêter (la garde « figé » est dans la fonction du matin, pas dans la page)', !/ordreAdmin/.test(corpsCalcul.replace("ordreAdmin: !!s.ordreAdmin, // v7.5.242", '')), corpsCalcul.match(/.{40}ordreAdmin.{40}/));
test('l\'ordre figé est seulement lu pour l\'affichage (comparaison)', /ordreAdmin: !!s\.ordreAdmin/.test(html));

console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
process.exit(ko ? 1 : 0);
