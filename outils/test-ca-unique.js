// Banc de test de la règle unique du chiffre d'affaires (11/12/2026, audit). Usage : node outils/test-ca-unique.js
// caCompte = livrée ET pas un SAV (origine « SAV… » sans tenir compte de la casse, ou identifiant « #SAV… »). Vérifie la règle, puis que les écrans l'utilisent.
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK    ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' → ' + det : '')); } };
const ligne = (debut) => { const i = html.indexOf(debut); if (i < 0) throw new Error('introuvable : ' + debut); return html.slice(i, html.indexOf('\n', i)); };
const ctx = vm.runInNewContext(ligne('function caEstSAV(c)') + '\n' + ligne('function caCompte(c)') + ';({caEstSAV, caCompte})');

test('livrée normale comptée', ctx.caCompte({ statut: 'livré', origine: 'LeBonCoin', id: '#2300' }));
test('SAV (origine) non compté, casse ignorée', !ctx.caCompte({ statut: 'livré', origine: 'SAV - Remboursement', id: '#2301' }) && !ctx.caCompte({ statut: 'livré', origine: 'sav retour', id: '#2302' }));
test('SAV (identifiant seul) non compté', !ctx.caCompte({ statut: 'livré', origine: 'Site Maxiconfort', id: '#SAV6786567' }));
test('annulée, en route, en attente : non comptées', ['annulé', 'en-route', 'en-attente'].every((s) => !ctx.caCompte({ statut: s, origine: 'Site Maxiconfort', id: '#1' })));
test('valeurs vides sans erreur', !ctx.caCompte(null) && !ctx.caCompte({}) && !ctx.caEstSAV(undefined));
test('une origine qui contient « SAV » sans commencer par SAV reste une vente', !ctx.caEstSAV({ origine: 'Passavant', id: '#1' }));

// Les écrans utilisent la règle (et plus « statut === livré » seul pour un chiffre d'affaires).
for (const [nom, motif] of [
  ['KPI « CA livré » de l\'accueil', "commandes.filter(caCompte).reduce((s,x)=>s+x.prix,0)+' €',l:'CA livré'"],
  ['page Finance : CA', 'const ca     = cmds.filter(caCompte)'],
  ['page Finance : encaissé', 'cmds.filter(c => caCompte(c) && c.stpaie === \'Payé\')'],
  ['page Finance : livreesCA (CA, répartition, tableau livreurs)', 'const livreesCA = cmds.filter(caCompte)'],
  ['page Finance : tableau livreurs sur livreesCA', 'const lc  = livreesCA.filter(c => c.livreur === l)'],
  ['page Finance : la caisse, le journal et « à encaisser » gardent TOUTES les livraisons', "const livrees = cmds.filter(c => c.statut === 'livré');"],
  ['zones : numérateur et total restent sur les mêmes commandes (pas de filtre sur le seul total)', 'var totalCA = commandes.reduce(function(s,c){ return s+c.prix; },0);'],
  ['graphique mensuel : CA', 'commandes.filter(c => caCompte(c) && c.date>=du'],
  ['graphique mensuel : encaissé', 'commandes.filter(c=>caCompte(c)&&c.stpaie===\'Payé\'&&c.date>=du'],
]) test(nom, html.includes(motif));
console.log(ko ? '\n' + ko + ' échec(s)' : '\nTout est vert (' + ok + ')');
process.exit(ko ? 1 : 0);
