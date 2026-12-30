// Banc de l'écran « Achat produit » avant la livraison (v7.5.255, migration 060). VALEURS FICTIVES (dépôt PUBLIC).
// Usage : node outils/test-achat-avance.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(process.env.MX_HTML || path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };
const bloc = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i); if (i < 0 || j < 0) throw new Error('introuvable : ' + a); return html.slice(i, j); };
function bac(o) {
  o = o || {};
  const stock = o.stock || {}, els = {}, envois = [], toasts = [];
  const elem = (id) => { const e = { id, value: '', style: {}, innerHTML: '', textContent: '', disabled: false, remove() { delete els[e.id]; } }; return e; };
  o.reponses = o.reponses || [];
  const b = { reponses: o.reponses, livNom: o.liv || 'Livreur-A', console, Date, Math, JSON, Promise, Number, String, parseFloat, parseInt, isNaN, isFinite, Array, envois, toasts, els, stock, role: o.role || 'livreur', LV_APERCU_ACTIF: false, depLvCible: o.cible || null,
    DROP_MONTANT_MAX: 5000, tournees: [{ id: 'T1', livreur: 'Livreur-A', date: '2026-12-29' }, { id: 'T2', livreur: 'GLS', date: '2026-12-29' }], relues: 0,
    produits: [{ id: 'p1', nom: 'Lit fictif 140x190', cat: 'Lit' }, { id: 'p2', nom: 'Sommier fictif 140x190', cat: 'Sommier' }, { id: 'pk', nom: 'Pack fictif', composants: [{ id: 'p1' }] }, { id: 'sv', nom: 'Service fictif', cat: 'Service' }, { id: 'ao', nom: 'Ancien fictif', ancienneOffre: true }],
    localStorage: { getItem: (k) => (k in stock ? stock[k] : null), setItem: (k, v) => { if (o.plein) throw new Error('quota'); stock[k] = String(v); }, removeItem: (k) => { delete stock[k]; } },
    document: { getElementById: (id) => els[id] || null, createElement: () => elem(''), body: { appendChild: (e) => { els[e.id] = e; ['av-produit', 'av-fournisseur', 'av-montant', 'av-qte', 'av-mode', 'av-date', 'av-filtre', 'av-livreur', 'av-valider'].forEach((i) => { els[i] = elem(i); }); } } },
    toast: (m) => toasts.push(m), confirm: () => o.confirmer !== false, prompt: () => (o.saisies || []).shift(), closeModal() {}, dropRelireDepensesApres() { b.relues++; },
    dropMessageErreur: (c) => 'Refus (' + (c && c.erreur) + ')', dropEur: (n) => n + ' €', aoEst: (p) => !!p.ancienneOffre,
    dropRpc: async (nom, params) => { envois.push([nom, JSON.parse(JSON.stringify(params))]); return nom === 'liv_achat_avance_ecran' ? (o.ecran || { statut: 200, httpOk: true, corps: ECRAN }) : (o.reponses || []).shift(); } };
  vm.createContext(b);
  vm.runInContext(bloc('function dropEchap(s)', '\n') + '\n' + bloc('function dropMontant(txt, lib)', '// v7.5.217') + bloc('function rtDepenseAuto(d)', '\n') + '\n' + bloc('function avDepense(d)', '\n') + '\n' + bloc('function rtDepenseAutoRedirigee(', 'function rtAchatsMixtes')
    + bloc('var avEtat = {', 'async function dropGlsRegulariser()'), b);
  return b;
}
const ECRAN = { ok: true, fournisseurs: [{ id: 1, nom: 'Fournisseur <A>' }, { id: 2, nom: 'Fournisseur B' }], prix: [{ produit_id: 'p1', fournisseur_id: 2, prix: 60, defaut: true }, { produit_id: 'p1', fournisseur_id: 1, prix: 70, defaut: false }],
  camion: [{ achat: 9, libelle: 'Lit <fictif>', fournisseur: 'F', livreur: 'Livreur-A', montant: 60, date: '2026-12-29', annulable: true, reserve: false }] };
