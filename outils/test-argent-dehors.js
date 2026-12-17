// Argent dehors (17/12/2026, v7.5.230) : « Leboncoin nous doit » = envoi + 15 jours, sans commission, un versement par jour d'envoi.
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' — ' + JSON.stringify(d) : '')); } };
const i = html.indexOf('// ARGENT-DEHORS —'), j = html.indexOf('// ARGENT-DEHORS-FIN');
if (i < 0 || j < 0) throw new Error('bloc ARGENT-DEHORS introuvable');
const ctx = vm.createContext({});
vm.runInContext("function caisseR2(n) { return Math.round((parseFloat(n) || 0) * 100) / 100; }\n" + html.slice(i, j), ctx);
const calc = (cmds, auj) => { ctx.__c = cmds; ctx.__a = auj; return vm.runInContext('argentDehorsCalcul(__c, __a)', ctx); };
const page = (cmds, auj) => { ctx.__c = cmds; ctx.__a = auj; return vm.runInContext('argentDehorsHtml(__c, __a)', ctx); };
const lbc = (id, date, prix, o) => Object.assign({ id, origine: 'LeBonCoin', statut: 'en-route', stpaie: 'Payé', montantEnc: 0, prix, date, litigeStatut: '' }, o || {});

console.log('1. QUI EST DÛ PAR LEBONCOIN');
const A = '2026-12-17';
test('payée via Leboncoin, 0 € encaissé, en route : comptée', calc([lbc('#1', '2026-12-17', 289)], A).total === 289);
test('encaissée par le livreur : jamais due par Leboncoin', calc([lbc('#1', '2026-12-17', 289, { montantEnc: 289 })], A).total === 0);
test('autre origine : ignorée', calc([lbc('#1', '2026-12-17', 289, { origine: 'Site Maxiconfort' })], A).total === 0);
test('annulée ou en attente : ignorée', calc([lbc('#1', '2026-12-17', 100, { statut: 'annulé' }), lbc('#2', '2026-12-17', 100, { statut: 'en-attente' })], A).total === 0);
test('non payée : ignorée', calc([lbc('#1', '2026-12-17', 100, { stpaie: 'Non payé' })], A).total === 0);
test('livrée et arrivée comptent aussi', calc([lbc('#1', '2026-12-16', 100, { statut: 'livré' }), lbc('#2', '2026-12-16', 50, { statut: 'arrivé' })], A).total === 150);
test('prix nul ou absent : ignoré', calc([lbc('#1', '2026-12-17', 0), lbc('#2', '2026-12-17', undefined)], A).total === 0);

console.log('\n2. DATE DE VERSEMENT = ENVOI + 15 JOURS, UN VIREMENT PAR JOUR');
const r2 = calc([lbc('#2346', '2026-12-08', 199, { statut: 'livré' }), lbc('#2365', '2026-12-17', 289)], A);
test('08/12 → 23/12 ; 17/12 → 01/01/2027 (changement d\'année)', r2.versements.map((v) => v.date).join() === '2026-12-23,2027-01-01', r2.versements.map((v) => v.date));
test('deux commandes le même jour : un seul versement groupé', (() => { const r = calc([lbc('#1', '2026-12-16', 100), lbc('#2', '2026-12-16', 149)], A); return r.versements.length === 1 && r.versements[0].montant === 249 && r.versements[0].cmds.length === 2; })());
test('versements triés par date', (() => { const r = calc([lbc('#1', '2026-12-17', 1), lbc('#2', '2026-12-10', 2), lbc('#3', '2026-12-14', 3)], A); return r.versements.map((v) => v.date).join() === '2026-12-25,2026-12-29,2027-01-01'; })());
test('fin de mois : 20/12 → 04/01', calc([lbc('#1', '2026-12-20', 10)], '2026-12-20').versements[0].date === '2027-01-04');

console.log('\n3. DÉPASSÉ, ANCIEN, LITIGE');
test('versement prévu depuis 1 à 7 jours : gardé, marqué « échu »', (() => { const r = calc([lbc('#1', '2026-12-01', 100, { statut: 'livré' })], A); return r.versements.length === 1 && r.versements[0].echu === true && r.echus.length === 1; })());
test('versement prévu il y a plus de 7 jours : plus rien à attendre', calc([lbc('#1', '2026-11-20', 100, { statut: 'livré' })], A).total === 0);
test('litige ouvert : sorti du dû, signalé à vérifier', (() => { const r = calc([lbc('#1', '2026-12-17', 100, { litigeStatut: 'ouvert' })], A); return r.total === 0 && r.aVerifier.length === 1; })());
test('litige clos : compté', calc([lbc('#1', '2026-12-17', 100, { litigeStatut: 'clos' })], A).total === 100);
test('date d\'envoi absente ou invalide : à vérifier, pas comptée', (() => { const r = calc([lbc('#1', '', 100), lbc('#2', 'n/a', 50)], A); return r.total === 0 && r.aVerifier.length === 2; })());
test('aucune commande / valeurs nulles : pas de plantage', calc([], A).total === 0 && calc(null, A).total === 0 && calc([null, undefined], A).total === 0);

