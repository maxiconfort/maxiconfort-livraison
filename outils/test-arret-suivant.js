// Arrêt suivant masqué (16/12/2026, v7.5.226) : règles pures + garde-fous de l'affichage.
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' — ' + JSON.stringify(d) : '')); } };
const tr = (d, f) => { const i = html.indexOf(d), j = html.indexOf(f, i); if (i < 0 || j < 0) throw new Error('introuvable ' + d); return html.slice(i, j); };
const ctx = vm.createContext({});
vm.runInContext("var RT_RESULTATS = ['livré', 'reporté', 'absent'];" + tr('function rtArretValide(', '// Arrêts sans résultat') + tr('function lvVerrouilleSelonOrdre(', '// La tournée peut-elle être clôturée'), ctx);
const V = (stops, i) => { ctx.__s = stops; ctx.__i = i; return vm.runInContext('lvVerrouilleSelonOrdre(__s, __i)', ctx); };
const C = (stops) => { ctx.__s = stops; return vm.runInContext('lvArretEnCours(__s)', ctx); };
const ville = (a) => { ctx.__a = a; return vm.runInContext('lvVilleDe(__a)', ctx); };
const st = (...l) => l.map((s) => ({ statut: s }));

console.log('1. QUI EST VERROUILLÉ');
test('matin : arrêt 1 visible, arrêts 2 et 3 masqués', !V(st('en-attente', 'en-attente', 'en-attente'), 0) && V(st('en-attente', 'en-attente', 'en-attente'), 1) && V(st('en-attente', 'en-attente', 'en-attente'), 2));
test('1er livré : le 2e se débloque, le 3e reste masqué', !V(st('livré', 'en-attente', 'en-attente'), 1) && V(st('livré', 'en-attente', 'en-attente'), 2));
test('reporté et absent débloquent aussi la suite', !V(st('reporté', 'en-attente'), 1) && !V(st('absent', 'en-attente'), 1));
test('annulé débloque la suite', !V(st('annulé', 'en-attente'), 1));
test('arrêt précédent « en route » ou « arrivé » : la suite reste masquée', V(st('en-route', 'en-attente'), 1) && V(st('arrivé', 'en-attente'), 1));
test('un arrêt déjà commencé n\'est jamais re-masqué', !V(st('en-attente', 'en-route'), 1));
test('arrêt débloqué par l\'administrateur : visible', !V([{ statut: 'en-attente' }, { statut: 'en-attente', debloque: true }], 1));
test('tout livré : rien de masqué', !V(st('livré', 'livré', 'livré'), 2));
test('un arrêt précédent « problème » (sans résultat) garde la suite masquée', V(st('problème', 'en-attente'), 1));
test('index hors tournée : pas de plantage', V([], 3) === false);

console.log('\n2. ARRÊT EN COURS');
test('premier arrêt sans résultat', C(st('livré', 'reporté', 'en-route', 'en-attente')) === 2);
test('tout terminé : -1', C(st('livré', 'absent')) === -1);

console.log('\n3. VILLE');
test('« 10 bis rue X, 77400 Lagny sur Marne »', ville('10 bis rue Jacques le paire, 77400 Lagny sur Marne') === 'Lagny sur Marne');
test('« 3 av Y 93160 Noisy-le-Grand, France »', ville('3 av Y 93160 Noisy-le-Grand, France') === 'Noisy-le-Grand');
test('sans code postal : dernière partie après virgule', ville('5 rue Z, Poissy') === 'Poissy');
test('adresse illisible : vide (la carte affiche « Adresse masquée »)', ville('12 rue sans ville') === '' && ville('') === '' && ville(null) === '');
test('la ville ne contient jamais le numéro ni la rue', !/rue|\d/.test(ville('10 rue Jacques, 77400 Lagny')));

console.log('\n4. AFFICHAGE (garde-fous dans la page)');
const rl = html.slice(html.indexOf('function renderLivreur()'), html.indexOf('function renderLivreur()') + 40000);
test('verrou seulement pour le rôle livreur, hors aperçu d\'une autre journée', /var verrou = role === 'livreur' && !LV_APERCU_ACTIF && lvVerrouilleSelonOrdre\(t\.stops, i\)/.test(rl));
test('adresse affichée seulement si non verrouillé', /\(verrou \? '<strong>'\+arrEsc\(lvVilleDe\(s\.adresse\)/.test(rl) && /: arrEsc\(s\.adresse\)\)/.test(rl));
test('notes et étage/code masqués si verrouillé', /\(s\.instr && !verrou\?/.test(rl) && /\(s\.etage && !verrou\?/.test(rl));
test('boutons Appeler/WhatsApp/Waze/Maps/résultat remplacés par le message de verrou', /\(verrou \? '<div class="lv-done-banner"[^]*?🔒 Mets Livré, Reporté ou Absent/.test(rl));
test('l\'administrateur voit tout et a le bouton 🔓', /verrouAdmin = role !== 'livreur'/.test(rl) && /lv-debloquer-btn/.test(rl));
test('bandeau « arrêt en cours » en tête de liste', /lvBandeauSuiteHtml\(t\) \+ \(\(typeof dropListeMatinHtml/.test(rl));
test('débloquer : refusé pour un livreur, enregistré en base', /function lvDebloquerArret[^]*?role === 'livreur'\) return;[^]*?debloque = true;[^]*?sbSaveTournee\(t\)/.test(html));
test('toute la page se compile (aucune erreur de syntaxe)', (() => { const s = [...html.matchAll(/<script>([^]*?)<\/script>/g)].map((m) => m[1]).join('\n'); try { new vm.Script(s); return true; } catch (e) { console.log(e.message); return false; } })());

console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
process.exit(ko ? 1 : 0);
