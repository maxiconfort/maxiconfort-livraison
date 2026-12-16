// Désignation écrite sur chaque colis GLS (v5.18). Lancer : node outils/test-designation-colis.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'supabase/functions/gls-create-shipment/index.ts'), 'utf8').replace(/\r\n/g, '\n');
const bloc = src.split('// ── DEBUT designationColis')[1].split('// ── FIN designationColis')[0];
const designationColis = new Function(bloc.replace('(nom: string, rang: number, nbColis: number): string', '(nom, rang, nbColis)') + '; return designationColis;')();
const cas = [
  ['Ensemble 140x190 Matelas Dodo Confort 15cm + Sommier à Lattes', ['MATELAS 140x190 15cm', 'SOMMIER 140x190']],
  ['Ensemble site 160×200 matelas 20 cm + sommier à lattes cuir PU Blanc', ['MATELAS 160x200 20cm', 'SOMMIER 160x200 BLANC']],
  ['Pack 140x200 - Matelas 20cm + Sommier à Lattes — Noir', ['MATELAS 140x200 20cm', 'SOMMIER 140x200 NOIR']],
  ['Ensemble Lit NICO Blanc 160×200 + Matelas DODOCONFORT 160×200 Blanc', ['LIT NICO 160x200 BLANC', 'LIT NICO 160x200 BLANC', 'MATELAS 160x200']],
  ['Lit Coffre Noir 160×200 + Matelas DODOCONFORT 160×200×20', ['LIT COFFRE 160x200 NOIR', 'LIT COFFRE 160x200 NOIR', 'MATELAS 160x200 20cm']],
  ['Lit Coffre 140×190 Cuir PU Blanc + Sommier À Lattes', ['LIT COFFRE 140x190 BLANC', 'LIT COFFRE 140x190 BLANC']],
  ['Lit superposé 90x190 métal noir – 2 couchages, échelle et barrières — 90x190 cm', ['LIT SUPERPOSE 90x190 NOIR']],
  ['Matelas 160x200 — Épaisseur 20 cm — Reine', ['MATELAS 160x200 20cm']],
  ['Matelas DODOCONFORT 140×190×15', ['MATELAS 140x190 15cm']],
  ['Sommier Bois à Lattes 90x190 Contour Cuir PU — Noir', ['SOMMIER 90x190 NOIR']],
  ['Coussins offerts (geste commercial)', ['Coussins offerts (geste commercial)']],
  // cas douteux : jamais une désignation devinée
  ['Ensemble 100x190 matelas + sommier', ['Ensemble 100x190 matelas + sommier']],
  ['Matelas 90x190 avec sommier', ['Matelas 90x190 avec sommier']],
  // cas trouvés à la relecture
  ['Matelas 90x190 pour lit superposé', ['Matelas 90x190 pour lit superposé']],
  ['Pack 2 sommiers 90x190', ['Pack 2 sommiers 90x190', 'Pack 2 sommiers 90x190']],
  ['Ensemble lit superposé 90x190 + 2 matelas', ['Ensemble lit superposé 90x190 + 2 matelas', 'Ensemble lit superposé 90x190 + 2 matelas']],
  ['Lit coffre 140x190 sans matelas', ['Lit coffre 140x190 sans matelas', 'Lit coffre 140x190 sans matelas', 'Lit coffre 140x190 sans matelas']],
  ['Matelas 140x190 pour lit coffre', ['Matelas 140x190 pour lit coffre']],
  ['Lit coffre 140x190 hauteur 30 cm + Matelas Dodo', ['LIT COFFRE 140x190', 'LIT COFFRE 140x190', 'MATELAS 140x190']],
  ['Ensemble 140x190 Matelas Hybrid + Sommier tapissier hauteur 20 cm', ['MATELAS 140x190', 'SOMMIER 140x190']],
];
let n = 0;
for (const [nom, attendu] of cas) attendu.forEach((a, rang) => {
  assert.strictEqual(designationColis(nom, rang, attendu.length), a, nom + ' #' + rang);
  assert.ok((a + ' (10/10)').length <= 50 || a === nom, 'trop long : ' + a);
  n++;
});
assert.ok(src.includes("Note1: glsSafe(c.designation, 40)"), 'étiquette non branchée sur la désignation');
console.log(n + ' désignations OK');
