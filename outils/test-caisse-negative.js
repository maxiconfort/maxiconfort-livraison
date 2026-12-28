// Banc de test « Caisse : montant réellement remis, négatif compris » (v7.5.222, 16/12/2026).
// Usage : node outils/test-caisse-negative.js
// Cas d'origine : tournée validée par un REMBOURSEMENT au livreur (remise aux espèces attendues et remises NÉGATIVES, ex. −50 €) :
// le solde de la caisse affichait 0 € au lieu de −50 € (net de la tournée ramené à 0 par Math.max). Il EXTRAIT le vrai code de
// maxiconfort-v7.html (bloc CAISSE-DEPART, paiement PAI, espèces d'une tournée, page Santé) et l'exécute dans un bac à sable :
// aucune connexion, aucune donnée réelle. VALEURS FICTIVES uniquement (dépôt PUBLIC).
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
function essai(nom, f) { try { f(); } catch (e) { ko++; console.log('  ÉCHEC ' + nom + ' — exception : ' + (e && e.message)); } }

function nouveauBac() {
  const bac = { console, Math, Date, JSON, parseFloat, parseInt, String, Array, Object, Number, isNaN, isFinite, RegExp,
    commandes: [], tournees: [], depenses: [], caissesRemises: {}, role: 'admin', findStopForCmd: () => null, window: {} };
  vm.createContext(bac);
  vm.runInContext(extraireBloc('var PAI_MODE_SITE', '// PAI-FIN'), bac);
  for (const f of ['function getMontantEspecesCmd(c)', 'function getCmdsLivresParTournee(t)', 'function rtDepenseDeTournee(d, t, listeTournees)', 'function santeCalculerCaisseEspeces()']) {
    vm.runInContext(extraireFonction(f), bac);
  }
  vm.runInContext(extraireBloc('// ── CAISSE-DEPART-DEBUT', '// CAISSE-DEPART-FIN'), bac);
  return bac;
}

// ---------- données FICTIVES ----------
const CMD = (id, prix, plus) => Object.assign({ id, client: 'Client ' + id, prix, paie: 'Espèces', stpaie: 'Payé', montantEnc: prix, statut: 'livré', date: '2026-12-15', origine: 'LeBonCoin', refMarketplace: '', livreur: 'LIVREUR1' }, plus || {});
const T = (id, date, cmds, plus) => Object.assign({ id, date, livreur: 'LIVREUR1', statut: 'terminée', stops: cmds.map((c) => ({ cmdId: c, client: 'Client ' + c, statut: 'livré' })) }, plus || {});
const DEP = (id, montant, plus) => Object.assign({ id, montant, livreur: 'LIVREUR1', modePaie: 'Espèces', cat: 'Divers', date: '2026-12-15', comment: '' }, plus || {});
const REMB = (n) => ({ validee: true, date: '2026-12-16T09:45:00Z', par: 'admin', attendu: -n, remis: -n, ecart: 0, cb: 0, commentaire: 'Remboursement au livreur : ' + n + ' €' });
const TOT = (b, plus) => b.caisseTotaux(Object.assign({ tournees: b.tournees, depenses: b.depenses, remises: b.caissesRemises }, plus || {}));

// Cas d'origine : 2 arrêts livrés DÉJÀ PAYÉS (0 € d'espèces), dépense du livreur 50 € en espèces sur la tournée, remise validée
// par remboursement : attendu = remis = −50.
function jeuOrigine(b) {
  b.commandes = [CMD('#S1', 0, { paie: 'Virement', montantEnc: 0 }), CMD('#A2', 0, { paie: 'Virement', montantEnc: 0 })];
  b.tournees = [T('T-1', '2026-12-15', ['#S1', '#A2'])];
  b.depenses = [DEP('dep-1', 50, { tourneeId: 'T-1' })];
  b.caissesRemises = { 't_T-1': REMB(50) };
}

