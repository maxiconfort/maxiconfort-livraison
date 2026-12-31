// SAV « Pièces / dépannage » (v7.5.237) : les pièces entrent dans le chargement du livreur, sans aucune ligne de commande (aucun stock déduit).
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' ' + JSON.stringify(d) : '')); } };
const i = html.indexOf('function calculerProgressionChargement(t) {'), j = html.indexOf('\n}\n', i) + 3;
const src = html.slice(i, j);
function prog(cmds, chargements) {
  const f = new Function('commandes', 'chargements', 'findCmdForStop', 'dropActif', src + '\nreturn calculerProgressionChargement;');
  return f(cmds, chargements || {}, (s) => cmds.find((c) => c.id === s.cmdId), false)({ stops: cmds.map((c) => ({ cmdId: c.id })) });
}
let p = prog([{ id: '#SAV1000001', origine: 'SAV - Pièces / dépannage', produit: 'PIÈCES SAV — Lattes sommier 90x190 ×2', lignes: [], client: 'Client fictif' }]);
test('SAV Pièces sans lignes : compté « à charger » (1 produit, 0 chargé)', p.total === 1 && p.charges === 0 && p.manquants.length === 1 && /Lattes/.test(p.manquants[0].produit), p);
p = prog([{ id: '#SAV1000001', origine: 'SAV - Pièces / dépannage', produit: 'PIÈCES SAV — Lattes', lignes: [], client: 'X' }], { '#SAV1000001': { 0: { charge: true } } });
test('… une fois coché : chargé', p.total === 1 && p.charges === 1, p);
p = prog([{ id: '#SAV1000002', origine: 'SAV - Reprise', produit: 'Reprise — LATTES SOMMIER', lignes: [], client: 'X' }]);
test('SAV Reprise sans lignes (rien à charger : on reprend) : comportement d\'avant, NON compté', p.total === 0, p);
p = prog([{ id: '#2001', produit: 'Matelas', qte: 1, client: 'X' }]);
test('commande sans champ lignes : ligne de repli comme avant', p.total === 1, p);
p = prog([{ id: '#2002', lignes: [{ produit: 'Matelas', qte: 1 }, { produit: 'Sommier', qte: 1 }], client: 'X' }]);
test('commande à lignes : inchangée (2 lignes)', p.total === 2, p);
test('écran : 5e type, champ des pièces, lignes de commande vides (aucune déduction de stock)', /data-type="pieces"/.test(html) && /id="sav-pieces-liste"/.test(html) && /type === 'pieces' \? 'Pièces \/ dépannage'/.test(html) && !/type === 'pieces'[^\n]*lignes\.push/.test(html));
test('libellé « PIÈCES SAV — … » et origine « SAV - Pièces / dépannage »', /'PIÈCES SAV — ' \+ produitLabel/.test(html) && /origineLabel = 'SAV - ' \+ typeLabel/.test(html));
test('alerte rouge « NOUVEAU À CHARGER » quand le chargement du matin est déjà validé', /NOUVEAU À CHARGER/.test(html) && /sasEstDeverrouille\(t\.id\) && prog\.manquants\.length/.test(html));
test('la liste se rouvre sans blocage (bouton « Fermer »), seulement pour un livreur hors aperçu', /sasAfficher\(t, true\)/.test(html) && /id="sas-btn-fermer"/.test(html) && /LV_APERCU_ACTIF && typeof sasEstDeverrouille/.test(html));
test('masquage de l\'adresse du client suivant : aucun code d\'affichage d\'adresse touché par ce changement', !/NOUVEAU À CHARGER[^\n]*adresse/.test(html));
// ── Parcours exécutés pour de bon (fonctions extraites du fichier de l'appli, DOM simulé) ──
function extraire(nom) { const a = html.indexOf('function ' + nom + '('); const s = html.lastIndexOf('async function ' + nom + '(', a + 20) === a - 6 ? a - 6 : a; const b = html.indexOf('\n}\n', a) + 3; return html.slice(s, b); }
function el(extra) { return Object.assign({ style: {}, innerHTML: '', value: '' }, extra || {}); }
// 1) le produit à reprendre n'entre jamais dans une livraison de pièces / un oubli
const savControler = new Function("var SAV_QTE_MAX = 50;\n" + extraire('savQte') + extraire('savControler') + '\nreturn savControler;')();
const etatMasque = { livrer: [{ id: 'p1', qte: 1 }], reprendre: [{ libre: true, libelle: ' Matelas HS ', qte: 1 }] };
test('changement de type : article à reprendre saisi puis « Pièces » → ignoré', savControler('pieces', etatMasque, []).reprendre.length === 0 && savControler('oubli', etatMasque, [{ id: 'p1', nom: 'X' }]).reprendre.length === 0);
test('… mais conservé pour échange / reprise / remboursement', ['echange', 'reprise', 'remboursement'].every((x) => savControler(x, etatMasque, [{ id: 'p1', nom: 'X' }]).reprendre[0].libelle === 'Matelas HS'));
// 2) savSelectType('pieces') : champ pièces visible, produit à reprendre et produit livré masqués
{ const els = { 'sav-livre-wrap': el(), 'sav-repris-wrap': el(), 'sav-frais-wrap': el(), 'sav-rembourse-wrap': el(), 'sav-pieces-wrap': el(), 'sav-echange-wrap': el() };
  const doc = { getElementById: (id) => els[id] || null, querySelectorAll: () => [] };
  const f = new Function('document', '_savTypeSelected', extraire('savSelectType') + '\nreturn savSelectType;');
  const sel = f(doc, null); sel('echange'); const apresEchange = els['sav-pieces-wrap'].style.display; sel('pieces');
  test('type « Pièces » : champ des pièces affiché, produit à reprendre et produit livré masqués', apresEchange === 'none' && els['sav-pieces-wrap'].style.display === 'block' && els['sav-repris-wrap'].style.display === 'none' && els['sav-livre-wrap'].style.display === 'none', Object.fromEntries(Object.entries(els).map(([k, v]) => [k, v.style.display])));
  sel('reprise'); test('retour à « Reprise » : champ des pièces recaché', els['sav-pieces-wrap'].style.display === 'none' && els['sav-repris-wrap'].style.display === 'block'); }
