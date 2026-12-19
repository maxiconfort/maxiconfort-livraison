// Graphique « Stock d'un coup d'œil » de la page Encaissements (v7.5.238) : données, états, exclusions, échappement, lecture seule.
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' ' + JSON.stringify(d) : '')); } };
function bloc(debut, fin) { const a = html.indexOf(debut), b = html.indexOf(fin, a); if (a < 0 || b < 0) throw new Error('bloc ' + debut); return html.slice(a, b); }
const src = bloc('var encStockCat = \'\';', 'function encSimpleRendre() {');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const F = new Function('dropEchap', src + '\nreturn { de: encStockBarresDe, html: encStockBarresHtml };')(esc);
const L = [
  { id: 'a', nom: 'Matelas fictif 140', cat: 'Matelas', stock: 5, seuil: 2 },
  { id: 'b', nom: 'Matelas fictif 90', cat: 'Matelas', stock: 2, seuil: 2 },     // au seuil : bas
  { id: 'c', nom: 'Sommier fictif', cat: 'Sommier', stock: 0, seuil: 2 },         // rupture
  { id: 'd', nom: 'Ensemble fictif', cat: 'Ensemble', stock: 3, seuil: 1, composants: [{ id: 'a' }] },   // virtuel : écarté
  { id: 'e', nom: 'Livraison', cat: 'Service', stock: 0, seuil: 0 },              // service : écarté
  { id: 'f', nom: 'Masqué', cat: 'Matelas', stock: 9, seuil: 1, actif: false },   // fiche masquée : écartée
  { id: 'g', nom: 'Jamais compté', cat: 'Lit', stock: null, seuil: 1 },           // inconnu
  { id: 'h', nom: '<img src=x onerror=alert(1)>', cat: 'Lit', stock: 4, seuil: 1 },
];
const d = F.de(L);
test('seuls les produits physiques visibles sont retenus (a, b, c, g, h)', d.barres.map((b) => b.id).sort().join('') === 'abcgh', d.barres.map((b) => b.id));
test('états : rupture (0), bas (au seuil), ok, inconnu', d.barres.find((b) => b.id === 'c').etat === 'rupture' && d.barres.find((b) => b.id === 'b').etat === 'bas' && d.barres.find((b) => b.id === 'a').etat === 'ok' && d.barres.find((b) => b.id === 'g').etat === 'inconnu');
test('compteurs : 1 rupture, 1 sous le seuil', d.ruptures === 1 && d.bas === 1);
test('tri : matelas, sommiers, lits', d.barres.map((b) => b.cat).join(',') === 'Matelas,Matelas,Sommier,Lit,Lit', d.barres.map((b) => b.cat));
const h = F.html(L, '');
test('le nombre de pièces et la référence sont affichés ; « ? » pour un stock jamais compté', />5<\/div>/.test(h) && />0<\/div>/.test(h) && />\?<\/div>/.test(h) && /Matelas fictif 140/.test(h));
test('nom malveillant échappé (aucune balise injectée)', !/<img src=x/.test(h) && /&lt;img/.test(h));
test('filtre par catégorie : « Sommier » = 1 barre', (F.html(L, 'Sommier').match(/flex:0 0 38px/g) || []).length === 1);
const hs = F.html(L, 'Sommier');
test('compteurs du filtre calculés sur la SÉLECTION (Sommier : 1 produit, 1 rupture, 0 sous le seuil)', /1 produit \(Sommier\)/.test(hs) && />1 en rupture</.test(hs) && />0 sous le seuil</.test(hs), hs.match(/\d+ produit[^<]*<span[^>]*>[^<]*/));
const hm = F.html(L, 'Matelas');
test('Matelas : 2 produits, 0 rupture, 1 sous le seuil', /2 produits \(Matelas\)/.test(hm) && />0 en rupture</.test(hm) && />1 sous le seuil</.test(hm));
test('sans filtre : 5 produits, 1 rupture, 1 sous le seuil', /5 produits/.test(h) && />1 en rupture</.test(h) && />1 sous le seuil</.test(h));
test('liste vide : message ET lien vers l\'inventaire', /Aucun produit à afficher/.test(F.html([], '')) && /Ouvrir l'inventaire/.test(F.html([], '')));
test('catégorie sans produit : message ET lien vers l\'inventaire', /Aucun produit à afficher/.test(F.html(L, 'Canapé')) && /Ouvrir l'inventaire/.test(F.html(L, 'Canapé')));
test('lien présent aussi avec des barres', /Ouvrir l'inventaire/.test(h));
test('lecture seule : aucune écriture (pas de fetch, sbSave, stkAjuster, localStorage dans le bloc)', !/fetch\(|sbSave|stkAjust|localStorage|ouvrirAjustement|\.stock\s*=[^=]/.test(src));
const avant = JSON.stringify(L);
F.de(L); F.html(L, ''); F.html(L, 'Matelas'); F.html([], '');
test('la liste d\'entrée n\'est pas modifiée (copie prise AVANT les appels)', JSON.stringify(L) === avant && L.length === 8);
test('erreur de construction : message « Stock indisponible » affiché et erreur journalisée (jamais une chaîne vide)', /catch \(e\) \{ console\.error\('Stock d\\'un coup d\\'œil : erreur', e\); return '<div class="card enc-stock"[^]*?Stock indisponible pour le moment/.test(html));
test('branché sur la page Encaissements (administrateur) sous les blocs', /encSimpleHtmlDe\(dropBenef\.corps, blocs, jour, archive\) \+ \(function\(\) \{ try \{ return encStockBarresHtml/.test(html));
console.log('\n' + ok + ' OK, ' + ko + ' échec(s)'); process.exit(ko ? 1 : 0);
