// Argent dehors (v7.5.231, 17/12/2026) : « Leboncoin nous doit » d'après le relevé de la page Leboncoin « Commandes » (onglet En cours).
// Deux parties : (A) le relevé du texte de la page (outils/lbc-releve-commandes.js), (B) le calcul et l'affichage dans l'appli.
const fs = require('fs'), path = require('path'), vm = require('vm');
const { analyserPage, requeteSql, dateLongue, dateCourte, dateLecture, montant } = require('./lbc-releve-commandes.js');
const { spawnSync } = require('child_process'), os = require('os');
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
const OK = { ongletEnCours: true };
const AP = (t) => analyserPage(t, MAINTENANT, OK);
const R = AP(PAGE);
test('4 commandes lues, 4 annoncées : complet', R.commandes.length === 4 && R.attendu === 4 && R.complet === true, R);
test('ni nom d\'acheteur ni titre d\'annonce dans le relevé', !/Acheteur|Ville-|Ensemble|Couleur/.test(JSON.stringify(R)));
test('n° de transaction, date, total, état lus', (() => { const c = R.commandes[1]; return c.transaction === '222' && c.date_commande === '2026-12-12' && c.total === 199 && c.etat === 'Paiement en attente' && c.versement === '2026-12-28'; })(), R.commandes[1]);
test('montant avec espace des milliers et virgule : 1 279,50 € = 1279.5', R.commandes[2].total === 1279.5);
test('« Colis envoyé » sans versement : versement vide (la ligne suivante n\'est pas prise)', R.commandes[0].versement === '' && R.commandes[0].etat === 'Colis envoyé');
test('relevé daté du moment de la lecture fourni (pas du lancement)', R.releve_at === '2026-12-17T19:30:00.000Z');
test('page lue à moitié (3 sur 4) : INCOMPLET', AP(PAGE.split('Lit coffre')[0]).complet === false);
test('autre onglet (« En cours » introuvable) : INCOMPLET', AP(PAGE.replace('En cours (4)', '')).complet === false);
test('page vide : incomplet, aucune commande, pas de plantage', (() => { const r = AP(''); return r.complet === false && r.commandes.length === 0; })());
test('date de versement impossible : « illisible » (jamais une autre date, jamais le texte), relevé incomplet', (() => { const r = AP(PAGE.replace('28 décembre 2026', '31 février 2027')); return r.commandes[1].versement === 'illisible' && r.complet === false; })());
console.log('A bis. RIEN DE PERSONNEL NI D\'ONGLET DOUTEUX (avis chatgpt-review sur 562d03f, points 1 et 2)');
test('onglet « En cours » non attesté : INCOMPLET, même si le nombre concorde', (() => { const r = analyserPage(PAGE, MAINTENANT); return r.complet === false && r.onglet === 'non attesté'; })());
test('onglet attesté : noté dans le relevé', R.onglet === 'En cours (attesté)');
test('un nom à la place de l\'état : « inconnu », jamais recopié, relevé incomplet', (() => { const r = AP(PAGE.replace('Colis non reçu', 'Jean Dupont 06 12 34 56 78')); return r.commandes[3].etat === 'inconnu' && !/Dupont|06 12/.test(JSON.stringify(r)) && r.complet === false; })());
test('un nom à la place de la date de versement : « illisible », jamais recopié', (() => { const r = AP(PAGE.replace('Versement : 28 décembre 2026', 'Versement : Marie Martin, 12 rue X')); return r.commandes[1].versement === 'illisible' && !/Martin|rue X/.test(JSON.stringify(r)); })());
test('onglet « Terminées » avec le même nombre : états inconnus → INCOMPLET', (() => { const r = AP(PAGE.replace(/Colis envoyé|Paiement en attente|Colis non reçu/g, 'Commande terminée')); return r.complet === false; })());
test('date de commande absente ou impossible : relevé incomplet (avis sur 34d62d8)', AP(PAGE.replace('17/12/2026', '')).complet === false && AP(PAGE.replace('17/12/2026', '31/02/2026')).complet === false);
test('« Paiement en attente » sans ligne « Versement » : relevé incomplet (avis sur 34d62d8)', (() => { const r = AP(PAGE.replace('\nVersement : 28 décembre 2026', '')); return r.commandes.some((c) => c.etat === 'Paiement en attente' && c.versement === '') && r.complet === false; })());
test('« Paiement en attente » avec versement impossible : relevé incomplet', AP(PAGE.replace('28 décembre 2026', '31 février 2027')).complet === false);
test('page complète et correcte : toujours complète', R.complet === true);
test('total absent : la recherche s\'arrête à la commande, rien n\'est pris à la suivante (avis sur 42e96b7)', (() => { const r = AP(PAGE.replace('Total : 189 €', '')); const c = r.commandes[0]; return c.total === null && c.etat === '' && c.versement === '' && r.commandes[1].total === 199 && r.complet === false; })());
test('total présent mais état absent : rien pris à la suivante', (() => { const r = AP(PAGE.replace('Total : 189 €\n\nColis envoyé', 'Total : 189 €\n')); return r.commandes[0].total === 189 && r.commandes[0].etat === '' && r.complet === false; })());
test('dernière commande sans total : pas de plantage, incomplet', (() => { const r = AP(PAGE.replace('Total : 349 €', '')); return r.commandes[3].total === null && r.complet === false; })());
test('montant illisible dans la page : relevé incomplet', AP(PAGE.replace('189 €', 'cent quatre-vingt €')).complet === false);
test('tous les états de l\'onglet « En cours » de la page réelle sont reconnus', ['Paiement en attente', 'Paiement déclenché', 'Colis envoyé', 'Colis à envoyer', 'Disponibilité à confirmer', 'Colis non reçu', 'Retour demandé'].every((e) => AP(PAGE.replace('Colis non reçu', e)).commandes[3].etat === e));
test('dates : 1er janvier, mois accentués, refus du 31/02', dateLongue('1 janvier 2027') === '2027-01-01' && dateLongue('15 août 2027') === '2027-08-15' && dateCourte('31/02/2026') === '' && dateCourte('05/12/2026') === '2026-12-05');
test('montant illisible : null', montant('Total : abc €') === null && montant('Total : 199 €') === 199);
test('SQL : upsert dans parametres, JSON en littéral dollar, apostrophe sans danger', (() => { const r = Object.assign(AP(PAGE), { source: "l'onglet" }); const s = requeteSql(r); return /^insert into public\.parametres/.test(s) && s.includes("l'onglet") && s.includes('$releve$') && /on conflict \(cle\) do update/.test(s); })());
test('SQL : un texte contenant « $releve$ » change le délimiteur', requeteSql({ commandes: [{ etat: '$releve$' }] }).includes('$relevex$'));

