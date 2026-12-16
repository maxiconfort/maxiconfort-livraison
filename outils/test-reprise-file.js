// v7.5.224 : reprise périodique de la file d'attente (« Livré » mis en file alors que le téléphone se croyait en ligne).
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8');
function extraireFonction(signature) {
  const i = html.indexOf(signature); if (i < 0) throw new Error('introuvable : ' + signature);
  let n = 0, k = html.indexOf('{', i);
  for (let p = k; p < html.length; p++) { if (html[p] === '{') n++; else if (html[p] === '}') { n--; if (n === 0) return html.slice(i, p + 1); } }
  throw new Error('accolade non refermée');
}
let ok = 0, ko = 0;
function test(nom, cond, d) { if (cond) { ok++; console.log('  OK    ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (d !== undefined ? ' — ' + JSON.stringify(d) : '')); } }

function bac() {
  const b = { offlineQueue: [{ type: 'commande', data: { id: '#1', statut: 'livré' } }], _oqFlushEnCours: false, _oqDerniereReprise: 0, _oqDelaiReprise: 60000,
    appels: 0, maintenant: 1000000, enPause: false, navigator: { onLine: true }, vide: false, Promise, Math, console };
  b.Date = { now: () => b.maintenant };
  b.chargeEnPause = () => b.enPause;
  b.offlineQueueFlush = async () => { b.appels++; if (b.vide) b.offlineQueue = []; };
  vm.createContext(b);
  vm.runInContext(extraireFonction('function oqRepriseFile()'), b);
  return b;
}
const attendre = () => new Promise((r) => setImmediate(r));

(async () => {
  console.log('REPRISE DE LA FILE D\'ATTENTE');
  let b = bac();
  b.oqRepriseFile(); await attendre();
  test('file non vide, en ligne : un rejeu part', b.appels === 1, b.appels);
  test('la file n a pas diminué après le 1er rejeu : le délai double (2 min)', b._oqDelaiReprise === 120000, b._oqDelaiReprise);
  b.maintenant += 70000; b.oqRepriseFile(); await attendre();
  test('70 s plus tard (< 2 min) : pas de nouveau rejeu', b.appels === 1, b.appels);
  b.maintenant += 60000; b.oqRepriseFile(); await attendre();
  test('plus de 2 min après : nouveau rejeu, délai doublé (4 min)', b.appels === 2 && b._oqDelaiReprise === 240000, [b.appels, b._oqDelaiReprise]);
  b.maintenant += 61000; b.oqRepriseFile(); await attendre();
  test('délai doublé respecté (61 s < 4 min : rien)', b.appels === 2, b.appels);
  b.maintenant += 200000; b.vide = true; b.oqRepriseFile(); await attendre();
  test('après 4 min : rejeu, la file se vide', b.appels === 3 && b.offlineQueue.length === 0, [b.appels, b.offlineQueue.length]);
  test('file vidée : le délai revient à 1 min', b._oqDelaiReprise === 60000, b._oqDelaiReprise);
  for (let i = 0; i < 8; i++) { b.offlineQueue = [{ type: 'commande' }]; b.vide = false; b.maintenant += 700000; b.oqRepriseFile(); await attendre(); }
  test('délai plafonné à 10 min', b._oqDelaiReprise <= 600000, b._oqDelaiReprise);

  b = bac(); b.navigator.onLine = false; b.oqRepriseFile(); await attendre();
  test('hors ligne : aucun rejeu', b.appels === 0);
  b = bac(); b.offlineQueue = []; b.oqRepriseFile(); await attendre();
  test('file vide : aucun rejeu', b.appels === 0);
  b = bac(); b._oqFlushEnCours = true; b.oqRepriseFile(); await attendre();
  test('rejeu déjà en cours : pas de deuxième en parallèle', b.appels === 0);
  b = bac(); b.enPause = true; b.oqRepriseFile(); await attendre();
  test('pause de charge de la base : aucun rejeu', b.appels === 0);
  b = bac(); b.offlineQueueFlush = async () => { b.appels++; throw new Error('boom'); };
  b.oqRepriseFile(); await attendre();
  test('un rejeu qui échoue ne casse pas la relève (pas d\'exception) et rallonge le délai', b.appels === 1 && b._oqDelaiReprise === 120000, b._oqDelaiReprise);

  test('la relève appelle oqRepriseFile() à chaque passage, après stkRepriseEcritures', /stkRepriseEcritures\(\);\s*oqRepriseFile\(\);/.test(html));
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