console.log('\n3 bis. VALEURS INCERTAINES (avis chatgpt-review sur 7d155b2)');
test('date inexistante (2026-02-31) : à vérifier, pas transformée en autre date', (() => { const r = calc([lbc('#1', '2026-02-31', 100)], A); return r.total === 0 && r.aVerifier.length === 1; })());
test('autres dates impossibles (2026-13-01, 2026-04-31, 2026-00-10) : à vérifier', (() => { const r = calc([lbc('#1', '2026-13-01', 1), lbc('#2', '2026-04-31', 1), lbc('#3', '2026-00-10', 1)], A); return r.total === 0 && r.aVerifier.length === 3; })());
test('29/02 d\'une année bissextile existe ; pas celui d\'une année normale', calc([lbc('#1', '2028-02-29', 5)], '2028-02-29').total === 5 && calc([lbc('#1', '2027-02-29', 5)], '2027-02-29').aVerifier.length === 1);
test('montantEnc absent, null, vide ou illisible : à vérifier (jamais un 0 supposé)', (() => { const r = calc([lbc('#1', '2026-12-17', 10, { montantEnc: undefined }), lbc('#2', '2026-12-17', 10, { montantEnc: null }), lbc('#3', '2026-12-17', 10, { montantEnc: '' }), lbc('#4', '2026-12-17', 10, { montantEnc: 'abc' })], A); return r.total === 0 && r.aVerifier.length === 4; })());
test('montantEnc négatif : à vérifier', (() => { const r = calc([lbc('#1', '2026-12-17', 10, { montantEnc: -5 })], A); return r.total === 0 && r.aVerifier.length === 1; })());
test('vrai zéro (0 ou \'0\') : compté ; montant encaissé > 0 : jamais compté', calc([lbc('#1', '2026-12-17', 10, { montantEnc: 0 }), lbc('#2', '2026-12-17', 20, { montantEnc: '0' })], A).total === 30 && calc([lbc('#1', '2026-12-17', 10, { montantEnc: '10' })], A).total === 0);
test('le message « à vérifier » apparaît à l\'écran pour une valeur incertaine', /à vérifier|non comptée/.test(page([lbc('#1', '2026-02-31', 100)], A)) && /non comptée/.test(page([lbc('#1', '2026-02-31', 100)], A)));
console.log('\n3 ter. LA BONNE RAISON EST AFFICHÉE (avis chatgpt-review sur 1f896fd)');
const txt = (cmds) => page(cmds, A).replace(/<[^>]+>/g, ' ');
test('montant encaissé incertain + date valide + pas de litige : raison = montant, JAMAIS litige ni date', (() => { const s = txt([lbc('#1', '2026-12-17', 100, { montantEnc: null })]); return /montant encaissé absent ou invalide/.test(s) && !/litige/.test(s) && !/date d.envoi/.test(s); })());
test('date impossible seule : raison = date, ni montant ni litige', (() => { const s = txt([lbc('#1', '2026-02-31', 100)]); return /date d.envoi absente ou impossible/.test(s) && !/litige/.test(s) && !/montant encaissé/.test(s); })());
test('litige ouvert seul : raison = litige', (() => { const s = txt([lbc('#1', '2026-12-17', 100, { litigeStatut: 'ouvert' })]); return /litige ouvert/.test(s) && !/montant encaissé/.test(s) && !/date d.envoi/.test(s); })());
test('plusieurs raisons dans une même commande : toutes listées ; raisons distinctes sans doublon', (() => { const s = txt([lbc('#1', '2026-02-31', 100, { montantEnc: -1, litigeStatut: 'ouvert' }), lbc('#2', '2026-02-30', 50)]); return /montant encaissé absent ou invalide/.test(s) && /date d.envoi absente ou impossible/.test(s) && /litige ouvert/.test(s) && (s.match(/date d.envoi absente ou impossible/g) || []).length === 1; })());
test('la raison est conservée dans le résultat du calcul', (() => { const r = calc([lbc('#1', '2026-12-17', 100, { montantEnc: 'abc' })], A); return r.aVerifier[0].raisons.join() === 'montant encaissé absent ou invalide'; })());
console.log('\n4. AFFICHAGE');
const h = page([lbc('#2346', '2026-12-08', 199, { statut: 'livré' }), lbc('#2365', '2026-12-17', 289)], A);
test('titre, total et mention estimation', /Leboncoin nous doit/.test(h) && /estimation/.test(h) && /488/.test(h), h.slice(0, 200));
test('détail par date de versement (23/12 et 01/01)', /le 23\/12/.test(h) && /le 01\/01/.test(h));
test('autres marketplaces prévues « à brancher »', ['TikTok Shop', 'Cdiscount', 'Amazon', 'ManoMano'].every((m) => h.indexOf(m) >= 0) && (h.match(/à brancher/g) || []).length === 4);
test('rien à recevoir : message clair', /Rien à recevoir/.test(page([], A)));
test('le bloc est branché sous la Caisse générale', /caisseGeneraleHtmlDe\(caisseTot, especesOrphelines\) \+ argentDehorsHtml\(commandes, _argentAuj\(\)\)/.test(html));
test('le bloc ne change aucun calcul de caisse (aucune fonction caisse* modifiée)', !/function caisse\w+\([^)]*\)[^{]*\{[^}]*argentDehors/.test(html));

console.log('\n' + ok + ' OK, ' + ko + ' échec(s)');
process.exit(ko ? 1 : 0);
