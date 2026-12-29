// Graphique « Stock d'un coup d'œil » de la page Encaissements (v7.5.238) : données, états, exclusions, échappement, lecture seule.
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' ' + JSON.stringify(d) : '')); } };
function bloc(debut, fin) { const a = html.indexOf(debut), b = html.indexOf(fin, a); if (a < 0 || b < 0) throw new Error('bloc ' + debut); return html.slice(a, b); }
const src = bloc('var encStockCat = \'\';', 'function encSimpleRendre() {');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const F = new Function('dropEchap', src + '\nreturn { de: encStockBarresDe, html: encStockBarresHtml, lib: encStockLibelle };')(esc);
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
test('filtre par catégorie : « Sommier » = 1 barre', (F.html(L, 'Sommier').match(/flex:0 0 92px/g) || []).length === 1);
const hs = F.html(L, 'Sommier');
test('compteurs du filtre calculés sur la SÉLECTION (Sommier : 1 produit, 1 rupture, 0 sous le seuil)', /1 produit · Sommier/.test(hs) && />1 en rupture</.test(hs) && !/sous le seuil/.test(hs), hs.match(/\d+ produit[^<]*<span[^>]*>[^<]*/));
const hm = F.html(L, 'Matelas');
test('Matelas : 2 produits, 0 rupture, 1 sous le seuil', /2 produits · Matelas/.test(hm) && !/en rupture/.test(hm) && />1 sous le seuil</.test(hm));
test('sans filtre : 5 produits, 1 rupture, 1 sous le seuil', /5 produits/.test(h) && />1 en rupture</.test(h) && />1 sous le seuil</.test(h));
test('liste vide : message ET lien vers l\'inventaire', /Aucun produit à afficher/.test(F.html([], '')) && /Ouvrir l'inventaire/.test(F.html([], '')));
test('catégorie sans produit : message ET lien vers l\'inventaire', /Aucun produit à afficher/.test(F.html(L, 'Canapé')) && /Ouvrir l'inventaire/.test(F.html(L, 'Canapé')));
test('lien présent aussi avec des barres', /Ouvrir l'inventaire/.test(h));
test('lecture seule : aucune écriture (pas de fetch, sbSave, stkAjuster, localStorage dans le bloc)', !/fetch\(|sbSave|stkAjust|localStorage|ouvrirAjustement|\.stock\s*=[^=]/.test(src));
const avant = JSON.stringify(L);
F.de(L); F.html(L, ''); F.html(L, 'Matelas'); F.html([], '');
test('la liste d\'entrée n\'est pas modifiée (copie prise AVANT les appels)', JSON.stringify(L) === avant && L.length === 8);
test('erreur de construction : message « Stock indisponible » affiché et erreur journalisée (jamais une chaîne vide)', /catch \(e\) \{ console\.error\('Stock d\\'un coup d\\'œil : erreur', e\); return '<div class="card enc-stock"[^]*?Stock indisponible pour le moment/.test(html));
test('branché sur la page Encaissements (administrateur) sous les blocs, avec la règle du dropshipping', /encSimpleHtmlDe\(dropBenef\.corps, blocs, jour, archive\) \+ '<div id="enc-stock-wrap">' \+ encStockCarte\(\)/.test(html) && /encStockCat, \{ drop: _stkDrop\.ids \}\)/.test(html));
// v7.5.239 : la dimension reste toujours visible
const noms = ['Matelas 90x190 Mémoire de Forme 20cm — Soutien Ferme OEKO-TEX', 'Sommier Tapissier 160x200 Beige', 'Lit NICO 140x190 Blanc', 'Lit Coffre 140x190 Cuir PU Noir + Sommier à Lattes', "Canapé d'Angle Convertible 5 Places Gris - Couchage 140x200", 'Matelas 90 X 200 cm', 'Ensemble 160×200 Hybrid'];
const dims = ['90x190', '160x200', '140x190', '140x190', '140x200', '90x200', '160x200'];
noms.forEach((n, i) => { const l = F.lib(n); test('dimension gardée entière : ' + n.slice(0, 30) + ' → ' + l.dim + ' / ' + l.court, l.dim === dims[i] && l.court.length <= 18 && l.court.length > 0, l); });
test('nom sans dimension : désignation seule (≤ 28 car.)', F.lib('Lit sans taille indiquée dans le nom du produit').dim === '' && F.lib('Lit sans taille indiquée dans le nom du produit').court.length <= 28);
[['Matelas 1000x200 spécial', '1000x200'], ['Lit 9x2 test', '9x2'], ['Pièce 90 x 190 cm', '90x190'], ['Lot de 2 x 140x190', '140x190'], ['Réf 12345x200', ''], ['Réf 1,5x2', ''], ['Réf A140x190B', '140x190']].forEach(([n, att]) => { const r = F.lib(n); test('délimitation : « ' + n + ' » → « ' + r.dim + ' » (attendu « ' + att + ' »)', r.dim === att, r); });
test('nom vide / nul : aucune erreur', F.lib('').court === '' && F.lib(null).dim === '');
const hl = F.html([{ id: 'z', nom: 'Matelas 140x190 Mémoire de Forme 20cm — Soutien Ferme', cat: 'Matelas', stock: 3, seuil: 1 }], '');
test('le HTML contient la dimension en gras sur sa propre ligne', /font-size:17px;font-weight:700[^>]*>140x190<\/div>/.test(hl));
const hz = F.html([{ id: 'z', nom: 'Lit 200x200 Blanc', cat: 'Lit', stock: 1, seuil: 1 }], '');
// v7.5.240 : design épuré, texte horizontal, désignation COMPLÈTE
const longNom = 'Matelas Mémoire de Forme Ultra Confort Prestige 20cm 140x190 — Soutien Ferme OEKO-TEX';
const hn = F.html([{ id: 'n', nom: longNom, cat: 'Matelas', stock: 4, seuil: 1 }], '');
test('la désignation complète est affichée, jamais tronquée ni abrégée (pas de « … », pas de « Mat. »)', /Matelas Mémoire de Forme Ultra Confort Prestige 20cm/.test(hn) && !/…/.test(hn.replace(/Ouvrir[^<]*/, '')) && !/Mat\. /.test(hn), F.lib(longNom));
test('aucune coupure CSS : pas de overflow:hidden ni text-overflow ni writing-mode vertical dans les colonnes', !/overflow:hidden|text-overflow|writing-mode/.test(hn.slice(hn.indexOf('flex:0 0 92px'))));
test('texte lisible : dimension 17 px, désignation 14 px, nombre 28 px', /font-size:17px/.test(hn) && /font-size:14px/.test(hn) && /font-size:28px/.test(hn));
test('couleurs système (vert / orange / rouge) conservées pour les états', /#34C759/.test(h) && /#FF9500/.test(h) && /#FF3B30/.test(h));
test('plus longue dimension (9 car.) tient dans la colonne de 92 px à 17 px gras (≈ 9 × 10 px)', F.lib('Lit 9999x9999').dim.length * 10 <= 92 && F.lib('Lit 9999x9999').dim.length === 9);
[['Lit Coffre 140x190 Cuir PU Noir + Sommier à Lattes', 'Lit Coffre Cuir PU Noir + Sommier à Lattes'], ['Sommier Tapissier 160x200 Beige', 'Sommier Tapissier Beige'], ['Matelas 90x190 Mémoire de Forme 20cm — Soutien Ferme OEKO-TEX', 'Matelas Mémoire de Forme 20cm — Soutien Ferme OEKO-TEX'], ['Canapé d\'Angle Convertible 5 Places Gris - Couchage 140x200', 'Canapé d\'Angle Convertible 5 Places Gris - Couchage'], ['Lit NICO, Noir 140x190', 'Lit NICO, Noir']].forEach(([n, att]) => { const r = F.lib(n); test('nom complet, tous les mots gardés : « ' + n.slice(0, 40) + ' » → « ' + r.nom + ' »', r.nom === att, r.nom); });
test('tous les mots restent visibles après chaque séparateur (— + , -) dans le HTML', ['Sommier à Lattes', 'Soutien Ferme OEKO-TEX', 'Couchage'].every((w) => F.html([{ id: 'q', nom: 'X 140x190 Cuir PU + Sommier à Lattes — Soutien Ferme OEKO-TEX - Couchage', cat: 'Lit', stock: 1, seuil: 1 }], '').includes(w)));
// avis Codex natif (P2) : un stock inconnu n'affiche jamais « tout est en stock »
const hi = F.html([{ id: 'i', nom: 'Lit 140x190 Blanc', cat: 'Lit', stock: null, seuil: 1 }], '');
test('stock inconnu seul : pas de « tout est en stock », « 1 à compter » affiché', !/tout est en stock/.test(hi) && /1 à compter/.test(hi), hi.match(/produit[^]*?<\/div>/)[0].slice(0, 200));
const hm2 = F.html([{ id: 'i', nom: 'Lit 140x190 Blanc', cat: 'Lit', stock: null, seuil: 1 }, { id: 'o', nom: 'Lit 90x190 Blanc', cat: 'Lit', stock: 5, seuil: 1 }], '');
test('un produit ok + un inconnu : pas de « tout est en stock »', !/tout est en stock/.test(hm2) && /1 à compter/.test(hm2));
const hok = F.html([{ id: 'o', nom: 'Lit 90x190 Blanc', cat: 'Lit', stock: 5, seuil: 1 }], '');
test('tous ok : « tout est en stock » affiché, pas de « à compter »', /tout est en stock/.test(hok) && !/à compter/.test(hok));
// avis chatgpt-review (23:26) : les signes + - – — du nom du produit sont conservés, même en début ou en fin
[['Pack + 140x190', 'Pack +'], ['140x190 - Pack', '- Pack'], ['Matelas 140x190 –', 'Matelas –'], ['— Edition 140x190 —', '— Edition —'], ['+ Lit 140x190', '+ Lit'], ['Lit 140x190 +', 'Lit +']].forEach(([n, att]) => { const r = F.lib(n); test('signes conservés : « ' + n + ' » → « ' + r.nom + ' »', r.nom === att, r.nom); });
console.log('\n' + ok + ' OK, ' + ko + ' échec(s)'); process.exit(ko ? 1 : 0);
