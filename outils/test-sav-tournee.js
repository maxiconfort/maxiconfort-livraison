// Banc de test « un SAV daté rejoint la tournée de sa date » (v7.5.214, 14/12/2026).
// Usage : node outils/test-sav-tournee.js
// Il EXTRAIT le vrai code de maxiconfort-v7.html (savRangerTournee, nextTourneeId, cmdEligibleTournee,
// reconcilierTournees) et l'exécute dans un bac à sable : aucune connexion à la base, aucune donnée réelle.
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
function extraireFonction(signature) {
  const i = html.indexOf(signature); if (i < 0) throw new Error('fonction introuvable : ' + signature);
  let k = html.indexOf('{', i), n = 0, dansChaine = null, ech = false;
  for (let p = k; p < html.length; p++) { const ch = html[p];
    if (dansChaine) { if (ech) ech = false; else if (ch === String.fromCharCode(92)) ech = true; else if (ch === dansChaine) dansChaine = null; continue; }
    if (ch === '/' && html[p + 1] === '/') { p = html.indexOf('\n', p); continue; }
    if (ch === "'" || ch === '"' || ch === '`') { dansChaine = ch; continue; }
    if (ch === '{') n++; else if (ch === '}') { n--; if (n === 0) return html.slice(i, p + 1); } }
  throw new Error('accolade non refermée : ' + signature);
}
let ok = 0, ko = 0;
function test(nom, cond, detail) { if (cond) { ok++; console.log('  OK    ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 300) : '')); } }

function bac(tournees, commandes) {
  const sauvees = [];
  const b = { console, Math, JSON, Array, Object, String, parseInt, Date, parseFloat, tournees, commandes: commandes || [],
    sbSaveTournee(t) { sauvees.push(JSON.parse(JSON.stringify(t))); }, renderTournees() {}, paiModeStop: (c) => (c && c.paie) || 'Espèces', paiEstEnLigne: () => false, _sauvees: sauvees };
  vm.createContext(b);
  ['function autoPlanifierTournee', 'function nextTourneeId', 'function cmdEligibleTournee', 'function savRangerTournee', 'function reconcilierTournees'].forEach((s) => vm.runInContext(extraireFonction(s), b));
  return b;
}
const sav = (o) => Object.assign({ id: '#SAV1234567', client: 'Mme Test', tel: '0600000000', adresse: '1 rue X, 75001 Paris', produit: 'Échange — matelas', prix: 0, paie: 'Déjà payé', statut: 'en-attente', date: '2026-12-16', origine: 'SAV - Échange', transporteur: 'RANOU' }, o || {});

console.log('SAV daté et tournée de cette date existante');
{ const t = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [{ num: 1, cmdId: '#1', statut: 'en-attente' }], statut: 'préparée' };
  const c = sav(); const b = bac([t], [c]); const id = vm.runInContext('savRangerTournee', b)(c);
  test('renvoie la tournée existante T-5', id === 'T-5', id);
  test('stop ajouté en 2e position', t.stops.length === 2 && t.stops[1].cmdId === '#SAV1234567' && t.stops[1].num === 2, t.stops);
  test('tournée enregistrée une fois', b._sauvees.length === 1 && b._sauvees[0].id === 'T-5'); }

console.log('SAV daté sans tournée ce jour-là : elle est créée');
{ const c = sav(); const b = bac([{ id: 'T-9', date: '2026-12-15', livreur: 'RANOU', stops: [], statut: 'préparée' }], [c]); const id = vm.runInContext('savRangerTournee', b)(c);
  test('nouvelle tournée T-10 à la date du SAV', id === 'T-10' && b.tournees.length === 2 && b.tournees[1].date === '2026-12-16', b.tournees); }

console.log('Cas où le SAV n\'est PAS rangé');
{ const b = bac([]); const f = vm.runInContext('savRangerTournee', b);
  test('sans date', f(sav({ date: '' })) === null && b.tournees.length === 0);
  test('livré', f(sav({ statut: 'livré' })) === null);
  test('annulé', f(sav({ statut: 'annulé' })) === null);
  test('commande ordinaire (pas un #SAV)', f(sav({ id: '#1500' })) === null);
  test('rien enregistré', b._sauvees.length === 0); }
console.log('Idempotence');
{ const t = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' }; const c = sav(); const b = bac([t], [c]); const f = vm.runInContext('savRangerTournee', b);
  f(c); const id2 = f(c);
  test('deuxième appel : pas de doublon', t.stops.length === 1 && id2 === 'T-5', t.stops); }
console.log('Tournée terminée : on n\'y range pas');
{ const t = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'terminée' }; const c = sav(); const b = bac([t], [c]); const id = vm.runInContext('savRangerTournee', b)(c);
  test('une autre tournée est créée', id !== 'T-5' && b.tournees.length === 2, b.tournees); }
console.log('La synchro automatique garde ce SAV et n\'en ramène pas d\'anciens');
{ const t = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' }; const c = sav(); const ancien = sav({ id: '#SAV7654321', date: '2026-11-20' });
  const b = bac([t], [c, ancien]); vm.runInContext('savRangerTournee', b)(c); vm.runInContext('reconcilierTournees', b)();
  test('le SAV reste dans sa tournée après la synchro', t.stops.some((s) => s.cmdId === '#SAV1234567'), t.stops);
  test('un ancien SAV daté n\'est pas ramené', !b.tournees.some((x) => x.stops.some((s) => s.cmdId === '#SAV7654321')), b.tournees); }


console.log("Date d une modification de SAV : il suit sa date");
{ const t1 = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' }, t2 = { id: 'T-6', date: '2026-12-18', livreur: 'RANOU', stops: [], statut: 'préparée' };
  const c = sav(); const b = bac([t1, t2], [c]); vm.runInContext('savRangerTournee', b)(c);
  c.date = '2026-12-18'; vm.runInContext('autoPlanifierTournee', b)(c, '2026-12-16');
  test('sorti de la tournée du 16', t1.stops.length === 0, t1.stops);
  test('rangé dans la tournée du 18', t2.stops.length === 1 && t2.stops[0].cmdId === c.id, t2.stops);
  test('drapeau temporaire retiré', c._tourneeAuto === undefined);
  const hors = sav({ id: '#SAV7777777' }); const b2 = bac([{ id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' }], [hors]);
  vm.runInContext('autoPlanifierTournee', b2)(hors, '2026-12-16');
  // Retour de Borhen le 14/12 : un ANCIEN SAV (dans aucune tournee) dont on met la date d aujourd hui doit rejoindre la tournee d aujourd hui.
  const dj = new Date(); const ajd = dj.getFullYear() + '-' + String(dj.getMonth() + 1).padStart(2, '0') + '-' + String(dj.getDate()).padStart(2, '0');
  const vieux = sav({ id: '#SAV7777777', date: ajd }); const bv = bac([], [vieux]);
  vm.runInContext('autoPlanifierTournee', bv)(vieux, '2026-11-20');
  test("ANCIEN SAV hors tournee, date changee pour aujourd hui : il rejoint la tournee d aujourd hui", bv.tournees.length === 1 && bv.tournees[0].date === ajd && bv.tournees[0].stops.some((x) => x.cmdId === '#SAV7777777'), bv.tournees);
  test("drapeau temporaire retire", vieux._tourneeAuto === undefined);
  const vieuxPasse = sav({ id: '#SAV7777778', date: '2026-11-20' }); const bp = bac([], [vieuxPasse]);
  vm.runInContext('autoPlanifierTournee', bp)(vieuxPasse, '2026-11-20');
  test("ANCIEN SAV date dans le passe et NON modifie : aucune tournee passee ressuscitee", bp.tournees.length === 0, bp.tournees);
  const futur = sav({ id: '#SAV7777779', date: '2099-01-05' }); const bf = bac([], [futur]);
  vm.runInContext('autoPlanifierTournee', bf)(futur, '2099-01-05');
  test("SAV date a venir, dans aucune tournee, simplement enregistre : range", bf.tournees.length === 1 && bf.tournees[0].stops.length === 1, bf.tournees);
  const remb = sav({ id: '#SAV7777780', date: ajd, montantEnc: -50 }); const br = bac([], [remb]);
  vm.runInContext('autoPlanifierTournee', br)(remb, '2026-11-20');
  const avoir = sav({ id: '#SAV7777782', date: ajd, origine: 'SAV - Reprise + Remboursement', paie: 'Avoir', montantEnc: 0 }); const ba = bac([], [avoir]);
  vm.runInContext('autoPlanifierTournee', ba)(avoir, '2026-11-20');
  test("remboursement par AVOIR (montant 0, type remboursement), date changee : jamais range (avis Codex PR 51)", ba.tournees.length === 0, ba.tournees);
  const avoir2 = sav({ id: '#SAV7777783', date: '2099-01-05', origine: 'SAV - Reprise + Remboursement', paie: 'Avoir', montantEnc: 0 }); const ba2 = bac([], [avoir2]);
  vm.runInContext('autoPlanifierTournee', ba2)(avoir2, '2099-01-05');
  test("remboursement par AVOIR date a venir, simplement enregistre : jamais range", ba2.tournees.length === 0, ba2.tournees);
  test("remboursement (montant negatif), date changee : jamais range", br.tournees.length === 0, br.tournees);
  const gls = sav({ id: '#SAV7777781', date: ajd, transporteur: 'GLS' }); const bg = bac([], [gls]);
  vm.runInContext('autoPlanifierTournee', bg)(gls, '2026-11-20');
  test("ancien SAV en GLS, date changee : jamais range", bg.tournees.length === 0, bg.tournees);
  const t3 = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' }; const c3 = sav(); const b3 = bac([t3], [c3]); vm.runInContext('savRangerTournee', b3)(c3);
  c3.date = ''; vm.runInContext('autoPlanifierTournee', b3)(c3, '2026-12-16');
  test('date effacée : retiré, pas replacé', t3.stops.length === 0 && b3.tournees.length === 1, b3.tournees); }


console.log("Revue Codex PR 50 : date de tournee verifiee, objet remplace par le temps reel");
{ // point 2 : un arret restant dans une tournee d une AUTRE date ne doit pas faire annoncer un rangement
  const t1 = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [{ num: 1, cmdId: '#SAV1234567', statut: 'livré' }], statut: 'préparée' };
  const c = sav({ date: '2026-12-18' }); const b = bac([t1], [c]); const id = vm.runInContext('savRangerTournee', b)(c);
  test("arret garde (livre) dans une autre date : pas de rangement annonce", id === null, id); }
{ // revue native : la liste contient un AUTRE objet (temps reel) de meme identifiant
  const t = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' };
  const detache = sav(); const courant = sav(); const b = bac([t], [courant]);
  const id = vm.runInContext('savRangerTournee', b)(detache);
  test("objet remplace dans la liste : le SAV est quand meme range", id === 'T-5' && t.stops.length === 1, { id, stops: t.stops });
  test("drapeaux retires sur les deux objets", courant._tourneeAuto === undefined && detache._tourneeAuto === undefined); }

console.log("Avis Codex PR 50 sur 93b9720 : dates differentes apres remplacement par le temps reel");
{ const t16 = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' }, t18 = { id: 'T-6', date: '2026-12-18', livreur: 'RANOU', stops: [], statut: 'préparée' };
  const detache = sav({ date: '2026-12-16' }); const courant = sav({ date: '2026-12-18' }); const b = bac([t16, t18], [courant]);
  const id = vm.runInContext('savRangerTournee', b)(detache);
  test("la date de l objet COURANT fait foi : rangé le 18, pas le 16", id === 'T-6' && t18.stops.length === 1 && t16.stops.length === 0, { id, t16: t16.stops, t18: t18.stops });
  const obsolete = sav({ date: '2026-12-16' }); const courantSansDate = sav({ date: '' }); const b2 = bac([{ id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' }], [courantSansDate]);
  test("date effacee sur l objet courant : pas de rangement", vm.runInContext('savRangerTournee', b2)(obsolete) === null && b2.tournees[0].stops.length === 0); }

console.log("Avis Codex PR 50 sur 0fff9f0 : modification SANS rapport avec la date");
{ const t = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' }; const c = sav(); const b = bac([t, { id: 'T-6', date: '2026-12-18', livreur: 'RANOU', stops: [], statut: 'préparée' }], [c]);
  vm.runInContext('savRangerTournee', b)(c); c.instr = 'autre consigne'; vm.runInContext('autoPlanifierTournee', b)(c, '2026-12-16');
  test("modif sans rapport : le SAV reste dans sa tournee, 1 seul arret", t.stops.length === 1 && b.tournees[1].stops.length === 0 && b.tournees.length === 2, b.tournees);
  const tl = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [{ num: 1, cmdId: '#SAV1234567', statut: 'livré' }], statut: 'terminée' };
  const cl = sav({ date: '2026-12-18' }); const b2 = bac([tl], [cl]); vm.runInContext('autoPlanifierTournee', b2)(cl, '2026-12-18');
  test("arret deja livre garde dans une autre date + modif : aucune nouvelle tournee", b2.tournees.length === 1 && tl.stops.length === 1, b2.tournees); }

console.log("Avis Codex PR 50 sur f80c70c : arret deja livre ou tournee terminee avec un arret du SAV");
{ const tt = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [{ num: 1, cmdId: '#SAV1234567', statut: 'en-attente' }], statut: 'terminée' };
  const c = sav(); const b = bac([tt], [c]); const id = vm.runInContext('savRangerTournee', b)(c);
  test("tournee TERMINEE contenant deja l arret : on n annonce pas de rangement", id === null, id);
  const tl = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [{ num: 1, cmdId: '#SAV1234567', statut: 'livré' }], statut: 'préparée' };
  const c2 = sav(); const b2 = bac([tl], [c2]); const id2 = vm.runInContext('savRangerTournee', b2)(c2);
  test("arret DEJA LIVRE dans la tournee de la bonne date : on n annonce pas de rangement", id2 === null && tl.stops.length === 1, { id2, stops: tl.stops });
  const ta = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [{ num: 1, cmdId: '#SAV1234567', statut: 'en-attente' }], statut: 'préparée' };
  const c3 = sav(); const b3 = bac([ta], [c3]);
  test("arret a faire dans une tournee ouverte de la bonne date : rangement confirme", vm.runInContext('savRangerTournee', b3)(c3) === 'T-5' && ta.stops.length === 1); }

console.log("Avis Codex PR 50 sur 21336a3 : SAV place A LA MAIN dans une tournee d une autre date + modif sans rapport");
{ const t16 = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [{ num: 1, cmdId: '#SAV1234567', statut: 'en-attente' }], statut: 'préparée' }, t18 = { id: 'T-6', date: '2026-12-18', livreur: 'RANOU', stops: [], statut: 'préparée' };
  const c = sav({ date: '2026-12-18' }); const b = bac([t16, t18], [c]); // date du SAV = 18 mais place a la main dans la tournee du 16
  c.instr = 'autre consigne'; vm.runInContext('autoPlanifierTournee', b)(c, '2026-12-18'); // date INCHANGEE (18 -> 18)
  test("date inchangee, tournee d une autre date (retire par la synchro existante, comme avant) : jamais replace dans la tournee du 18", t18.stops.length === 0, { t16: t16.stops.length, t18: t18.stops.length, toutes: b.tournees.map((x) => x.id) });
  const t16b = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' }, t18b = { id: 'T-6', date: '2026-12-18', livreur: 'RANOU', stops: [], statut: 'préparée' };
  const c2 = sav({ date: '2026-12-16' }); const b2 = bac([t16b, t18b], [c2]); vm.runInContext('savRangerTournee', b2)(c2);
  c2.date = '2026-12-18'; vm.runInContext('autoPlanifierTournee', b2)(c2, '2026-12-16');
  test("date VRAIMENT changee (16 -> 18) : le SAV suit", t16b.stops.length === 0 && t18b.stops.length === 1); }

console.log("Avis Codex PR 50 sur 03b8428 : arret conserve, et remplacement de la commande pendant une modification");
{ const t = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' }, t2 = { id: 'T-6', date: '2026-12-18', livreur: 'RANOU', stops: [], statut: 'préparée' };
  const c = sav({ date: '2026-12-16' }); const b = bac([t, t2], [c]); vm.runInContext('savRangerTournee', b)(c);
  c.instr = 'autre consigne'; vm.runInContext('autoPlanifierTournee', b)(c, '2026-12-16');
  test("date inchangee, meme tournee : l arret RESTE dans la tournee initiale (1 seul, pas de doublon)", t.stops.length === 1 && t2.stops.length === 0 && b.tournees.length === 2, { t: t.stops.length, t2: t2.stops.length });
  // objet remplace par le temps reel : l objet passe est perime (date 18) mais l objet courant n a PAS change de date (16)
  const tA = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' }, tB = { id: 'T-6', date: '2026-12-18', livreur: 'RANOU', stops: [], statut: 'préparée' };
  const courant = sav({ date: '2026-12-16' }); const bA = bac([tA, tB], [courant]); vm.runInContext('savRangerTournee', bA)(courant);
  const perime = sav({ date: '2026-12-18' }); vm.runInContext('autoPlanifierTournee', bA)(perime, '2026-12-16');
  test("objet passe perime (18) mais courant inchange (16) : pas de deplacement", tA.stops.length === 1 && tB.stops.length === 0, { tA: tA.stops.length, tB: tB.stops.length });
  // l inverse : objet passe a l ancienne date, mais l objet courant a deja la NOUVELLE date
  const tC = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' }, tD = { id: 'T-6', date: '2026-12-18', livreur: 'RANOU', stops: [], statut: 'préparée' };
  const c0 = sav({ date: '2026-12-16' }); const bB = bac([tC, tD], [c0]); vm.runInContext('savRangerTournee', bB)(c0);
  bB.commandes[0] = Object.assign({}, c0, { date: '2026-12-18' }); // le temps reel remplace l objet, date 18
  vm.runInContext('autoPlanifierTournee', bB)(c0, '2026-12-16'); // l appelant tient encore l ancien objet (date 16)
  test("objet passe ancien (16) mais courant a la nouvelle date (18) : le SAV suit sa date courante", tC.stops.length === 0 && tD.stops.length === 1, { tC: tC.stops.length, tD: tD.stops.length }); }

console.log("Invariant de l appli : l ajout MANUEL a une tournee aligne la date de la commande sur celle de la tournee (v7.5.62)");
{ const ajout = extraireFonction('async function suiviValiderAjoutTournee');
  test("ajout manuel : la date de la commande est alignee sur la tournee cible (c.date = date)", ajout.indexOf('c.date = date;') >= 0);
  test("ajout manuel : la commande est retiree des AUTRES tournees (hors arrets livres)", ajout.indexOf("autre.stops.filter(function(s){ return !(s.cmdId === c.id && s.statut !== 'livré'); })") >= 0); }

console.log("Avis Codex PR 50 sur 726cfc4 : SAV en GLS (expedie en province) = jamais en tournee");
{ const t = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' };
  const c = sav({ transporteur: 'GLS' }); const b = bac([t], [c]);
  test("SAV en GLS : non range, aucune tournee creee", vm.runInContext('savRangerTournee', b)(c) === null && t.stops.length === 0 && b.tournees.length === 1, b.tournees);
  const sc = extraireFonction('async function savCreerUne()');
  test("savCreer cree TOUJOURS le SAV en RANOU (le cas GLS ne vient que d une modification ulterieure)", sc.indexOf("transporteur: 'RANOU'") >= 0 && sc.indexOf("transporteur: 'GLS'") < 0); }

console.log("savCreer EXECUTE avec reponses simulees de la base");
function lancerSavCreer(type, reponseBase, dateSaisie, pendant) {
  const t = { id: 'T-5', date: '2026-12-16', livreur: 'RANOU', stops: [], statut: 'préparée' }, t2 = { id: 'T-6', date: '2026-12-18', livreur: 'RANOU', stops: [], statut: 'préparée' };
  const origine = { id: '#1500', client: 'Mme Test', tel: '0600000000', email: '', adresse: '1 rue X', etage: '', asc: 'Non', code: '', livreur: 'RANOU', produit: 'Matelas', origine: 'Site' };
  const b = bac([t, t2], [origine]);
  const champs = { 'sav-motif': 'défaut', 'sav-date': dateSaisie, 'sav-frais': '', 'sav-montant-rembourse': '50', 'sav-mode-rembourse': 'Espèces' };
  Object.assign(b, { _savOrigineCmdId: '#1500', _savTypeSelected: type, produits: [{ id: 'p1', nom: 'Matelas neuf' }], _toasts: [],
    document: { getElementById: (id) => ({ value: champs[id] !== undefined ? champs[id] : '' }) }, localStorage: { setItem() {} },
    toast(m) { b._toasts.push(m); }, venLignesRefusees: () => [], sbSaveCommande: async () => { if (pendant) pendant(b, champs); return reponseBase; }, closeModal() {}, renderCmds() {}, renderDash() {}, ouvrirCmd() {}, setTimeout: () => 0, Date, parseFloat });
  vm.runInContext("var savEtat = { livrer: [{ id: 'p1', qte: 1 }], reprendre: [{ libre: true, libelle: 'Matelas 140', qte: 1 }] }, _savCreation = false, SAV_QTE_MAX = 50; function savAttenteEcrire() { return true; } async function savReprisesEnvoyer() { return 'ok'; } async function savPlafondVerifier() { return ''; }", b);
  ['function savQte', 'function savControler', 'function savArticleTexte', 'function savBlocTexte', 'async function savCreer()', 'async function savCreerUne()'].forEach((s) => vm.runInContext(extraireFonction(s), b));
  return { b, t, t2, promesse: vm.runInContext('savCreer', b)() };
}
(async () => {
  let r = lancerSavCreer('echange', { ok: true }, '2026-12-16'); await r.promesse;
  test("creation normale : SAV range dans la tournee du 16", r.t.stops.length === 1 && r.b._toasts.join('|').indexOf('rangé dans la tournée du 16/12') >= 0, r.b._toasts);
  r = lancerSavCreer('echange', { ok: false, definitif: true }, '2026-12-16'); await r.promesse;
  test("refus DEFINITIF de la base : aucun arret cree", r.t.stops.length === 0, r.t.stops);
  r = lancerSavCreer('remboursement', { ok: true }, '2026-12-16'); await r.promesse;
  test("remboursement : jamais range", r.t.stops.length === 0, r.t.stops);
  r = lancerSavCreer('echange', { ok: true }, ''); await r.promesse;
  test("sans date saisie : jamais range", r.t.stops.length === 0, r.t.stops);
  // avis Codex PR 50 sur d095ac7 : le champ date change / la commande est remplacee PENDANT l attente de la base
  r = lancerSavCreer('echange', { ok: true }, '2026-12-16', (b, champs) => { champs['sav-date'] = ''; }); await r.promesse;
  test("champ date vide PENDANT l attente : le SAV saisi avec une date est quand meme range", r.t.stops.length === 1, r.t.stops);
  r = lancerSavCreer('echange', { ok: true }, '2026-12-16', (b) => { const c = b.commandes.find((x) => String(x.id).indexOf('#SAV') === 0); b.commandes[b.commandes.indexOf(c)] = Object.assign({}, c, { date: '2026-12-18' }); }); await r.promesse;
  test("commande remplacee (date 18) pendant l attente : rangee le 18, message du 18", r.t2.stops.length === 1 && r.t.stops.length === 0 && r.b._toasts.join('|').indexOf('tournée du 18/12') >= 0 && r.b._toasts.join('|').indexOf('du 16/12') < 0, { t: r.t.stops.length, t2: r.t2.stops.length, toasts: r.b._toasts });
  console.log(String.fromCharCode(10) + ok + ' OK, ' + ko + ' échec(s)'); process.exit(ko ? 1 : 0);
})();

console.log('Branchement dans savCreer');
{ const sc = extraireFonction('async function savCreerUne()');
  test('appelé après l\'enregistrement de la commande', sc.indexOf('await sbSaveCommande(newCmd)') >= 0 && sc.indexOf('await sbSaveCommande(newCmd)') < sc.indexOf('savRangerTournee(newCmd)'));
  test("la decision « date saisie » est prise avant l attente, pas relue apres", sc.indexOf('_savDateSaisie') >= 0 && sc.indexOf('_savDateSaisie') < sc.indexOf('await sbSaveCommande(newCmd)') && sc.indexOf('_savDateSaisie && type') > sc.indexOf('await sbSaveCommande(newCmd)'));
  test('jamais si la base refuse definitivement', sc.indexOf('_rSav && _rSav.definitif') >= 0 && sc.indexOf('_rSav && _rSav.definitif') < sc.indexOf('savRangerTournee(newCmd)')); }

