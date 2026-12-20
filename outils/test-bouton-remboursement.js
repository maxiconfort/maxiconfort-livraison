// Banc de test « Point de caisse : bouton de remboursement au livreur » (v7.5.241, 20/12/2026).
// Usage : node outils/test-bouton-remboursement.js
// Cas : dépenses du livreur (239 €) > espèces encaissées (139 €) → 100 € à rembourser au livreur. Sur la page détaillée, le bouton de validation
// devient « J'ai remboursé 100 € au livreur » (remise NÉGATIVE −100, une seule ligne par tournée) qui BAISSE la caisse générale ; sans dette, bouton inchangé.
// Extrait le vrai code de maxiconfort-v7.html dans un bac à sable ; VALEURS FICTIVES (dépôt PUBLIC).
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
function extraireBloc(debut, fin) { const i = html.indexOf(debut), j = html.indexOf(fin, i); if (i < 0 || j < 0) throw new Error('bloc introuvable : ' + debut); return html.slice(i, j); }
function extraireFonction(signature) {
  const i = html.indexOf(signature); if (i < 0) throw new Error('fonction introuvable : ' + signature);
  let k = html.indexOf('{', i), n = 0, dansChaine = null, ech = false;
  for (let p = k; p < html.length; p++) { const ch = html[p];
    if (dansChaine) { if (ech) ech = false; else if (ch === '\\') ech = true; else if (ch === dansChaine) dansChaine = null; continue; }
    if (ch === '/' && html[p + 1] === '/') { p = html.indexOf('\n', p); continue; }
    if (ch === "'" || ch === '"' || ch === '`') { dansChaine = ch; continue; }
    if (ch === '{') n++; else if (ch === '}') { n--; if (n === 0) return html.slice(i, p + 1); } }
  throw new Error('accolade non refermée : ' + signature);
}
let ok = 0, ko = 0;
function test(nom, cond, detail) { if (cond) { ok++; console.log('  OK    ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 400) : '')); } }
const bac = { console, Math, Date, JSON, parseFloat, parseInt, String, Array, Object, Number, isNaN, isFinite, RegExp,
  commandes: [], tournees: [], depenses: [], caissesRemises: {}, role: 'admin', findStopForCmd: () => null, window: {} };
vm.createContext(bac);
vm.runInContext(extraireBloc('var PAI_MODE_SITE', '// PAI-FIN'), bac);
for (const f of ['function getMontantEspecesCmd(c)', 'function getCmdsLivresParTournee(t)', 'function rtDepenseDeTournee(d, t, listeTournees)', 'function rtArrondi(', 'function rtResteARemettre(', 'function rtBoutonPointCaisse(']) vm.runInContext(extraireFonction(f), bac);
vm.runInContext(extraireBloc('// ── CAISSE-DEPART-DEBUT', '// CAISSE-DEPART-FIN'), bac);
const eur = (n) => n + ' €';

console.log('\n1. CAS RANOU 17/12 (fictif) : 139 € d\'espèces, 239 € de dépenses');
const rr = bac.rtResteARemettre(139, 239);
test('reste à remettre = 0 et 100 € à rembourser', rr.reste === 0 && rr.aRembourser === 100, rr);
const h = bac.rtBoutonPointCaisse('t_T-1', rr.aRembourser, eur);
test('bouton de REMBOURSEMENT : appelle validerRemiseCaisse(clé, \'remboursement\')', /validerRemiseCaisse\('t_T-1', 'remboursement'\)/.test(h), h);
test('le bouton annonce « J\'ai remboursé 100 € au livreur »', /J'ai remboursé 100 € au livreur/.test(h), h);
test('l\'explication dit que la caisse générale baisse, une seule fois', /−100 € dans la caisse générale/.test(h) && /une seule fois/.test(h), h);
test('le bouton « espèces remises » n\'est PAS proposé en même temps (pas de validation à 0 € qui laisserait la dette)', !/espèces remises/.test(h), h);

console.log('\n2. SANS DETTE : BOUTON HABITUEL INCHANGÉ');
for (const v of [0, undefined, null, '', 0.001, -5]) {
  const h0 = bac.rtBoutonPointCaisse('t_T-2', v, eur);
  test('aRembourser=' + JSON.stringify(v) + ' → bouton « Valider le point de caisse (espèces remises) » sans mode', /validerRemiseCaisse\('t_T-2'\)/.test(h0) && /espèces remises/.test(h0) && !/remboursement/.test(h0), h0);
}

console.log('\n3. EFFET SUR LA CAISSE GÉNÉRALE (remise négative −100, une seule fois)');
const CMD = { id: '#R1', client: 'Client R1', prix: 139, paie: 'Espèces', stpaie: 'Payé', montantEnc: 139, statut: 'livré', date: '2026-12-17', origine: 'LeBonCoin', refMarketplace: '', livreur: 'LIVREUR1' };
bac.commandes = [CMD];
bac.tournees = [{ id: 'T-1', date: '2026-12-17', livreur: 'LIVREUR1', statut: 'terminée', stops: [{ cmdId: '#R1', client: 'Client R1', statut: 'livré' }] }];
bac.depenses = [{ id: 'd1', montant: 239, livreur: 'LIVREUR1', modePaie: 'Espèces', cat: 'Divers', date: '2026-12-17', comment: '', tourneeId: 'T-1' }];
const TOT = () => bac.caisseTotaux({ tournees: bac.tournees, depenses: bac.depenses, remises: bac.caissesRemises });
const avant = TOT();
test('avant validation : solde 0 €, tournée « en attente »', avant.solde === 0, avant);
const REMB = { validee: true, date: '2026-12-20T09:45:00Z', par: 'admin', attendu: -100, remis: -100, ecart: 0, cb: 0, commentaire: 'Remboursement au livreur : 100 €' };
bac.caissesRemises = { 't_T-1': REMB };
const apres = TOT();
test('après le remboursement : caisse générale −100 €', apres.solde === -100 && apres.soldeRemises === -100, apres);
bac.caissesRemises['t_T-1'] = Object.assign({}, REMB);   // 2e validation : même clé = même ligne (clé unique de la tournée)
const deux = TOT();
test('une 2e validation de la même tournée n\'ajoute rien : toujours −100 € (pas −200 €)', deux.solde === -100 && Object.keys(bac.caissesRemises).length === 1, deux);

console.log('\n4. CÂBLAGE DANS LA PAGE');
test('la carte de la tournée utilise rtBoutonPointCaisse(clé, r.point.aRembourser)', /rtBoutonPointCaisse\(r\.caisseKey, r\.point && r\.point\.aRembourser, eur\)/.test(html));
test('l\'ancien bouton « espèces remises » codé en dur a disparu de la carte (un seul point de définition)', (html.match(/✅ Valider le point de caisse \(espèces remises\)/g) || []).length === 1);
test('la confirmation du remboursement dit que la caisse générale baisse', /Cela retire ' \+ paiEur\(_rb\) \+ ' de la caisse générale/.test(html));
console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
process.exit(ko ? 1 : 0);
