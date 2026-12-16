// Nombre de colis GLS : Lit NICO = 2 colis (v5.19, règle Borhen du 16/12, cas #2287).
// Lancer : node outils/test-colis-nico.js   (aucun appel réseau, aucune base)
// Exécute le VRAI code de supabase/functions/gls-create-shipment/index.ts (de parseAdresseFR
// à buildShipmentPayload inclus), types TypeScript retirés par Node.
const fs = require('fs'), path = require('path'), assert = require('assert');
const { stripTypeScriptTypes } = require('module');
const src = fs.readFileSync(path.join(__dirname, '..', 'supabase/functions/gls-create-shipment/index.ts'), 'utf8').replace(/\r\n/g, '\n');
const debut = src.indexOf('function parseAdresseFR(');
const fin = src.indexOf('const GLS_HOST');
assert.ok(debut > 0 && fin > debut, 'découpage du fichier impossible');
const js = stripTypeScriptTypes(src.slice(debut, fin));
const f = new Function('SHIPPER_ADDRESS', 'GLS_CONTACT_ID',
  js + '; return { detectMultiColis, buildColis, buildShipmentPayload, MULTICOLIS_RULES };')({ Name1: 'MAXICONFORT' }, 'TEST');

let n = 0;
function cmd(lignes, extra) { return Object.assign({ id: '#T1', client: 'Client Test', adresse: '10 rue X 75001 Paris', tel: '0600000000', lignes }, extra || {}); }
function colis(c) { return f.buildColis(c); }
function units(c) { return f.buildShipmentPayload(c, false).Shipment.ShipmentUnit; }
function poids(c) { return colis(c).map(x => x.poids); }
function eq(a, b, msg) { assert.deepStrictEqual(a, b, msg); n++; }

// 1. Lit NICO seul = 2 colis (tête 6 kg + longueur 15 kg, poids d'avant le 16/09)
eq(poids(cmd([{ produit: 'Lit NICO 140×190 Noir', qte: 1 }])), [6, 15], 'NICO 140 seul');
eq(poids(cmd([{ produit: 'Lit NICO 160×200 Blanc', qte: 1 }])), [6, 15], 'NICO 160 seul');
eq(poids(cmd([{ produit: 'LIT NICO NOIR 140', qte: 1 }])), [6, 15], 'NICO majuscules');
eq(poids(cmd([{ produit: 'lit nico 160x200 noir', qte: 1 }])), [6, 15], 'nico minuscules');
eq(poids(cmd([{ produit: 'Lit  Nico 140x190', qte: 1 }])), [6, 15], 'casse mixte + double espace');
eq(f.detectMultiColis('Lit NICO 160x200 Noir').label, 'Lit NICO (2 colis)', 'libellé de règle');

// 2. Cas exact #2287 : produit « 1× Lit NICO 160x200 Noir », ligne qte 1
const c2287 = cmd([{ qte: 1, produit: 'Lit NICO 160x200 Noir', prixBrut: 249, prixUnit: 249, produitId: null }],
  { id: '#2287', produit: '1× Lit NICO 160x200 Noir' });
const u2287 = units(c2287);
eq(u2287.length, 2, '#2287 : 2 colis');
eq(u2287.map(u => u.Weight), [6, 15], '#2287 : poids');
eq(u2287.map(u => u.Note1), ['LIT NICO 160x200 NOIR (1/2)', 'LIT NICO 160x200 NOIR (2/2)'], '#2287 : Note1');
eq(u2287.map(u => u.ShipmentUnitReference[0]), ['CMD-2287-1', 'CMD-2287-2'], '#2287 : références distinctes');
// repli sur le résumé (commande sans lignes) : même résultat
eq(units(cmd([], { id: '#2287', produit: '1× Lit NICO 160x200 Noir' })).map(u => u.Note1),
  ['LIT NICO 160x200 NOIR (1/2)', 'LIT NICO 160x200 NOIR (2/2)'], '#2287 sans lignes : repli résumé');

// 3. NICO + matelas = 3 colis (2 lit + 1 matelas) ; « Ensemble Lit NICO … + Matelas » ne tombe PAS dans la règle Ensemble
const ens = 'Ensemble Lit NICO Blanc 160×200 + Matelas DODOCONFORT 160×200 Blanc';
eq(f.detectMultiColis(ens).label, 'Lit NICO + Matelas (2 colis lit + 1 matelas)', 'ensemble NICO : règle NICO, pas Ensemble');
eq(poids(cmd([{ produit: ens, qte: 1 }])), [6, 15, 15], 'ensemble NICO 160 : poids');
eq(units(cmd([{ produit: ens, qte: 1 }])).map(u => u.Note1),
  ['LIT NICO 160x200 BLANC (1/3)', 'LIT NICO 160x200 BLANC (2/3)', 'MATELAS 160x200 (3/3)'], 'ensemble NICO : Note1');
