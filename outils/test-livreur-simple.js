// Banc de test de l'APPLI pour le livreur simplifié (v7.5.212, migration 044, 03/12/2026).
// Usage : node outils/test-livreur-simple.js
// Il EXTRAIT le vrai code de maxiconfort-v7.html (bloc DROP-DEBUT … DROP-FIN, file d'attente hors ligne, fonctions des
// dépenses de tournée) et l'exécute dans un bac à sable : aucune connexion, `fetch` remplacé par un faux qui note ce qui serait
// envoyé. VALEURS FICTIVES (dépôt public). La base elle-même (044) est testée par outils/test-044-pglite.js.
const fs = require('fs'), path = require('path'), vm = require('vm');
const racine = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(racine, 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
function extraireBloc(debut, fin) { const i = html.indexOf(debut), j = html.indexOf(fin, i + 1); if (i < 0 || j < 0) throw new Error('bloc introuvable : ' + debut); return html.slice(i, j); }
function extraireFonction(signature) {
  const i = html.indexOf(signature); if (i < 0) throw new Error('fonction introuvable : ' + signature);
  let k = html.indexOf('{', i), n = 0, dansChaine = null, ech = false;
  for (let p = k; p < html.length; p++) { const ch = html[p];
    if (dansChaine) { if (ech) ech = false; else if (ch === '\\') ech = true; else if (ch === dansChaine) dansChaine = null; continue; }
    if (ch === '/' && html[p + 1] === '/') { p = html.indexOf('\n', p); continue; }
    if (ch === "'" || ch === '"' || ch === '`') { dansChaine = ch; continue; }
    if (ch === '{') n++; else if (ch === '}') { n--; if (n === 0) return html.slice(i, p + 1); } }
  throw new Error('accolade non refermée : ' + signature);
}
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK    ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det).slice(0, 300) : '')); } };
const attendre = async (n) => { for (let k = 0; k < (n || 6); k++) await new Promise((r) => setImmediate(r)); };

const CODE = [extraireFonction('function paiEur(n)'), extraireBloc('var offlineQueue = [];', '// v7.5.68 : échec'),
  extraireBloc('// v7.5.191 : un seul rejeu à la fois', '// Détecter retour en ligne'), extraireBloc('// DROP-DEBUT', '// DROP-FIN'),
  extraireFonction('function rtDepenseAuto(d)'), extraireFonction('function rtDepenseAchat(d)'), extraireFonction('function rtAchatsMixtes(liste)')].join('\n');

function fauxElement(id) { return { id, value: '', style: {}, dataset: {}, innerHTML: '', textContent: '', disabled: false, remove() {}, appendChild() {}, parentNode: null }; }
function nouveauBac({ role = 'livreur', reponse = () => ({ status: 200, json: { ok: true } }), stock = {} } = {}) {
  const els = {}, stockage = Object.assign({}, stock);
  const bac = {
    console: { log() {}, warn() {}, error() {} }, Math, Date, JSON, String, Array, Object, Number, parseInt, parseFloat, isNaN, Promise, encodeURIComponent, URL,
    setTimeout: () => 0, clearTimeout() {}, navigator: { onLine: true },
    SUPABASE_URL: 'https://exemple.invalid', SUPABASE_KEY: 'cle-de-test', role, livNom: 'LIVREUR-TEST',
    localStorage: { getItem: (k) => (k in stockage ? stockage[k] : null), setItem: (k, v) => { stockage[k] = String(v); }, removeItem: (k) => { delete stockage[k]; } },
    document: { getElementById: (id) => (els[id] = els[id] || fauxElement(id)), createElement: (t) => fauxElement(t), querySelectorAll: () => [], querySelector: () => null, body: { appendChild() {} } },
    toast() {}, notifAjout() {}, confirm: () => true, _envois: [],
    fetch: async (url, opt = {}) => {
      const env = { url, method: opt.method || 'GET', body: opt.body && typeof opt.body === 'string' ? JSON.parse(opt.body) : null };
      bac._envois.push(env);
      const r = reponse(url, opt, env);
      if (r === 'reseau') throw new Error('Failed to fetch');
      return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => (r.json === undefined ? '' : JSON.stringify(r.json)), json: async () => r.json };
    },
    commandes: [], tournees: [], depenses: [], chargements: {}, currentLvTourneeId: null, currentCmdId: null,
    sbSaveCommande: async () => ({ ok: true }), sbSaveTournee: async () => {}, sbSaveDepense: async () => {},
    renderLivreur() { bac._rendus++; }, _rendus: 0, sasGenererListe() {}, sasMettreAJourCompteur() {},
    findCmdForStop(s) { return bac.commandes.find((c) => c.id === s.cmdId) || null; },
    prompt: () => null, dropFicheCommande() {}, livEstLivre: (st) => st === 'livré' || st === 'livre',
  };
  vm.createContext(bac);
  vm.runInContext(CODE, bac);
  return { bac, els, stockage };
}
const CMD = (id, champs) => Object.assign({ id, client: 'Client fictif', livreur: 'LIVREUR-TEST', transporteur: 'RANOU', statut: 'en-route' }, champs || {});
const PIECE = (id) => ({ id, cmd_id: '#D1', ligne_idx: 0, piece_idx: 0, produit_id: 'p-m', libelle: 'Matelas fictif', provenance: null, livraison: null, fournisseurs: [], camion: [] });
const rpcVers = (env) => (String(env.url).match(/\/rpc\/([a-z_]+)/) || [])[1];

