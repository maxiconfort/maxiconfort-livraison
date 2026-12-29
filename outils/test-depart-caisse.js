// Banc de test « Date de départ de la caisse » (v7.5.217, 15/12/2026, décision de Borhen).
// Usage : node outils/test-depart-caisse.js
// Il EXTRAIT le vrai code de maxiconfort-v7.html (bloc CAISSE-DEPART, paiement PAI, calcul des espèces d'une tournée, page Santé,
// page Encaissements simple, achats automatiques) et l'exécute dans un bac à sable : aucune connexion, aucune donnée réelle.
// VALEURS FICTIVES uniquement (dépôt PUBLIC).
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
const racine = path.join(__dirname, '..');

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
  const bac = { console, Math, Date, JSON, parseFloat, parseInt, String, Array, Object, Number, isNaN, RegExp,
    commandes: [], tournees: [], depenses: [], caissesRemises: {}, role: 'admin', findStopForCmd: () => null, window: {} };
  vm.createContext(bac);
  vm.runInContext(extraireBloc('var PAI_MODE_SITE', '// PAI-FIN'), bac);
  // fonctions d'une ligne (expression régulière avec des guillemets : lue jusqu'à la fin de la ligne)
  for (const f of ['function dropEchap(s)', 'function rtArrondi(n)', 'function dropEur(n)']) { const i = html.indexOf(f); if (i < 0) throw new Error('fonction introuvable : ' + f); vm.runInContext(html.slice(i, html.indexOf('\n', i)), bac); }
  for (const f of ['function getMontantEspecesCmd(c)', 'function getCmdsLivresParTournee(t)', 'function rtDepenseDeTournee(d, t, listeTournees)',
'function encVerdictTournee(x)', 'function encVerdictLivreur(lv, infos)',
    'function encSimpleHtmlDe(b, blocs, jour, archive)', 'function santeCalculerCaisseEspeces()', 'function dropAchatsAutoHtmlDe(A)']) {
    vm.runInContext(extraireFonction(f), bac);
  }
  vm.runInContext(extraireBloc('// ── CAISSE-DEPART-DEBUT', '// CAISSE-DEPART-FIN'), bac);
  { const i = html.indexOf('var DROP_MONTANT_MAX ='); vm.runInContext(html.slice(i, html.indexOf('\n', i)), bac); }
  vm.runInContext(extraireFonction('function dropMontant('), bac);
  return bac;
}

// ---------- données FICTIVES ----------
const CMD = (id, prix, plus) => Object.assign({ id, client: 'Client ' + id, prix, paie: 'Espèces', stpaie: 'Payé', montantEnc: prix, statut: 'livré', date: '2026-12-10', origine: 'LeBonCoin', refMarketplace: '', livreur: 'RANOU' }, plus || {});
const T = (id, date, cmds, plus) => Object.assign({ id, date, livreur: 'RANOU', statut: 'terminée', stops: cmds.map((c) => ({ cmdId: c, client: 'Client ' + c, statut: 'livré' })) }, plus || {});
const DEP = (id, montant, plus) => Object.assign({ id, montant, livreur: 'RANOU', modePaie: 'Espèces', cat: 'Achat fournisseur', date: '2026-12-14', comment: '' }, plus || {});
function jeu(bac) {
  bac.commandes = [
    CMD('#A1', 300, { date: '2026-12-13' }),                   // tournée du 13 : AVANT le départ, jamais validée
    CMD('#B1', 200, { date: '2026-12-14' }),                   // tournée du 14 non validée
    CMD('#C1', 400, { date: '2026-12-14' }),                   // tournée du 14 VALIDÉE le 13 (remise datée avant le départ)
    CMD('#D1', 500, { date: '2026-12-10' }),                   // tournée du 10 validée : ancienne caisse
    CMD('#E1', 150, { date: '2026-12-15', paie: 'CB' }),       // CB : jamais dans les espèces
  ];
  bac.tournees = [
    T('T-A', '2026-12-13', ['#A1']), T('T-B', '2026-12-14', ['#B1']), T('T-C', '2026-12-14', ['#C1'], { livreur: 'Ranou' }),
    T('T-D', '2026-12-10', ['#D1']), T('T-E', '2026-12-15', ['#E1']), T('T-X', null, []), T('T-F', '2026-12-20', [], { statut: 'en cours' }),
  ];
  bac.depenses = [
    DEP('d1', 50, { date: '2026-12-13', tourneeId: 'T-A' }),
    DEP('auto-1', 185, { date: '2026-12-14', tourneeId: 'T-B' }),           // achat dropshipping payé en espèces (montant réel)
    DEP('d-cb', 40, { date: '2026-12-14', tourneeId: 'T-B', modePaie: 'CB' }), // CB société : jamais déduite
    DEP('d-sans-date', 10, { date: null, tourneeId: 'T-C' }),                 // dépense sans date rattachée à une tournée du 14 : suit sa tournée
    DEP('c1', 30, { livreur: 'CAISSE', date: '2026-12-15' }),                 // dépense de la caisse après le départ
    DEP('c2', 100, { livreur: 'CAISSE', date: '2026-12-01' }),                // dépense de la caisse avant le départ : ignorée
    DEP('c3', 7, { livreur: 'CAISSE', date: '' }),                            // sans date : jamais comptée
    DEP('c4', 9, { livreur: 'CAISSE', date: '15/12/2026' }),                  // mal formée : jamais comptée
    DEP('c5', 20, { livreur: 'CAISSE', date: '2026-12-16', modePaie: 'CB' }),  // CB de la caisse : pas dans le solde espèces
  ];
  bac.caissesRemises = { 't_T-C': { validee: true, date: '2026-12-13T20:00:00Z' }, 't_T-D': { validee: true, date: '2026-12-10T20:00:00Z' } };
}

console.log('\n1. RÉGLAGE UNIQUE');
essai('réglage', () => {
  const b = nouveauBac();
  test('date de départ = 2026-12-14, solde d\'ouverture = 0', b.CAISSE_DEPART === '2026-12-14' && b.CAISSE_SOLDE_OUVERTURE === 0);
  test('la date de départ n\'est écrite qu\'UNE fois dans l\'appli (constante nommée)', html.split("'2026-12-14'").length - 1 === 1, html.split("'2026-12-14'").length - 1);
  test('texte du départ : 14/12/2026', b.caisseDepartTexte() === '14/12/2026');
});

