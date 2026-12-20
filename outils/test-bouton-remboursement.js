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
for (const f of ['function getMontantEspecesCmd(c)', 'function getCmdsLivresParTournee(t)', 'function rtDepenseDeTournee(d, t, listeTournees)', 'function rtArrondi(', 'function rtResteARemettre(', 'function rtBoutonPointCaisse(', 'function rtPointATraiter(']) vm.runInContext(extraireFonction(f), bac);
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

console.log('\n3 bis. TOURNÉES PASSÉES EN NÉGATIF (15, 16, 17/12) : UN BOUTON CHACUNE, LE 19/12 (POSITIF) AUSSI');
const auj = '2026-12-20';
const info = (date, aRemettre, aRembourser, arrets, dejaRemis) => ({ t: { id: 'T-' + date, date }, aRemettre, dejaRemis: !!dejaRemis, point: { aRembourser, arrets } });
for (const d of ['2026-12-15', '2026-12-16', '2026-12-17']) test('tournée du ' + d + ' en négatif (0 à remettre, 40 € à rembourser, aucun arrêt à vérifier) → à traiter, donc avec son bouton', bac.rtPointATraiter(info(d, 0, 40, 0), auj) === true);
test('tournée du 19/12 en positif (85 € à remettre) → à traiter (validation habituelle, +85 €)', bac.rtPointATraiter(info('2026-12-19', 85, 0, 0), auj) === true);
test('tournée déjà validée → jamais à traiter (pas de 2e écriture)', bac.rtPointATraiter(info('2026-12-17', 0, 40, 0, true), auj) === false && bac.rtPointATraiter(info('2026-12-19', 85, 0, 0, true), auj) === false);
test('tournée passée sans rien (ni espèces, ni dette, ni arrêt) → ligne compacte comme avant', bac.rtPointATraiter(info('2026-12-16', 0, 0, 0), auj) === false);
test('arrêts à vérifier un jour passé → à traiter comme avant ; jour futur sans espèces → non', bac.rtPointATraiter(info('2026-12-17', 0, 0, 2), auj) === true && bac.rtPointATraiter(info('2026-12-22', 0, 0, 2), auj) === false);
// Résultat attendu sur la caisse générale, une écriture par tournée : négatifs sortent, positif entre
bac.commandes = []; bac.depenses = []; bac.tournees = [];
const rm = (att, remis) => ({ validee: true, date: '2026-12-20T10:00:00Z', par: 'admin', attendu: att, remis, ecart: 0, cb: 0, commentaire: '' });
bac.caissesRemises = { 't_T-15': rm(-40, -40), 't_T-16': rm(-25, -25), 't_T-17': rm(-100, -100), 't_T-19': rm(85, 85) };
bac.tournees = ['15', '16', '17', '19'].map((j) => ({ id: 'T-' + j, date: '2026-12-' + j, livreur: 'LIVREUR1', statut: 'terminée', stops: [] }));
const rg = bac.caisseTotaux({ tournees: bac.tournees, depenses: [], remises: bac.caissesRemises });
test('exemple fictif (−40, −25, −100 et +85) : caisse générale = −80 €, soit la somme des 4 écritures, une par tournée', rg.soldeRemises === -80 && rg.solde === -80, rg);

