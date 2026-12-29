// Essai DANS UN VRAI NAVIGATEUR du détail Leboncoin déroulable (avis chatgpt-review sur 944b4e6). Aucune dépendance (le dépôt n'a pas de jsdom).
// Usage : node outils/essai-detail-navigateur.js  → écrit essai-detail-navigateur.html (dossier temporaire) ; l'ouvrir dans un navigateur :
// le titre de l'onglet devient « ESSAI OK » ou « ESSAI ÉCHEC » et le détail de chaque étape s'affiche dans la page.
// Scénarios : clic, redessin automatique (argentRedessiner), clic RAPIDE juste après un redessin (avant les événements asynchrones du navigateur), rafale de clics.
const fs = require('fs'), path = require('path'), os = require('os');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
const i = html.indexOf('// ARGENT-DEHORS —'), j = html.indexOf('// ARGENT-DEHORS-FIN');
if (i < 0 || j < 0) { console.error('bloc ARGENT-DEHORS introuvable'); process.exit(2); }
const RELEVE = JSON.stringify({ releve_at: '2026-12-17T19:30:00.000Z', source: 'leboncoin.fr/compte/pro/commandes — onglet En cours', attendu: 4, onglet: 'En cours (attesté)', complet: true, commandes: [
  { transaction: '111', date_commande: '2026-12-17', total: 189, etat: 'Colis envoyé', versement: '' },
  { transaction: '222', date_commande: '2026-12-12', total: 199, etat: 'Paiement en attente', versement: '2026-12-28' },
  { transaction: '333', date_commande: '2026-12-07', total: 1279.5, etat: 'Paiement en attente', versement: '2026-12-28' },
  { transaction: '444', date_commande: '2026-12-04', total: 349, etat: 'Colis non reçu', versement: '' }] });
const scenario = `
(async function() {
  var res = [], ok = true; var att = function(ms) { return new Promise(function(r) { setTimeout(r, ms); }); };
  var d = function() { return document.getElementById('argentDetailLbc'); };
  var st = function() { return { ouvert: d().open, memo: _argentDetailOuvert }; };
  var rd = function(iso) { Date.now = function() { return Date.parse(iso); }; return argentRedessiner(); };
  var clic = function() { document.querySelector('#argentDetailLbc summary').click(); };
  var verif = function(nom, attendu) { var s = st(); var bon = s.ouvert === attendu && s.memo === attendu; if (!bon) ok = false; res.push((bon ? 'OK    ' : 'ÉCHEC ') + nom + ' ' + JSON.stringify(s)); };
  verif('départ : enroulé', false);
  clic(); await att(200); verif('un clic : ouvert', true);
  rd('2026-12-19T09:00:00Z'); clic(); await att(400); verif('redessin puis clic rapide de fermeture : fermé', false);
  rd('2026-12-29T09:00:00Z'); clic(); await att(400); verif('redessin puis clic rapide d\\'ouverture : ouvert', true);
  rd('2026-12-18T06:00:00Z'); await att(300); verif('redessin seul : reste ouvert', true);
  clic(); clic(); clic(); await att(400); verif('trois clics en rafale depuis ouvert : fermé', false);
  rd('2026-12-19T09:00:00Z'); await att(300); verif('redessin : reste fermé', false);
  document.title = ok ? 'ESSAI OK' : 'ESSAI ÉCHEC'; document.getElementById('res').textContent = res.join('\\n');
})();`;
const page = '<!doctype html><meta charset="utf-8"><title>essai en cours</title><body><div id="root"></div><pre id="res"></pre><script>\n' +
  'function caisseR2(n){return Math.round((parseFloat(n)||0)*100)/100;}\n' + html.slice(i, j) +
  '\nvar J = ' + JSON.stringify(RELEVE) + '; var _lbcReleveCommandes = J;\n' +
  'document.getElementById("root").innerHTML = argentDehorsHtml(J, Date.parse("2026-12-17T19:30:00Z"), "2026-12-17");\n' + scenario + '\n<\/script>';
const out = path.join(os.tmpdir(), 'essai-detail-navigateur.html');
fs.writeFileSync(out, page); console.log(out);