console.log('\n2. QUELLE DATE COMPTE (jour local, chaîne AAAA-MM-JJ)');
essai('dates', () => {
  const b = nouveauBac();
  test('le 14 inclus compte, le 13 non', b.caisseCompte('2026-12-14') && !b.caisseCompte('2026-12-13'));
  test('date avec heure : le jour écrit compte (pas de conversion de fuseau)', b.caisseCompte('2026-12-14T00:30:00') && !b.caisseCompte('2026-12-13T23:59:59'));
  test('date absente, vide ou mal formée : jamais comptée', [null, undefined, '', '15/12/2026', 'n/a', 20261214, {}].every((d) => !b.caisseCompte(d)));
  // avis Codex sur 832325d, point 3 : validité calendaire stricte
  const impossibles = ['2026-02-30', '2026-13-01', '2026-00-10', '2026-99-99', '2026-12-32', '2026-12-00', '2026-04-31', '2027-02-29', '2026-02-29T10:00:00', '0000-01-01'];
  test('dates impossibles : jamais comptées (' + impossibles.join(', ') + ')', impossibles.every((d) => b.caisseDateIso(d) === '' && !b.caisseCompte(d)), impossibles.filter((d) => b.caisseDateIso(d) !== ''));
  test('dates réelles en limite : 29/02 d\'une année bissextile (2028, 2000), 31/12, 30/04, 28/02 acceptées', ['2028-02-29', '2000-02-29', '2026-12-31', '2026-04-30', '2027-02-28', '2026-12-31T23:59:59']
    .every((d) => b.caisseDateIso(d) === d.slice(0, 10)) && b.caisseCompte('2028-02-29') && b.caisseCompte('2026-12-31'));
  test('1900 n\'est pas bissextile (1900-02-29 refusée)', b.caisseDateIso('1900-02-29') === '');
});

console.log('\n3. CAISSE GÉNÉRALE DEPUIS LE 14/12/2026 (période : décembre)');
essai('totaux', () => {
  const b = nouveauBac(); jeu(b);
  const r = b.caisseTotaux({ tournees: b.tournees, depenses: b.depenses, remises: b.caissesRemises, range: { du: '2026-12-01', au: '2026-12-31' } });
  test('Collectées = espèces des tournées depuis le 14 (200 + 400 ; CB et tournées d\'avant exclues)', r.collectees === 600, r);
  test('Remises = tournée du 14 validée (400 − 10 de dépense sans date rattachée) ; la tournée du 10 validée n\'y est plus', r.remises === 390, r);
  test('En attente = tournée du 14 non validée : 200 − 185 (achat payé, montant réel) ; la tournée du 13 jamais validée n\'y est plus', r.enAttente === 15, r);
  test('Solde caisse réel = 0 (ouverture) + 390 remis − 30 dépense caisse du 15', r.solde === 360, r);
  test('dépenses de la caisse de la période depuis le départ : espèces 30, CB 20 (avant le départ, sans date, mal formée : ignorées)', r.depCaisseEsp === 30 && r.depCaisseCb === 20, r);
  test('archivé : les tournées d\'avant le 14 de la période (T-A, T-D), jamais supprimées', r.archives.map((t) => t.id).sort().join(',') === 'T-A,T-D', r.archives.map((t) => t.id));
  test('rien n\'est modifié dans les données (tournées, dépenses, remises)', b.tournees.length === 7 && b.depenses.length === 9 && Object.keys(b.caissesRemises).length === 2);
  const r2 = b.caisseTotaux({ tournees: b.tournees, depenses: b.depenses, remises: b.caissesRemises, range: { du: '2026-11-01', au: '2026-11-30' } });
  test('le solde ne dépend pas de la période affichée (novembre : solde 360, collectées 0)', r2.solde === 360 && r2.collectees === 0 && r2.enAttente === 0, r2);
});

console.log('\n4. RIEN DEPUIS LE DÉPART : 0 € AFFICHÉ CLAIREMENT');
essai('zéro', () => {
  const b = nouveauBac(); jeu(b);
  const avant = { tournees: b.tournees.filter((t) => t.date && t.date < '2026-12-14'), depenses: b.depenses.filter((d) => d.date && d.date < '2026-12-14'), remises: b.caissesRemises };
  const r = b.caisseTotaux(Object.assign({ range: { du: '2026-12-01', au: '2026-12-31' } }, avant));
  test('aucune donnée depuis le 14 : tout à 0', r.collectees === 0 && r.remises === 0 && r.enAttente === 0 && r.solde === 0, r);
  const h = b.caisseGeneraleHtmlDe(r, 0);
  test('bloc « Caisse générale » affiché même à 0 : « 0 € » et « depuis le 14/12/2026 »', /En caisse/.test(h) && /depuis le 14\/12\/2026/.test(h) && />0 €</.test(h), h.slice(0, 300));
  test('le libellé « depuis le début » a disparu de l\'appli', html.indexOf('(depuis le début)') < 0);
  const hv = b.caisseGeneraleHtmlDe(b.caisseTotaux({ tournees: b.tournees, depenses: b.depenses, remises: b.caissesRemises, range: { du: '2026-12-01', au: '2026-12-31' } }), 0);
  test('avec des espèces : le solde est montré (360 €)', /360 €/.test(hv));
});