const OK = { statut: 200, httpOk: true, corps: { ok: true, deja: false, achats: [{ achat: 1 }] } };
const remplir = (b, v) => { const d = { 'av-date': '2026-12-29', 'av-qte': '1', 'av-mode': 'especes', 'av-produit': 'p1', 'av-fournisseur': '2', 'av-montant': '60', 'av-livreur': 'Livreur-A' }; Object.assign(d, v); for (const k in d) b.els[k].value = d[k]; };
(async () => {
  console.log('\n1. FONCTIONS PURES');
  let b = bac();
  test('produits : ni ensemble, ni service, ni ancienne offre', b.avProduits(b.produits, '').map((p) => p.id).join() === 'p1,p2');
  test('recherche sur tous les mots', b.avProduits(b.produits, 'fictif SOMMIER').map((p) => p.id).join() === 'p2');
  test('prix proposé : par défaut, puis celui du fournisseur choisi, sinon rien', b.avPrixPropose(ECRAN.prix, 'p1').prix === 60 && b.avPrixPropose(ECRAN.prix, 'p1', '1').prix === 70 && b.avPrixPropose(ECRAN.prix, 'p2') === null);
  test('jour local, même juste après minuit', b.avJour(new Date(2026, 11, 30, 0, 5)) === '2026-12-30');
  test('réponses : ok, refus, absente, inconnu', [OK, { statut: 200, httpOk: true, corps: { ok: false } }, { statut: 404, absente: true }, { reseau: true }, { statut: 503 }, { statut: 429 }, { statut: 200, httpOk: true, corps: null }, { statut: 401 }].map(b.avIssue).join() === 'ok,refus,absente,inconnu,inconnu,inconnu,inconnu,refus');
  test('dépense d’achat en avance reconnue, dépense automatique ordinaire non', b.avDepense({ id: 'auto-5', comment: '[AUTO] Achat en avance — X' }) && !b.avDepense({ id: 'auto-5', comment: '[AUTO] Achat' }) && !b.avDepense({ id: 'd5', comment: '[AUTO] Achat en avance' }));
  console.log('\n2. ÉCRAN');
  await b.avOuvrir('livreur'); let h = b.els['m-achat-avance'].innerHTML;
  test('livreur : pas de choix du livreur, aujourd’hui ou hier, articles en attente, sans correction', !/av-livreur/.test(h) && /Hier/.test(h) && /Déjà acheté, pas encore livré \(1\)/.test(h) && /avAnnuler\(9\)/.test(h) && !/avCorriger/.test(h));
  test('noms protégés (aucune balise)', !/<fictif>|<A>/.test(h) && /&lt;A&gt;/.test(h));
  b.els['av-produit'].value = 'p1'; b.avPrix(true);
  test('produit choisi : fournisseur et prix proposés', b.els['av-fournisseur'].value === '2' && b.els['av-montant'].value === '60');
  b.els['av-fournisseur'].value = '1'; b.avPrix(false); test('fournisseur changé : son prix', b.els['av-montant'].value === '70');
  b.els['av-produit'].value = 'p2'; b.avPrix(true); test('prix inconnu : champ vide, jamais l’ancien prix', b.els['av-montant'].value === '');
  b = bac({ role: 'admin', cible: { tid: 'T1' } }); await b.avOuvrir('bureau'); h = b.els['m-achat-avance'].innerHTML;
  test('bureau depuis une tournée : livreur et date de la tournée, figés ; GLS absent', /selected value="Livreur-A"/.test(h) && /value="2026-12-29"[^>]*disabled/.test(h) && !/>GLS</.test(h) && /avCorriger\(9\)/.test(h));
  b = bac({ ecran: { statut: 404, absente: true } }); await b.avOuvrir('livreur'); test('migration 060 absente : message, rien ne s’ouvre', !b.els['m-achat-avance'] && /pas encore activé/.test(b.toasts[0]));
  b = bac({ role: 'collab' }); await b.avOuvrir('bureau'); test('collaboratrice : refus, aucune requête', b.envois.length === 0);
  console.log('\n3. ENVOI');
  b = bac({ reponses: [OK] }); await b.avOuvrir('livreur'); remplir(b, { 'av-montant': '58,5', 'av-qte': '2' }); await b.avValider(); let p = b.envois[1][1];
  test('envoi : prix modifié, quantité, date, clé ; livreur laissé à la base', b.envois[1][0] === 'liv_achat_avance' && p.p_montant === 58.5 && p.p_quantite === 2 && p.p_date === '2026-12-29' && /^[A-Za-z0-9_-]{8,80}$/.test(p.p_cle) && p.p_livreur === null, p);
  test('réussi : écran fermé, dépenses relues, rien en attente', !b.els['m-achat-avance'] && b.relues === 1 && !b.stock["mx_av_attente:livreur:LIVREUR-A"]);
  for (const [nom, v] of [['sans produit', { 'av-produit': '' }], ['sans fournisseur', { 'av-fournisseur': '' }], ['montant nul', { 'av-montant': '0' }], ['quantité 1,5', { 'av-qte': '1.5' }], ['quantité 11', { 'av-qte': '11' }], ['sans date', { 'av-date': '' }]]) {
    b = bac(); await b.avOuvrir('livreur'); remplir(b, v); await b.avValider(); test(nom + ' : rien n’est envoyé', b.envois.length === 1 && b.toasts.length === 1);
  }
  b = bac({ confirmer: false }); await b.avOuvrir('livreur'); remplir(b); await b.avValider(); test('confirmation refusée : rien n’est envoyé ni gardé', b.envois.length === 1 && !b.stock["mx_av_attente:livreur:LIVREUR-A"]);
  b = bac({ plein: true }); await b.avOuvrir('livreur'); remplir(b); await b.avValider(); test('mémoire pleine : non envoyé, message', b.envois.length === 1 && /non envoyé/.test(b.toasts[0]));
  b = bac({ reponses: [{ statut: 200, httpOk: true, corps: { ok: false, erreur: 'point_caisse_valide' } }] }); await b.avOuvrir('livreur'); remplir(b); await b.avValider();
  test('refus de la base : saisie gardée à l’écran, bouton réactivé, rien en attente', !!b.els['m-achat-avance'] && b.els['av-valider'].disabled === false && !b.stock["mx_av_attente:livreur:LIVREUR-A"]);
  b = bac({ reponses: [OK, OK] }); await b.avOuvrir('livreur'); remplir(b); await Promise.all([b.avValider(), b.avValider()]); test('double appui : un seul envoi', b.envois.filter((x) => x[0] === 'liv_achat_avance').length === 1);
  console.log('\n4. RÉPONSE PERDUE');
  b = bac({ reponses: [{ reseau: true }] }); await b.avOuvrir('livreur'); remplir(b); await b.avValider(); const cle = b.envois[1][1];
  test('demande gardée, « Renvoyer » affiché, nouvelle saisie retirée', !!b.stock["mx_av_attente:livreur:LIVREUR-A"] && /avRenvoyer/.test(b.els['m-achat-avance'].innerHTML) && !/id="av-valider"/.test(b.els['m-achat-avance'].innerHTML));
  await b.avValider(); test('aucun autre achat tant qu’elle n’est pas réglée', b.envois.length === 2);
  const b2 = bac({ stock: b.stock, reponses: [{ statut: 200, httpOk: true, corps: { ok: true, deja: true } }] }); await b2.avOuvrir('livreur'); await b2.avRenvoyer();
  test('appli rouverte puis renvoi : exactement la même demande (même clé, même date)', JSON.stringify(b2.envois[1][1]) === JSON.stringify(cle) && !b2.stock["mx_av_attente:livreur:LIVREUR-A"]);
  const b3 = bac({ stock: b.stock, liv: 'Livreur-B' }); b.stock['mx_av_attente:livreur:LIVREUR-A'] = JSON.stringify({ libelle: 'x', params: cle }); await b3.avOuvrir('livreur');
  test('téléphone partagé : un autre livreur ne voit ni ne renvoie la demande', !/avRenvoyer/.test(b3.els['m-achat-avance'].innerHTML) && b3.avAttente() === null && b.avAttente() !== null);
  b.reponses.push({ reseau: true }); await b.avOublier(); test('abandon sans réponse : demande gardée', b.avAttente() !== null);
  b.reponses.push({ statut: 200, httpOk: true, corps: { ok: true, enregistre: true } }); await b.avOublier(); test('abandon d’un achat déjà enregistré : dit clairement', b.avAttente() === null && b.toasts.some((x) => /déjà enregistré/.test(x)));
  console.log('\n5. ANNULER, CORRIGER, REDIRIGER');
  b = bac({ saisies: ['x'] }); await b.avAnnuler(9); test('motif trop court : rien n’est envoyé', b.envois.length === 0);
  { const E = JSON.parse(JSON.stringify(ECRAN)); Object.assign(E.camion[0], { demande: true, demande_motif: 'saisi <b>', annulable: true });
    b = bac({ role: 'admin', ecran: { statut: 200, httpOk: true, corps: E } }); await b.avOuvrir('bureau'); const x = b.els['m-achat-avance'].innerHTML; test('demande du livreur : le bureau valide ou refuse, motif échappé', /avDemande\(9,true\)/.test(x) && /avDemande\(9,false\)/.test(x) && !/avAnnuler/.test(x) && !/<b>/.test(x), x);
    E.camion[0].annulable = false; b = bac({ ecran: { statut: 200, httpOk: true, corps: E } }); await b.avOuvrir('livreur'); const y = b.els['m-achat-avance'].innerHTML; test('… le livreur voit « en attente », sans bouton', /en attente du bureau/.test(y) && !/avDemande|avAnnuler/.test(y), y); }
  b = bac({ saisies: ['erreur de saisie'], reponses: [OK] }); await b.avOuvrir('livreur'); await b.avAnnuler(9); test('annulation envoyée puis écran relu', b.envois[1][0] === 'liv_achat_avance_annuler' && b.envois[1][1].p_achat === 9 && b.envois[2][0] === 'liv_achat_avance_ecran');
  b = bac({ role: 'admin', saisies: ['55', 'ticket mal lu'], reponses: [OK] }); await b.avOuvrir('bureau'); await b.avCorriger(9); test('correction du montant envoyée', b.envois[1][0] === 'liv_achat_avance_corriger' && b.envois[1][1].p_montant === 55);
  b = bac({ role: 'admin', saisies: ['55', 'ticket mal lu'], reponses: [OK] }); const red = b.rtDepenseAutoRedirigee({ id: 'auto-9', comment: '[AUTO] Achat en avance — X' }, 'corriger'); await new Promise((z) => setTimeout(z, 0)); test('bureau, dépense d’un achat même livré : correction de CET achat', red === true && b.envois[0][0] === 'liv_achat_avance_corriger' && b.envois[0][1].p_achat === 9, b.envois);
  b = bac(); b.rtDepenseAutoRedirigee({ id: 'auto-9', comment: '[AUTO] Achat en avance — X' }, 'corriger'); test('livreur : son écran', b.envois[0][0] === 'liv_achat_avance_ecran');
  test('boutons présents dans les deux écrans « Ajouter une dépense »', /id="dep-lv-achat" onclick="avOuvrir\('livreur'\)"/.test(html) && /id="dep-achat" onclick="avOuvrir\('bureau'\)"/.test(html));
  console.log('\nRÉSULTAT : ' + ok + ' tests réussis, ' + ko + ' échec(s)'); process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ERREUR : ' + (e && e.stack || e)); process.exit(1); });