console.log('\n4. CÂBLAGE DANS LA PAGE');
test('la liste « à traiter » utilise rtPointATraiter', /var aTraiter = retCour\.filter\(function\(r\)\{ return rtPointATraiter\(r, _rtAuj\); \}\)/.test(html));
test('la carte de la tournée utilise rtBoutonPointCaisse(clé, r.point.aRembourser)', /rtBoutonPointCaisse\(r\.caisseKey, r\.point && r\.point\.aRembourser, eur\)/.test(html));
test('l\'ancien bouton « espèces remises » codé en dur a disparu de la carte (un seul point de définition)', (html.match(/✅ Valider le point de caisse \(espèces remises\)/g) || []).length === 1);
test('la confirmation du remboursement dit que la caisse générale baisse', /Cela retire ' \+ paiEur\(_rb\) \+ ' de la caisse générale/.test(html));
console.log('\n3 ter. CHEMIN RÉEL : validerRemiseCaisse exécutée (2 fois), écritures capturées (avis chatgpt-review sur 4dca5e0 et dffe64e)');
function bacValidation(opt) {
  opt = opt || {};
  const appels = [], toasts = [];
  const stockage = {};
  const b2 = { console, Math, Date, JSON, parseFloat, parseInt, String, Array, Object, Number, isNaN, isFinite, RegExp, Promise,
    commandes: [], tournees: [{ id: 'T-1', date: '2026-12-17', livreur: 'LIVREUR1', statut: 'terminée', stops: [] }], depenses: [], caissesRemises: {}, role: 'admin',
    SUPABASE_URL: 'https://exemple.invalide', SUPABASE_KEY: 'cle-fictive',
    window: { _encAttendu: { 't_T-1': { especes: 0, cb: 0, tournee: 'T-1', livreur: 'LIVREUR1', depEsp: 239, arrets: [], aRembourser: 100 } }, _paiRemisesAttendu: {} },
    localStorage: { setItem: (k, v) => { stockage[k] = v; }, getItem: (k) => stockage[k] || null },
    confirm: (m) => { b2._confirms.push(m); return opt.confirm !== false; }, prompt: () => { b2._prompts++; return '0'; }, _confirms: [], _prompts: 0,
    toast: (m, t) => toasts.push([m, t]), finRender: () => {}, sbRechargerTournee: async () => {}, sbLoadDepenses: async () => {},
    fetch: async (url, init) => { appels.push({ url, init }); return opt.refus ? { ok: false, status: 500, text: async () => 'erreur' } : { ok: true, status: 201, text: async () => '' }; } };
  vm.createContext(b2);
  vm.runInContext(extraireBloc('var PAI_MODE_SITE', '// PAI-FIN'), b2);
  for (const f of ['function getMontantEspecesCmd(c)', 'function getCmdsLivresParTournee(t)', 'function rtDepenseDeTournee(d, t, listeTournees)', 'function rtArrondi(', 'function paiEur(', 'function rtRefusCaisseChangee(', 'function rtInfosRemise(', 'function paiCalculRemise(', 'async function validerRemiseCaisse(']) vm.runInContext(extraireFonction(f), b2);
  vm.runInContext("var RT_MSG_CAISSE_CHANGEE = 'changé';", b2);
  vm.runInContext(extraireBloc('// ── CAISSE-DEPART-DEBUT', '// CAISSE-DEPART-FIN'), b2);
  return { b2, appels, toasts };
}
(async () => {
  const { b2, appels, toasts } = bacValidation();
  await b2.validerRemiseCaisse('t_T-1', 'remboursement');
  test('1re validation : UNE écriture envoyée à la base (upsert sur la clé de la tournée)', appels.length === 1 && /\/caisse_remises$/.test(appels[0].url) && appels[0].init.headers.Prefer === 'resolution=merge-duplicates', appels.map((x) => x.url));
  const c1 = JSON.parse(appels[0].init.body);
  test('l\'écriture est un REMBOURSEMENT : attendu −100, remis −100, écart 0, validée, clé t_T-1', c1.key_remise === 't_T-1' && c1.especes_attendues === -100 && c1.especes_remises === -100 && c1.ecart === 0 && c1.validee === true && c1.livreur === 'LIVREUR1', c1);
  test('commentaire « Remboursement au livreur : 100 € » et confirmation mentionnant la caisse générale', /Remboursement au livreur/.test(c1.commentaire) && b2._confirms.length === 1 && /retire .*100.* de la caisse générale/.test(b2._confirms[0]) && b2._prompts === 0, [c1.commentaire, b2._confirms]);
  test('en mémoire : une seule entrée caissesRemises pour la tournée, −100', Object.keys(b2.caissesRemises).length === 1 && b2.caissesRemises['t_T-1'].remis === -100);
  const g1 = b2.caisseTotaux({ tournees: b2.tournees, depenses: [], remises: b2.caissesRemises });
  test('caisse générale après la 1re validation : −100 €', g1.solde === -100, g1);
  await b2.validerRemiseCaisse('t_T-1', 'remboursement');
  test('2e validation : MÊME clé (t_T-1) réécrite en upsert, mêmes montants (jamais une 2e ligne ni −200)', appels.length === 2 && JSON.parse(appels[1].init.body).key_remise === 't_T-1' && JSON.parse(appels[1].init.body).especes_remises === -100 && Object.keys(b2.caissesRemises).length === 1, appels.length);
  const g2 = b2.caisseTotaux({ tournees: b2.tournees, depenses: [], remises: b2.caissesRemises });
  test('caisse générale après la 2e validation : toujours −100 €', g2.solde === -100, g2);
  // base qui refuse : rien n'est gardé, la caisse ne bouge pas
  const r = bacValidation({ refus: true });
  await r.b2.validerRemiseCaisse('t_T-1', 'remboursement');
  test('base qui refuse (HTTP 500) : validation NON gardée, caisse inchangée (0 €), message d\'erreur', Object.keys(r.b2.caissesRemises).length === 0 && r.b2.caisseTotaux({ tournees: r.b2.tournees, depenses: [], remises: r.b2.caissesRemises }).solde === 0 && /NON validée/.test(JSON.stringify(r.toasts)), r.toasts);
  // l'administrateur refuse la confirmation : aucune écriture
  const n = bacValidation({ confirm: false });
  await n.b2.validerRemiseCaisse('t_T-1', 'remboursement');
  test('confirmation refusée : aucune écriture, caisse inchangée', n.appels.length === 0 && Object.keys(n.b2.caissesRemises).length === 0);
  // rien à rembourser : refus clair
  const z = bacValidation(); z.b2.window._encAttendu['t_T-1'].aRembourser = 0;
  await z.b2.validerRemiseCaisse('t_T-1', 'remboursement');
  test('mode remboursement sans dette : refus clair, aucune écriture', z.appels.length === 0 && /Rien à rembourser/.test(JSON.stringify(z.toasts)), z.toasts);
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