console.log('\n5. RETOUR DE TOURNÉE : AVANT LE 14 = ARCHIVÉ (consultable, sans bouton)');
essai('archive', () => {
  const b = nouveauBac(); jeu(b);
  const infos = b.tournees.filter((t) => t.date).map((t) => ({ t, lv: t.livreur, cmdsLv: [], especes: 100, depEspLv: 0, aRemettre: 100, dejaRemis: !!b.caissesRemises['t_' + t.id], caisseKey: 't_' + t.id, point: { aValider: 2 } }));
  const s = b.caisseRepartir(infos);
  test('tournées d\'avant le 14 rangées à part ; celles du 14 et après restent à traiter', s.archives.map((x) => x.t.id).sort().join(',') === 'T-A,T-D' && s.courants.map((x) => x.t.id).sort().join(',') === 'T-B,T-C,T-E,T-F');
  test('repli « Avant le 14 » MASQUÉ par défaut (demande Borhen 16/12) : rien affiché, tournées gardées en base', b.CAISSE_AFFICHER_ARCHIVE === false && b.caisseArchiveHtmlDe(s.archives) === '');
  b.CAISSE_AFFICHER_ARCHIVE = true; // contenu du repli vérifié quand on le réactive
  const h = b.caisseArchiveHtmlDe(s.archives);
  test('repli « Avant le 14/12/2026 (archivé) » fermé par défaut, sans bouton de validation ni alerte d\'arrêts', /<details/.test(h) && !/<details[^>]*open/.test(h) && /Avant le 14\/12\/2026 \(archivé\)/.test(h)
    && !/validerRemiseCaisse|annulerRemiseCaisse/.test(h) && !/sans résultat/.test(h), h);
  test('le repli dit « jamais validée » / « validée » et cite chaque tournée', /T-A/.test(h) && /T-D/.test(h) && /jamais validée/.test(h) && /validée/.test(h));
  test('pas de repli s\'il n\'y a rien avant le départ', b.caisseArchiveHtmlDe([]) === '');
  const src = extraireBloc('function finRender()', '} // fin finRender');
  test('finRender : « à traiter », « à remettre » et validés ne lisent que les tournées depuis le départ', /caisseRepartir\(retInfos\)/.test(src) && /caisseArchiveHtmlDe\(/.test(src) && /caisseTotaux\(/.test(src));
});

console.log('\n6. PAGE SANTÉ ET PAGE ENCAISSEMENTS SIMPLE : MÊME RÈGLE');
essai('autres écrans', () => {
  const b = nouveauBac(); jeu(b);
  test('page Santé : caisse espèces = solde depuis le départ (360 ; « depuis le début » donnait 744)', b.santeCalculerCaisseEspeces() === 360, b.santeCalculerCaisseEspeces());
  const h = b.encSimpleHtmlDe({ ok: true, benefice: 10, livraisons: 1 }, [], '2026-12-13', true);
  test('Encaissements simple, jour d\'avant le 14 : « caisse archivée », aucun « il me doit », aucun bouton', /archivée/.test(h) && !/validerRemiseCaisse/.test(h) && !/il me doit/.test(h), h.slice(-400));
  const h2 = b.encSimpleHtmlDe({ ok: true }, [], '2026-12-14');
  test('Encaissements simple, jour du départ : affichage habituel', /Aucune tournée ce jour-là/.test(h2) && !/archivée/.test(h2));
  const src = extraireFonction('function encSimpleRendre()');
  test('encSimpleRendre : jour d\'avant le départ = archivé (caisseCompte), rien d\'attendu à valider', /caisseCompte\(jour\)/.test(src));
});

console.log('\n7. ACHATS DROPSHIPPING : LE LIVREUR DÉDUIT LE MONTANT RÉELLEMENT PAYÉ');
essai('achats', () => {
  const b = nouveauBac();
  const hA = b.dropAchatsAutoHtmlDe({ ok: true, achats: [{ id: 7, cmd_id: '#A2', libelle: 'Lit fictif', fournisseur: 'Fournisseur fictif', prix_prevu_ht: 185, montant_paye_ht: 185, montant_paye_ttc: 222, statut: 'paye', depense_id: 'auto-7' }], alertes: [] });
  test('fin de journée : « payé 185 € » en premier, TTC présenté pour la comptabilité seulement', /payé <strong>185 €<\/strong>/.test(hA) && /222 € TTC \(comptabilité\)/.test(hA), hA);
  const src = extraireFonction('async function dropAchatAutoCorriger(id)');
  test('correction : on saisit le montant RÉELLEMENT PAYÉ par le livreur (plus « TTC »)', /RÉELLEMENT payé par le livreur/.test(src) && !/payé TTC/.test(src), src.slice(0, 200));
  const m = path.join(racine, 'supabase', 'migrations', '048_caisse_achat_paye_reel.sql');
  const sql = fs.existsSync(m) ? fs.readFileSync(m, 'utf8') : '';
  test('migration 048 écrite : dépense automatique = prix payé (HT) ; NOUVELLE correction liv_achat_auto_corriger_paye ; l\'ancienne (044) n\'est PAS redéfinie',
    /create or replace function interne\.l044_payer/.test(sql) && /create or replace function public\.liv_achat_auto_corriger_paye\(/.test(sql)
    && !/create or replace function public\.liv_achat_auto_corriger\(/.test(sql), m);
});

console.log('\n9. AVIS CODEX SUR 3eef305 (point 1) : ESPÈCES SANS TOURNÉE DATÉES PAR LA LIVRAISON EFFECTIVE');
essai('date de livraison', () => {
  const b = nouveauBac();
  const tl = [T('T-L', '2026-12-14', ['#L1'])];
  test('arrêt livré dans une tournée : date de CETTE tournée (14), pas la date prévue de la commande (12)', b.caisseDateLivraison(CMD('#L1', 100, { date: '2026-12-12', dateCmd: '2026-12-10' }), tl) === '2026-12-14');
  const tr = [T('T-R1', '2026-12-12', [], { stops: [{ cmdId: '#R1', statut: 'reporté' }] }), T('T-R2', '2026-12-15', ['#R1'])];
  test('commande reportée : seule la tournée où l\'arrêt est LIVRÉ compte (15)', b.caisseDateLivraison(CMD('#R1', 100, { date: '2026-12-12' }), tr) === '2026-12-15');
  test('sans arrêt livré : tournée de l\'encaissement (encaisseTournee)', b.caisseDateLivraison(CMD('#Q1', 100, { date: '2026-12-12', encaisseTournee: 'T-L' }), tl) === '2026-12-14');
  test('sans tournée : jour de l\'encaissement à la livraison (encaisseAt, jour local)', b.caisseDateLivraison(CMD('#O1', 100, { date: '2026-12-12', dateCmd: '2026-12-12', encaisseAt: '2026-12-14T15:00:00' }), []) === '2026-12-14');
  test('sinon : date de livraison de la commande', b.caisseDateLivraison(CMD('#O2', 100, { date: '2026-12-15' }), []) === '2026-12-15');
  test('livrée « le 13 » mais créée le 14 : impossible → aucune date (ignorée)', b.caisseDateLivraison(CMD('#O3', 100, { dateCmd: '2026-12-14', date: '2026-12-13' }), []) === '');
  test('sans aucune date, ou dates mal formées / impossibles : aucune date', b.caisseDateLivraison(CMD('#O4', 100, { date: '' }), []) === ''
    && b.caisseDateLivraison(CMD('#O5', 100, { date: '2026-02-30', encaisseAt: 'n/a' }), []) === '' && b.caisseDateLivraison(null, null) === '');
  test('tournée sans date ou mal formée : ignorée, on passe à l\'indice suivant', b.caisseDateLivraison(CMD('#L1', 100, { date: '2026-12-16' }), [T('T-Z', '15/12/2026', ['#L1'])]) === '2026-12-16');
});
essai('espèces sans tournée', () => {
  const b = nouveauBac();
  const cmds = [
    CMD('#O1', 120, { date: '2026-12-12', dateCmd: '2026-12-12', encaisseAt: '2026-12-14T15:00:00' }), // créée le 12, livrée le 14 (sans tournée)
    CMD('#O3', 70, { dateCmd: '2026-12-14', date: '2026-12-13' }),   // livrée avant d'être créée : impossible
    CMD('#O4', 40, { date: '' }),                                      // sans date
    CMD('#O5', 25, { date: '2026-12-10', dateCmd: '2026-12-09' }),   // livrée avant le départ : archivée
    CMD('#O6', 60, { date: '2026-12-15', paie: 'CB' }),               // CB : pas d'espèces
    CMD('#L1', 100, { date: '2026-12-12' }),                           // a son arrêt dans une tournée : pas « sans tournée »
    CMD('#O7', 33, { dateCmd: '2026-12-05', date: '2026-12-01' }),   // saisie rétroactive d'avant le départ : archivée, pas « à vérifier »
    CMD('#O8', 15, { date: '2026-12-16', encaisseAt: '2026-12-13T10:00:00', dateCmd: '2026-12-11' }), // encaissée le 13 : avant le départ
    null,
  ];
  b.commandes = cmds.filter(Boolean);
  const o = b.caisseEspecesOrphelines(cmds, [T('T-L', '2026-12-14', ['#L1'])], { aujourdhui: '2026-12-31' });
  test('créée le 12, livrée le 14 : comptée (120) — elle disparaissait avec la date de la commande', o.montant === 120, o);
  test('date impossible (créée le 14, livrée le 13) et sans date : PAS comptées, signalées « à vérifier » (70 + 40, 2 commandes)', o.aVerifier === 110 && o.nbAVerifier === 2, o);
  const h = b.caisseGeneraleHtmlDe(b.caisseTotaux({ tournees: [], depenses: [], remises: {} }), o);
  test('Caisse générale : anomalie « 120 € d\'espèces sans tournée associée », ligne « à vérifier » 110 €', /120 € d'espèces sans tournée associée/.test(h) && /sans tournée associée/.test(h) && /110 €/.test(h) && /à vérifier/.test(h), h);
  test('v7.5.244 simplifié : seulement « En caisse » et « Chez le livreur » ; plus de « Collectées », « Pris chez les clients », « Remis et validé » ni « caisse OK »', /En caisse/.test(h) && /Chez le livreur/.test(h) && !/Collectées|Pris chez les clients|Remis et validé|caisse OK/.test(h), h);
  { const txt = (x) => String(x).replace(/<[^>]*>/g, ' ').replace(/'\s*\+\s*'/g, '');
    const montants = (x) => (txt(x).match(/\d[\d\s\u00a0\u202f]*(?:[.,]\d+)?\s*€/g) || []);
    const hSans = b.caisseGeneraleHtmlDe(b.caisseTotaux({ tournees: [], depenses: [], remises: {} }), { montant: 0, aVerifier: 0, nbAVerifier: 0 });
    test('v7.5.244 comportement retenu : SANS anomalie, EXACTEMENT deux montants (En caisse, Chez le livreur) et aucune alerte', montants(hSans).length === 2 && !/Anomalie|à vérifier/.test(txt(hSans)), montants(hSans));
    test('v7.5.244 comportement retenu : AVEC anomalie, les deux montants restent et une alerte nommée s\'ajoute (jamais masquée)', montants(h).length > 2 && /Anomalie détectée/.test(txt(h)) && /En caisse/.test(h) && /Chez le livreur/.test(h), montants(h)); }
  { const tD = (x) => String(x).replace(/<[^>]*>/g, ' ').replace(/'\s*\+\s*'/g, ''); const mD = (x) => (tD(x).match(/\d[\d\s\u00a0\u202f]*(?:[.,]\d+)?\s*€/g) || []);
    const hDep = b.caisseGeneraleHtmlDe(b.caisseTotaux({ tournees: [], depenses: [{ id: 'D1', livreur: 'CAISSE', modePaie: 'Espèces', montant: 30, date: '2026-12-20' }, { id: 'D2', livreur: 'CAISSE', modePaie: 'CB', montant: 25, date: '2026-12-20' }], remises: {} }), { montant: 0, aVerifier: 0, nbAVerifier: 0 });
    test('v7.5.244 : une caisse SANS anomalie mais AVEC dépenses (espèces et CB) affiche toujours EXACTEMENT deux montants', mD(hDep).length === 2 && !/Dép\. /.test(tD(hDep)), mD(hDep)); }
  { const hG = b.caisseGeneraleHtmlDe(b.caisseTotaux({ tournees: [], depenses: [], remises: {} }), { montant: 0, aVerifier: 0, nbAVerifier: 0 });
    test('v7.5.245 : deux encarts côte à côte (En caisse, Chez le livreur) dans une grille à deux colonnes', /grid-template-columns:1fr 1fr/.test(hG) && /💰 En caisse/.test(hG) && /📦 Chez le livreur/.test(hG)); }
  test('ancien appel avec un nombre : toujours accepté', /50 €/.test(b.caisseGeneraleHtmlDe(b.caisseTotaux({ tournees: [], depenses: [], remises: {} }), 50)));
  const src = extraireBloc('function finRender()', '} // fin finRender');
  test('finRender : espèces sans tournée par caisseEspecesOrphelines (plus de filtre sur la date de la commande)', /caisseEspecesOrphelines\(/.test(src) && !/caisseCompte\(c\.date\)/.test(src));
});

console.log('\n11. AVIS SUR 9992d57 (A, B) : PÉRIODE APPLIQUÉE À LA DATE EFFECTIVE, DATES INDÉTERMINÉES TOUJOURS SIGNALÉES');
essai('période et signalement', () => {
  const b = nouveauBac();
  const O1 = CMD('#O1', 120, { date: '2026-12-12', dateCmd: '2026-12-12', encaisseAt: '2026-12-14T15:00:00' });
  const B9 = CMD('#B9', 80, { dateCmd: '2026-12-10', date: '' });                   // créée AVANT le départ, aucune date de livraison
  const F1 = CMD('#F1', 45, { dateCmd: '2026-12-14', date: '2026-12-30' });         // « livrée » dans le futur : impossible
  const R1 = CMD('#R1', 90, { date: '2026-12-12', encaisseAt: '2026-12-15T09:00:00' }); // reportée dans T-R1 puis livrée hors tournée
  const L1 = CMD('#L1', 100, { date: '2026-12-12' });                                // livrée dans T-L
  const N1 = CMD('#N1', 55, { date: '2026-12-15', statut: 'en-route' });            // pas livrée
  const ts = [T('T-L', '2026-12-14', ['#L1']), T('T-R1', '2026-12-12', [], { stops: [{ cmdId: '#R1', statut: 'reporté' }, { cmdId: '#L1', statut: 'reporté' }] })];
  const cmds = [O1, B9, F1, R1, L1, N1, O1];                                         // O1 en double
  b.commandes = [O1, B9, F1, R1, L1, N1];
  const opt = (range) => ({ aujourdhui: '2026-12-15', range });
  const j14 = b.caisseEspecesOrphelines(cmds, ts, opt({ du: '2026-12-14', au: '2026-12-14' }));
  const j12 = b.caisseEspecesOrphelines(cmds, ts, opt({ du: '2026-12-12', au: '2026-12-12' }));
  test('période du 14 : la commande datée du 12 mais encaissée le 14 est comptée (120), une seule fois malgré le doublon', j14.montant === 120, j14);
  test('période du 12 : elle n\'y est plus (0)', j12.montant === 0, j12);
  const mois = b.caisseEspecesOrphelines(cmds, ts, opt({ du: '2026-12-01', au: '2026-12-31' }));
  test('reportée dans une tournée puis livrée HORS tournée (encaissée le 15) : comptée (120 + 90), elle n\'était plus nulle part', mois.montant === 210, mois);
  test('« à vérifier » quelle que soit la période : créée avant le départ sans date de livraison (80) + date future (45)', j12.aVerifier === 125 && j12.nbAVerifier === 2 && j14.aVerifier === 125 && mois.aVerifier === 125, { j12, j14, mois });
  const tout = b.caisseEspecesOrphelines(cmds, ts, { aujourdhui: '2026-12-15' });
  test('sans période : tout depuis le départ (210)', tout.montant === 210, tout);
  const rD = b.caisseTotaux({ tournees: [], depenses: [DEP('c9', 30, { livreur: 'CAISSE', date: '2026-12-15' }), DEP('c9', 30, { livreur: 'CAISSE', date: '2026-12-15' }), DEP('c10', 5, { livreur: 'CAISSE', date: '2026-12-15' })], remises: {} });
  test('dépense de caisse en double sur l\'appareil (même identifiant) : comptée une fois (solde −35, pas −65)', rD.solde === -35, rD);
  const tRep = [T('T-V', '2026-12-12', [], { stops: [{ cmdId: '#V1', statut: 'reporté' }] })];
  b.commandes = [CMD('#V1', 60, { date: '2026-12-12' }), CMD('#V2', 70, { date: '2026-12-12' })];
  test('tournée dont aucun arrêt n\'est livré (tous reportés) : ne « prend » plus les commandes livrées du même jour (règle de secours réservée aux tournées sans arrêt détaillé)',
    b.getCmdsLivresParTournee(tRep[0]).length === 0 && b.getCmdsLivresParTournee(T('T-W', '2026-12-12', [], { stops: [] })).length === 2, b.getCmdsLivresParTournee(tRep[0]).map((c) => c.id));
  test('ancien appel (liste, tournées, date de départ) : accepté',b.caisseEspecesOrphelines(cmds, ts, '2026-12-15').montant === 90);
  const src = extraireBloc('function finRender()', '} // fin finRender');
  test('finRender : part des commandes livrées NON préfiltrées par la période (commandes), période appliquée à la date effective',
    /livreesToutes = \(commandes \|\| \[\]\)\.filter/.test(src) && /caisseEspecesOrphelines\(livreesToutes, tournees, \{ range: range \}\)/.test(src), src.slice(src.indexOf('caisseEspecesOrphelines') - 300, src.indexOf('caisseEspecesOrphelines') + 120));
});

console.log('\n12. AVIS SUR ac30dd5 (point 2) : UNE COMMANDE = UNE SEULE TOURNÉE (attribution unique, tous les écrans)');
essai('attribution unique', () => {
  const b = nouveauBac();
  const D1 = CMD('#D1', 100, { date: '2026-12-14' }), D2 = CMD('#D2', 50, { date: '2026-12-14' }), D3 = CMD('#D3', 40, { date: '2026-12-13' });
  b.commandes = [D1, D2, D3];
  b.tournees = [
    T('T-1', '2026-12-14', ['#D1']), T('T-2', '2026-12-15', ['#D1']),     // jours différents : la plus récente (T-2)
    T('T-a', '2026-12-14', ['#D2']), T('T-b', '2026-12-14', ['#D2']),     // même jour : identifiant le plus grand (T-b)
    T('T-0', '2026-12-13', ['#D3']), T('T-3', '2026-12-14', ['#D3']),     // avant / après le départ : celle du 14 (T-3)
  ];
  const ids = (t) => b.getCmdsLivresParTournee(b.tournees.find((x) => x.id === t)).map((c) => c.id).join(',');
  test('jours différents : la commande est dans la tournée la plus récente seulement', ids('T-1') === '' && ids('T-2') === '#D1', { t1: ids('T-1'), t2: ids('T-2') });
  test('même jour : une seule tournée, choix déterministe (identifiant le plus grand)', ids('T-a') === '' && ids('T-b') === '#D2', { a: ids('T-a'), b: ids('T-b') });
  test('avant / après le départ : comptée une fois, dans la tournée du 14', ids('T-0') === '' && ids('T-3') === '#D3');
  const r = b.caisseTotaux({ tournees: b.tournees, depenses: [], remises: {} });
  test('Collectées / En attente : 190 € (100 + 50 + 40), jamais compté deux fois (330 avant)', r.collectees === 190 && r.enAttente === 190, r);
  b.caissesRemises = { 't_T-2': { validee: true }, 't_T-b': { validee: true }, 't_T-3': { validee: true } };
  test('page Santé = Caisse générale : 190 € (même attribution)', b.santeCalculerCaisseEspeces() === 190 && b.caisseTotaux({ tournees: b.tournees, depenses: [], remises: b.caissesRemises }).solde === 190, b.santeCalculerCaisseEspeces());
  test('date de livraison effective = tournée attribuée (T-2 : 15)', b.caisseDateLivraison(D1, b.tournees) === '2026-12-15' && b.caisseDateLivraison(D2, b.tournees) === '2026-12-14');
  test('aucune des commandes n\'est « sans tournée »', b.caisseEspecesOrphelines(b.commandes, b.tournees, { aujourdhui: '2026-12-31' }).montant === 0);
  const src = extraireFonction('function rtInfosTournee(t)');
  test('Retour de tournée (rtInfosTournee, aussi utilisé par la page Encaissements simple) lit getCmdsLivresParTournee (même attribution)', /getCmdsLivresParTournee\(t\)/.test(src));
});

console.log('\n13. DÉCISION DE BORHEN (6e avis, point 1) : ATTRIBUTION UNIQUE AUSSI POUR LES TOURNÉES SANS ARRÊT DÉTAILLÉ');
essai('règle de secours', () => {
  const b = nouveauBac();
  const S1 = CMD('#S1', 100, { date: '2026-12-14' }), S2 = CMD('#S2', 50, { date: '2026-12-15' }), S3 = CMD('#S3', 30, { date: '2026-12-13' }), S4 = CMD('#S4', 20, { date: '2026-12-14' });
  b.commandes = [S1, S2, S3, S4];
  b.tournees = [
    T('T-A1', '2026-12-15', ['#S1']), T('T-V1', '2026-12-14', []),          // #S1 : arrêt livré dans T-A1 (15) ; T-V1 (14, sans arrêt) la réclamait aussi
    T('T-V2', '2026-12-15', []), T('T-V3', '2026-12-15', []),               // #S2 : deux tournées sans arrêt, même jour → T-V3 (identifiant le plus grand)
    T('T-A0', '2026-12-13', ['#S3']), T('T-V0', '2026-12-13', []),          // #S3 : avant le départ, arrêt livré dans T-A0 : T-V0 ne la prend pas
    T('T-A4', '2026-12-13', ['#S4']),                                        // #S4 : arrêt livré le 13 (jour différent), T-V1 (14, sans arrêt) ne la prend pas
  ];
  const ids = (t) => b.getCmdsLivresParTournee(b.tournees.find((x) => x.id === t)).map((c) => c.id).sort().join(',');
  test('commande à arrêt livré (T-A1) ET réclamée par une tournée sans arrêt (T-V1) : seulement T-A1', ids('T-A1') === '#S1' && !/#S1/.test(ids('T-V1')), { a1: ids('T-A1'), v1: ids('T-V1') });
  test('deux tournées sans arrêt, même jour et même livreur : une seule (T-V3, identifiant le plus grand)', ids('T-V3') === '#S2' && ids('T-V2') === '', { v2: ids('T-V2'), v3: ids('T-V3') });
  test('avant le départ (13) : T-A0 garde #S3, T-V0 ne la reprend pas', ids('T-A0') === '#S3' && ids('T-V0') === '');
  test('jours différents : #S4 livrée le 13 (T-A4) jamais reprise par la tournée sans arrêt du 14 (T-V1 vide)', ids('T-A4') === '#S4' && ids('T-V1') === '', ids('T-V1'));
  const r = b.caisseTotaux({ tournees: b.tournees, depenses: [], remises: {} });
  test('Collectées depuis le départ : 150 € (#S1 100 + #S2 50), jamais compté deux fois', r.collectees === 150 && r.enAttente === 150, r);
  b.caissesRemises = { 't_T-A1': { validee: true }, 't_T-V1': { validee: true }, 't_T-V2': { validee: true }, 't_T-V3': { validee: true } };
  test('page Santé = Caisse générale : 150 € (toutes les tournées validées, aucun double compte)', b.santeCalculerCaisseEspeces() === 150, b.santeCalculerCaisseEspeces());
  test('aucune commande « sans tournée »', b.caisseEspecesOrphelines(b.commandes, b.tournees, { aujourdhui: '2026-12-31' }).montant === 0);
});

console.log('\n10. AVIS CODEX SUR 3eef305 (point 4) : SOLDE NÉGATIF AFFICHÉ, JAMAIS 0 €');
essai('solde négatif', () => {
  const b = nouveauBac();
  b.tournees = []; b.caissesRemises = {}; b.depenses = [DEP('c9', 30, { livreur: 'CAISSE', date: '2026-12-15' })];
  const r = b.caisseTotaux({ tournees: b.tournees, depenses: b.depenses, remises: b.caissesRemises });
  test('0 € d\'ouverture, 30 € de dépenses de caisse, aucune remise : solde −30 (plus 0)', r.solde === -30 && r.negatif === true, r);
  const h = b.caisseGeneraleHtmlDe(r, 0);
  test('Caisse générale : « −30 € » en rouge et « Caisse négative »', /−30 €/.test(h) && /Caisse négative/.test(h) && /var\(--red\)/.test(h), h.slice(-900));
  const s = b.caisseSoldeAffiche(-30), p = b.caisseSoldeAffiche(360), z = b.caisseSoldeAffiche(0);
  test('affichage commun : −30 € rouge + alerte ; 360 € et 0 € sans alerte', s.texte === '−30 €' && s.negatif && /Caisse négative/.test(s.alerte) && /red/.test(s.couleur)
    && p.texte === '360 €' && !p.negatif && p.alerte === '' && z.texte === '0 €' && !z.negatif, { s, p, z });
  test('page Santé : même solde (−30)', b.santeCalculerCaisseEspeces() === -30, b.santeCalculerCaisseEspeces());
  const src = extraireFonction('async function santeRender()');
  test('page Santé : affichage par caisseSoldeAffiche (rouge + alerte)', /caisseSoldeAffiche\(caisse\)/.test(src), src.slice(0, 400));
  const bloc = extraireBloc('// ── CAISSE-DEPART-DEBUT', '// CAISSE-DEPART-FIN');
  test('plus de Math.max(0, …) sur le solde de la caisse', !/solde = Math\.max\(0/.test(bloc));
  const b2 = nouveauBac(); jeu(b2);
  test('solde positif (jeu habituel) : pas d\'alerte « Caisse négative »', !/Caisse négative/.test(b2.caisseGeneraleHtmlDe(b2.caisseTotaux({ tournees: b2.tournees, depenses: b2.depenses, remises: b2.caissesRemises }), 0)));
});

console.log('\n8. AVIS CODEX SUR 832325d : RÉGULARISATION DES ANCIENNES DÉPENSES AU TTC, DEUX VERSIONS DE L\'APPLI');
function bacAchats(reponse) {
  const b = nouveauBac(); b._rpc = []; b._toasts = []; b._confirm = true; b._prompts = [];
  b.dropRpc = async (fn, params) => { b._rpc.push({ fn, params }); return reponse ? reponse(fn, params) : { httpOk: true, corps: { ok: true } }; };
  b._promptDefs = [];
  b.toast = (m, t) => b._toasts.push([m, t]); b.confirm = () => b._confirm; b.prompt = (msg, def) => { b._promptDefs.push(def); return b._prompts.shift(); };
  b.dropBeneficeRelire = () => { b._relu = (b._relu || 0) + 1; };
  b.dropMessageErreur = (c) => (c && (c.erreur || c.code)) || 'erreur';
  { const i = html.indexOf('var DROP_MONTANT_MAX ='); vm.runInContext(html.slice(i, html.indexOf('\n', i)), b); }
  for (const f of ['function dropMontant(', 'async function dropAchatAutoCorriger(id)', 'function dropAchatAutoCorrigerFin(r, msgOk)', 'async function dropAchatAutoRegulariser(id, proposition)']) vm.runInContext(extraireFonction(f), b);
  return b;
}
const ACH = (plus) => Object.assign({ id: 7, cmd_id: '#A2', libelle: 'Lit fictif', fournisseur: 'Fournisseur fictif', prix_prevu_ht: 185, montant_paye_ht: 185, montant_paye_ttc: 222, statut: 'paye', depense_id: 'auto-7', depense_montant: 222, a_regulariser: true, caisse_validee: false, paye_ambigu: false }, plus || {});
essai('régularisation', () => {
  const b = nouveauBac();
  const h = b.dropAchatsAutoHtmlDe({ ok: true, achats: [ACH()], alertes: [] });
  test('ancienne dépense au TTC SIGNALÉE : « dépense de caisse 222 € ≠ payé 185 € », à régulariser avant la validation, bouton', /à régulariser/.test(h) && /222 €/.test(h)
    && /avant la validation du point de caisse/.test(h) && /dropAchatAutoRegulariser\(7,185\)/.test(h), h);
  const hv = b.dropAchatsAutoHtmlDe({ ok: true, achats: [ACH({ caisse_validee: true })], alertes: [] });
  test('point de caisse déjà validé : signalé, AUCUN bouton de régularisation', /point de caisse validé/.test(hv) && !/dropAchatAutoRegulariser/.test(hv), hv);
  const hn = b.dropAchatsAutoHtmlDe({ ok: true, achats: [ACH({ depense_montant: 185, a_regulariser: false })], alertes: [] });
  test('dépense conforme : rien de signalé', !/à régulariser/.test(hn) && !/dropAchatAutoRegulariser/.test(hn));
  const hx = b.dropAchatsAutoHtmlDe({ ok: true, achats: [ACH({ a_regulariser: undefined, depense_montant: undefined })], alertes: [] });
  test('base sans la 048 (champs absents) : rien de signalé, affichage d\'avant', !/à régulariser/.test(hx) && /payé <strong>185 €/.test(hx));
  // avis Codex sur 3eef305, point 2 (cas #2309, données fictives) : ancien appareil, 185 réellement payés saisis comme TTC → HT 154,17
  const h9 = b.dropAchatsAutoHtmlDe({ ok: true, achats: [ACH({ montant_paye_ht: 154.17, montant_paye_ttc: 185, depense_montant: 185, paye_ambigu: true })], alertes: [] });
  test('cas #2309 (corrigé par un ancien appareil) : AUCUN montant calculé proposé (ni 154,17 dans le bouton), saisie d\'après le ticket',
    /dropAchatAutoRegulariser\(7,null\)/.test(h9) && !/dropAchatAutoRegulariser\(7,154/.test(h9) && /ticket/.test(h9) && /inconnu/.test(h9), h9);
  // avis sur 9992d57 (C) : « payé » = DÉPENSE ENREGISTRÉE (185), jamais le HT recalculé (154,17) ; ambiguïté signalée à part
  test('cas #2309 : « payé 185 € » (dépense enregistrée), jamais « payé 154,17 € » ; ambiguïté signalée', /payé <strong>185 €<\/strong>/.test(h9) && !/payé <strong>154/.test(h9) && /inconnu/.test(h9), h9);
  const hT = b.dropAchatsAutoHtmlDe({ ok: true, achats: [ACH()], alertes: [] });
  test('ancienne dépense au TTC : « payé » = dépense enregistrée (222 €), écart avec le coût HT (185 €) signalé', /payé <strong>222 €<\/strong>/.test(hT) && /≠ coût HT 185 €/.test(hT), hT);
  const hA2 = b.dropAchatsAutoHtmlDe({ ok: true, achats: [ACH({ depense_montant: null, depense_absente: true, a_regulariser: false })], alertes: [] });
  test('dépense référencée mais introuvable (048) : « payé ? », « dépense de caisse introuvable », AUCUN bouton de régularisation', /payé <strong>\?<\/strong>/.test(hA2) && /introuvable/.test(hA2) && !/dropAchatAutoRegulariser/.test(hA2), hA2);
  const hS = b.dropAchatsAutoHtmlDe({ ok: true, achats: [ACH({ depense_id: null, depense_montant: null, a_regulariser: false })], alertes: [] });
  test('achat sans dépense : « payé ? » et « sans dépense de tournée »', /payé <strong>\?<\/strong>/.test(hS) && /sans dépense de tournée/.test(hS), hS);
  const hN = b.dropAchatsAutoHtmlDe({ ok: true, achats: [ACH({ depense_montant: 185, a_regulariser: false, paye_ambigu: true })], alertes: [] });
  test('ambigu mais dépense conforme : « payé 185 € » + mention séparée « montant réellement payé inconnu », pas de bouton', /payé <strong>185 €/.test(hN) && /inconnu/.test(hN) && !/dropAchatAutoRegulariser/.test(hN), hN);
  const hu = b.dropAchatsAutoHtmlDe({ ok: true, achats: [ACH({ paye_ambigu: undefined })], alertes: [] });
  test('indicateur d\'ambiguïté absent ou mal formé : traité comme ambigu (rien de proposé)', /dropAchatAutoRegulariser\(7,null\)/.test(hu), hu);
  const hm = b.dropAchatsAutoHtmlDe({ ok: true, achats: [ACH({ montant_paye_ht: 'abc' })], alertes: [] });
  test('montant payé mal formé : rien de proposé', /dropAchatAutoRegulariser\(7,null\)/.test(hm) || !/dropAchatAutoRegulariser/.test(hm), hm);
});
(async () => {
  let b = bacAchats(); b._prompts = ['185'];
  await b.dropAchatAutoRegulariser(7, 185);
  test('« Régulariser » (non ambigu) : champ PRÉ-REMPLI à 185, montant confirmé puis liv_achat_auto_corriger_paye(7, 185, motif), relit la page', b._promptDefs[0] === '185' && b._rpc.length === 1 && b._rpc[0].fn === 'liv_achat_auto_corriger_paye'
    && b._rpc[0].params.p_achat === 7 && b._rpc[0].params.p_montant_paye === 185 && /Régularisation/.test(b._rpc[0].params.p_motif) && b._relu === 1, { d: b._promptDefs, rpc: b._rpc });
  b = bacAchats(); b._prompts = ['185'];
  await b.dropAchatAutoRegulariser(7, null);
  test('cas #2309 : champ VIDE (rien de proposé) ; le montant saisi (185, ticket) est envoyé, jamais 154,17', b._promptDefs[0] === '' && b._rpc.length === 1 && b._rpc[0].params.p_montant_paye === 185, { d: b._promptDefs, rpc: b._rpc });
  b = bacAchats(); b._prompts = [''];
  await b.dropAchatAutoRegulariser(7, null);
  test('saisie OBLIGATOIRE : champ laissé vide → rien envoyé, message', b._rpc.length === 0 && b._toasts.length === 1, b._toasts);
  b = bacAchats(); b._prompts = [null];
  await b.dropAchatAutoRegulariser(7, 185);
  test('saisie annulée : rien envoyé', b._rpc.length === 0);
  b = bacAchats(); b._prompts = ['185']; b._confirm = false; await b.dropAchatAutoRegulariser(7, 185);
  test('« Régulariser » annulé par l\'administrateur : rien envoyé', b._rpc.length === 0);
  for (const v of ['0', '-3', 'abc', '6000', '  ', '1e9']) { b = bacAchats(); b._prompts = [v]; await b.dropAchatAutoRegulariser(7, null); if (b._rpc.length) { test('montant mal formé refusé (' + v + ')', false); } }
  test('« Régulariser » avec un montant saisi vide, nul, négatif, non numérique ou > 5 000 : rien envoyé', true);
  for (const v of [undefined, 0, -3, 'abc', NaN, 6000]) { b = bacAchats(); b._prompts = [null]; await b.dropAchatAutoRegulariser(7, v); if (b._promptDefs[0] !== '') { test('proposition mal formée non pré-remplie (' + v + ')', false, b._promptDefs); } }
  test('proposition mal formée (absente, nulle, négative, non numérique, > 5 000) : champ vide', true);
  b = bacAchats(); b._prompts = ['180', 'ticket fictif : 180 payés'];
  await b.dropAchatAutoCorriger(7);
  test('« ✏️ Montant » (appli v7.5.217) : NOUVELLE fonction liv_achat_auto_corriger_paye, p_montant_paye = 180', b._rpc.length === 1 && b._rpc[0].fn === 'liv_achat_auto_corriger_paye' && b._rpc[0].params.p_montant_paye === 180, b._rpc);
  b = bacAchats(() => ({ httpOk: false, statut: 404, absente: true, corps: { code: 'PGRST202' } })); b._prompts = ['180', 'ticket fictif : 180 payés'];
  await b.dropAchatAutoCorriger(7);
  test('fonction absente (048 pas appliquée) : message clair, JAMAIS de repli sur l\'ancienne fonction (qui lirait un TTC)', b._rpc.length === 1 && b._toasts.some((t) => /048/.test(t[0])), { rpc: b._rpc, t: b._toasts });
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.log('ÉCHEC exception : ' + (e && e.stack)); process.exit(1); });


console.log('\n6. RETOURS VALIDÉS : UN CLIC DÉPLIE LA CARTE D\'ORIGINE (v7.5.223)');
essai('retours validés dépliables', () => {
  const bac = { console, Math, Date, String, parseFloat, parseInt, Number, Array, Object, JSON, isNaN, RegExp };
  vm.createContext(bac);
  for (const f of ['function paiEur(n)', 'function rtEchapper(s)']) { const i = html.indexOf(f); vm.runInContext(html.slice(i, html.indexOf('\n', i)), bac); }
  for (const f of ['function rtLignesPoint(', 'function rtResumeCourt(', 'function paiRemiseTexte(', 'function rtRetourValideHtml(']) vm.runInContext(extraireFonction(f), bac);
  const point = { livres: 2, aValider: 0, cb: 0, nbCb: 0, dejaPaye: { nb: 2, montant: 428 }, reportes: [], absents: [], resteAEncaisser: { montant: 0, nb: 0, liste: [] } };
  const r = { t: { date: '2026-12-15', id: 'T-184' }, lv: 'RANOU', cmdsLv: [{}, {}], especes: 120, depEspLv: 30, aRemettre: 90, caisseKey: 't_T-184', point,
    depEspDetail: [{ cat: 'Gazole', montant: 30, comment: '<b>plein</b>' }], remiseInfo: { date: '2026-12-16T09:45:00Z', attendu: 90, remis: 88, ecart: -2, cb: 0 } };
  const h = bac.rtRetourValideHtml(r);
  const iSum = h.indexOf('<summary'), fSum = h.indexOf('</summary>'), iCarte = h.indexOf('class="rt-carte"');
  const resume = h.slice(iSum, fSum), carte = h.slice(iCarte);
  test('ligne verte = <details> fermé par défaut ; la ligne est dans le <summary>, la carte d\'origine vient APRÈS (cachée tant qu\'on ne clique pas)', /^<details class="rt-valide"(?![^>]*open)/.test(h) && iSum > 0 && fSum > iSum && iCarte > fSum, h.slice(0, 120));
  test('le résumé garde le texte de la remise (attendu, remis, écart) et la date de validation', /ESPÈCES ATTENDUES : 90 €/.test(resume) && /RÉELLEMENT REMISES : 88 €/.test(resume) && /ÉCART : -2 € ⚠️/.test(resume) && /validée le/.test(resume), resume.slice(0, 400));
  test('carte dépliée : tournée, livreur, 2 livraisons, espèces +120 €, dépenses − 30 €, remis enregistré 88 € (pas le calcul du jour)', /Tournée du 15\/12\/2026 · RANOU/.test(carte) && /validée · 2 livr\./.test(carte) && /\+ 120 €/.test(carte) && /− 30 €/.test(carte) && /REMIS \(validé\)[\s\S]*88 €/.test(carte) && !/>90 €</.test(carte), carte.slice(0, 300));
  test('détail des dépenses affiché et échappé (pas de HTML injecté)', /Gazole/.test(carte) && /&lt;b&gt;plein/.test(carte) && !/<b>plein/.test(carte));
  test('point de caisse repris (déjà payées, 428 €)', /Déjà payées/.test(carte) && /428 €/.test(carte));
  const btn = resume.match(/<button onclick="([^"]*)"/);
  test('« Annuler » est dans le résumé, bloque l\'ouverture (stopPropagation + preventDefault) puis appelle annulerRemiseCaisse(\'t_T-184\')', !!btn && /^event\.stopPropagation\(\);event\.preventDefault\(\);annulerRemiseCaisse\('t_T-184'\)$/.test(btn[1]), btn && btn[1]);
  test('lecture seule : aucun bouton de validation ni de correction de dépense dans la carte', !/validerRemiseCaisse|<button|<input/.test(carte));
  const neg = bac.rtRetourValideHtml(Object.assign({}, r, { remiseInfo: { date: '2026-12-16T09:45:00Z', attendu: -50, remis: -50, ecart: 0, cb: 0 }, depEspLv: 0, depEspDetail: [], especes: 0 }));
  test('remboursement au livreur (remis −50 €) : affiché -50 €, comme à l\'écran Caisse', /REMIS \(validé\)[\s\S]*-50 €/.test(neg.slice(neg.indexOf('class="rt-carte"'))));
  const ancien = bac.rtRetourValideHtml(Object.assign({}, r, { remiseInfo: { date: '2026-12-16T09:45:00Z' } }));
  const cA = ancien.slice(ancien.indexOf('class="rt-carte"'));
  test('remise validée avant la v7.5.114 (sans montant remis enregistré) : dit « NON ENREGISTRÉ », montant ESTIMÉ (≈ 90 €), jamais présenté comme remis', /MONTANT REMIS NON ENREGISTRÉ/.test(cA) && /ESTIMÉ/.test(cA) && /≈ 90 €/.test(cA) && !/REMIS \(validé\)/.test(cA), cA.slice(0, 600));
  test('remise avec montant enregistré : « REMIS (validé) », sans « ≈ » ni « NON ENREGISTRÉ »', /REMIS \(validé\)/.test(carte) && !/≈|NON ENREGISTRÉ/.test(carte));
  test('finRender utilise cette fonction pour les retours validés', /traitees\.map\(rtRetourValideHtml\)/.test(html));
});
