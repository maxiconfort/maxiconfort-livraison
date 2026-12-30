// Dossier preuve de livraison (v7.5.253) : ne dit que ce qui est enregistré, ne confond jamais heure prévue et heure réelle,
// distingue « lecture impossible » de « rien », n'écrit rien, ne laisse pas sortir le code de porte.
// Usage : node outils/test-dossier-preuve.js [chemin-apercu.html]
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' ' + JSON.stringify(d) : '')); } };
const deb = html.indexOf('function dossierPreuveArrets('), fin = html.indexOf('// FACTURE CLIENT (BMS', deb);
const src = html.slice(deb, fin);
const esc = /function litigeEsc\(s\)\{[^\n]+/.exec(html)[0] + '\n' + /function suiviGetTransporteur\(c\) \{[\s\S]*?\n\}/.exec(html)[0];
function contexte(plus) {
  const c = Object.assign({ encodeURIComponent, role: 'admin', toast() {}, SUPABASE_URL: 'u', SUPABASE_KEY: 'k', commandes: [], window: {} }, plus);
  vm.createContext(c); vm.runInContext(esc + '\n' + src, c); return c;
}
const { dossierPreuveHtml: F, dossierPreuveArrets: A } = contexte();
const cell = (h, k) => { const m = new RegExp('<th>' + k + '</th><td>(.*?)</td>').exec(h); return m ? m[1] : null; };

console.log('Arrêt de tournée');
const T = (id, date, st) => ({ id, date_tournee: date, livreur: 'R', stops: [Object.assign({ cmdId: '#9' }, st)] });
let r = A([T('T1', '2026-12-10', { statut: 'livré', heure: '14:32', signataire: 'M. Dupont' })], '#9');
test('arrêt signé : heure et signataire', r.etat === 'livre' && r.arrets[0].heure === '14:32' && r.arrets[0].signataire === 'M. Dupont');
r = A([T('T1', '2026-12-10', { statut: 'livré', heure: '14:32', signataire: '  ' })], '#9');
test('arrêt livré SANS signataire : l\'heure prévue n\'est jamais donnée pour réelle', r.etat === 'livre' && r.arrets[0].heure === '' && r.arrets[0].signataire === '');
r = A([T('T1', '2026-12-10', { statut: 'livré', heure: '9:00', signataire: 'A' }), T('T2', '2026-12-12', { statut: 'livré', heure: '10:00' })], '#9');
test('ancienne livraison signée puis nouvelle non signée : les deux, la plus récente d\'abord, sans signature empruntée', r.arrets.length === 2 && r.arrets[0].tournee === 'T2' && r.arrets[0].signataire === '' && r.arrets[0].heure === '' && r.arrets[1].tournee === 'T1' && r.arrets[1].signataire === 'A');
const deux = r.arrets;
r = A([T('T9', '2026-12-10', { statut: 'livré' }), T('T10', '2026-12-10', { statut: 'reporté', signataire: 'Z', heure: '8:00' }), T('T3', '', { statut: 'livré' })], '#9');
test('même jour : numéro de tournée le plus haut d\'abord ; sans date : en dernier ; arrêt non livré : ni nom ni heure', r.arrets.map((a) => a.tournee).join() === 'T10,T9,T3' && r.arrets[0].signataire === '' && r.arrets[0].heure === '' && r.etat === 'livre');
r = A([T('T2', '2026-12-12', { statut: 'livré', heure: '10:00', signataire: 'B' }), T('T1', '2026-12-10', { statut: 'livré', heure: '9:00', signataire: 'A' })], '#9');
test('deux arrêts signés : chacun garde sa signature', r.arrets.map((a) => a.tournee + a.signataire + a.heure).join() === 'T2B10:00,T1A9:00');
test('arrêt reporté : non livré', A([T('T1', '2026-12-10', { statut: 'reporté', heure: '9:00' })], '#9').etat === 'non_livre');
test('autre commande, stops absents ou mal formés : absent', A([T('T1', 'x', { cmdId: '#99', statut: 'livré' }), { id: 'T3' }, null, { stops: [null] }], '#9').etat === 'absent' && A(null, '#9').etat === 'absent');

console.log('Document');
const cg = { id: '#2001', client: 'Client <b>Test</b>', produit: 'Matelas 140x190', qte: 1, prix: 179, tel: '0600000000', transporteur: 'GLS', adresse: '1 rue A, 75001 Paris', code: 'B1234', etage: '4', instr: 'note interne', ref_marketplace: '123456', date_commande: '2026-12-01' };
const G = (c, b, x) => F(Object.assign({}, c, b), x);
const bg = { statut: 'livré', transporteur: 'GLS', tracking_transporteur: '00AAA111,00AAA222', gls_livraison_etat: 'livre', gls_livraison_verif_at: '2026-12-17T02:00:11Z', gls_dernier_scan: '2026-12-16T07:20:42Z', sms_envoyes: [{ type: 'expedition', at: '2026-12-16T09:00:17Z' }, 'x', null] };
const hg = G(cg, bg, { arretEtat: 'absent' });
test('GLS : les DEUX colis avec leur lien', /Colis 1 sur 2/.test(hg) && ['00AAA111', '00AAA222'].every((n) => new RegExp('<a href="https://gls-group\\.eu/[^"]*match=' + n + '" target="_blank" rel="noopener">').test(hg)));
test('GLS : état attribué au suivi, heure de Paris', /livré \(selon le suivi GLS\)/.test(hg) && /17\/12\/2026 03:00:11/.test(hg));
test('GLS : le scan d\'avant la remise (gls_dernier_scan) n\'est ni affiché ni lu', !/08:20:42|passage/.test(hg) && !/select=[^']*gls_dernier_scan/.test(src));
test('GLS : consigne interne (preuve chez GLS) à l\'écran, cachée à l\'impression', /<div class="interne">[^<]*détenue par GLS/.test(hg) && /@media print\{\.imp,\.interne\{display:none\}/.test(hg) && !/Aucune tournée/.test(hg));
test('code de porte, étage et note interne absents du document', !/B1234|note interne|étage/i.test(hg));
test('HTML du client échappé', !/<b>Test/.test(hg) && /&lt;b>Test/.test(hg));
test('adresse, téléphone, montant, référence, date', /1 rue A/.test(hg) && /0600000000/.test(hg) && /179,00 €/.test(hg) && /123456/.test(hg) && /01\/12\/2026/.test(hg));
test('SMS de la commande affichés, entrées mal formées ignorées', cell(hg, '16/12/2026 10:00:17') === 'SMS expedition' && !/Aucun message/.test(hg));
test('commande livrée : pas d\'alerte de statut', !/PAS marquée livrée/.test(hg));
test('ancienne commande : livreur « GLS », transporteur vide ou RANOU → dossier GLS', [null, '', 'RANOU'].every((x) => { const z = G(cg, Object.assign({}, bg, { transporteur: x, livreur: ' gls ' })); return /Transport GLS/.test(z) && /00AAA222/.test(z); }));
test('plusieurs produits : tous listés avec leur quantité, sans prix de ligne', cell(G(cg, Object.assign({}, bg, { lignes: [{ produit: 'Lit', qte: 2, prixUnit: 77 }, null, { produit: 'Matelas' }] })), 'Produits') === '2 × Lit ; 1 × Matelas');
test('GLS sans numéro de suivi : « non enregistré »', /non enregistré/.test(cell(G(cg, Object.assign({}, bg, { tracking_transporteur: null })), 'N° de suivi')));
const ci = { id: '#2002', client: 'B', produit: 'Lit', qte: 1, prix: 0 };
const bi = { statut: 'livré', transporteur: 'RANOU', sms_envoyes: [] };
let hi = G(ci, bi, { arretEtat: 'livre', arrets: [{ tournee: 'T1', date: '2026-12-10', livreur: 'R', statut: 'livré', signataire: 'M. D', heure: '14:32' }] });
test('Île-de-France : signataire, heure, date', cell(hi, 'Nom du signataire') === 'M. D' && cell(hi, 'Heure de la signature') === '14:32' && cell(hi, 'Date de la tournée') === '10/12/2026' && !/Transport GLS|Plusieurs passages|<th>Passage</.test(hi));
const h2 = G(ci, bi, { arretEtat: 'livre', arrets: deux }), blocs = h2.split('<th>Passage</th>').slice(1);
test('deux livraisons : la plus récente dite non signée, l\'ancienne signature reste dans son passage', blocs.length === 2 && /1 sur 2 \(le plus récent\)/.test(blocs[0]) && /12\/12\/2026/.test(blocs[0]) && (blocs[0].match(/non enregistré</g) || []).length === 2 && /2 sur 2</.test(blocs[1]) && /10\/12\/2026/.test(blocs[1]) && cell(blocs[1], 'Nom du signataire') === 'A' && /ne vaut que pour son passage/.test(h2));
test('passage reporté : statut affiché, aucune ligne de signature', (() => { const z = G(ci, bi, { arretEtat: 'non_livre', arrets: [{ tournee: 'T1', date: '2026-12-10', statut: 'reporté' }] }); return cell(z, 'Statut du passage') === 'reporté' && !/Nom du signataire/.test(z); })());
test('image, photo et GPS non enregistrés : écrit dans le document, imprimé aussi', /<div class="vide"[^>]*>Non enregistrés dans l\'appli : image de la signature, photo de livraison, position GPS/.test(hi) && !/class="interne"/.test(hi));
test('numéro de colis malveillant : lien inoffensif', !/<script|href="[^"]*"[^ >]/.test(G(cg, Object.assign({}, bg, { tracking_transporteur: '"><script>x' }))));
test('sans signature : « non enregistré » pour nom ET heure', ['Nom du signataire', 'Heure de la signature'].every((k) => /non enregistré/.test(cell(G(ci, bi, { arretEtat: 'livre', arrets: [{ statut: 'livré', signataire: '', heure: '', date: '2026-12-10' }] }), k))));
hi = G(ci, bi, { arretEtat: 'erreur', smsErreur: true });
test('lectures impossibles : dites comme telles, jamais « aucun »', /LECTURE IMPOSSIBLE des tournées/.test(hi) && /LECTURE IMPOSSIBLE des messages/.test(hi) && !/Aucun/.test(hi));
test('anciens messages : limite écrite avec ET sans message', [hg, G(ci, bi, { arretEtat: 'absent' })].every((x) => /liste peut être partielle/.test(x)));
test('tournées coupées : liste incomplète, jamais « Aucune tournée »', /toutes les tournées/.test(G(ci, bi, { arretCoupe: true, arretEtat: 'absent' })) && !/Aucune tournée/.test(G(ci, bi, { arretCoupe: true, arretEtat: 'absent' })));
test('commande non livrée : alerte', /PAS marquée livrée/.test(G(ci, Object.assign({}, bi, { statut: 'reporté' }), { arretEtat: 'non_livre' })));
test('SMS en échec : statut visible ; liste coupée signalée', /veille — échec/.test(G(ci, bi, { sms: [{ date_sms: '10/12/2026', heure: '19:00', type_sms: 'veille', statut: 'échec' }], smsCoupe: true })) && /LISTE INCOMPLÈTE/.test(G(ci, bi, { smsCoupe: true })));
test('date illisible : jamais « Invalid Date »', !/Invalid/.test(G(cg, Object.assign({}, bg, { gls_livraison_verif_at: 'zzz', sms_envoyes: [{ type: 'a', at: 'zzz' }] }))));

console.log('Ouverture');
async function ouvrir(o) {
  let sortie = '', urls = [], opts = [], fen = 0, msg = [];
  const win = { closed: false, focus() {}, document: { write(x) { sortie = x; }, open() {}, close() {} } };
  const c = contexte({ role: o.role || 'admin', toast: (m) => msg.push(m), commandes: [{ id: '#9', client: 'ANCIEN NOM', adresse: 'ANCIENNE ADRESSE', produit: 'P', qte: 1, prix: 10 }],
    window: { open: () => { fen++; return o.bloquee ? null : win; } },
    fetch: async (u, op) => { urls.push(u); opts.push(op); const t = /v1\/(\w+)/.exec(u)[1]; const v = o[t]; if (v === 'panne') throw new Error('réseau'); if (v === 403) return { ok: false }; return { ok: true, json: async () => v }; } });
  await c.dossierPreuveOuvrir(o.id || '#9'); return { sortie, urls, opts, fen, msg };
}
(async () => {
  const bon = { commandes: [Object.assign({ client: 'NOUVEAU NOM', adresse: 'NOUVELLE ADRESSE' }, bi, { id: '#9' })], tournees: [T('T1', '2026-12-10', { statut: 'livré', heure: '14:32', signataire: 'M. D' })], sms_historique: [] };
  let o = await ouvrir(bon);
  test('cas normal : signataire lu dans la base', cell(o.sortie, 'Nom du signataire') === 'M. D' && !/LECTURE IMPOSSIBLE/.test(o.sortie));
  test('données périmées en mémoire : seule la base figure au dossier', /NOUVEAU NOM/.test(o.sortie) && /NOUVELLE ADRESSE/.test(o.sortie) && !/ANCIEN/.test(o.sortie));
  test('identifiant avec # encodé, recherche exacte de l\'arrêt', o.urls.every((u) => !/#/.test(u)) && o.urls.some((u) => decodeURIComponent(u).includes('stops=cs.[{"cmdId":"#9"}]')));
  test('LECTURE SEULE : aucune méthode ni corps envoyés', o.opts.every((x) => !x.method && !x.body) && !/method:|sbSave|sbUpsert|rpc\//.test(src));
  o = await ouvrir(Object.assign({}, bon, { tournees: 'panne', sms_historique: 403 }));
  test('panne réseau et accès refusé : alertes', /LECTURE IMPOSSIBLE des tournées/.test(o.sortie) && /LECTURE IMPOSSIBLE des messages/.test(o.sortie));
  o = await ouvrir(Object.assign({}, bon, { commandes: [] }));
  test('commande non rendue par la base (session expirée, supprimée) : « introuvable », aucun dossier', /Commande introuvable/.test(o.sortie) && !/Lecture impossible/.test(o.sortie) && /Aucun dossier créé/.test(o.sortie) && !/<h1>/.test(o.sortie));
  o = await ouvrir(Object.assign({}, bon, { commandes: 'panne' }));
  test('panne : « lecture impossible », aucun dossier', /Lecture impossible/.test(o.sortie) && !/introuvable/.test(o.sortie) && /Aucun dossier créé/.test(o.sortie) && !/<h1>/.test(o.sortie));
  o = await ouvrir(Object.assign({}, bon, { tournees: Array.from({ length: 21 }, (_, i) => T('T' + i, '2026-12-10', { statut: 'reporté' })) }));
  test('21 tournées lues, aucune livrée : constat limité aux tournées lues', /toutes les tournées/.test(o.sortie) && /parmi les tournées lues/.test(o.sortie) && !/mais aucun n'est marqué livré|sur 21/.test(o.sortie));
  o = await ouvrir(Object.assign({}, bon, { sms_historique: { message: 'x' } }));
  test('réponse mal formée : lecture impossible', /LECTURE IMPOSSIBLE des messages/.test(o.sortie));
  o = await ouvrir(Object.assign({}, bon, { sms_historique: Array.from({ length: 51 }, () => ({ type_sms: 'zz', statut: 'envoyé', heure: '1' })) }));
  test('51 messages : 50 affichés et alerte', (o.sortie.match(/zz — envoyé/g) || []).length === 50 && /LISTE INCOMPLÈTE/.test(o.sortie));
  o = await ouvrir(Object.assign({}, bon, { bloquee: true }));
  test('fenêtre bloquée : message, aucune lecture', o.msg.length === 1 && o.urls.length === 0);
  o = await ouvrir(Object.assign({}, bon, { role: 'livreur' }));
  test('livreur : rien ne s\'ouvre', o.fen === 0 && o.urls.length === 0);
  test('bouton « Preuve » de la fiche caché au livreur', /role !== 'livreur' \? '<button onclick="dossierPreuveOuvrir\(/.test(html));
  if (process.argv[2]) fs.writeFileSync(process.argv[2], h2);
  console.log('\n' + ok + ' réussis, ' + ko + ' en échec'); process.exit(ko ? 1 : 0);
})();