console.log('A ter. DATE DE LECTURE ET LIMITE ARRIÈRE (avis chatgpt-review sur d5682b1)');
test('--lu-le : heure avec fuseau lue, Z accepté, secondes facultatives', dateLecture('2026-12-17T20:05+01:00', MAINTENANT).toISOString() === '2026-12-17T19:05:00.000Z' && dateLecture('2026-12-15T08:00:30Z', MAINTENANT).toISOString() === '2026-12-15T08:00:30.000Z');
test('--lu-le : absente, sans fuseau, date impossible, heure impossible, texte → refusée', [undefined, '', '2026-12-17T21:05', '2026-02-31T10:00Z', '2026-12-17T25:00Z', '17/12/2026 21h', 'hier'].every((v) => dateLecture(v, MAINTENANT) === null));
test('--lu-le : plus de 10 min dans le futur → refusée ; 5 min → acceptée (petit décalage d\'horloge)', dateLecture('2026-12-17T19:41Z', MAINTENANT) === null && dateLecture('2026-12-17T19:35Z', MAINTENANT) !== null);
const ESSAI = path.join(os.tmpdir(), 'essai-releve-lbc-' + process.pid + '.txt'); fs.writeFileSync(ESSAI, PAGE);
const cli = (...a) => spawnSync(process.execPath, [path.join(__dirname, 'lbc-releve-commandes.js'), ESSAI, ...a], { encoding: 'utf8' });
test('script sans --lu-le : REFUS (code 2), aucun JSON ni SQL produit', (() => { const s = cli('--onglet-en-cours', '--sql'); return s.status === 2 && s.stdout === '' && /REFUS/.test(s.stderr); })());
test('script avec --lu-le mal formée : REFUS, rien produit', (() => { const s = cli('--onglet-en-cours', '--lu-le', '2026-12-17 21:05', '--sql'); return s.status === 2 && s.stdout === ''; })());
test('vieille copie traitée aujourd\'hui : le relevé garde la date de la copie (l\'appli la verra périmée)', (() => { const s = cli('--onglet-en-cours', '--lu-le', '2026-12-10T09:00+01:00'); const j = JSON.parse(s.stdout); return s.status === 0 && j.releve_at === '2026-12-10T08:00:00.000Z' && j.complet === true; })());
try { fs.unlinkSync(ESSAI); } catch (e) {}
test('date de commande absente et ligne « par … » absente : la recherche s\'arrête à la transaction précédente, rien n\'est emprunté', (() => { const p = PAGE.replace('par Acheteur Deux\n', '').replace('12/12/2026', ''); const r = AP(p); return r.commandes[1].date_commande === '' && r.commandes[0].date_commande === '2026-12-17' && r.complet === false; })());
test('même cas avec la date de la commande précédente juste au-dessus : toujours rien emprunté', (() => { const p = PAGE.replace('par Acheteur Deux\nCouleur : Blanc\n\nCommande passée le\n12 décembre 2026\n12/12/2026\n', ''); const r = AP(p); return r.commandes[1].date_commande === '' && r.complet === false; })());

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

