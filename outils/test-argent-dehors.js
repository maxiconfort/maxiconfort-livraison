// Argent dehors (v7.5.231, 17/12/2026) : « Leboncoin nous doit » d'après le relevé de la page Leboncoin « Commandes » (onglet En cours).
// Deux parties : (A) le relevé du texte de la page (outils/lbc-releve-commandes.js), (B) le calcul et l'affichage dans l'appli.
const fs = require('fs'), path = require('path'), vm = require('vm');
const { analyserPage, requeteSql, dateLongue, dateCourte, montant } = require('./lbc-releve-commandes.js');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' — ' + JSON.stringify(d) : '')); } };

// Page factice (noms inventés), au format du texte réel de la page du 17/12/2026
const bloc = (titre, acheteur, jour, longue, tr, total, etat, versement) => [titre, 'par ' + acheteur, 'Couleur : Blanc', '', 'Commande passée le', longue, jour, '', 'N° de transaction : ' + tr, '', 'Total : ' + total, '', etat].concat(versement ? ['Versement : ' + versement] : []).join('\n');
const PAGE = ['Mes commandes', 'En cours (4)', 'Terminées (290)', 'Retour demandé (1)', 'Colis à envoyer (0)',
  bloc('Pack literie 90x200 Ville-A', 'Acheteur Un', '17/12/2026', '17 décembre 2026', '111', '189 €', 'Colis envoyé'),
  bloc('Ensemble 140x190 Ville-B', 'Acheteur Deux', '12/12/2026', '12 décembre 2026', '222', '199 €', 'Paiement en attente', '28 décembre 2026'),
  bloc('Ensemble 160x200 Ville-C', 'Acheteur Trois', '07/12/2026', '7 décembre 2026', '333', '1 279,50 €', 'Paiement en attente', '28 décembre 2026'),
  bloc('Lit coffre 140x190 Ville-D', 'Acheteur Quatre', '04/12/2026', '4 décembre 2026', '444', '349 €', 'Colis non reçu'),
].join('\n');
const MAINTENANT = new Date('2026-12-17T19:30:00Z');

console.log('A. RELEVÉ DU TEXTE DE LA PAGE');
const R = analyserPage(PAGE, MAINTENANT);
test('4 commandes lues, 4 annoncées : complet', R.commandes.length === 4 && R.attendu === 4 && R.complet === true, R);
test('ni nom d\'acheteur ni titre d\'annonce dans le relevé', !/Acheteur|Ville-|Ensemble|Couleur/.test(JSON.stringify(R)));
test('n° de transaction, date, total, état lus', (() => { const c = R.commandes[1]; return c.transaction === '222' && c.date_commande === '2026-12-12' && c.total === 199 && c.etat === 'Paiement en attente' && c.versement === '2026-12-28'; })(), R.commandes[1]);
test('montant avec espace des milliers et virgule : 1 279,50 € = 1279.5', R.commandes[2].total === 1279.5);
test('« Colis envoyé » sans versement : versement vide (la ligne suivante n\'est pas prise)', R.commandes[0].versement === '' && R.commandes[0].etat === 'Colis envoyé');
test('relevé daté de maintenant', R.releve_at === '2026-12-17T19:30:00.000Z');
test('page lue à moitié (3 sur 4) : INCOMPLET', analyserPage(PAGE.split('Lit coffre')[0], MAINTENANT).complet === false);
test('autre onglet (« En cours » introuvable) : INCOMPLET', analyserPage(PAGE.replace('En cours (4)', ''), MAINTENANT).complet === false);
test('page vide : incomplet, aucune commande, pas de plantage', (() => { const r = analyserPage('', MAINTENANT); return r.complet === false && r.commandes.length === 0; })());
test('date de versement impossible : marquée illisible (jamais une autre date)', analyserPage(PAGE.replace('28 décembre 2026', '31 février 2027'), MAINTENANT).commandes[1].versement.startsWith('illisible:'));
test('dates : 1er janvier, mois accentués, refus du 31/02', dateLongue('1 janvier 2027') === '2027-01-01' && dateLongue('15 août 2027') === '2027-08-15' && dateCourte('31/02/2026') === '' && dateCourte('05/12/2026') === '2026-12-05');
test('montant illisible : null', montant('Total : abc €') === null && montant('Total : 199 €') === 199);
test('SQL : upsert dans parametres, JSON en littéral dollar, apostrophe sans danger', (() => { const r = analyserPage(PAGE.replace('Colis envoyé', "Colis l'envoyé"), MAINTENANT); const s = requeteSql(r); return /^insert into public\.parametres/.test(s) && s.includes("Colis l'envoyé") && s.includes('$releve$') && /on conflict \(cle\) do update/.test(s); })());
test('SQL : un texte contenant « $releve$ » change le délimiteur', requeteSql({ commandes: [{ etat: '$releve$' }] }).includes('$relevex$'));