// 3) bandeau rouge, réouverture sans blocage, fermeture
{ const banner = el(); const cmd = { id: '#SAV1000001', origine: 'SAV - Pièces / dépannage', produit: 'PIÈCES SAV — Lattes sommier ×2', lignes: [], client: 'X' };
  const T = { id: 'T1', statut: 'en-cours', stops: [{ cmdId: cmd.id }] };
  const base = { document: { getElementById: (id) => id === 'lv-chargement-banner' ? banner : null }, tournees: [T], currentLvTourneeId: 'T1', arrEsc: (s) => String(s), mxe: null };
  const prog = new Function('commandes', 'chargements', 'findCmdForStop', 'dropActif', extraire('calculerProgressionChargement') + '\nreturn calculerProgressionChargement;')([cmd], {}, (s) => cmd, false);
  const maj = (deverrouille) => new Function('document', 'tournees', 'currentLvTourneeId', 'calculerProgressionChargement', 'sasEstDeverrouille', 'arrEsc', extraire('mettreAJourCompteurGlobalChargement') + '\nreturn mettreAJourCompteurGlobalChargement;')(base.document, [T], 'T1', prog, () => deverrouille, base.arrEsc);
  maj(true)(); test('chargement déjà validé + pièce non cochée : bandeau ROUGE nommant la pièce', /NOUVEAU À CHARGER/.test(banner.innerHTML) && /Lattes sommier/.test(banner.innerHTML) && /A32D2D/.test(banner.style.border), banner.innerHTML);
  maj(false)(); test('chargement pas encore validé : bandeau orange habituel (pas d\'alerte rouge)', !/NOUVEAU À CHARGER/.test(banner.innerHTML) && /restant/.test(banner.innerHTML), banner.innerHTML);
  // réouverture
  let ouvert = null; const alerts = [];
  const detail = new Function('tournees', 'currentLvTourneeId', 'calculerProgressionChargement', 'role', 'LV_APERCU_ACTIF', 'sasEstDeverrouille', 'sasAfficher', 'toast', 'alert', extraire('afficherDetailChargement') + '\nreturn afficherDetailChargement;');
  detail([T], 'T1', prog, 'livreur', false, () => true, (t, r) => { ouvert = r; }, () => {}, (m) => alerts.push(m))();
  test('livreur, chargement validé : le toucher ROUVRE la liste (mode réouvert)', ouvert === true && alerts.length === 0, { ouvert, alerts });
  ouvert = null; detail([T], 'T1', prog, 'livreur', true, () => true, (t, r) => { ouvert = r; }, () => {}, (m) => alerts.push(m))();
  test('aperçu d\'une autre journée : jamais la liste plein écran (simple alerte)', ouvert === null && alerts.length === 1, { ouvert, alerts });
  // fermeture sans blocage : bouton « Fermer » visible seulement en réouverture ; sasCacher le ferme
  const sas = el(), fer = el(); const els = { 'lv-sas-chargement': sas, 'sas-btn-fermer': fer };
  const doc = { getElementById: (id) => els[id] || null, body: { style: {} } };
  const afficher = new Function('document', 'sasGenererListe', extraire('sasAfficher') + '\nreturn sasAfficher;')(doc, () => {});
  afficher(T, true); const reouvert = fer.style.display + '|' + sas.style.display; afficher(T, false); const normal = fer.style.display;
  test('réouverture : bouton « Fermer » affiché ; ouverture du matin : bouton caché (le sas reste obligatoire)', reouvert === 'block|block' && normal === 'none', { reouvert, normal });
  const cacher = new Function('document', extraire('sasCacher') + '\nreturn sasCacher;')(doc); cacher();
  test('« Fermer » : la liste se ferme (pas de blocage en pleine tournée)', sas.style.display === 'none' && doc.body.style.overflow === ''); }