// ── C. BOUTIQUE SHOPIFY (v7.5.234) : ventes payées par les clients, pas encore versées par Shopify Payments ──
console.log('\nC. BOUTIQUE SHOPIFY NOUS DOIT');
const sh = (v, tm) => { ctx.__v = v; ctx.__t = tm === undefined ? T : tm; return vm.runInContext('argentShopifyAnalyser(__v, __t)', ctx); };
const shHtml = (v, tm) => { ctx.__v = v; ctx.__t = tm === undefined ? T : tm; return vm.runInContext('argentShopifyHtml(__v, __t)', ctx); };
const S0 = { releveAt: '2026-12-17T19:00:00Z', solde: 420.5, versements: [ { id: 'p1', date: '2026-12-18', statut: 'scheduled', montant: 600 }, { id: 'p2', date: '2026-12-17', statut: 'in_transit', montant: '250,25' }, { id: 'p0', date: '2026-12-10', statut: 'paid', montant: 900 } ] };
const SH = sh(JSON.stringify(S0));
test('dû Shopify = le SOLDE SEUL, 420,50 : les versements annoncés ne sont PAS additionnés (double compte) ; le versement « paid » est ignoré', SH.ok && SH.total === 420.5 && SH.versements.length === 2, SH);
test('clé absente (undefined, null, vide) : ligne « à brancher », rien d\'inventé', [undefined, null, ''].every((x) => { const e = sh(x); return !e.ok && e.absent; }) && /à brancher/.test(shHtml(null)) && !/nous doit/.test(shHtml(undefined)));
test('le bloc complet affiche la ligne Shopify après Leboncoin et garde les autres « à brancher »', (() => { ctx.__s = JSON.stringify(S0); vm.runInContext('_shopifyARecevoir = __s', ctx); const p = page(J); vm.runInContext('_shopifyARecevoir = undefined', ctx); return /Boutique Shopify nous doit/.test(p) && p.indexOf('Leboncoin nous doit') < p.indexOf('Boutique Shopify nous doit') && /TikTok Shop/.test(p) && /420,5 €/.test(p); })());
test('format inattendu (tableau, nombre, texte non JSON) : « ? » avec la raison, jamais un zéro', ['[1]', '12', 'pas du json', '{"x":1}'].every((x) => { const e = sh(x); const h = shHtml(x); return !e.ok && !e.absent && />\?</.test(h) && /Chiffre inconnu/.test(h); }));
test('solde illisible ou date du relevé absente / dans le futur : refusé', [ { ...S0, solde: 'abc' }, { ...S0, releveAt: undefined }, { ...S0, releveAt: '2026-12-18T20:00:00Z' }, { ...S0, versements: null } ].every((x) => !sh(x).ok));
test('versement au statut inconnu, sans montant ou en double : à vérifier et NON compté (le total reste le solde)', (() => { const e = sh({ ...S0, versements: [ { id: 'a', statut: 'bizarre', montant: 100 }, { id: 'b', statut: 'scheduled' }, { id: 'c', statut: 'scheduled', montant: 50 }, { id: 'c', statut: 'scheduled', montant: 50 } ] }); return e.ok && e.versements.length === 1 && e.aVerifier.length === 3 && e.total === 420.5 && /au total, qui vient du solde seul/.test(shHtml({ ...S0, versements: [ { statut: 'bizarre', montant: 100 } ] })); })());
test('solde négatif −30 € avec 100 € annoncés : dû 0 € (jamais un dû négatif, jamais 100 €) et signalé à part ; solde 0 = 0 €', (() => { const e = sh({ ...S0, solde: -30, versements: [ { id: 'x', statut: 'scheduled', montant: 100 } ] }); const hh = shHtml({ ...S0, solde: -30, versements: [ { id: 'x', statut: 'scheduled', montant: 100 } ] }); return e.total === 0 && e.negatif && /Solde négatif/.test(hh) && sh({ ...S0, solde: 0, versements: [] }).total === 0; })());
test('ligne invalide puis ligne valide de même identifiant : la valide est comptée (avis sur eeed324, point 2)', (() => { const e = sh({ ...S0, versements: [ { id: 'z', statut: 'scheduled' }, { id: 'z', statut: 'scheduled', montant: 80 } ] }); return e.versements.length === 1 && e.versements[0].montant === 80 && e.aVerifier.length === 1; })());
test('« enRetard » facultatif : affiché à part, jamais additionné ; plus grand que le solde = incohérence signalée (plus de plafonnement silencieux)', (() => { const e = sh({ ...S0, enRetard: 5235.16 }); const e2 = sh({ ...S0, enRetard: 100 }); return e.enRetard === 0 && e.enRetardIncoherent === true && e2.enRetard === 100 && e2.total === 420.5 && /déjà passée/.test(shHtml({ ...S0, enRetard: 100 })) && sh(S0).enRetard === 0; })());
test('chiffre de plus de 6 h : signalé « ancien » ; récent : non', sh(S0, Date.parse('2026-12-18T02:00:00Z')).perime === true && sh(S0).perime === false && /Chiffre ancien/.test(shHtml(S0, Date.parse('2026-12-18T02:00:00Z'))));
test('le dû Shopify n\'entre pas dans le dû Leboncoin (deux totaux séparés)', calc(J).total === 1478.5);
test('sbLoadParametres range parametres.shopify_a_recevoir', /if \(r\.cle === 'shopify_a_recevoir'\) _shopifyARecevoir = r\.valeur;/.test(html));
test('montants calculés avec et sans données Shopify : le dû Leboncoin et son affichage sont identiques, le dû Shopify est à part (avis sur d77c315, point 3)', (() => {
  const avec = (() => { ctx.__s = JSON.stringify(S0); vm.runInContext('_shopifyARecevoir = __s', ctx); return calc(J).total; })();
  const sans = (() => { vm.runInContext('_shopifyARecevoir = undefined', ctx); return calc(J).total; })();
  return avec === 1478.5 && sans === 1478.5 && sh(S0).total === 420.5;
})());
test('aucun calcul du chiffre d\'affaires ni des encaissements ne lit le relevé Shopify : seules les fonctions du bloc « Argent dehors » y touchent', (() => {
  const l = html.split('\n'); const ou = [];
  l.forEach((x, i) => { if (/_shopifyARecevoir|argentShopify/.test(x)) { let k = i; while (k > 0 && !/^(async )?function |^var |^const /.test(l[k])) k--; ou.push(l[k].replace(/\(.*$/, '').trim()); } });
  const permis = /^(var _shopifyARecevoir|var ARGENT_SHOPIFY|function argentShopify(Analyser|Html)|function argentDehorsHtml|function argentRelireReleve|(async )?function sbLoadParametres|function argentRedessiner)/;
  return ou.length > 0 && ou.every((x) => permis.test(x));
})());
test('les messages Shopify ne disent plus « au moins » ni « non compté » : le total est le solde seul', (() => { const h = shHtml({ ...S0, versements: [ { id: 'a', statut: 'bizarre', montant: 100 } ] }); return !/au moins/.test(h) && !/non compté/.test(h) && /au total, qui vient du solde seul/.test(h); })());
test('versements annoncés plus gros que le solde (850,25 > 420,50) : incohérence signalée, jamais « déjà compris » ; cas cohérent (100 + 50 <= 420,50) : « détail indicatif » et pas d\'alerte (avis sur fd895e1)', (() => {
  const bad = shHtml(S0), e = sh(S0), okc = { ...S0, versements: [ { id: 'a', date: '2026-12-18', statut: 'scheduled', montant: 100 }, { id: 'b', date: '2026-12-19', statut: 'in_transit', montant: 50 } ] };
  const good = shHtml(okc), g = sh(okc);
  return e.incoherent === true && e.somme === 850.25 && e.total === 420.5 && /Incohérence/.test(bad) && !/déjà compris/.test(bad) && g.incoherent === false && g.somme === 150 && /détail indicatif/.test(good) && !/déjà compris/.test(good) && !/Incohérence/.test(good);
})());
test('incohérence (versements > solde, ou « en retard » > solde) : le dû est présenté comme INCERTAIN, jamais comme un fait ; cas cohérent : aucune mention (avis sur c76663e)', (() => {
  const e1 = sh(S0), h1 = shHtml(S0);
  const S2 = { ...S0, versements: [], enRetard: 9000 }; const e2 = sh(S2), h2 = shHtml(S2);
  const S3 = { ...S0, versements: [], enRetard: 100 }; const e3 = sh(S3), h3 = shHtml(S3);
  return e1.incoherent && /à vérifier\)/.test(h1) && /incertain : /.test(h1)
    && e2.enRetardIncoherent === true && e2.enRetard === 0 && e2.enRetardBrut === 9000 && e2.total === 420.5 && /à vérifier\)/.test(h2) && /Incohérence : « en retard »/.test(h2) && /incertain : /.test(h2)
    && e3.enRetardIncoherent === false && e3.enRetard === 100 && !/incertain/.test(h3) && !/à vérifier\)/.test(h3);
})());
test('versement sans identifiant, « enRetard » illisible ou négatif : signalés « à vérifier », libellé du total « incertain » ; cas propre : rien (avis sur b24fdae)', (() => {
  const sansId = { ...S0, versements: [ { date: '2026-12-18', statut: 'scheduled', montant: 100 }, { date: '2026-12-18', statut: 'scheduled', montant: 100 } ] };
  const a = sh(sansId), ha = shHtml(sansId);
  const b = sh({ ...S0, versements: [], enRetard: 'abc' }), hb = shHtml({ ...S0, versements: [], enRetard: 'abc' });
  const c = sh({ ...S0, versements: [], enRetard: -5 });
  const propre = { ...S0, versements: [ { id: 'a', date: '2026-12-18', statut: 'scheduled', montant: 100 } ], enRetard: 50 };
  const d = sh(propre), hd = shHtml(propre);
  return a.idAbsent === true && a.versements.length === 0 && a.aVerifier.length === 2 && a.total === 420.5 && /montant incertain/.test(ha)
    && b.enRetardInvalide === true && b.aVerifier.length === 1 && /montant incertain/.test(hb) && c.enRetardInvalide === true && c.enRetard === 0
    && d.idAbsent === false && d.enRetardInvalide === false && d.aVerifier.length === 0 && !/montant incertain/.test(hd);
})());
test('identifiants « constructor », « toString », « __proto__ » : versements valides, pas de faux doublon ; vrai doublon toujours détecté (avis sur dc6f183)', (() => {
  const ids = ['constructor', 'toString', '__proto__', 'hasOwnProperty'];
  const e = sh({ ...S0, versements: ids.map((id, k) => ({ id, date: '2026-12-18', statut: 'scheduled', montant: 10 + k })) });
  const d = sh({ ...S0, versements: [ { id: 'constructor', statut: 'scheduled', montant: 10 }, { id: 'constructor', statut: 'scheduled', montant: 10 } ] });
  return e.versements.length === 4 && e.aVerifier.length === 0 && d.versements.length === 1 && d.aVerifier.length === 1;
})());
test('aucune ligne Shopify n\'est ajoutée au chiffre d\'affaires ni aux encaissements (le texte l\'indique)', /n\\'est pas compté dans le chiffre d\\'affaires ni dans les encaissements/.test(html));
test('dû = « Paiement en attente » seulement : 199 + 1279,50 = 1478,50', C.ok && C.total === 1478.5 && C.nb === 2, C);
test('un versement groupé par date (28/12 : 2 commandes)', C.versements.length === 1 && C.versements[0].date === '2026-12-28' && C.versements[0].nb === 2);
test('colis envoyé à part (189), colis non reçu à part (349)', C.enRoute.montant === 189 && C.enRoute.nb === 1 && C.aRisque.montant === 349 && C.aRisque.nb === 1);
test('« Retour demandé » avec le non reçu ; « Paiement déclenché » à part ; aucun des deux dans le dû', (() => { const r = mod((c) => { c[0].etat = 'Retour demandé'; c[3].etat = 'Paiement déclenché'; }); return r.total === 1478.5 && r.aRisque.montant === 189 && r.declenche.montant === 349 && r.aVerifier.length === 0; })());
test('le relevé brut (objet) est accepté aussi', calc(R).total === 1478.5);
test('non chargé (undefined) : pas de chiffre', (() => { const r = calc(undefined); return !r.ok && /non chargé/.test(r.raison); })());
test('absent (null / vide) : pas de chiffre', !calc(null).ok && !calc('').ok && !calc('   ').ok);
test('JSON illisible, tableau, sans liste : pas de chiffre', !calc('{oups').ok && !calc('[]').ok && !calc('{"releve_at":"2026-12-17T10:00:00Z","complet":true}').ok);
test('relevé incomplet : pas de chiffre', (() => { const r = calc(Object.assign({}, R, { complet: false })); return !r.ok && /incomplet/.test(r.raison); })());
test('marqué complet mais liste tronquée (attendu 4, 3 lignes) : pas de chiffre', (() => { const r = calc(Object.assign({}, R, { commandes: R.commandes.slice(0, 3) })); return !r.ok && /incomplet/.test(r.raison); })());
test('marqué complet, liste vide, attendu 4 : pas de « 0 € » certain', !calc(Object.assign({}, R, { commandes: [] })).ok);
test('marqué complet sans nombre annoncé : pas de chiffre', !calc(Object.assign({}, R, { attendu: undefined })).ok && !calc(Object.assign({}, R, { attendu: '4' })).ok);
test('sans date ou date illisible : pas de chiffre', !calc(Object.assign({}, R, { releve_at: undefined })).ok && !calc(Object.assign({}, R, { releve_at: 'hier' })).ok);
test('daté dans le futur : refusé au-delà de 10 min d\'avance (tolérance d\'horloge annoncée), accepté en deçà', !calc(Object.assign({}, R, { releve_at: '2026-12-18T19:30:00Z' })).ok && !calc(Object.assign({}, R, { releve_at: '2026-12-17T19:40:01Z' })).ok && calc(Object.assign({}, R, { releve_at: '2026-12-17T19:40:00Z' })).ok && calc(Object.assign({}, R, { releve_at: '2026-12-17T19:35:00Z' })).ok);
test('relevé de plus de 36 h : affiché mais « ancien »', (() => { const r = calc(Object.assign({}, R, { releve_at: '2026-12-15T19:00:00Z' })); return r.ok && r.perime === true; })());
test('versement dont la date est passée : marqué « échu »', calc(J, T, '2026-12-29').echus.length === 1);
// (avis chatgpt-review sur 695d783, point 1) un doublon peut cacher une commande manquante : relevé incomplet, aucun chiffre
const DOUBLE = /plusieurs fois/;
test('doublon identique à la place d\'une commande manquante (nombre annoncé respecté) : INCOMPLET, aucun chiffre', (() => { const o = JSON.parse(J); o.commandes[3] = Object.assign({}, o.commandes[1]); const r = calc(o); return !r.ok && DOUBLE.test(r.raison) && /Chiffre inconnu/.test(page(o)); })());
test('doublon en plus (nombre annoncé ajusté) : INCOMPLET aussi', (() => { const o = JSON.parse(J); o.commandes.push(Object.assign({}, o.commandes[1])); o.attendu = 5; const r = calc(o); return !r.ok && DOUBLE.test(r.raison); })());
test('doublon contradictoire (montants ou états différents) : INCOMPLET dans les deux ordres', (() => {
  const a = JSON.parse(J); a.commandes.push(Object.assign({}, a.commandes[1], { total: 999 })); a.attendu = 5;
  const b = JSON.parse(J); b.commandes.splice(1, 0, Object.assign({}, b.commandes[1], { total: 999 })); b.attendu = 5;
  const c = JSON.parse(J); c.commandes.unshift(Object.assign({}, c.commandes[1], { etat: 'Colis envoyé', versement: '' })); c.attendu = 5;
  return [a, b, c].every((o) => { const r = calc(o); return !r.ok && DOUBLE.test(r.raison); });
})());
test('n° de transaction en nombre ou en texte : même commande, doublon reconnu', (() => { const o = JSON.parse(J); o.commandes[3] = Object.assign({}, o.commandes[1], { transaction: Number(o.commandes[1].transaction) }); return !calc(o).ok; })());
test('script : même n° de transaction deux fois dans la page (nombre annoncé respecté) → relevé incomplet', (() => { const p = PAGE.replace('N° de transaction : 444', 'N° de transaction : 222'); const r = AP(p); return r.commandes.length === 4 && r.complet === false; })());
test('« Paiement en attente » sans date de versement : non compté, signalé', (() => { const r = mod((c) => { c[1].versement = ''; }); return r.total === 1279.5 && r.aVerifier.length === 1; })());
test('date de versement « illisible:… » : non comptée, signalée', (() => { const r = mod((c) => { c[1].versement = 'illisible:31 février'; }); return r.total === 1279.5 && r.aVerifier.length === 1; })());
test('montant absent, nul, négatif ou texte : non compté, signalé', (() => { const r = mod((c) => { c[1].total = null; c[2].total = 'beaucoup'; c[0].total = -5; c[3].total = 0; }); return r.total === 0 && r.aVerifier.length === 4; })());
test('montant en texte décimal « 199,00 » : accepté', mod((c) => { c[1].total = '199,00'; }).total === 1478.5);
test('n° de transaction absent : signalé', mod((c) => { delete c[1].transaction; }).aVerifier.length === 1);
test('état inconnu : signalé, jamais compté comme dû', (() => { const r = mod((c) => { c[0].etat = 'Remboursée'; }); return r.total === 1478.5 && r.enRoute.nb === 0 && /état inconnu/.test(r.aVerifier[0].raisons[0]); })());
test('ligne nulle ou non-objet : signalée, pas de plantage', (() => { const o = JSON.parse(J); o.commandes.push(null, 'x'); o.attendu = 6; return calc(o).aVerifier.length === 2; })());
test('« Colis à envoyer » et « Disponibilité à confirmer » : « pas encore envoyés », jamais « envoyés »', (() => { const r = mod((c) => { c[0].etat = 'Colis à envoyer'; c[3].etat = 'Disponibilité à confirmer'; }); return r.enRoute.nb === 0 && r.aEnvoyer.nb === 2 && r.aEnvoyer.montant === 538; })());
test('liste vide annoncée vide (« En cours (0) ») : 0 €, « aucun versement programmé »', (() => { const v = Object.assign({}, R, { commandes: [], attendu: 0 }); const r = calc(v); return r.ok && r.total === 0 && /Aucun versement programmé/.test(page(v)); })());

