// Dossier preuve de livraison (v7.5.235) : la fiche imprimable ne dit que ce qui est enregistré, n'invente rien, échappe le HTML.
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' ' + JSON.stringify(d) : '')); } };
const deb = html.indexOf('function dossierPreuveHtml('), fin = html.indexOf('async function dossierPreuveOuvrir(');
const src = html.slice(deb, fin);
const ctx = { litigeEsc: (s) => (s == null ? '' : String(s)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), result: null };
vm.createContext(ctx); vm.runInContext(src + '\nresult = dossierPreuveHtml;', ctx);
const F = ctx.result;
const gls = { id: '#2001', client: 'Client <b>Test</b>', produit: 'Matelas 140x190', qte: 1, transporteur: 'GLS', tracking_transporteur: '6101234567,6107654321', adresse: '1 rue A, 75001 Paris', ref_marketplace: '1234567890' };
const h1 = F(gls, { arret: { heure: '14:32', signataire: 'M. Dupont' }, gls: { gls_livraison_etat: 'livre', gls_livraison_detail: '2 colis livrés', gls_livraison_verif_at: '2026-12-18T15:00:00Z' }, sms: [{ date: '2026-12-17', heure: '19:00', type: 'veille', statut: 'envoyé' }] });
test('adresse, suivi, état GLS confirmé, heure et signataire présents', /rue A/.test(h1) && /6101234567/.test(h1) && /livré \(confirmé par le suivi GLS\)/.test(h1) && /14:32/.test(h1) && /M\. Dupont/.test(h1));
test('lien de suivi GLS construit sur le 1er colis', /suivi-colis\.html\?match=6101234567/.test(h1));
test('photo, image de signature et position GPS : « non enregistré », jamais inventés', ['Image de la signature','Photo de livraison','Position GPS à la livraison'].every((k) => new RegExp(k + '</th><td><em[^>]*>non enregistré').test(h1)));
test('HTML du client échappé (pas de balise injectée)', !/<b>Test<\/b>/.test(h1) && /&lt;b>Test/.test(h1));
test('message envoyé listé avec sa date', /2026-12-17 19:00/.test(h1) && /veille/.test(h1));
const idf = { id: '#2002', client: 'Client B', produit: 'Lit', transporteur: 'RANOU', tracking_token: 'abc123' };
const h2 = F(idf, {});
test('Île-de-France : lien de suivi de l\'appli, pas de ligne GLS', /track\.html\?t=abc123/.test(h2) && !/État du suivi GLS/.test(h2));
test('sans livraison enregistrée : heure et signataire « non enregistré » (5 champs)', (h2.match(/non enregistré/g) || []).length >= 5);
test('aucun message : phrase claire', /Aucun message trouvé/.test(h2));
test('le dossier ne contient aucune écriture (pas de POST/PATCH/DELETE dans le code ajouté)', !/method: '(POST|PATCH|DELETE|PUT)'/.test(html.slice(deb, html.indexOf('// FACTURE CLIENT (BMS'))));
const hf = F(Object.assign({}, gls, { refMarketplace: '9876543210', ref_marketplace: undefined }), {});
test('référence boutique lue sur l\'objet de l\'appli (refMarketplace)', /9876543210/.test(hf));
const he = F(gls, { glsErreur: true, smsErreur: true });
test('erreur de lecture GLS : message clair, jamais « non enregistré » à la place', /LECTURE IMPOSSIBLE/.test(he) && !/Aucun message trouvé/.test(he) && /PAS une absence/.test(he));
const hs = F(gls, { envoyes: [{ type: 'expedition', at: '2026-12-17T10:00:00Z' }, 'x'] });
test('SMS enregistrés sur la commande (sms_envoyes) affichés même sans historique lié', /expedition/.test(hs) && !/Aucun message trouvé/.test(hs));
test('sans aucun SMS et sans erreur : « Aucun message trouvé »', /Aucun message trouvé/.test(F(gls, {})));

