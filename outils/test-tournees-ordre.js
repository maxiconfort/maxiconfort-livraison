// Liste des tournées (v7.5.227, 16/12/2026) : aujourd'hui, puis les jours à venir dans l'ordre, puis le passé du plus récent au plus ancien.
process.env.TZ = 'Europe/Paris'; // fuseau fixé : la preuve « heure locale, pas UTC » ne dépend plus de la machine qui lance le test
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' — ' + JSON.stringify(d) : '')); } };
const i = html.indexOf('function trnTrierListe('), j = html.indexOf('function renderTournees()', i);
if (i < 0 || j < 0) throw new Error('fonctions introuvables');
const ctx = vm.createContext({});
vm.runInContext(html.slice(i, j), ctx);
const T = (...dates) => dates.map((d, k) => ({ id: 'T-' + k, date: d }));
const trie = (l, a) => { ctx.__l = l; ctx.__a = a; return vm.runInContext('trnTrierListe(__l, __a)', ctx).map((t) => t.date); };

console.log('1. ORDRE DEMANDÉ (cas de la capture de Borhen : aujourd\'hui = 16/12)');
const capture = T('2026-12-12', '2026-12-18', '2026-12-14', '2026-12-16', '2026-12-17', '2026-12-15', '2026-12-19');
test('aujourd\'hui, puis 17, 18, 19 (à venir croissant), puis 15, 14, 12 (passé décroissant)', trie(capture, '2026-12-16').join() === '2026-12-16,2026-12-17,2026-12-18,2026-12-19,2026-12-15,2026-12-14,2026-12-12', trie(capture, '2026-12-16'));
test('sans tournée du jour : à venir croissant puis passé décroissant', trie(T('2026-12-10', '2026-12-20', '2026-12-18', '2026-12-01'), '2026-12-16').join() === '2026-12-18,2026-12-20,2026-12-10,2026-12-01');
test('que du passé : du plus récent au plus ancien (comme avant)', trie(T('2026-11-02', '2026-12-01', '2026-11-20'), '2026-12-16').join() === '2026-12-01,2026-11-20,2026-11-02');
test('que du futur : du plus proche au plus lointain', trie(T('2026-12-30', '2026-12-17', '2027-01-02'), '2026-12-16').join() === '2026-12-17,2026-12-30,2027-01-02');

console.log('\n2. CAS LIMITES');
test('plusieurs tournées le même jour : ordre d\'origine conservé (tri stable)', (() => { const l = [{ id: 'a', date: '2026-12-16' }, { id: 'b', date: '2026-12-16' }, { id: 'c', date: '2026-12-16' }]; ctx.__l = l; ctx.__a = '2026-12-16'; return vm.runInContext('trnTrierListe(__l, __a)', ctx).map((t) => t.id).join('') === 'abc'; })());
test('dates absentes ou illisibles : tout à la fin, sans plantage', trie([{ id: 1 }, { id: 2, date: null }, { id: 3, date: 'hier' }, { id: 4, date: '2026-12-16' }, { id: 5, date: '2026-12-17' }], '2026-12-16').length === 5 && trie([{ id: 1 }, { id: 4, date: '2026-12-16' }, { id: 3, date: 'hier' }], '2026-12-16')[0] === '2026-12-16');
test('date avec heure (AAAA-MM-JJTHH:MM) : comptée au jour, reste de l\'ordre correct', trie([{ date: '2026-12-15' }, { date: '2026-12-17' }, { date: '2026-12-16T08:00:00Z' }], '2026-12-16').map((d) => d.slice(0, 10)).join() === '2026-12-16,2026-12-17,2026-12-15');
test('liste vide ou absente : liste vide', trie([], '2026-12-16').length === 0 && trie(null, '2026-12-16').length === 0);
test('la liste reçue n\'est pas modifiée', (() => { const l = T('2026-12-12', '2026-12-18'); const av = JSON.stringify(l); trie(l, '2026-12-16'); return JSON.stringify(l) === av; })());
test('changement d\'année : 31/12 puis 02/01 à venir, 30/12 passé', trie(T('2026-12-30', '2027-01-02', '2026-12-31'), '2026-12-31').join() === '2026-12-31,2027-01-02,2026-12-30');

console.log('\n3. DATE DU JOUR LOCALE ET BRANCHEMENT');
test('date du jour = jour LOCAL, pas UTC : à 00h30 à Paris (le 16/12), « aujourd\'hui » est le 16 et non le 15 (UTC)', (() => {
  const Reel = Date; const c2 = vm.createContext({ Date: class extends Reel { constructor(...a) { if (a.length) super(...a); else super(2026, 11, 16, 0, 30, 0); } } });
  vm.runInContext(html.slice(i, j), c2);
  const local = vm.runInContext('trnAujourdhuiLocal()', c2), utc = new Reel(2026, 11, 16, 0, 30, 0).toISOString().slice(0, 10);
  return local === '2026-12-16' && utc === '2026-12-15';
})());
test('date du jour à 23h30 à Paris (le 16/12) : toujours le 16', (() => {
  const Reel = Date; const c2 = vm.createContext({ Date: class extends Reel { constructor(...a) { if (a.length) super(...a); else super(2026, 11, 16, 23, 30, 0); } } });
  vm.runInContext(html.slice(i, j), c2); return vm.runInContext('trnAujourdhuiLocal()', c2) === '2026-12-16';
})());
test('renderTournees utilise le nouvel ordre', /liste = trnTrierListe\(liste, trnAujourdhuiLocal\(\)\);/.test(html) && !/liste\.sort\(function\(a, b\)\{ return \(b\.date\|\|''\)\.localeCompare/.test(html));
test('toute la page se compile', (() => { const s = [...html.matchAll(/<script>([^]*?)<\/script>/g)].map((m) => m[1]).join('\n'); try { new vm.Script(s); return true; } catch (e) { console.log(e.message); return false; } })());

console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
process.exit(ko ? 1 : 0);