(async () => {
  console.log('\n1. RÈGLE PURE : la base traite-t-elle seule la commande ?');
  const { bac: p } = nouveauBac();
  test('interrupteur éteint : jamais', p.dropAutoPourDe(false, 'livreur', CMD('#X')) === false);
  test('allumé : commande de nos livreurs (livreur attribué) → oui, pour le livreur et l\'administrateur',
    p.dropAutoPourDe(true, 'livreur', CMD('#X')) === true && p.dropAutoPourDe(true, 'admin', CMD('#X')) === true);
  test('allumé : collaboratrice → non (la base ne l\'automatise pas)', p.dropAutoPourDe(true, 'collab', CMD('#X')) === false);
  test('allumé : commande GLS ou sans livreur → non (non concernée, règle d\'avant)',
    p.dropAutoPourDe(true, 'livreur', CMD('#X', { transporteur: 'GLS' })) === false && p.dropAutoPourDe(true, 'livreur', CMD('#X', { livreur: '' })) === false);

  console.log('\n2. INTERRUPTEUR ALLUMÉ : plus rien à déclarer, « Livré » jamais bloqué par l\'appli');
  const piecesNonDeclarees = JSON.stringify({ '#D1': { pieces: [PIECE(1)], at: Date.now() } });
  const allume = (url) => (/liv_auto_actif/.test(url) ? { status: 200, json: true } : { status: 200, json: { ok: true } });
  let { bac, stockage } = nouveauBac({ reponse: allume, stock: { mx_drop_actif: '041', mx_drop_pieces: piecesNonDeclarees } });
  await bac.dropAutoVerifier(true);
  bac.commandes.push(CMD('#D1'));
  test('pièces masquées (aucune provenance, aucun « Enlevé et payé »)', bac.dropPiecesDe('#D1').length === 0 && bac.dropSasLigneHtml(bac.commandes[0], 0) === ''
    && bac.dropEnlevementHtml({}, { cmdId: '#D1', statut: 'en-route' }, 0) === '');
  test('« Livré » jamais bloqué, aucun encadré de pièces', bac.dropBloqueLivre('#D1', true) === '' && bac.dropLivraisonHtml({}, { cmdId: '#D1', statut: 'en-route' }, 0) === '');
  test('déduction permise tout de suite (la base l\'a déjà faite : réponse « déjà fait »)', bac.dropDeductionPermise('#D1') === true);
  const r = await bac.dropApresLivre('#D1');
  test('aucune confirmation de pièces envoyée après « Livré »', r === 'rien' && !bac._envois.some((e) => rpcVers(e) === 'drop_confirmer_livraison'), bac._envois);
  bac.tournees.push({ id: 'T1', stops: [{ cmdId: '#D1' }] });
  await bac.dropChargerTournee(bac.tournees[0], null, true); await attendre();
  test('aucun découpage demandé à la base au chargement (drop_pieces jamais appelé)', !bac._envois.some((e) => rpcVers(e) === 'drop_pieces'), bac._envois.map(rpcVers));

  console.log('\n3. INTERRUPTEUR ÉTEINT OU COLLABORATRICE : comportement d\'avant');
  ({ bac } = nouveauBac({ stock: { mx_drop_actif: '041', mx_drop_pieces: piecesNonDeclarees } }));
  bac.commandes.push(CMD('#D1'));
  test('éteint : provenance manquante → « Livré » bloqué comme avant', /Provenance manquante/.test(bac.dropBloqueLivre('#D1', true)), bac.dropBloqueLivre('#D1'));
  ({ bac } = nouveauBac({ role: 'collab', reponse: allume, stock: { mx_drop_actif: '041', mx_drop_pieces: piecesNonDeclarees } }));
  await bac.dropAutoVerifier(true);
  bac.commandes.push(CMD('#D1'));
  test('collaboratrice, interrupteur allumé : toujours bloqué comme avant', /Provenance manquante/.test(bac.dropBloqueLivre('#D1', true)));

  console.log('\n4. LECTURE DE L\'INTERRUPTEUR (liv_auto_actif)');
  ({ bac, stockage } = nouveauBac({ reponse: allume }));
  test('réponse « vrai » lue dans la base : allumé', (await bac.dropAutoVerifier(true)) === true);
  ({ bac } = nouveauBac({ reponse: (url) => (/liv_auto_actif/.test(url) ? { status: 404, json: { code: 'PGRST202' } } : { status: 200, json: '041' }) }));
  test('fonction absente (044 pas appliquée) : éteint', (await bac.dropAutoVerifier(true)) === false);
  // (relecture sur df3004e, c) état gardé sur l'appareil = information périmée : jamais utilisé
  ({ bac } = nouveauBac({ reponse: () => 'reseau', stock: { mx_drop_actif: '041', mx_liv_auto: '1', mx_drop_pieces: piecesNonDeclarees } }));
  bac.commandes.push(CMD('#D1'));
  test('état « allumé » seulement gardé sur l\'appareil (aucune lecture de la base) : INCONNU → contrôles d\'avant',
    (await bac.dropAutoVerifier(true)) === false && /Provenance manquante/.test(bac.dropBloqueLivre('#D1', true)));
  ({ bac } = nouveauBac({ reponse: allume, stock: { mx_drop_actif: '041', mx_drop_pieces: piecesNonDeclarees } }));
  bac.commandes.push(CMD('#D1'));
  await bac.dropAutoVerifier(true);
  bac.fetch = async () => { throw new Error('Failed to fetch'); };
  test('lecture réussie puis réseau coupé : état gardé tant que la lecture a moins de 15 min', (await bac.dropAutoVerifier(true)) === true && bac.dropBloqueLivre('#D1', true) === '');
  bac._dropAutoOkA = Date.now() - 16 * 60000;
  test('lecture de plus de 15 min : INCONNU → contrôles d\'avant', (await bac.dropAutoVerifier(true)) === false && /Provenance manquante/.test(bac.dropBloqueLivre('#D1', true)));

  console.log('\n4 ter. RÉGLAGE PÉRIMÉ AU MOMENT DU « LIVRÉ » (v7.5.215 : téléphone posé plus de 15 min)');
  ({ bac } = nouveauBac({ reponse: allume, stock: { mx_drop_actif: '041', mx_drop_pieces: piecesNonDeclarees } }));
  bac.commandes.push(CMD('#D1'));
  let reprises = 0, aLaReprise = null;
  const reprendre = () => { reprises++; aLaReprise = bac.dropAutoAvantLivre('#D1', reprendre) ? 'boucle' : bac.dropBloqueLivre('#D1', true); };
  await bac.dropAutoVerifier(true);
  test('lecture fraîche : aucune attente', bac.dropAutoAvantLivre('#D1', reprendre) === false && reprises === 0);
  bac._dropAutoOkA = Date.now() - 16 * 60000;
  test('le défaut : lecture périmée → « Livré » refusé pour provenance manquante', /Provenance manquante/.test(bac.dropBloqueLivre('#D1', true)));
  test('lecture périmée : le geste est mis en attente', bac.dropAutoAvantLivre('#D1', reprendre) === true);
  test('second appui pendant l\'attente : ignoré', bac.dropAutoAvantLivre('#D1', reprendre) === true);
  await attendre(20);
  test('réponse reçue : geste repris UNE fois et « Livré » permis', reprises === 1 && aLaReprise === '', [reprises, aLaReprise]);
  bac._dropAutoOkA = Date.now() - 16 * 60000;
  bac.fetch = async () => { throw new Error('Failed to fetch'); };
  reprises = 0;
  bac.dropAutoAvantLivre('#D1', reprendre);
  await attendre(20);
  test('sans réseau : repris une fois, sans boucle, contrôles d\'avant (rien masqué sur une information périmée)', reprises === 1 && /Provenance manquante/.test(aLaReprise), [reprises, aLaReprise]);
  bac.fetch = async (url) => ({ ok: true, status: 200, text: async () => (/liv_auto_actif/.test(url) ? 'true' : '{}'), json: async () => true });
  bac.commandes.push(CMD('#D2'));
  await bac.dropAutoVerifier(true);
  bac._dropAutoOkA = Date.now() - 16 * 60000;
  reprises = 0;
  bac.dropAutoAvantLivre('#D1', reprendre);
  test('appui sur une AUTRE livraison pendant l\'attente : rien n\'est repris', bac.dropAutoAvantLivre('#D2', reprendre) === true);
  await attendre(20);
  test('… ni la première ni la seconde ; l\'attente est libérée', reprises === 0 && bac._dropAutoAttente === null, [reprises, bac._dropAutoAttente]);
  test('reprise seulement si le statut de l\'arrêt n\'a pas changé (bouton et signature)',
    /sn\.statut === _stAvant\) setLvSt/.test(extraireFonction('function setLvSt(tid, idx, st, _annOk)')) && /sn\.statut === _stSigAvant\) validerSig/.test(extraireFonction('function validerSig()')));
  test('la reprise ne remplace jamais une signature déjà ouverte', /classList\.contains\('on'\)\) return;[^\n]*setLvSt\(tid, idx, st\)/.test(extraireFonction('function setLvSt(tid, idx, st, _annOk)')));
  bac.role = 'collab';
  test('collaboratrice : aucune attente', bac.dropAutoAvantLivre('#D1', reprendre) === false);
  bac.role = 'livreur'; bac.dropAutoEtat = false;
  test('interrupteur éteint : aucune attente', bac.dropAutoAvantLivre('#D1', reprendre) === false);
  test('« Livré » et validation de la signature : relecture AVANT le contrôle des pièces',
    ['function setLvSt(tid, idx, st, _annOk)', 'function validerSig()'].every((n) => { const c = extraireFonction(n); return c.indexOf('dropAutoAvantLivre(') > -1 && c.indexOf('dropAutoAvantLivre(') < c.indexOf('dropBloqueLivre('); }));
  test('entretien au retour sur l\'application et toutes les 5 min', /visibilityState === 'visible' && typeof dropAutoEntretenir/.test(html) && /dropAutoEntretenir\(\); \} catch\(e\) \{\} \}, 300000\)/.test(html));

  console.log('\n4 bis. BÉNÉFICE : date changée pendant la lecture ; fin de journée');
  ({ bac } = nouveauBac({ role: 'admin', reponse: (url, opt, env) => ({ status: 200, json: /liv_achats_auto/.test(url) ? { ok: true, achats: [], alertes: [] }
    : { ok: true, date: env.body && env.body.p_date, benefice: 1, commandes_comptees: 0, commandes: [], province_non_calculee: [] } }) }));
  bac.dropBenef.date = '2026-01-01';
  bac.dropBeneficeCarte();
  bac.dropBenef.date = '2026-01-02'; bac.dropBenef.corps = null; bac.dropBeneficeCarte();
  await attendre(20);
  const dates = bac._envois.filter((x) => rpcVers(x) === 'liv_benefice_jour').map((x) => x.body.p_date);
  test('la date COURANTE est relue après la fin de la lecture précédente', dates.join(',') === '2026-01-01,2026-01-02' && bac.dropBenef.corps && bac.dropBenef.corps.date === '2026-01-02', dates);
  const hA = bac.dropAchatsAutoHtmlDe ? bac.dropAchatsAutoHtmlDe({ ok: true, achats: [{ id: 7, cmd_id: '#A2', libelle: 'Matelas fictif', fournisseur: 'Fournisseur fictif', montant_paye_ht: 10, montant_paye_ttc: 12, statut: 'paye', depense_id: 'auto-7' }],
    alertes: [{ id: 3, cmd_id: '#A4', message: 'À régulariser : essai fictif' }] }) : '';
  test('fin de journée : achat automatique avec boutons « Montant » et « Annuler », anomalie avec « Vu »', /dropAchatAutoCorriger\(7\)/.test(hA) && /dropAchatAutoAnnuler\(7\)/.test(hA) && /dropAnomalieVue\(3\)/.test(hA));

  console.log('\n5. LISTE DU MATIN ET BÉNÉFICE DU JOUR (affichage)');
  const L = { ok: true, depot: [{ libelle: 'Matelas fictif', qte: 1 }], acheter: [{ fournisseur: 'Fournisseur fictif', adresse: '1 rue Fictive', articles: [{ libelle: 'Lit fictif', qte: 2 }] }],
    a_regulariser: [{ libelle: 'Article hors catalogue', cmd_id: '#A5' }], camion: [{ libelle: 'Sommier fictif', qte: 1 }] };
  const hL = p.dropListeMatinHtmlDe(L);
  test('liste du matin : « Déjà dans le camion » (article acheté non livré, jamais racheté)', /Déjà dans le camion :<\/div>(<div[^>]*>){2}• <strong>1 ×<\/strong> Sommier fictif/.test(hL));
  test('liste du matin : « Au dépôt », « À acheter chez … », « À voir avec le bureau »', /Au dépôt/.test(hL) && /À acheter chez Fournisseur fictif/.test(hL) && /2 ×<\/strong> Lit fictif/.test(hL) && /À voir avec le bureau/.test(hL));
  test('liste du matin : aucun montant affiché', !/€/.test(hL));
  test('liste du matin vide ou refusée : rien affiché', p.dropListeMatinHtmlDe({ ok: true, depot: [], acheter: [], a_regulariser: [] }) === '' && p.dropListeMatinHtmlDe({ ok: false }) === '');
  const hB = p.dropBeneficeHtmlDe({ ok: true, benefice: null, reglage_manquant: true, commandes_comptees: 0, commandes_incompletes: 1,
    commandes: [{ cmd_id: '#A4', vente_ht: 100, cout_ht: 0, cout_inconnu: 1, benefice: null, etat: 'incomplet' }], province_non_calculee: [] });
  test('bénéfice : réglage manquant → « non calculé », jamais 0 €', /non calculé/.test(hB) && /Taux de charges non renseigné/.test(hB) && !/>0,00/.test(hB));
  test('bénéfice : commande au coût inconnu signalée « incomplet »', /incomplet/.test(hB) && /1 inconnu/.test(hB));
  test('bénéfice refusé (autre session) : message, aucun chiffre', /Réservé à l(&#39;|')administrateur/.test(p.dropBeneficeHtmlDe({ ok: false, erreur: 'admin_requis' })));

  console.log('\n6. DÉPENSES AUTOMATIQUES (Retour de tournée)');
  test('dépense « auto-… » reconnue', p.rtDepenseAuto({ id: 'auto-12' }) === true && p.rtDepenseAuto({ id: 'drop-12' }) === false);
  test('achat manuel ET automatique sur la même tournée → avertissement', p.rtAchatsMixtes([{ id: 'auto-1', cat: 'Achat fournisseur' }, { id: 'x1', cat: 'Achat fournisseur' }]) === true);
  test('automatique + gazole : pas d\'avertissement', p.rtAchatsMixtes([{ id: 'auto-1', cat: 'Achat fournisseur' }, { id: 'x2', cat: 'Gazole' }]) === false);

  console.log('\n7. RELECTURE SUR 1f67490 : dépenses de la base relues après un « Livré » automatique ; fournisseur par défaut');
  ({ bac } = nouveauBac({ reponse: allume, stock: { mx_drop_actif: '041' } }));
  await bac.dropAutoVerifier(true);
  bac.commandes.push(CMD('#D1'));
  let relus = 0, rendus0 = bac._rendus;
  bac.sbLoadDepenses = async () => { relus++; };
  bac.setTimeout = (fn) => { fn(); return 1; };
  const lance = bac.dropApresLivreAuto ? bac.dropApresLivreAuto('#D1') : false;
  await attendre();
  test('« Livré » traité par la base : dépenses relues puis caisse redessinée', lance === true && relus === 1 && bac._rendus > rendus0, { lance, relus });
  // (relecture sur 90d6c81, point 3) réponse RETARDÉE de l'enregistrement : aucune relecture avant sa confirmation
  let finir; const pLent = new Promise((res) => { finir = res; });
  relus = 0;
  bac.dropApresLivreAuto('#D1', pLent);
  await attendre();
  const avant = relus;
  finir('ok'); await attendre();
  test('enregistrement « livré » / déduction encore en cours : pas de relecture ; relecture juste après sa confirmation', avant === 0 && relus === 1, { avant, relus });
  // (relecture sur bf1368b, b) article partagé affiché ; (c) clôture non confirmée envoyée au bureau au retour du réseau
  const hP = p.dropListeMatinHtmlDe({ ok: true, depot: [{ libelle: 'Article fictif P', qte: 1 }], partages: [{ libelle: 'Article fictif P', demande: 2, disponible: 1, manque: 1 }] });
  test('liste du matin : « Article partagé » avec le manque à acheter si l\'ordre change', /Article partagé : Article fictif P — 2 demandés, 1 disponible\(s\)/.test(hP) && /1 à acheter/.test(hP), hP);
  let reseau = false;
  const st2 = {};
  ({ bac } = nouveauBac({ stock: st2, reponse: (url) => (!reseau ? 'reseau' : { status: 200, json: { ok: true } }) }));
  await bac.dropCloturesNcAjouter('T-NC', 130);
  const garde = JSON.parse(bac.localStorage.getItem('mx_clotures_nc') || '[]');
  reseau = true; await bac.dropCloturesNcEnvoyer();
  const envoi = bac._envois.filter((x) => rpcVers(x) === 'liv_cloture_non_confirmee').pop();
  test('clôture non confirmée : gardée sans réseau, envoyée au bureau au retour du réseau puis effacée', garde.length === 1 && envoi && envoi.body.p_tournee_id === 'T-NC'
    && envoi.body.p_montant === 130 && bac.localStorage.getItem('mx_clotures_nc') === null, { garde, envoi });
  // (10e retour, point 2) clôture ajoutée PENDANT un envoi : jamais effacée par la réécriture de la file
  let relacher; const bloque = new Promise((res) => { relacher = res; });
  ({ bac } = nouveauBac({ stock: { mx_clotures_nc: JSON.stringify([{ tid: 'T-A', montant: 10 }]) } }));
  bac.fetch = async (url) => { await bloque; return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) }; };
  const pEnv = bac.dropCloturesNcEnvoyer();
  await attendre();
  const l2 = JSON.parse(bac.localStorage.getItem('mx_clotures_nc')); l2.push({ tid: 'T-B', montant: 20 }); bac.localStorage.setItem('mx_clotures_nc', JSON.stringify(l2));
  relacher(); await pEnv; await attendre();
  const reste = JSON.parse(bac.localStorage.getItem('mx_clotures_nc') || '[]');
  test('file des clôtures : l\'entrée accusée est retirée, celle ajoutée PENDANT l\'envoi est gardée', reste.length === 1 && reste[0].tid === 'T-B', reste);
  // (relecture sur 98a73aa) … et RELANCÉE aussitôt après la fin du premier envoi
  let relacher2; const bloque2 = new Promise((res) => { relacher2 = res; });
  ({ bac } = nouveauBac({ stock: { mx_clotures_nc: JSON.stringify([{ tid: 'T-A', montant: 10 }]) } }));
  bac.setTimeout = (fn) => { fn(); return 1; };
  bac.fetch = async (url, opt) => { bac._envois.push({ url, body: JSON.parse(opt.body) }); await bloque2; return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) }; };
  const pEnv2 = bac.dropCloturesNcEnvoyer();
  await attendre();
  const l3 = JSON.parse(bac.localStorage.getItem('mx_clotures_nc')); l3.push({ tid: 'T-B', montant: 20 }); bac.localStorage.setItem('mx_clotures_nc', JSON.stringify(l3));
  relacher2(); await pEnv2; await attendre(20);
  test('clôture ajoutée pendant l\'envoi : envoyée par un NOUVEL envoi lancé aussitôt, file vide ensuite',
    bac._envois.map((x) => x.body.p_tournee_id).join(',') === 'T-A,T-B' && bac.localStorage.getItem('mx_clotures_nc') === null, bac._envois.map((x) => x.body));

  console.log('\n8. PAGE ENCAISSEMENTS SIMPLE (v7.5.213)');
  const X = (o) => Object.assign({ especes: 0, cb: 0, virement: 0, depEspLv: 0, depEspDetail: [], aRemettre: 0, point: { aRembourser: 0 }, remiseInfo: null, caisseKey: 't_T1' }, o);
  test('tournée non validée, 100 € à remettre → « il me doit 100 € »', JSON.stringify(p.encVerdictLivreur('Ranou', [X({ especes: 130, depEspLv: 30, aRemettre: 100 })]).verdict) === JSON.stringify({ type: 'il_doit', montant: 100 }));
  test('dépenses plus élevées que les espèces → « je lui dois 20 € »', JSON.stringify(p.encVerdictLivreur('Ranou', [X({ point: { aRembourser: 20 } })]).verdict) === JSON.stringify({ type: 'je_dois', montant: 20 }));
  test('remise validée avec 10 € de moins → « il manque 10 € » (rouge)', JSON.stringify(p.encVerdictLivreur('Ranou', [X({ aRemettre: 100, remiseInfo: { attendu: 100, remis: 90 } })]).verdict) === JSON.stringify({ type: 'il_manque', montant: 10 }));
  // (PR 34, a) remboursement enregistré : la dette ne réapparaît pas
  test('remboursement enregistré (−40 attendus, −40 remis) : « réglé », plus de bouton', (() => { const v = p.encVerdictLivreur('Ranou', [X({ point: { aRembourser: 40 }, remiseInfo: { attendu: -40, remis: -40 } })]); return v.verdict.type === 'regle' && v.aValider.length === 0; })());
  // (PR 34, f) deux tournées : montant et bouton PAR tournée, un manque ne masque pas ce qui reste dû
  const v2 = p.encVerdictLivreur('Ranou', [X({ caisseKey: 't_T1', t: { id: 'T1' }, aRemettre: 100, remiseInfo: { attendu: 100, remis: 90 } }), X({ caisseKey: 't_T2', t: { id: 'T2' }, aRemettre: 100 })]);
  const h2 = p.encSimpleHtmlDe({ ok: true, benefice: 1, livraisons: 1 }, [v2], '2026-12-03');
  test('deux tournées : « il manque 10 € » ET « il me doit 100 € », bouton seulement sur la tournée non validée (T2)',
    /il manque 10/.test(h2) && /il me doit 100/.test(h2) && /Tournée T1/.test(h2) && /Tournée T2/.test(h2) && /validerRemiseCaisse\('t_T2'\)/.test(h2) && !/validerRemiseCaisse\('t_T1'/.test(h2), h2);
  const h3 = p.encSimpleHtmlDe({ ok: true }, [p.encVerdictLivreur('Ranou', [X({ point: { aRembourser: 20 } })])], '2026-12-03');
  test('« C\'est réglé (je l\'ai remboursé) » enregistre un remboursement (mode « remboursement »)', /validerRemiseCaisse\('t_T1', 'remboursement'\)/.test(h3), h3);
  test('remise validée exacte → « réglé », plus de bouton', (() => { const v = p.encVerdictLivreur('Ranou', [X({ aRemettre: 100, remiseInfo: { attendu: 100, remis: 100 } })]); return v.verdict.type === 'regle' && v.aValider.length === 0; })());
  const bl = p.encVerdictLivreur('Ranou', [X({ especes: 300, cb: 200, virement: 50, depEspLv: 40, aRemettre: 260, depEspDetail: [{ id: 'auto-1', cat: 'Achat fournisseur', montant: 40 }] })]);
  const hE = p.encSimpleHtmlDe({ ok: true, benefice: 812.5, charges_ht: 95, livraisons: 7, gls_en_route: { nombre: 2, vente_ttc: 900 } }, [bl], '2026-12-03');
  test('page simple : bénéfice net en grand, charges déduites, livraisons, bloc « Ranou : il me doit 260 € », lignes Espèces / CB / Virement / Achats, bouton « J\'ai reçu l\'argent »',
    /Bénéfice net/.test(hE) && /812,50/.test(hE) && /charges déduites : 95/.test(hE) && /7 livraisons/.test(hE) && /Ranou : <span[^>]*>il me doit 260/.test(hE)
    && /Espèces/.test(hE) && /CB/.test(hE) && /Virement à vérifier/.test(hE) && /Achats fournisseurs/.test(hE) && /validerRemiseCaisse\('t_T1'\)/.test(hE) && /En route GLS : 2 commande/.test(hE), hE);
  // (PR 34, 4e avis, d / e) bouton seulement pour une tournée ÉLIGIBLE ; colis en route comptés
  const vFut = p.encVerdictLivreur('Ranou', [X({ caisseKey: 't_TF', t: { id: 'TF', date: '2999-01-01' }, aRemettre: 100 }), X({ caisseKey: 't_T0', t: { id: 'T0', date: '2026-01-01' }, aRemettre: 0 })]);
  test('pas de bouton pour une tournée À VENIR ni pour une tournée où rien n\'est dû', vFut.aValider.length === 0
    && !/validerRemiseCaisse/.test(p.encSimpleHtmlDe({ ok: true }, [vFut], '2026-12-03')), vFut);
  test('« En route GLS » : commandes ET colis', /2 commande\(s\), 3 colis/.test(p.encSimpleHtmlDe({ ok: true, gls_en_route: { nombre: 2, colis: 3, vente_ttc: 10 } }, [], '2026-12-03')));
  // (PR 34, 6e avis, 3) régularisation GLS = action explicite (bouton) ; la lecture n'écrit rien
  const hR = p.dropBeneficeHtmlDe({ ok: true, benefice: 1, commandes_comptees: 0, commandes: [], gls: [{ cmd_id: '#G1', gls: 'livre', benefice: null, etat: 'incomplet' }] });
  test('détail : bouton « Régulariser les livraisons GLS incomplètes » seulement s\'il en reste', /dropGlsRegulariser\(\)/.test(hR)
    && !/dropGlsRegulariser/.test(p.dropBeneficeHtmlDe({ ok: true, benefice: 1, commandes_comptees: 0, commandes: [], gls: [{ cmd_id: '#G1', gls: 'livre', benefice: 5, etat: 'complet' }] })));

  console.log('\n9. LIBELLÉS DE VENTE → FICHE (écran administrateur, 045)');
  ({ bac } = nouveauBac({ role: 'admin', reponse: (url) => ({ status: 200, json: { ok: true, id: 1 } }) }));
  bac.produits = [{ id: 'p-m', nom: 'Matelas fictif' }];
  test('045 absente : section non affichée', bac.dropAliasHtml({ aRelier: null, alias: [] }) === '');
  const hAl = bac.dropAliasHtml({ aRelier: [{ libelle: 'Matelas fictif TikTok', commandes: 2 }], alias: [{ id: 4, libelle: 'Matelas fictif LBC', produit_id: 'p-m', source: 'lbc' }] });
  test('libellé à relier avec choix de la fiche et « Relier » ; libellés déjà reliés avec « Retirer »', /Matelas fictif TikTok/.test(hAl) && /dropAliasRelier\(0\)/.test(hAl)
    && /Matelas fictif LBC → Matelas fictif/.test(hAl) && /dropAliasRetirer\(4\)/.test(hAl), hAl);
  bac.dropAdm.aRelier = [{ libelle: 'Matelas fictif TikTok', commandes: 2 }];
  bac.dropPageInit = async () => {};
  bac.document.getElementById('drop-al-0').value = 'p-m';
  await bac.dropAliasRelier(0);
  const envA = bac._envois.find((x) => rpcVers(x) === 'liv_alias_enregistrer');
  test('« Relier » : une seule demande à la base (liv_alias_enregistrer : libellé, fiche)', envA && envA.body.p_libelle === 'Matelas fictif TikTok' && envA.body.p_produit_id === 'p-m', bac._envois);

  console.log('\n10. PR 34 : réglages GLS dans l\'écran, identifiant de commande intact');
  test('réglages GLS (taux de charges GLS, coût par colis) affichés, enregistrés et relus par l\'écran d\'administration',
    /\['benefice_taux_charges_gls_pct', 'Taux de charges/.test(html) && /\['gls_cout_colis_ht', 'Coût GLS HT par colis/.test(html)
    && /'benefice_taux_charges_gls_pct', 'gls_cout_colis_ht'\], tout = true;/.test(html) && /benefice_taux_charges_gls_pct,gls_cout_colis_ht\)\)/.test(html));
  const hG = p.dropBeneficeHtmlDe({ ok: true, benefice: 10, commandes_comptees: 1, commandes: [], gls: [{ cmd_id: '#G1', gls: 'retour', vente_ht: 1, cout_ht: 1, benefice: -5, etat: 'complet' }], province_non_calculee: [] });
  test('détail du bénéfice : ouvrirCmd reçoit l\'identifiant EXACT (« (GLS, retour) » affiché à part)', /ouvrirCmd\('#G1'\)/.test(hG) && /\(GLS, retour\)/.test(hG), hG);
  const hP2 = p.encSimpleHtmlDe({ ok: true, benefice: 63, benefice_partiel: true, reglage_manquant: true, livraisons: 2 }, [], '2026-12-03');
  test('taux de nos livreurs vide : la part GLS calculée s\'affiche (63 €) avec l\'avertissement « Bénéfice PARTIEL »', /63/.test(hP2) && /Bénéfice PARTIEL/.test(hP2), hP2);
  ({ bac } = nouveauBac({ role: 'admin', reponse: (url) => ({ status: 200, json: /liv_fournisseur_par_defaut/.test(url) ? { ok: true } : [] }) }));
  bac.dropPageInit = async () => {};
  await bac.dropParDefaut('p-m', 5);
  test('fournisseur par défaut : UNE seule demande à la base (une transaction), plus de double écriture', bac._envois.length === 1 && rpcVers(bac._envois[0]) === 'liv_fournisseur_par_defaut'
    && bac._envois[0].body.p_prix_id === 5, bac._envois.map((e) => e.url));

  console.log('\n11. Migration 046 (revue Codex sur e0ba846) : marqueurs de régularisation et cycle incertain AFFICHÉS dans le détail GLS');
  const G = (champs) => Object.assign({ cmd_id: '#G9', gls: 'livre', vente_ht: 100, cout_ht: 55, cout_inconnu: 0, benefice: 28, etat: 'complet' }, champs || {});
  const Bj = (gls, champs) => Object.assign({ ok: true, benefice: 28, commandes_comptees: 1, commandes: [], gls, province_non_calculee: [] }, champs || {});
  const MENTIONS = /régularisation|secours|reprise|incertain|PARTIEL/i;
  const hOrd = p.dropBeneficeHtmlDe(Bj([G()]));
  test('ligne GLS ordinaire : aucune mention de régularisation, secours, cycle incertain ni PARTIEL (rien en trop)', !MENTIONS.test(hOrd), hOrd);
  const hReg = p.dropBeneficeHtmlDe(Bj([G({ valeurs_regularisation: true })], { benefice_partiel: true, gls_valeurs_regularisation: 1 }));
  test('ligne aux valeurs de régularisation : « livraison de secours ou reprise » et « valeurs actuelles, pas celles du jour »',
    /Livraison de secours ou reprise/.test(hReg) && /valeurs de régularisation/.test(hReg) && /valeurs actuelles, pas celles du jour/.test(hReg) && !/Cycle incertain/.test(hReg), hReg);
  const hCyc = p.dropBeneficeHtmlDe(Bj([G({ cycle_incertain: true })], { benefice_partiel: true, gls_cycles_incertains: 1 }));
  test('ligne au cycle incertain : « Cycle incertain » expliqué, sans mention de régularisation',
    /Cycle incertain/.test(hCyc) && /livraison ou (un )?retour/.test(hCyc) && !/valeurs de régularisation/.test(hCyc), hCyc);
  const hDeux = p.dropBeneficeHtmlDe(Bj([G({ valeurs_regularisation: true, cycle_incertain: true }), G({ cmd_id: '#G10' })], { benefice_partiel: true, gls_valeurs_regularisation: 1, gls_cycles_incertains: 1 }));
  const lignes = hDeux.split('<tr').slice(2);
  test('combinaison : les deux mentions sur la ligne concernée, AUCUNE sur la ligne ordinaire voisine',
    lignes.length === 2 && /valeurs de régularisation/.test(lignes[0]) && /Cycle incertain/.test(lignes[0]) && !MENTIONS.test(lignes[1]), lignes);
  const hEch = p.dropBeneficeHtmlDe(Bj([G({ cmd_id: '#<b>X', cycle_incertain: true })], { benefice_partiel: true, gls_cycles_incertains: 1 }));
  test('mentions et identifiant échappés (aucune balise injectée)', !/<b>X/.test(hEch) && /&lt;b&gt;X/.test(hEch), hEch);
  test('détail : un bénéfice PARTIEL dû au suivi GLS est annoncé dans le détail, avec sa raison',
    /PARTIEL/.test(hCyc) && /cycle\(s\) GLS incertain/.test(hCyc) && /PARTIEL/.test(hReg) && /valeurs de régularisation/.test(hReg) && !/PARTIEL/.test(hOrd));
  const hEnt = p.encSimpleHtmlDe({ ok: true, benefice: 28, benefice_partiel: true, livraisons: 1, gls_cycles_incertains: 1, gls_alertes_ouvertes: 0 }, [], '2026-12-03');
  test('en-tête simplifié : PARTIEL avec la VRAIE raison (cycle GLS incertain), plus « réglage manquant ou coût inconnu » à tort',
    /Bénéfice PARTIEL/.test(hEnt) && /cycle\(s\) GLS incertain/.test(hEnt) && !/réglage manquant ou coût inconnu/.test(hEnt), hEnt);
  // (avis Codex sur 000d05d) coût figé vide RELU dès la livraison : mention PROPRE, jamais « secours ou reprise » ni « pas celles du
  // jour de la livraison » (les valeurs ont justement été lues ce jour-là) ; un jour avec les deux types dit chacun correctement
  const hRel = p.dropBeneficeHtmlDe(Bj([G({ cout_relu: true })], { benefice_partiel: true, gls_couts_relus: 1 }));
  test('ligne au coût relu : « coût relu au prix actuel », coût figé vide à la livraison ; PAS « secours ou reprise » ni « pas celles du jour »',
    /[Cc]oût relu au prix actuel/.test(hRel) && /coût figé de la pièce était vide à la livraison/.test(hRel)
    && !/secours ou reprise/i.test(hRel) && !/pas celles du jour/.test(hRel) && !/valeurs de régularisation/.test(hRel), hRel);
  test('coût relu : PARTIEL annoncé avec SA raison (coût relu), pas « valeurs de régularisation »',
    /PARTIEL/.test(hRel) && /1 livraison\(s\) GLS au coût relu au prix actuel/.test(hRel), hRel);
  const hMix = p.dropBeneficeHtmlDe(Bj([G({ valeurs_regularisation: true }), G({ cmd_id: '#G11', cout_relu: true }), G({ cmd_id: '#G12' })],
    { benefice_partiel: true, gls_valeurs_regularisation: 1, gls_couts_relus: 1 }));
  const lm = hMix.split('<tr').slice(2);
  test('jour avec les deux types : secours/reprise sur SA ligne, coût relu sur la SIENNE, rien sur la ligne ordinaire ; les deux raisons dans PARTIEL',
    lm.length === 3 && /secours ou reprise/.test(lm[0]) && !/[Cc]oût relu/.test(lm[0]) && /[Cc]oût relu au prix actuel/.test(lm[1]) && !/secours ou reprise/i.test(lm[1])
    && !MENTIONS.test(lm[2]) && !/[Cc]oût relu/.test(lm[2]) && /1 livraison\(s\) GLS aux valeurs de régularisation/.test(hMix) && /1 livraison\(s\) GLS au coût relu/.test(hMix), lm);
  const hEnt2 = p.encSimpleHtmlDe({ ok: true, benefice: 28, benefice_partiel: true, livraisons: 1, gls_alertes_ouvertes: 2, gls_pannes_sans_alerte: 1, gls_valeurs_regularisation: 1 }, [], '2026-12-03');
  test('en-tête simplifié : alertes ouvertes, pannes sans alerte et valeurs de régularisation nommées',
    /2 alerte\(s\) du suivi GLS/.test(hEnt2) && /1 panne\(s\) du suivi GLS sans alerte/.test(hEnt2) && /1 livraison\(s\) GLS aux valeurs de régularisation/.test(hEnt2), hEnt2);

  console.log('\n' + ok + ' OK, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ÉCHEC DU BANC :', e && e.stack || e); process.exit(1); });