const hi = F(gls, { arretVerif: 'impossible' });
test('tournées non chargées : « VÉRIFICATION IMPOSSIBLE », jamais « non enregistré » pour le signataire', /VÉRIFICATION IMPOSSIBLE/.test(hi) && /PAS une absence de signature/.test(hi) && !/Nom du signataire/.test(hi));
const ha = F(gls, { arretVerif: 'absent' });
test('commande absente des tournées chargées : « NON VÉRIFIÉ »', /NON VÉRIFIÉ/.test(ha) && !/Nom du signataire/.test(ha));
test('arrêt trouvé mais aucun livré : « VÉRIFICATION INCOMPLÈTE »', /VÉRIFICATION INCOMPLÈTE/.test(F(gls, { arretVerif: 'incomplet' })) && !/Nom du signataire/.test(F(gls, { arretVerif: 'incomplet' })));
test('liste SMS coupée : alerte « LISTE INCOMPLÈTE »', /LISTE INCOMPLÈTE/.test(F(gls, { smsCoupe: true, sms: [{ date_sms: '2026-12-01', heure: '10:00', type: 'x' }] })));
test('liste SMS non coupée : pas d\'alerte', !/LISTE INCOMPLÈTE/.test(F(gls, { sms: [] })));
// Logique d'ouverture, avec des réseaux simulés
async function ouvrir(tourn, smsN, r2ok) {
  const d2 = html.indexOf('async function dossierPreuveOuvrir('), f2 = html.indexOf('// FACTURE CLIENT (BMS');
  let sortie = null, extraVu = null, urls = [];
  const win = { document: { write(x) { sortie = x; }, open() {}, close() {} } };
  const c2 = { commandes: [{ id: '#9', client: 'X', transporteur: 'RANOU' }], tournees: tourn, window: { open: () => win }, toast() {}, SUPABASE_URL: 'u', SUPABASE_KEY: 'k', litigeEsc: ctx.litigeEsc, encodeURIComponent,
    dossierPreuveHtml: (c, e) => { extraVu = e; return "x"; },
    fetch: async (u) => { urls.push(u); if (/sms_historique/.test(u)) return { ok: r2ok !== false, json: async () => Array.from({ length: smsN }, (_, i) => ({ heure: String(i) })) }; return { ok: true, json: async () => [{ sms_envoyes: [] }] }; } };
  vm.createContext(c2); vm.runInContext(html.slice(d2, f2) + '\nresult = dossierPreuveOuvrir;', c2);
  await c2.result("#9"); return { sortie: extraVu, urls };
}
(async () => {
  let r = await ouvrir([], 3);
  test('tournées vides : vérification impossible', r.sortie.arretVerif === 'impossible');
  r = await ouvrir([{ stops: [{ cmdId: '#1', statut: 'livré' }] }], 3);
  test('commande absente des tournées : « absent »', r.sortie.arretVerif === 'absent');
  r = await ouvrir([{ stops: [{ cmdId: '#9', statut: 'en-route' }] }], 3);
  test('arrêt présent mais non livré : « incomplet »', r.sortie.arretVerif === 'incomplet');
  r = await ouvrir([{ stops: [{ cmdId: '#9', statut: 'livré', signataire: 'A' }] }], 3);
  test('arrêt livré trouvé : ok + signataire', r.sortie.arretVerif === 'ok' && r.sortie.arret.signataire === 'A' && r.sortie.smsCoupe === false);
  r = await ouvrir([{ stops: [{ cmdId: '#9', statut: 'livré' }] }], 51);
  test('51 SMS reçus : coupé à 50 et signalé', r.sortie.smsCoupe === true && r.sortie.sms.length === 50 && /limit=51/.test(r.urls[1]));
  r = await ouvrir([{ stops: [{ cmdId: '#9', statut: 'livré' }] }], 50);
  test('50 SMS pile : non coupé', r.sortie.smsCoupe === false && r.sortie.sms.length === 50);
  console.log('\n' + ok + ' OK, ' + ko + ' échec(s)'); process.exit(ko ? 1 : 0);
})();
