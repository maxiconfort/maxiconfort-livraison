// Génère supabase/functions/_shared/ordre-tournee-algo.mjs à partir des fonctions d'ordonnancement de maxiconfort-v7.html
// (copie TEXTUELLE : une seule source de vérité, l'appli). `node outils/generer-ordre-tournee.js --verifier` échoue si le module est périmé.
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
const cible = path.join(__dirname, '..', 'supabase', 'functions', '_shared', 'ordre-tournee-algo.mjs');
function tranche(debut, fin) {
  const i = html.indexOf(debut); if (i < 0) throw new Error('début introuvable : ' + debut);
  const j = html.indexOf(fin, i); if (j < 0) throw new Error('fin introuvable : ' + fin);
  return html.slice(i, j).replace(/\s+$/, '') + '\n';
}
const morceaux = [
  tranche('function optimCoutCreneaux(', '// ── INIT PAGE ──'),
  tranche('function optimDetecterCreneau(', 'async function optimCharger()'),
  tranche('function optimNearestNeighbor(', '// Compatibilite : ancien optimiserNNH'),
];
let src = '// GÉNÉRÉ par outils/generer-ordre-tournee.js depuis maxiconfort-v7.html — NE PAS MODIFIER À LA MAIN.\n' +
  '// Fonctions d\'ordonnancement de tournée (créneaux horaires, 2-opt, or-opt) identiques à celles de l\'appli.\n\n' +
  morceaux.join('\n').replace(/^function /gm, 'export function ');
if (process.argv.includes('--verifier')) {
  const actuel = (fs.existsSync(cible) ? fs.readFileSync(cible, 'utf8') : '').replace(/\r\n/g, '\n');
  if (actuel !== src) { console.log('PÉRIMÉ : relancer node outils/generer-ordre-tournee.js'); process.exit(1); }
  console.log('À JOUR'); process.exit(0);
}
fs.writeFileSync(cible, src);
console.log('écrit', cible, src.length, 'octets');