console.log('\n1. CAS D\'ORIGINE : REMBOURSEMENT AU LIVREUR (−50 €)');
essai('cas d\'origine', () => {
  const b = nouveauBac(); jeuOrigine(b);
  test('solde d\'ouverture = 0', b.CAISSE_SOLDE_OUVERTURE === 0);
  const r = TOT(b);
  test('Solde caisse réel = −50 € (plus 0 €)', r.solde === -50 && r.negatif === true, r);
  test('« remis » du solde = −50 €', r.soldeRemises === -50, r);
  test('carte Remises = −50 €', r.remises === -50, r);
  test('pas de double comptage : dépense du livreur (pas « CAISSE ») absente des dépenses de la caisse', r.depCaisseEspSolde === 0 && r.depCaisseEsp === 0, r);
  test('En attente = 0 (tournée validée)', r.enAttente === 0, r);
  test('page Santé = même solde (−50 €)', b.santeCalculerCaisseEspeces() === -50, b.santeCalculerCaisseEspeces());
  const h = b.caisseGeneraleHtmlDe(r, 0);
  test('affichage : « ⚠️ Caisse négative » et −50 € en gros', /Caisse négative/.test(h) && /−50 €<\/div>/.test(h), h.slice(-900));
  test('affichage négatif : le libellé « En caisse » est CONSERVÉ et l\'alerte « Caisse négative » s\'ajoute', /💰 En caisse/.test(h) && /Caisse négative/.test(h), h.slice(-900));
  test('affichage : plus de phrase « remis − dép. », seulement « depuis le … »', !/remis − /.test(h) && /depuis le /.test(h), null);
  test('affichage : fond rouge et message d\'alerte', /background:var\(--red\)/.test(h) && /les dépenses dépassent les espèces remises/.test(h));
  test('affichage : bloc « Chez le livreur » présent, plus de « Collectées »', /Chez le livreur/.test(h) && !/Collectées/.test(h), null);
});

console.log('\n2. TOURNÉES VALIDÉES ORDINAIRES : INCHANGÉ');
essai('positif', () => {
  const b = nouveauBac();
  b.commandes = [CMD('#P1', 300)];
  b.tournees = [T('T-2', '2026-12-15', ['#P1'])];
  b.depenses = [DEP('dep-2', 20, { tourneeId: 'T-2' })];
  b.caissesRemises = { 't_T-2': { validee: true, attendu: 280, remis: 280, ecart: 0 } };
  const r = TOT(b);
  test('remise positive sans écart : solde = 280 (comme avant)', r.solde === 280 && r.remises === 280 && r.soldeRemises === 280, r);
  test('affichage positif : pas d\'alerte, « 280 € » en caisse', !/Caisse négative/.test(b.caisseGeneraleHtmlDe(r, 0)) && />280 €</.test(b.caisseGeneraleHtmlDe(r, 0)));
  b.caissesRemises = { 't_T-2': { validee: true, attendu: 280, remis: 270, ecart: -10, commentaire: 'manque fictif' } };
  test('remise avec écart (270 remis pour 280 attendus) : la caisse compte ce qui a été RÉELLEMENT remis (270)', TOT(b).solde === 270, TOT(b));
  b.caissesRemises = { 't_T-2': { validee: true, attendu: 280, remis: 300, ecart: 20, commentaire: 'surplus fictif' } };
  test('remis supérieur à l\'attendu (300) : 300 dans la caisse', TOT(b).solde === 300, TOT(b));
  b.caissesRemises = { 't_T-2': { validee: true, attendu: 280, remis: 0, ecart: -280, commentaire: 'rien remis' } };
  test('remis = 0 (montant enregistré) : 0, pas de repli sur 280', TOT(b).solde === 0 && TOT(b).remises === 0, TOT(b));
});

console.log('\n3. ANCIENNES REMISES SANS MONTANT : ANCIEN CALCUL (repli)');
essai('repli', () => {
  const b = nouveauBac();
  b.commandes = [CMD('#P1', 300)];
  b.tournees = [T('T-2', '2026-12-15', ['#P1'])];
  b.depenses = [DEP('dep-2', 20, { tourneeId: 'T-2' })];
  for (const v of [undefined, null, '', 'abc', NaN, Infinity, true, {}, [], '12abc']) {
    b.caissesRemises = { 't_T-2': { validee: true, remis: v } };
    const r = TOT(b);
    if (r.solde !== 280) test('montant mal formé (' + String(v) + ') : repli sur l\'ancien calcul (280)', false, r);
  }
  test('montant absent, null, vide, non numérique, infini, booléen, objet : repli sur l\'ancien calcul (net de la tournée)', true);
  b.caissesRemises = { 't_T-2': { validee: true, remis: '-50' } };
  test('montant en chaîne « -50 » (base) : lu −50', TOT(b).solde === -50, TOT(b));
  b.caissesRemises = { 't_T-2': { validee: true, remis: '280.40' } };
  test('montant en chaîne « 280.40 » : lu 280,40', TOT(b).solde === 280.4, TOT(b));
  b.caissesRemises = { 't_T-2': { validee: true } };
  b.depenses = [DEP('dep-2', 400, { tourneeId: 'T-2' })];
  test('ancienne remise sans montant, dépenses > espèces : comme avant, 0 (jamais négatif dans le repli)', TOT(b).solde === 0, TOT(b));
});