console.log('\nB. CALCUL DANS L\'APPLI');
const i = html.indexOf('// ARGENT-DEHORS —'), j = html.indexOf('// ARGENT-DEHORS-FIN');
if (i < 0 || j < 0) throw new Error('bloc ARGENT-DEHORS introuvable');
const ctx = vm.createContext({});
vm.runInContext("function caisseR2(n) { return Math.round((parseFloat(n) || 0) * 100) / 100; }\n" + html.slice(i, j), ctx);
const T = Date.parse('2026-12-17T19:30:00Z'), A = '2026-12-17';
const calc = (v, t, a) => { ctx.__v = v; ctx.__t = t === undefined ? T : t; ctx.__a = a || A; return vm.runInContext('argentLbcAnalyser(__v, __t, __a)', ctx); };
const page = (v, t, a) => { ctx.__v = v; ctx.__t = t === undefined ? T : t; ctx.__a = a || A; return vm.runInContext('argentDehorsHtml(__v, __t, __a)', ctx); };
const J = JSON.stringify(R);
const C = calc(J);
const mod = (f) => { const r = JSON.parse(J); f(r.commandes); return calc(r); };
test('dû = « Paiement en attente » seulement : 199 + 1279,50 = 1478,50', C.ok && C.total === 1478.5 && C.nb === 2, C);
test('un versement groupé par date (28/12 : 2 commandes)', C.versements.length === 1 && C.versements[0].date === '2026-12-28' && C.versements[0].nb === 2);
test('colis envoyé à part (189), colis non reçu à part (349)', C.enRoute.montant === 189 && C.enRoute.nb === 1 && C.aRisque.montant === 349 && C.aRisque.nb === 1);
test('« Retour demandé » avec le non reçu ; « Paiement déclenché » à part ; aucun des deux dans le dû', (() => { const r = mod((c) => { c[0].etat = 'Retour demandé'; c[3].etat = 'Paiement déclenché'; }); return r.total === 1478.5 && r.aRisque.montant === 189 && r.declenche.montant === 349 && r.aVerifier.length === 0; })());
test('le relevé brut (objet) est accepté aussi', calc(R).total === 1478.5);
test('non chargé (undefined) : pas de chiffre', (() => { const r = calc(undefined); return !r.ok && /non chargé/.test(r.raison); })());
test('absent (null / vide) : pas de chiffre', !calc(null).ok && !calc('').ok && !calc('   ').ok);
test('JSON illisible, tableau, sans liste : pas de chiffre', !calc('{oups').ok && !calc('[]').ok && !calc('{"releve_at":"2026-12-17T10:00:00Z","complet":true}').ok);
test('relevé incomplet : pas de chiffre', (() => { const r = calc(Object.assign({}, R, { complet: false })); return !r.ok && /incomplet/.test(r.raison); })());
test('sans date ou date illisible : pas de chiffre', !calc(Object.assign({}, R, { releve_at: undefined })).ok && !calc(Object.assign({}, R, { releve_at: 'hier' })).ok);
test('daté dans le futur (> 10 min) : pas de chiffre', !calc(Object.assign({}, R, { releve_at: '2026-12-18T19:30:00Z' })).ok);
test('relevé de plus de 36 h : affiché mais « ancien »', (() => { const r = calc(Object.assign({}, R, { releve_at: '2026-12-15T19:00:00Z' })); return r.ok && r.perime === true; })());
test('versement dont la date est passée : marqué « échu »', calc(J, T, '2026-12-29').echus.length === 1);
test('doublon de n° de transaction : compté une fois, signalé', (() => { const r = mod((c) => c.push(Object.assign({}, c[1]))); return r.total === 1478.5 && r.aVerifier.length === 1 && /double/.test(r.aVerifier[0].raisons[0]); })());
test('« Paiement en attente » sans date de versement : non compté, signalé', (() => { const r = mod((c) => { c[1].versement = ''; }); return r.total === 1279.5 && r.aVerifier.length === 1; })());
test('date de versement « illisible:… » : non comptée, signalée', (() => { const r = mod((c) => { c[1].versement = 'illisible:31 février'; }); return r.total === 1279.5 && r.aVerifier.length === 1; })());
test('montant absent, nul, négatif ou texte : non compté, signalé', (() => { const r = mod((c) => { c[1].total = null; c[2].total = 'beaucoup'; c[0].total = -5; c[3].total = 0; }); return r.total === 0 && r.aVerifier.length === 4; })());
test('montant en texte décimal « 199,00 » : accepté', mod((c) => { c[1].total = '199,00'; }).total === 1478.5);
test('n° de transaction absent : signalé', mod((c) => { delete c[1].transaction; }).aVerifier.length === 1);
test('état inconnu : signalé, jamais compté comme dû', (() => { const r = mod((c) => { c[0].etat = 'Remboursée'; }); return r.total === 1478.5 && r.enRoute.nb === 0 && /état inconnu/.test(r.aVerifier[0].raisons[0]); })());
test('ligne nulle ou non-objet : signalée, pas de plantage', mod((c) => { c.push(null, 'x'); }).aVerifier.length === 2);
test('liste vide : 0 €, « aucun versement programmé »', (() => { const r = calc(Object.assign({}, R, { commandes: [] })); return r.ok && r.total === 0 && /Aucun versement programmé/.test(page(Object.assign({}, R, { commandes: [] }))); })());