console.log('\nC. AFFICHAGE');
const h = page(J);
test('total, date de versement, colis envoyés, non reçu, date du relevé', /1[\s ]?478,5 €/.test(h) && h.includes('le 28/12') && h.includes('Colis envoyés') && h.includes('Colis non reçu ou retour demandé') && /Relevé de la page Commandes de Leboncoin du 17\/12/.test(h), h);
test('sans relevé : « ? » et la raison, aucun montant', (() => { const x = page(null); return x.includes('>?<') && x.includes('Chiffre inconnu') && !/\d €/.test(x); })());
test('date du relevé avec l\'année (avis sur 681ff85, point 2)', /du 17\/12\/2026 à /.test(h) && /du 15\/12\/2025 à /.test(page(Object.assign({}, R, { releve_at: '2025-12-15T12:00:00Z' }), Date.parse('2025-12-15T13:00:00Z'), '2025-12-15')));
test('« (au moins) » quand une ligne est à vérifier', page(JSON.stringify(Object.assign({}, R, { attendu: 5, commandes: R.commandes.concat([{ transaction: '999', total: null, etat: 'Paiement en attente', versement: '2026-12-28' }]) }))).includes('(au moins)'));
test('état venant de la page échappé dans l\'affichage (pas de HTML injecté)', !page(JSON.stringify(Object.assign({}, R, { attendu: 1, commandes: [{ transaction: '1', total: 5, etat: '<img src=x onerror=alert(1)>' }] }))).includes('<img'));
test('autres marketplaces : « à brancher »', ['TikTok Shop', 'Cdiscount', 'Amazon', 'ManoMano'].every((m) => h.includes(m)) && h.includes('à brancher'));
test('plus aucune estimation tirée du champ « encaissé »', !/argentDehorsCalcul|montantEncBrut/.test(html.slice(i, j)));