console.log('\n4. TOURNÉES NON VALIDÉES : INCHANGÉ');
essai('non validée', () => {
  const b = nouveauBac(); jeuOrigine(b);
  b.caissesRemises = {};
  let r = TOT(b);
  test('non validée, dépenses > espèces : En attente 0, solde 0 (net jamais négatif)', r.enAttente === 0 && r.solde === 0 && r.remises === 0, r);
  b.caissesRemises = { 't_T-1': Object.assign(REMB(50), { validee: false }) };
  r = TOT(b);
  test('remise présente mais validee = false : traitée comme non validée (montant ignoré)', r.solde === 0 && r.enAttente === 0, r);
  b.commandes = [CMD('#P1', 300)]; b.tournees = [T('T-3', '2026-12-15', ['#P1'])]; b.depenses = []; b.caissesRemises = {};
  r = TOT(b);
  test('non validée positive : En attente 300, hors solde', r.enAttente === 300 && r.solde === 0, r);
});

console.log('\n5. ANGLES MORTS');
essai('angles morts', () => {
  const b = nouveauBac(); jeuOrigine(b);
  b.depenses.push(DEP('dep-tard', 30, { tourneeId: 'T-1' }));
  test('dépense ajoutée APRÈS la validation : le solde garde le montant validé (−50), pas −80 ni 0', TOT(b).solde === -50, TOT(b));
  jeuOrigine(b);
  b.depenses.push(DEP('c1', 25, { livreur: 'CAISSE', date: '2026-12-15' }));
  test('dépense de la CAISSE en plus : −50 − 25 = −75 (comptée une fois)', TOT(b).solde === -75 && TOT(b).depCaisseEspSolde === 25, TOT(b));
  jeuOrigine(b);
  b.commandes.push(CMD('#P1', 300)); b.tournees.push(T('T-2', '2026-12-16', ['#P1']));
  b.caissesRemises['t_T-2'] = { validee: true, attendu: 300, remis: 300, ecart: 0 };
  test('plusieurs tournées : 300 − 50 = 250', TOT(b).solde === 250 && TOT(b).remises === 250, TOT(b));
  const rp = TOT(b, { range: { du: '2026-12-16', au: '2026-12-16' } });
  test('période filtrée (16/12) : carte Remises = 300 (période), solde = 250 (depuis le départ)', rp.remises === 300 && rp.solde === 250, rp);
  jeuOrigine(b);
  b.tournees[0].date = '2026-12-13';
  const ra = TOT(b);
  test('tournée avant le départ (13/12) : archivée, hors solde (0)', ra.solde === 0 && ra.archives.length === 1, ra);
  jeuOrigine(b);
  b.caissesRemises['t_T-INCONNUE'] = REMB(99);
  test('remise validée dont la tournée n\'est pas dans la liste : non comptée (date inconnue), solde −50', TOT(b).solde === -50, TOT(b));
  jeuOrigine(b);
  b.tournees.push(T('T-1', '2026-12-15', ['#S1', '#A2']));
  test('(rappel, comportement inchangé) tournée présente deux fois dans la liste : comptée deux fois comme avant', TOT(b).solde === -100, TOT(b));
  test('caisseMontantRemis : non validée → null ; validée −50 → −50 ; « 1,5 » → 1,5',
    b.caisseMontantRemis({ validee: false, remis: -50 }) === null && b.caisseMontantRemis(REMB(50)) === -50 && b.caisseMontantRemis({ validee: true, remis: '1,5' }) === 1.5 && b.caisseMontantRemis(null) === null);
  test('rien n\'est modifié dans les données', b.depenses.length === 1 && Object.keys(b.caissesRemises).length === 1 && b.caissesRemises['t_T-1'].remis === -50);
});

console.log('\n6. AFFICHAGE');
essai('affichage', () => {
  const b = nouveauBac();
  test('caisseSoldeAffiche(−50) : « −50 € », rouge, alerte', b.caisseSoldeAffiche(-50).texte === '−50 €' && b.caisseSoldeAffiche(-50).negatif && b.caisseSoldeAffiche(-50).couleur === 'var(--red)');
  const h0 = b.caisseGeneraleHtmlDe(b.caisseTotaux({ tournees: [], depenses: [], remises: {} }), 0);
  test('caisse vide : « 0 € », pas d\'alerte', />0 €</.test(h0) && !/Caisse négative/.test(h0));
  const src = extraireFonction('function santeCalculerCaisseEspeces()');
  test('page Santé : passe par caisseTotaux (même solde)', /caisseTotaux\(/.test(src));
});

console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
process.exit(ko ? 1 : 0);