console.log('\nC. AFFICHAGE');
const h = page(J);
test('total, date de versement, colis envoyés, non reçu, date du relevé', /1[\s ]?478,5 €/.test(h) && h.includes('le 28/12') && h.includes('Colis envoyés') && h.includes('Colis non reçu ou retour demandé') && /Relevé de la page Commandes de Leboncoin du 17\/12/.test(h), h);
test('sans relevé : « ? » et la raison, aucun montant', (() => { const x = page(null); return x.includes('>?<') && x.includes('Chiffre inconnu') && !/\d €/.test(x); })());
test('« (au moins) » quand une ligne est à vérifier', page(JSON.stringify(Object.assign({}, R, { commandes: R.commandes.concat([{ transaction: '999', total: null, etat: 'Paiement en attente', versement: '2026-12-28' }]) }))).includes('(au moins)'));
test('état venant de la page échappé dans l\'affichage (pas de HTML injecté)', !page(JSON.stringify(Object.assign({}, R, { commandes: [{ transaction: '1', total: 5, etat: '<img src=x onerror=alert(1)>' }] }))).includes('<img'));
test('autres marketplaces : « à brancher »', ['TikTok Shop', 'Cdiscount', 'Amazon', 'ManoMano'].every((m) => h.includes(m)) && h.includes('à brancher'));
test('plus aucune estimation tirée du champ « encaissé »', !/argentDehorsCalcul|montantEncBrut/.test(html.slice(i, j)));

console.log('\nD. BRANCHEMENT DANS L\'APPLI');
test('le bloc reçoit le relevé chargé, pas les commandes', html.includes('argentDehorsHtml(_lbcReleveCommandes, Date.now(), _argentAuj())') && !html.includes('argentDehorsHtml(commandes'));
test('sbLoadParametres range parametres.lbc_commandes_en_cours', /if \(r\.cle === 'lbc_commandes_en_cours'\) _lbcReleveCommandes = r\.valeur;/.test(html));
test('la lecture des paramètres exclut toujours pin_* et tiktok_*', html.includes("parametres?select=cle,valeur&cle=not.like.pin_*&cle=not.like.tiktok_*"));

console.log('\n' + ok + ' OK, ' + ko + ' échec(s)');
process.exit(ko ? 1 : 0);