// ── PARCOURS COMPLET : création du SAV (vrai savCreer) → liste du livreur (vrai sasGenererListe) → cochage (vrai toggleChargement) → bandeau ──
(async () => {
  const noop = function () { return undefined; };
  // portée simulée : ce qui n'est pas fourni et n'est pas un objet natif de JS devient une fonction vide (le code de l'appli est exécuté tel quel)
  function executer(sources, vars, retour) {
    const portee = new Proxy(vars, {
      has: (cible, cle) => typeof cle === 'string' && (cle in cible || !(cle in globalThis)),
      get: (cible, cle) => (cle === Symbol.unscopables ? undefined : (cle in cible ? cible[cle] : noop)),
      set: (cible, cle, v) => { cible[cle] = v; return true; },
    });
    return new Function('portee', 'with (portee) {\n' + sources.join('\n') + '\nreturn ' + retour + ';\n}')(portee);
  }
  const valeurs = { 'sav-motif': 'Livrer des lattes pour un sommier kit 90/190', 'sav-date': '2026-12-20', 'sav-frais': '0',
    'sav-pieces-liste': 'Lattes sommier kit 90x190 ×2\nVis de fixation ×8', 'sav-montant-rembourse': '0', 'sav-mode-rembourse': 'Espèces' };
  const origine = { id: '#2264', client: 'Client fictif', tel: '0600000000', adresse: '1 rue Fictive 75000 Paris', livreur: 'RANOU', produit: 'Sommier kit' };
  const commandes = [origine], enregistrees = [], toasts = [];
  const vars = {
    _savCreation: false, SAV_QTE_MAX: 50, savEtat: { livrer: [], reprendre: [{ libre: true, libelle: 'Matelas défectueux oublié dans la liste masquée', qte: 1 }] },
    _savOrigineCmdId: '#2264', _savTypeSelected: 'pieces', commandes, produits: [], tournees: [], toasts, enregistrees,
    document: { getElementById: (id) => (id in valeurs ? { value: valeurs[id] } : null) },
    localStorage: { setItem: noop, getItem: () => null },
    toast: (m) => toasts.push(m), venLignesRefusees: () => [], closeModal: noop, renderCmds: noop, renderDash: noop, setTimeout: noop,
    sbSaveCommande: async (c) => { enregistrees.push(c); return { definitif: false }; }, savRangerTournee: () => null,
    Date, JSON, parseFloat, String, Number, Array, Object, Math,
  };
  const savCreer = executer(['savQte', 'savControler', 'savArticleTexte', 'savBlocTexte', 'savCreer', 'savCreerUne'].map(extraire), vars, 'savCreer');
  await savCreer();
  const sav = enregistrees[0];
  test('création (vrai savCreer) : SAV « Pièces » enregistré, SANS ligne de commande (aucun stock déduit)', !!sav && /^#SAV\d+$/.test(sav.id) && Array.isArray(sav.lignes) && sav.lignes.length === 0 && /^SAV - Pièces/.test(sav.origine) && /^PIÈCES SAV — Lattes sommier kit 90x190 ×2 ; Vis/.test(sav.produit), sav);
  test('… le produit à reprendre resté dans le champ masqué n\'entre PAS dans les instructions ; les pièces y sont', sav && !/REPRENDRE/.test(sav.instr) && /PIÈCES À CHARGER ET LIVRER : Lattes/.test(sav.instr), sav && sav.instr);
  // liste du livreur + cochage
  const liste = { innerHTML: '' }, cases = [];
  const chargements = {}, stockCamion = [];
  const t = { id: 'T1', statut: 'en-cours', stops: [{ cmdId: sav.id, client: sav.client }] };
  const v2 = { commandes: [sav], chargements, dropActif: false, findCmdForStop: () => sav, arrEsc: (s) => String(s), tournees: [t], currentLvTourneeId: 'T1',
    document: { getElementById: (id) => (id === 'sas-liste-produits' ? liste : null), querySelectorAll: () => [] }, role: 'livreur', livNom: 'RANOU', stockCamion,
    mxEcrire: noop, ajouterStockCamion: async () => 'camion-1', stkAjusterProduit: noop, sbSaveCommande: noop, sasMettreAJourCompteur: noop, Object, Date };
  const gen = executer([extraire('sasGenererListe')], v2, 'sasGenererListe');
  gen(t);
  test('liste du livreur (vrai sasGenererListe) : la ligne des pièces est affichée avec sa case à cocher', /Lattes sommier kit 90x190/.test(liste.innerHTML) && /sas-check-input/.test(liste.innerHTML) && /0\/1/.test(liste.innerHTML), liste.innerHTML.slice(0, 200));
  const toggle = executer([extraire('toggleChargement')], v2, 'toggleChargement');
  await toggle(sav.id, 0, true);
  const prog = executer([extraire('calculerProgressionChargement')], v2, 'calculerProgressionChargement')(t);
  test('cochage (vrai toggleChargement) : la pièce est chargée, plus rien à charger', chargements[sav.id] && chargements[sav.id][0] && chargements[sav.id][0].charge === true && prog.total === 1 && prog.charges === 1 && prog.manquants.length === 0, prog);
  gen(t);
  test('liste après cochage : 1/1', /1\/1/.test(liste.innerHTML), liste.innerHTML.slice(0, 160));
  // fermeture de la liste rouverte : le bandeau est recalculé (vert, plus d'alerte)
  const banner = { style: {}, innerHTML: '' }; let cache = 0;
  const v3 = Object.assign({}, v2, { document: { getElementById: (id) => (id === 'lv-chargement-banner' ? banner : null) }, sasEstDeverrouille: () => true, sasCacher: () => { cache++; },
    calculerProgressionChargement: (tt) => prog });
  const fermer = executer([extraire('sasFermerReouvert'), extraire('mettreAJourCompteurGlobalChargement')], v3, 'sasFermerReouvert');
  fermer();
  test('« Fermer » : la liste se ferme ET le bandeau est recalculé (plus d\'alerte rouge)', cache === 1 && /Camion prêt/.test(banner.innerHTML) && !/NOUVEAU À CHARGER/.test(banner.innerHTML), banner.innerHTML);
  console.log('\n' + ok + ' OK, ' + ko + ' échec(s)'); process.exit(ko ? 1 : 0);
})();