test('affichage : « Pas encore envoyés » distinct de « Colis envoyés »', (() => { const o = JSON.parse(J); o.commandes[3].etat = 'Colis à envoyer'; const x = page(o); return x.includes('Pas encore envoyés') && x.includes('Colis envoyés'); })());

console.log('\nD. BRANCHEMENT DANS L\'APPLI');
test('le bloc porte un identifiant pour être redessiné seul', h.includes('id="argentDehorsBloc"'));
test('finRender relit le relevé à chaque affichage des finances (revue native Codex sur 562d03f)', html.includes('try { argentRelireReleve(); argentMinuteur(); } catch(e) {}'));
test('le bloc reçoit le relevé chargé, pas les commandes', html.includes('argentDehorsHtml(_lbcReleveCommandes, Date.now(), _argentAuj())') && !html.includes('argentDehorsHtml(commandes'));
test('sbLoadParametres range parametres.lbc_commandes_en_cours', /if \(r\.cle === 'lbc_commandes_en_cours'\) _lbcReleveCommandes = r\.valeur;/.test(html));
test('la lecture des paramètres exclut toujours pin_* et tiktok_*', html.includes("parametres?select=cle,valeur&cle=not.like.pin_*&cle=not.like.tiktok_*"));

// relecture du relevé : une clé, au plus une fois par minute, bloc redessiné s'il a changé, ancien gardé si la lecture échoue
(async () => {
  const ctx2 = vm.createContext({ SUPABASE_URL: 'https://x', SUPABASE_KEY: 'k' });
  let appels = 0, rep = [{ cle: 'lbc_commandes_en_cours', valeur: J }], echec = false;
  const el = { outerHTML: '' };
  ctx2.fetch = async (url) => { appels++; if (echec) throw new Error('réseau'); if (!/cle=in\.\(lbc_commandes_en_cours,shopify_a_recevoir\)/.test(url) || /pin_|select=\*/.test(url)) throw new Error('mauvaise requête ' + url); return { ok: true, json: async () => rep }; };
  ctx2.document = { getElementById: (id) => (id === 'argentDehorsBloc' ? el : null) };
  vm.runInContext("function caisseR2(n) { return Math.round((parseFloat(n) || 0) * 100) / 100; }\n" + html.slice(i, j), ctx2);
  const relire = (t) => { ctx2.__t = t; return vm.runInContext('argentRelireReleve(__t)', ctx2); };
  await relire(1000);
  test('relecture : une seule clé lue, nouveau relevé affiché dans le bloc', appels === 1 && /1[\s\u202f]?478,5 €/.test(el.outerHTML));
  el.outerHTML = 'inchangé'; await relire(30000);
  test('relecture : pas plus d\'une lecture par minute', appels === 1 && el.outerHTML === 'inchangé');
  await relire(70000);
  test('relecture : relevé identique → bloc non redessiné', appels === 2 && el.outerHTML === 'inchangé');
  echec = true; await relire(140000);
  test('relecture en échec : l\'ancien relevé reste', appels === 3 && vm.runInContext('_lbcReleveCommandes', ctx2) === J);
  await relire(150000); await relire(160000); await relire(199000);
  test('après un échec : toujours pas plus d\'une lecture par minute, même avec des affichages rapprochés (avis sur 695d783)', appels === 3);
  ctx2.fetch = ((f) => async (u) => { appels++; return { ok: false, json: async () => null }; })(ctx2.fetch); const avant = appels;
  await relire(210000); await relire(220000); await relire(230000);
  test('réponse en erreur (HTTP) : une seule lecture dans la minute aussi', appels === avant + 1);
  ctx2.fetch = async (url) => { appels++; return { ok: true, json: async () => rep }; };
  echec = false; rep = []; await relire(280000);
  test('relevé retiré de la base : bloc « ? »', /Chiffre inconnu/.test(el.outerHTML));
  // (avis chatgpt-review sur 681ff85, point 1) le bloc suit l'heure même quand le relevé ne change pas
  vm.runInContext('var __n = 0; Date.now = function() { return __n; };', ctx2);
  const aHeure = (iso) => { ctx2.__n = Date.parse(iso); return vm.runInContext('argentRedessiner()', ctx2); };
  rep = [{ cle: 'lbc_commandes_en_cours', valeur: J }]; ctx2.__n = Date.parse('2026-12-18T06:00:00Z'); await relire(400000);
  test('relevé remis en base : bloc redessiné avec le chiffre', /1[\s\u202f]?478,5 €/.test(el.outerHTML) && !/Relevé ancien/.test(el.outerHTML));
  const r1 = aHeure('2026-12-18T06:01:00Z');
  test('même relevé, même indications : bloc NON redessiné', r1 === false);
  aHeure('2026-12-19T09:00:00Z');
  test('même relevé, mais plus de 36 h écoulées : bloc redessiné et marqué « ancien » sans nouvelle lecture', /Relevé ancien/.test(el.outerHTML));
  aHeure('2026-12-29T09:00:00Z');
  test('même relevé, date de versement passée : bloc redessiné avec « date passée »', /date passée/.test(el.outerHTML));
  ctx2.__n = Date.parse('2026-12-18T06:00:00Z'); const nAv = appels; await relire(470000);
  test('relecture qui rend le même relevé : bloc recalculé à l\'heure actuelle', appels === nAv + 1 && !/Relevé ancien/.test(el.outerHTML));
  const mins = []; ctx2.setInterval = (f, ms) => { mins.push([f, ms]); return mins.length; };
  vm.runInContext('argentMinuteur(); argentMinuteur();', ctx2);
  test('minuteur : un seul, toutes les minutes', mins.length === 1 && mins[0][1] === 60000);
  ctx2.__n = Date.parse('2026-12-19T10:00:00Z'); mins[0][0]();
  test('minuteur : redessine le bloc à l\'écran quand l\'heure change ses indications', /Relevé ancien/.test(el.outerHTML));
  ctx2.document = { getElementById: () => null }; const nM = appels; mins[0][0]();
  test('minuteur : bloc absent de l\'écran → rien (aucune lecture)', appels === nM);

  // (avis Codex sur 47249a1) échec dès la PREMIÈRE lecture, relevé jamais chargé (_lbcReleveCommandes encore undefined)
  const ctx3 = vm.createContext({ SUPABASE_URL: 'https://x', SUPABASE_KEY: 'k' }); let n3 = 0;
  ctx3.fetch = async () => { n3++; throw new Error('réseau'); }; ctx3.document = { getElementById: () => null };
  vm.runInContext("function caisseR2(n) { return Math.round((parseFloat(n) || 0) * 100) / 100; }\n" + html.slice(i, j), ctx3);
  const relire3 = async (t) => { ctx3.__t = t; await vm.runInContext('argentRelireReleve(__t)', ctx3); };
  await relire3(1000); await relire3(2000); await relire3(3000); await relire3(50000);
  test('échec dès la première lecture (relevé jamais chargé) : une seule tentative par minute (avis Codex sur 47249a1)', n3 === 1 && vm.runInContext('_lbcReleveCommandes', ctx3) === undefined);
  await relire3(62000);
  test('… puis une nouvelle tentative après une minute', n3 === 2);
  console.log('\n' + ok + ' OK, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
