// Banc de test de l'affichage protégé (11/12/2026, audit sécurité). Usage : node outils/test-echappement.js
// 1) arrEsc neutralise les caractères dangereux ; 2) aucun nom, adresse, téléphone ou note n'est collé tel quel dans du HTML (il passe par arrEsc).
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK    ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' → ' + det : '')); } };

const m = /function arrEsc\(s\) \{[^\n]*\}\n/.exec(html);
test('arrEsc présente dans l\'appli', !!m);
const arrEsc = vm.runInNewContext(m[0] + ';arrEsc');
test('arrEsc : balises, guillemets, apostrophes et & neutralisés', arrEsc('<img src=x onerror=alert(1)>"\'&') === '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;');
test('arrEsc : vide et nul', arrEsc(null) === '' && arrEsc(undefined) === '' && arrEsc(0) === '0');
test('arrEsc : texte normal inchangé', arrEsc('Jean-Pierre Nguyen, 12 rue de l’Église') === 'Jean-Pierre Nguyen, 12 rue de l’Église');

// Lignes qui fabriquent du HTML avec une donnée client collée telle quelle.
const SORTIES_TEXTE = /href="tel:|toast\(|confirm\(|lines\.push|msg \+=|motif:|notifAjout\(|textContent|\.title *=|alert\(|encodeURIComponent|console\./;
const fautes = [];
html.split('\n').forEach((l, i) => {
  // données venant des clients (commande c/cmd, arrêt s, élément e/v/x) ; les constantes de la société (societe, LITIGE_BMS) sont écrites par l'administrateur
  const DONNEE = /\+ *\(?\b(?:cmd|c|s|e|v|x)(\[[^\]]+\])?\.(client|adresse|tel|notes)\b(?! *\?)/;
  if (!DONNEE.test(l)) return;
  if (!/['"]<|<\/|innerHTML|title="|value="|data-/.test(l)) return;
  if (SORTIES_TEXTE.test(l)) return;
  const sans = l.replace(/(?:arr)?[eE]sc\([^()]*(\([^()]*\)[^()]*)*\)/g, '');
  if (DONNEE.test(sans)) fautes.push((i + 1) + ' : ' + l.trim().slice(0, 110));
});
test('aucune donnée client collée telle quelle dans du HTML', fautes.length === 0, fautes.slice(0, 40).join(' | '));
// Autres formes : gabarits ${…}, « return x.client » dans un .map, échappement partiel, signataire (revue indépendante du 11/12).
const AUTRES = [/\$\{ *(?:c|cmd|s|e|r)\.(?:client|adresse|tel|notes) *\}/, /return +(?:c|cmd|s|e|r)\.(?:client|adresse|tel|notes) *;/, /String\([a-z]+\.client\)\.replace\(\/</, /\+ *\(?(?:s|c)\.signataire *\|\|/, /\( *hasTel *\? *c\.tel/];
const fautes2 = [];
html.split('\n').forEach((l, i) => { if (!/textContent|optimStops/.test(l) && AUTRES.some((re) => re.test(l))) fautes2.push((i + 1) + ' : ' + l.trim().slice(0, 110)); });
test('aucun gabarit, return ou échappement partiel sur une donnée client', fautes2.length === 0, fautes2.slice(0, 20).join(' | '));
console.log(ko ?'\n' + ko + ' échec(s)' : '\nTout est vert (' + ok + ')');
process.exit(ko ? 1 : 0);
