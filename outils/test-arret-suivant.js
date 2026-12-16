// Arrêt suivant masqué (16/12/2026, v7.5.226) : règles pures, ville, et CONTENU RÉEL de la carte masquée.
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' — ' + JSON.stringify(d) : '')); } };
const tr = (d, f) => { const i = html.indexOf(d), j = html.indexOf(f, i); if (i < 0 || j < 0) throw new Error('introuvable ' + d); return html.slice(i, j); };
const COMMANDE = { id: 'C1', produit: 'Ensemble Hybrid Comfort 160×200 20 cm', lignes: [{ produit: 'Matelas Hybrid Comfort 160×200', qte: 1 }, { produit: 'Sommier tapissier 160×200', qte: 2 }] };
const ctx = vm.createContext({ commandes: [COMMANDE], chargements: { C1: { 0: { charge: true, charge_par: 'Ranou' } } }, findCmdForStop: () => COMMANDE });
const arrEsc = tr('function arrEsc(', '\n') + '\n';
vm.runInContext(arrEsc + "var RT_RESULTATS = ['livré', 'reporté', 'absent'];" + tr('function rtArretValide(', '// Arrêts sans résultat') + tr('function lvVerrouilleSelonOrdre(', '// La tournée peut-elle être clôturée'), ctx);
const V = (stops, i) => { ctx.__s = stops; ctx.__i = i; return vm.runInContext('lvVerrouilleSelonOrdre(__s, __i)', ctx); };
const D = (stops) => { ctx.__s = stops; return vm.runInContext('lvTourneeDemarree(__s)', ctx); };
const C = (stops) => { ctx.__s = stops; return vm.runInContext('lvArretEnCours(__s)', ctx); };
const ville = (a) => { ctx.__a = a; return vm.runInContext('lvVilleDe(__a)', ctx); };
const carte = (s) => { ctx.__st = s; return vm.runInContext("lvCarteMasqueeHtml(3, __st, '#888780')", ctx); };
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

console.log('\n3. VILLE (jamais plus qu\'une ville)');
test('« 10 bis rue X, 77400 Lagny sur Marne »', ville('10 bis rue Jacques le paire, 77400 Lagny sur Marne') === 'Lagny sur Marne');
test('« 3 av Y 93160 Noisy-le-Grand, France »', ville('3 av Y 93160 Noisy-le-Grand, France') === 'Noisy-le-Grand');
test('code postal collé : « 77400, Lagny »', ville('1 rue A, 77400, Lagny') === 'Lagny');
test('CEDEX retiré', ville('1 rue A 93160 Noisy-le-Grand cedex') === 'Noisy-le-Grand');
test('CAS DE L\'AVIS : « 75001 Paris 12 rue X » → rien (jamais « Paris 12 rue X »)', ville('75001 Paris 12 rue X') === '');
test('ville suivie d\'un numéro ou d\'un mot de voie : rien', ville('1 rue A 77400 Lagny 3 avenue B') === '' && ville('77400 Lagny rue Z') === '');
test('« France » seul, adresse sans code postal, vide, null : rien', ville('1 rue A 77400 France') === '' && ville('12 rue sans ville') === '' && ville('') === '' && ville(null) === '');
test('AVIS CODEX : indications d\'accès collées à la ville : rien', ['75001 Paris porte secrète', '75001 Paris code porte ABCD', '75001 Paris interphone Martin', '75001 Paris digicode ABCD', '75001 Paris bâtiment A', '75001 Paris Interphone Martin', '75001 PARIS CODE 4521'].every((a) => ville(a) === ''), ['75001 Paris porte secrète', '75001 Paris code porte ABCD', '75001 Paris interphone Martin', '75001 Paris digicode ABCD'].map(ville));
test('villes composées légitimes conservées', ville('1 rue A 78100 Saint-Germain en Laye') === 'Saint-Germain en Laye' && ville('1 rue A 93160 NOISY LE GRAND') === 'NOISY LE GRAND' && ville('1 rue A 95300 Pontoise') === 'Pontoise' && ville('1 rue A 77700 Magny-le-Hongre') === 'Magny-le-Hongre' && ville("1 rue A 78700 Conflans-Sainte-Honorine") === 'Conflans-Sainte-Honorine');
test('AVIS CODEX 2 : « 75001 Paris DigicodeABCD » et mots collés / codes en majuscules : rien', ['75001 Paris DigicodeABCD', '75001 Paris ParisCode', '75001 Paris ABCD', '75001 PARIS ABCD', '75001 Paris code1234'].every((a) => ville(a) === ''), ['75001 Paris DigicodeABCD', '75001 Paris ABCD'].map(ville));
test('villes légitimes toujours acceptées après durcissement', ['10 rue A 77400 Lagny sur Marne', '1 rue B 94120 Fontenay-sous-Bois', '2 rue C 91310 Montlhéry', '3 rue D 94240 L\'Haÿ-les-Roses', '4 rue E 93160 NOISY LE GRAND', '5 rue F 78100 Saint-Germain en Laye'].every((a) => ville(a) !== ''), ['10 rue A 77400 Lagny sur Marne', '1 rue B 94120 Fontenay-sous-Bois', '3 rue D 94240 L\'Haÿ-les-Roses', '4 rue E 93160 NOISY LE GRAND'].map(ville));
test('texte trop long : rien', ville('1 rue A 77400 ' + 'x'.repeat(50)) === '');