eq(poids(cmd([{ produit: 'Pack Lit NICO 140x190 Noir + Matelas 16 cm', qte: 1 }])), [6, 15, 15], 'pack NICO + matelas 16 cm');
eq(units(cmd([{ produit: 'Pack Lit NICO 140x190 Noir + Matelas 16 cm', qte: 1 }])).map(u => u.Note1),
  ['LIT NICO 140x190 NOIR (1/3)', 'LIT NICO 140x190 NOIR (2/3)', 'MATELAS 140x190 16cm (3/3)'], 'pack NICO : Note1');
eq(poids(cmd([{ produit: 'Ensemble Lit NICO Noir 140×190 + Matelas DODOCONFORT 140×190×20 Blanc', qte: 1 }])), [6, 15, 15], 'ensemble NICO 140');

// 4. Quantité : chaque ligne × qte (comme coffre / ensembles) -> 2× Lit NICO = 4 colis
eq(poids(cmd([{ produit: 'Lit NICO 140×190 Noir', qte: 2 }])), [6, 15, 6, 15], '2× NICO = 4 colis');
eq(units(cmd([{ produit: 'Lit NICO 140×190 Noir', qte: 2 }])).map(u => u.Note1.slice(-5)), ['(1/4)', '(2/4)', '(3/4)', '(4/4)'], '2× NICO : numérotation');
eq(poids(cmd([{ produit: 'Lit NICO 140×190 Noir', qte: '2' }])), [6, 15, 6, 15], 'qte texte « 2 »');
eq(poids(cmd([{ produit: 'Lit NICO 140×190 Noir', qte: 0 }])), [6, 15], 'qte 0 -> 1 (comportement existant)');
eq(poids(cmd([{ produit: 'Lit NICO 140×190 Noir', qte: 'abc' }])), [6, 15], 'qte mal formée -> 1');

// 5. Multi-lignes : NICO + matelas séparé + sommier
eq(poids(cmd([{ produit: 'Lit NICO 160×200 Noir', qte: 1 }, { produit: 'Matelas DODOCONFORT 160×200×20', qte: 1 }])), [6, 15, 15], 'NICO + ligne matelas');
eq(units(cmd([{ produit: 'Lit NICO 160×200 Noir', qte: 1 }, { produit: 'Matelas DODOCONFORT 160×200×20', qte: 1 }])).map(u => u.Note1),
  ['LIT NICO 160x200 NOIR (1/3)', 'LIT NICO 160x200 NOIR (2/3)', 'MATELAS 160x200 20cm (3/3)'], 'multi-lignes : Note1');
eq(poids(cmd([{ produit: '', qte: 1 }, { produit: 'Lit NICO 140×190 Noir', qte: 1 }])), [6, 15], 'ligne vide ignorée');

// 6. Non-régression : coffre 2 / 3, superposé inchangé, ensembles, sommier, matelas
eq(poids(cmd([{ produit: 'Lit Coffre 140×190 Cuir PU Noir + Sommier À Lattes', qte: 1 }])), [18, 18], 'coffre seul = 2');
eq(poids(cmd([{ produit: 'Lit Coffre Noir 160×200 + Matelas DODOCONFORT 160×200×20', qte: 1 }])), [18, 18, 15], 'coffre + matelas = 3');
eq(poids(cmd([{ produit: 'Lit superposé 90x190 métal noir – 2 couchages', qte: 1 }])), [15], 'superposé (non DUO) = 1 colis');
eq(poids(cmd([{ produit: 'Lit Superposé Métallique DUO 90x190', qte: 1 }])), [20, 20], 'superposé DUO = 2 (règle 29/06 inchangée)');
eq(poids(cmd([{ produit: 'Ensemble 160x200 Matelas + Sommier à Lattes', qte: 1 }])), [15, 16], 'ensemble 160 inchangé');
eq(poids(cmd([{ produit: 'Sommier Bois à Lattes 90x190', qte: 1 }])), [15], 'sommier inchangé');
eq(poids(cmd([{ produit: 'Matelas DODOCONFORT 140×190×15', qte: 1 }])), [15], 'matelas inchangé');

// 7. Valeurs mal formées
eq(f.detectMultiColis(''), null, 'produit vide');
eq(f.detectMultiColis(null), null, 'produit null');
eq(poids(cmd([], { produit: '' })), [25], 'commande vide : repli 25 kg (inchangé)');
eq(poids(cmd(null, { produit: 'Lit NICO 140x190' })), [6, 15], 'lignes absentes : repli résumé NICO');
eq(f.detectMultiColis('Nicolas Lit 140'), null, '« Nicolas » ne déclenche pas NICO');

// 8. Note1 toujours <= 50 caractères (limite GLS) et poids > 0
for (const p of ['Lit NICO 160×200 Noir', ens, 'Pack Lit NICO 140x190 Noir + Matelas 16 cm avec un libellé vraiment très long pour voir']) {
  for (const u of units(cmd([{ produit: p, qte: 2 }]))) { assert.ok(u.Note1.length <= 50, 'Note1 trop long : ' + u.Note1); assert.ok(u.Weight > 0); n++; }
}

console.log(n + ' vérifications colis NICO OK');