console.log('\n4. CONTENU RÉEL DE LA CARTE MASQUÉE');
const stop = { client: 'BENALI Salahdin', tel: '0695661643', adresse: '10 bis rue Jacques le paire, 77400 Lagny sur Marne', produit: 'Ensemble Hybrid Comfort 160×200 20 cm', instr: 'code porte 4521, appeler avant', code: '4521', etage: '3e', prix: 342.5, paie: 'Espèces', cmdId: '#2362', statut: 'en-attente' };
const h = carte(stop);
test('contient le nom du client et la ville', h.includes('BENALI Salahdin') && h.includes('Lagny sur Marne'));
test('ne contient NI téléphone, NI rue, NI code postal, NI code de porte, NI étage', !/0695661643|Jacques|77400|4521|3e/.test(h), h);
test('ne contient NI produit, NI montant, NI mode de paiement, NI numéro de commande, NI note', !/Hybrid|Ensemble|342|Espèces|#2362|appeler/.test(h), h);
test('ne contient AUCUN bouton (appel, GPS, résultat, chargement)', !/<button|<input|<a /.test(h));
test('adresse ambiguë : « Adresse masquée » et toujours rien d\'autre', (() => { const g = carte({ client: 'X', adresse: '75001 Paris 12 rue Secrète', tel: '0600000000' }); return g.includes('Adresse masquée') && !/Secrète|Paris|0600000000|75001/.test(g); })());
test('le nom du client est échappé (pas d\'injection de HTML)', carte({ client: '<b>x</b>', adresse: '' }).includes('&lt;b&gt;x&lt;/b&gt;') && !carte({ client: '<b>x</b>', adresse: '' }).includes('<b>x'));

console.log('\n4 bis. CHARGEMENT DU CAMION (accord Borhen 16/12 : visible avant le premier départ)');
test('tournée pas démarrée : tous « en-attente »', D(st('en-attente', 'en-attente')) === false);
test('démarrée dès qu\'un arrêt est en route, arrivé, livré, reporté, absent ou en problème', ['en-route', 'arrivé', 'livré', 'reporté', 'absent', 'problème'].every((s) => D(st('en-attente', s)) === true));
test('RELECTURE INDÉPENDANTE : un arrêt annulé avant le départ ne fait pas disparaître la liste de chargement', D(st('annulé', 'en-attente')) === false);
test('la carte masquée affiche la liste de chargement qu\'on lui donne, avant le premier départ', (() => { ctx.__st = { client: 'X', adresse: '1 rue A 77400 Lagny' }; ctx.__c = '<div class="lv-checklist">📦 Chargement camion 0/1</div>'; const g = vm.runInContext("lvCarteMasqueeHtml(1, __st, '#888', __c)", ctx); return g.includes('lv-checklist') && g.includes('Lagny'); })());
test('sans liste donnée (tournée démarrée), la carte reste réduite au nom et à la ville', !carte({ client: 'X', adresse: '1 rue A 77400 Lagny' }).includes('lv-checklist'));
test('AVIS CODEX 3 : rendu RÉEL avant le départ (vraie commande, produits, cases à cocher) : exception voulue, et RIEN d\'autre ne fuit', (() => { ctx.__st = Object.assign({}, stop); const cl = vm.runInContext('lvChecklistChargementHtml(__st)', ctx); const g = (ctx.__c = cl, vm.runInContext("lvCarteMasqueeHtml(1, __st, '#888', __c)", ctx));
  return /Matelas Hybrid Comfort/.test(g) && /Sommier tapissier/.test(g) && /type="checkbox"/.test(g) && /BENALI Salahdin/.test(g) && /Lagny sur Marne/.test(g) && !/0695661643|Jacques|77400|4521|3e|342|Espèces|#2362|appeler/.test(g); })());
test('la checklist est une fonction à part (réutilisée par la carte complète)', /lvChecklistChargementHtml\(s\)\+/.test(html) && /function lvChecklistChargementHtml\(s\)/.test(html));

console.log('\n4 ter. DÉBLOCAGE : ADMINISTRATEUR SEULEMENT');
const debloque = (r) => { const c2 = vm.createContext({ tournees: [{ id: 'T', stops: [{ statut: 'en-attente' }, { statut: 'en-attente' }] }], role: r, appels: 0 });
  vm.runInContext("function sbSaveTournee() { appels++; } var localStorage = { setItem() {} }; function renderLivreur() {} function toast() {}" + tr('function lvDebloquerArret(', 'function lvBandeauSuiteHtml('), c2);
  vm.runInContext("lvDebloquerArret('T', 1)", c2); return c2.tournees[0].stops[1].debloque === true && c2.appels === 1; };
test('admin : débloque et enregistre', debloque('admin') === true);
test('AVIS CODEX : le déblocage garde la trace de qui et quand (enregistrée avec la tournée)', (() => { const c2 = vm.createContext({ tournees: [{ id: 'T', stops: [{ statut: 'en-attente' }, { statut: 'en-attente' }] }], role: 'admin', sauve: null });
  vm.runInContext("function sbSaveTournee(t) { sauve = JSON.parse(JSON.stringify(t)); } var localStorage = { setItem() {} }; function renderLivreur() {} function toast() {}" + tr('function lvDebloquerArret(', 'function lvBandeauSuiteHtml('), c2);
  vm.runInContext("lvDebloquerArret('T', 1)", c2); const s = c2.sauve && c2.sauve.stops[1]; return !!s && s.debloque === true && s.debloquePar === 'admin' && !isNaN(Date.parse(s.debloqueLe)); })());
test('livreur, collaborateur, rôle vide ou inconnu : refusé, rien enregistré', ['livreur', 'collab', null, undefined, '', 'visiteur'].every((r) => debloque(r) === false));
test('bouton 🔓 affiché seulement à l\'admin', /var verrouAdmin = role === 'admin' &&/.test(html));

console.log('\n4 quater. AUTRES ÉCRANS DU LIVREUR (relecture indépendante du 16/12)');
test('« Mon camion » : pour le livreur, ville seulement ; jamais l\'adresse, le numéro de commande ni la valeur de la marchandise', /var adresse = cmd \? \(role === 'livreur' \? \(lvVilleDe\(cmd\.ad\) \|\| 'Adresse masquée'\) : \(cmd\.ad \|\| ''\)\) : '';/.test(html) && /\(cmd && role !== 'livreur'\) \? '<div style="font-size:12px;font-weight:700;color:var\(--blue\)/.test(html) && /\(valeurMarch > 0 && role !== 'livreur'\)/.test(html));
test('« Mon camion » : RENDU RÉEL pour le livreur — ville, produits ; jamais adresse, code de porte, numéro, valeur', (() => {
  const auj = new Date().toISOString().split('T')[0];
  const cmds = [{ id: '#2362', client: 'BENALI Salahdin', ad: '10 bis rue Jacques le paire, 77400 Lagny sur Marne', produit: 'Ensemble Hybrid Comfort', prix: 342.5, livreur: 'RANOU', transporteur: 'RANOU', statut: 'en-attente', date: auj, lignes: [{ produit: 'Matelas Hybrid Comfort 160×200', qte: 1 }] }];
  const els = {}; const el = (id) => els[id] || (els[id] = { id, innerHTML: '', textContent: '', style: {}, classList: { contains: () => true }, options: [], value: '' });
  const c2 = vm.createContext({ commandes: cmds, stockCamion: [], role: 'livreur', livNom: 'RANOU', livreurs: [], document: { getElementById: el, querySelectorAll: () => [] }, console });
  const rendu = (() => { const d = html.indexOf('function renderCamionContenu()'); return html.slice(d, html.indexOf('\n}\n', d) + 3); })();
  vm.runInContext(arrEsc + tr('function getContenuCamion(', '// Compter le nombre de produits') + 'function getNbProduitsCamion(l) { return getContenuCamion(l).length; }' + tr('function lvVilleDe(', 'function lvCarteMasqueeHtml(') + rendu, c2);
  try { vm.runInContext('renderCamionContenu()', c2); } catch (e) { console.log('   erreur de rendu :', e.message); return false; }
  const sortie = Object.values(els).map((e) => e.innerHTML + ' ' + e.textContent).join(' ');
  return /Matelas Hybrid Comfort/.test(sortie) && /BENALI Salahdin/.test(sortie) && /Lagny sur Marne/.test(sortie) && !/Jacques|77400|#2362|342|marchandise/.test(sortie);
})());
test('montant de l\'en-tête : jamais la valeur pour le livreur', /textContent=\(role === 'livreur' \? '—' : montant \+ ' €'\)/.test(html));

console.log('\n5. BRANCHEMENT DANS LA PAGE');
const rl = html.slice(html.indexOf('function renderLivreur()'), html.indexOf('function renderLivreur()') + 40000);
test('verrou seulement pour le rôle livreur, hors aperçu d\'une autre journée, et sort AVANT la carte complète', /var verrou = role === 'livreur' && !LV_APERCU_ACTIF && lvVerrouilleSelonOrdre\(t\.stops, i\)[^]*?if \(verrou\) return lvCarteMasqueeHtml\(i, s, cfg\.bg, lvTourneeDemarree\(t\.stops\) \? '' : lvChecklistChargementHtml\(s\)\)/.test(rl) && rl.indexOf('if (verrou) return lvCarteMasqueeHtml') < rl.indexOf('lv-card-top'));
test('l\'administrateur voit tout et a le bouton 🔓', /verrouAdmin = role === 'admin'/.test(rl) && /lv-debloquer-btn/.test(rl));
test('bandeau « arrêt en cours » en tête de liste', /lvBandeauSuiteHtml\(t\) \+ \(\(typeof dropListeMatinHtml/.test(rl));
test('débloquer : refusé pour un livreur, enregistré en base', /function lvDebloquerArret[^]*?role !== 'admin'\) return;[^]*?debloque = true;[^]*?sbSaveTournee\(t\)/.test(html));
test('toute la page se compile (aucune erreur de syntaxe)', (() => { const s = [...html.matchAll(/<script>([^]*?)<\/script>/g)].map((m) => m[1]).join('\n'); try { new vm.Script(s); return true; } catch (e) { console.log(e.message); return false; } })());

console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
process.exit(ko ? 1 : 0);
