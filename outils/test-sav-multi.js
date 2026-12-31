// Banc SAV à plusieurs produits (v7.5.256) : code RÉEL de maxiconfort-v7.html exécuté, base simulée. Données FICTIVES (dépôt PUBLIC).
// Usage : node outils/test-sav-multi.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK   ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' : ' + JSON.stringify(d) : '')); } };
function fn(nom) { const m = new RegExp('^(async )?function ' + nom + '\\(', 'm').exec(html); if (!m) throw new Error('introuvable ' + nom); return html.slice(m.index, html.indexOf('\n}\n', m.index) + 3).split('\n').slice(0, /\}\s*$/.test(html.slice(m.index, html.indexOf('\n', m.index))) ? 1 : undefined).join('\n'); }
const debut = html.indexOf('// v7.5.256 — UNE FICHE SAV POUR PLUSIEURS PRODUITS'), fin = html.indexOf('function savOuvrir(');
const CATALOGUE = [{ id: 'mat', nom: 'Matelas fictif', stock: 3 }, { id: 'som', nom: 'Sommier fictif', stock: 0 }, { id: 'duo', nom: 'Ensemble fictif', composants: [{ id: 'mat', qte: 1 }, { id: 'som', qte: 1 }] }];
function bac(o) {
  o = o || {};
  const mem = Object.assign({}, o.mem), champs = Object.assign({ 'sav-motif': '', 'sav-date': '2026-12-31', 'sav-frais': '0', 'sav-montant-rembourse': '50', 'sav-mode-rembourse': 'Espèces', 'sav-pieces-liste': '' }, o.champs), els = {};
  const b = { console, JSON, Math, Date, Promise, String, Number, Array, Object, RegExp, parseInt, parseFloat, isNaN, setTimeout: () => 0, role: o.role || 'admin', produits: CATALOGUE, tournees: [],
    commandes: [{ id: '#O1', client: 'Client fictif', adresse: '1 rue Fictive', livreur: 'RANOU', produit: 'Ensemble fictif', qte: 2, lignes: [{ produitId: 'duo', produit: 'Ensemble fictif', qte: 2 }] }],
    localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { if (o.plein && k === 'mx_sav_reprises') throw new Error('plein'); mem[k] = String(v); } },
    document: { getElementById: (id) => els[id] || (id in champs ? { value: champs[id] } : null) }, confirm: () => o.confirme !== false, prompt: () => 'erreur de clic',
    mem, els, appels: [], toasts: [], enregistrees: [], ranges: [], rechargements: 0,
    toast(m, t) { b.toasts.push(t + '|' + m); }, dropMessageErreur: (c) => 'Refus ' + c.erreur, buildProduitOptions: () => '', cmdPourCache: (x) => x, venLignesRefusees: () => o.refusVente || [], closeModal() {}, renderCmds() {}, renderDash() {}, ouvrirCmd() {}, sbLoadProduits() { b.rechargements++; },
    sbSaveCommande: async (c) => { b.enregistrees.push(c); return o.save || { ok: true }; }, savRangerTournee: (c) => { b.ranges.push(c.id); return null; },
    dropRpc: async (nom, p) => { b.appels.push([nom, JSON.parse(JSON.stringify(p))]); const f = (o.rpc || {})[nom]; if (f === 'panne') throw new Error('panne'); return (typeof f === 'function' ? f(p) : f) || { httpOk: true, corps: { ok: true } }; } };
  vm.createContext(b);
  vm.runInContext("var _savOrigineCmdId = '#O1', _savTypeSelected = 'echange';\n" + html.slice(html.indexOf('function arrEsc('), html.indexOf('\n', html.indexOf('function arrEsc('))) + '\nfunction dropEchap(s) { return arrEsc(s); }\n' + html.slice(debut, fin) + '\n' + fn('savCreer') + '\n' + fn('savCreerUne'), b);
  return b;
}
const faire = (b, code) => vm.runInContext(code, b);
const J = (x) => JSON.stringify(x);
const saisir = (b, livrer, reprendre, type) => { b.L = livrer; b.R = reprendre; faire(b, "savEtat.livrer = L; savEtat.reprendre = R; _savTypeSelected = '" + (type || 'echange') + "';"); };
const coche = (id, n, reste) => ({ produit_id: id, libelle: CATALOGUE.find((p) => p.id === id).nom, reste: reste || 2, coche: true, qte: n });
const ABS = { statut: 404, httpOk: false, corps: null, absente: true };

(async () => {
  console.log('Articles de la commande d’origine');
  let b = bac(), r = faire(b, 'savArticlesLocaux(commandes[0], produits)');
  test('2 ensembles → 2 matelas et 2 sommiers', J(r) === J([{ produit_id: 'mat', libelle: 'Matelas fictif', reste: 2 }, { produit_id: 'som', libelle: 'Sommier fictif', reste: 2 }]), r);
  r = faire(b, "savArticlesLocaux({ produit: 'Vieux meuble', qte: 1 }, produits)"); test('commande sans lien : son libellé, sans lien', J(r) === J([{ produit_id: null, libelle: 'Vieux meuble', reste: 1 }]), r);
  test('commande vide : aucune proposition', faire(b, 'savArticlesLocaux({}, produits)').length === 0);

  console.log('Contrôle de la saisie');
  const ctl = (type, l, rep) => { b.E = { livrer: l, reprendre: rep }; return faire(b, "savControler('" + type + "', E, produits)"); };
  test('quantités nulles, négatives, décimales, vides, énormes : refusées', ['0', '-1', '1.5', '', '51'].every((q) => ctl('oubli', [{ id: 'som', qte: q }], []).erreur));
  test('à reprendre au-delà de la quantité livrée : refusé', !!ctl('reprise', [], [coche('som', 3)]).erreur);
  test('même produit sur deux lignes : additionné, plafond compris', ctl('oubli', [{ id: 'som', qte: 1 }, { id: 'som', qte: 2 }], []).livrer[0].qte === 3 && !!ctl('oubli', [{ id: 'som', qte: 30 }, { id: 'som', qte: 30 }], []).erreur);
  test('rien à livrer / rien à reprendre : refusé', !!ctl('echange', [{ id: '', qte: 1 }], [coche('som', 1)]).erreur && !!ctl('echange', [{ id: 'som', qte: 1 }], []).erreur);
  test('texte libre : accepté, sans lien ; vide : ignoré', J(ctl('reprise', [], [{ libre: true, libelle: '  Vieux\nmeuble ', qte: 1 }, { libre: true, libelle: ' ', qte: 1 }]).reprendre) === J([{ produit_id: null, libelle: 'Vieux meuble', qte: 1 }]));
  test('liste masquée par un autre type : jamais reprise', ctl('pieces', [{ id: 'som', qte: 1 }], [coche('som', 1)]).reprendre.length === 0 && ctl('oubli', [{ id: 'som', qte: 1 }], [coche('som', 1)]).reprendre.length === 0);

  console.log('Cas réel : 2 sommiers à échanger, une seule fiche');
  b = bac(); saisir(b, [{ id: 'som', qte: '2' }], [coche('som', '2'), Object.assign(coche('mat', 1), { coche: false })]); await faire(b, 'savCreer()');
  let s = b.enregistrees[0];
  test('une commande SAV, un arrêt, une ligne ×2 à 0 € reliée au catalogue', b.enregistrees.length === 1 && b.ranges.length === 1 && s.lignes.length === 1 && s.lignes[0].produitId === 'som' && s.lignes[0].qte === 2 && s.qte === 2 && s.prix === 0 && s.produit === 'Sommier fictif', s);
  test('stock à 0 : pas bloqué', b.toasts.every((t) => t.indexOf('err|') !== 0), b.toasts);
  test('instructions : les deux listes', s.instr.includes('À LIVRER (2) :\n• 2 × Sommier fictif') && s.instr.includes('À REPRENDRE (2) :\n• 2 × Sommier fictif') && !s.instr.includes('Matelas'), s.instr);
  test('liste envoyée à la base APRÈS la commande, rien gardé', b.appels.length === 2 && b.appels[0][0] === 'liv_sav_reprenables' && J(b.appels[1]) === J(['liv_sav_reprises_enregistrer', { p_sav: s.id, p_origine: '#O1', p_lignes: [{ produit_id: 'som', libelle: 'Sommier fictif', qte: 2 }] }]) && b.mem.mx_sav_reprises === '{}', b.appels);
  b = bac(); saisir(b, [{ id: 'som', qte: 1 }, { id: 'mat', qte: 2 }], [coche('som', 1), coche('mat', 2)]); await faire(b, 'savCreer()'); s = b.enregistrees[0];
  test('deux produits différents : deux lignes, libellé habituel', s.lignes.length === 2 && s.qte === 3 && s.produit === 'Sommier fictif (+1 autre)', s);
  b = bac(); saisir(b, [{ id: 'som', qte: 1 }], [coche('som', 1)]); await Promise.all([faire(b, 'savCreer()'), faire(b, 'savCreer()')]);
  test('double appui : une seule fiche', b.enregistrees.length === 1);
  await faire(b, 'savCreer()'); test('SAV suivant : autre identifiant', b.enregistrees.length === 2 && b.enregistrees[0].id !== b.enregistrees[1].id);

  console.log('Argent : inchangé');
  b = bac({ champs: { 'sav-frais': '30' } }); saisir(b, [{ id: 'som', qte: 2 }], [coche('som', 2)]); await faire(b, 'savCreer()'); s = b.enregistrees[0];
  test('frais à encaisser', s.prix === 30 && s.stpaie === 'Non payé' && s.montantEnc === 0 && s.instr.includes('Frais à encaisser : 30 €'), s);
  b = bac(); saisir(b, [], [coche('som', 2), coche('mat', 1)], 'remboursement'); await faire(b, 'savCreer()'); s = b.enregistrees[0];
  test('remboursement : montant négatif, sans ligne ni arrêt automatique', s.montantEnc === -50 && s.lignes.length === 0 && b.ranges.length === 0 && s.produit === 'REMBOURSEMENT — 2 × Sommier fictif + Matelas fictif', s);
  b = bac(); saisir(b, [], [coche('som', 2)], 'reprise'); await faire(b, 'savCreer()'); test('reprise simple : aucune ligne (rien déduit du stock)', b.enregistrees[0].lignes.length === 0 && b.enregistrees[0].produit === 'Reprise — 2 × Sommier fictif');

  console.log('Base en panne, 061 absente, refus');
  const creer = async (o) => { const x = bac(o); saisir(x, [{ id: 'som', qte: 1 }], [coche('som', 1)]); await faire(x, 'savCreer()'); return x; };
  b = await creer({ rpc: { liv_sav_reprises_enregistrer: ABS } }); test('061 absente : SAV créé, dit clairement, liste gardée', b.enregistrees.length === 1 && /migration 061/.test(b.toasts.join()) && Object.keys(JSON.parse(b.mem.mx_sav_reprises)).length === 1, b.toasts);
  b.appels.length = 0; faire(b, 'savReprisesRelancer()'); test('… pas de rappel en boucle', b.appels.length === 0);
  faire(b, '_savAbsente -= 300001'); b.dropRpc = async () => ({ httpOk: true, corps: { ok: true } }); faire(b, 'savReprisesRelancer()'); await new Promise((f) => setImmediate(f)); test('061 appliquée ensuite : liste envoyée sans recharger l’appli', b.mem.mx_sav_reprises === '{}', b.mem);
  for (const [nom, rep] of [['réseau coupé', { reseau: true }], ['erreur levée', 'panne'], ['SAV pas encore en base', { httpOk: true, corps: { ok: false, erreur: 'sav_introuvable' } }]]) {
    b = await creer({ rpc: { liv_sav_reprises_enregistrer: rep } }); const garde = Object.keys(JSON.parse(b.mem.mx_sav_reprises)).length;
    b.dropRpc = async () => ({ httpOk: true, corps: { ok: true } }); faire(b, 'savReprisesRelancer()'); await new Promise((f) => setImmediate(f)); test(nom + ' : liste gardée puis renvoyée', garde === 1 && b.mem.mx_sav_reprises === '{}', b.mem); }
  b = await creer({ save: { ok: false, definitif: false } }); test('commande en file d’attente : liste gardée, pas envoyée avant elle', b.appels.filter((x) => x[0] !== 'liv_sav_reprenables').length === 0 && Object.keys(JSON.parse(b.mem.mx_sav_reprises)).length === 1);
  b = await creer({ save: { ok: false, definitif: true } }); test('commande refusée par la base : aucune liste, aucun arrêt', b.appels.filter((x) => x[0] !== 'liv_sav_reprenables').length === 0 && b.mem.mx_sav_reprises === '{}' && b.ranges.length === 0);
  b = await creer({ rpc: { liv_sav_reprises_enregistrer: { httpOk: true, corps: { ok: false, erreur: 'quantite_superieure_livree' } } } }); test('quantité déjà prévue dans un autre SAV : dit clairement', /^err\|/.test(b.toasts[b.toasts.length - 1]) && /autre SAV/.test(b.toasts.join()), b.toasts);
  const idR = b.enregistrees[0].id; test('… liste gardée avec le motif du refus', JSON.parse(b.mem.mx_sav_reprises)[idR].refus === 'quantite_superieure_livree');
  b.appels.length = 0; faire(b, 'savReprisesRelancer()'); test('… pas renvoyée telle quelle', b.appels.length === 0);
  b.X = { httpOk: true, corps: { ok: true, reprises: [] } }; b.A = JSON.parse(b.mem.mx_sav_reprises)[idR]; r = faire(b, 'savRetourHtml(X, commandes[0], A)'); test('… corrigeable sur la fiche du SAV', /Liste refusée/.test(r) && /id="savl-0"/.test(r) && /savListeCorriger/.test(r), r);
  b.els['savl-0'] = { value: '' }; await faire(b, "savListeCorriger('" + idR + "')"); test('… quantité vide : refusée', /Quantité invalide/.test(b.toasts.join()) && b.appels.length === 0);
  b.els['savl-0'] = { value: '3' }; b.dropRpc = async (n, p) => { b.appels.push([n, J(p)]); return { httpOk: true, corps: { ok: true } }; }; await faire(b, "savListeCorriger('" + idR + "')"); test('… liste corrigée envoyée, plus rien en attente', b.appels[0][0] === 'liv_sav_reprises_enregistrer' && /"qte":3/.test(b.appels[0][1]) && b.mem.mx_sav_reprises === '{}', b.appels);
  b = await creer({ rpc: { liv_sav_reprenables: { httpOk: true, corps: { ok: true, articles: [{ produit_id: 'som', libelle: 'Sommier fictif', livre: 2, reste: 0 }] } } } }); test('plafond de la base vérifié AVANT : fiche non créée', b.enregistrees.length === 0 && b.ranges.length === 0 && /autre SAV/.test(b.toasts.join()), b.toasts);
  b = await creer({ rpc: { liv_sav_reprenables: 'panne' } }); test('plafond illisible : fiche créée quand même', b.enregistrees.length === 1);
  b = await creer({ plein: true }); test('mémoire de l’appareil pleine : SAV non créé, dit clairement, rien d’envoyé', /mémoire de l'appareil pleine/.test(b.toasts.join()) && b.enregistrees.length === 0 && b.commandes.length === 1 && b.ranges.length === 0, b.toasts);
  { const ids = new Set(); for (let i = 0; i < 6; i++) ids.add((await creer()).enregistrees[0].id); test('identifiants : 12 chiffres, distincts d’un appareil à l’autre', ids.size > 1 && [...ids].every((x) => /^#SAV\d{12}$/.test(x)), [...ids]); }
  b = bac({ mem: { mx_sav_reprises: J({ '#SAV9': { origine: '#O1', lignes: [], t: 1 } }) } }); faire(b, 'savReprisesRelancer(); savReprisesRelancer();'); test('SAV introuvable depuis 30 jours : liste gardée, signalée une seule fois', /#SAV9/.test(b.mem.mx_sav_reprises) && b.appels.length === 0 && b.toasts.length === 1, b.toasts);
  b = bac({ role: 'livreur', mem: { mx_sav_reprises: J({ '#SAV9': { t: Date.now() } }) } }); faire(b, 'savReprisesRelancer()'); test('livreur : aucun envoi', b.appels.length === 0);

  console.log('Liste de la base dans la fenêtre');
  b = bac({ rpc: { liv_sav_reprenables: { httpOk: true, corps: { ok: true, articles: [{ produit_id: 'som', libelle: 'Sommier fictif', livre: 2, reste: 1 }, { produit_id: 'mat', libelle: 'Matelas fictif', livre: 2, reste: 0 }] } } } });
  saisir(b, [], [coche('som', 1), coche('mat', 1), { libre: true, libelle: 'Divers', qte: 1 }], 'reprise'); await faire(b, "savReprenablesLire('#O1', savEtat.seq)");
  r = faire(b, 'savEtat.reprendre'); test('choix gardés, plafonds de la base, article épuisé décoché, saisie libre gardée', r.length === 3 && r[0].coche && r[0].reste === 1 && !r[1].coche && r[2].libelle === 'Divers', r);
  saisir(b, [], [coche('som', 1)], 'reprise'); await faire(b, "savReprenablesLire('#O1', savEtat.seq - 1)"); test('réponse d’une fenêtre précédente : ignorée', faire(b, 'savEtat.reprendre').length === 1);

  console.log('Affichage des instructions');
  b = bac(); r = faire(b, "savInstrHtml('🔧 SAV ÉCHANGE (cmd origine #O1)\\nÀ LIVRER (2) :\\n• 2 × A<b>\\nÀ REPRENDRE (1) :\\n• 1 × B\\nMotif : casse')");
  test('deux blocs distincts, texte échappé, motif hors des blocs', /sav-bloc-livrer[^]*2 × A&lt;b&gt;[^]*sav-bloc-reprendre[^]*1 × B<\/div><div>Motif : casse<\/div>$/.test(r), r);
  r = faire(b, "savInstrHtml('🔧 SAV ÉCHANGE (cmd origine #1)\\nÀ LIVRER : A\\nÀ REPRENDRE : B')"); test('ancien SAV : lisible aussi', /sav-bloc-livrer[^]*À LIVRER : A[^]*sav-bloc-reprendre[^]*À REPRENDRE : B/.test(r), r);
  test('commande ordinaire : texte inchangé', faire(b, "savInstrHtml('2e étage & code')") === '2e étage & code' && faire(b, 'savInstrHtml(null)') === '');

  console.log('Fiche du SAV : retour en stock');
  const rep = (livre, reste, dec) => ({ httpOk: true, corps: { ok: true, livre, reprises: [{ id: 7, libelle: 'Sommier <i>', qte: 2, relie: true, reste, decisions: dec || [] }] } });
  const S = { id: '#SAV1', origine: 'SAV - Échange', instr: '' };
  const rendu = (x, c, a) => { b.X = x; b.C = c || S; return faire(b, 'savRetourHtml(X, C, ' + !!a + ')'); };
  test('SAV pas livré : aucun bouton', !/savDecider/.test(rendu(rep(false, 2))) && /quand le SAV sera/.test(rendu(rep(false, 2))));
  r = rendu(rep(true, 2)); test('SAV livré : trois choix, quantité, libellé échappé', (r.match(/savDecider/g) || []).length === 3 && /max="2"/.test(r) && !/<i>/.test(r), r);
  r = rendu(rep(true, 0, [{ id: 1, etat: 'bon', qte: 2, en_stock: true, at: '2026-12-30T10:00:00Z' }])); test('tout décidé : trace et annulation seulement', !/savDecider/.test(r) && /remis en stock/.test(r) && /savDecisionAnnuler/.test(r));
  test('ancien SAV à texte libre : rien de nouveau', rendu({ httpOk: true, corps: { ok: true, reprises: [] } }) === '' && rendu(ABS, Object.assign({}, S, { instr: 'À REPRENDRE : x' })) === '');
  test('061 absente : dit clairement ; base muette : réessayer', /migration 061/.test(rendu(ABS, Object.assign({}, S, { instr: 'À REPRENDRE (1) :' }))) && /Réessayer/.test(rendu({ reseau: true })));
  const fiche = async (o, code) => { const x = bac(o); x.commandes.push(S); x.els['sav-retour-bloc'] = { dataset: { cmdid: '#SAV1' }, innerHTML: '' }; x.els['savr-7'] = { value: '1', max: '2' }; await faire(x, code); return x; };
  b = await fiche({ role: 'livreur' }, "savRetourCharger('#SAV1')"); test('livreur : aucune lecture', b.appels.length === 0);
  const D = "savDecider('#SAV1', 7, 'bon')";
  b = await fiche({ rpc: { liv_sav_reprise_decider: { httpOk: true, corps: { ok: true, en_stock: true } } } }, 'Promise.all([' + D + ', ' + D + '])'); test('double clic : un seul envoi, stock relu', b.appels.filter((a) => a[0] === 'liv_sav_reprise_decider').length === 1 && b.rechargements === 1 && /remis en stock/.test(b.toasts.join()), b.appels);
  b = await fiche({ rpc: { liv_sav_reprise_decider: 'panne' } }, D + '.then(function() { return ' + D + '; })'); r = b.appels.filter((a) => a[0] === 'liv_sav_reprise_decider'); test('réponse perdue : même clé au second essai', r.length === 2 && r[0][1].p_cle === r[1][1].p_cle && /^[A-Za-z0-9_-]{8,80}$/.test(r[0][1].p_cle), r);
  { const cle = r[0][1].p_cle, x = await fiche({ mem: { mx_sav_cles: b.mem.mx_sav_cles } }, D); test('… même après un rechargement de l’appli ; clé libérée une fois la réponse reçue', x.appels[0][1].p_cle === cle && x.mem.mx_sav_cles === '{}', x.appels); }
  { const x = await fiche({ mem: { mx_sav_cles: J({ '7|abime|2': 'sav-7-ancienne' }) } }, D); test('réponse perdue puis AUTRE choix : le premier est résolu d’abord, seul', x.appels.filter((a) => a[0] === 'liv_sav_reprise_decider').length === 1 && x.appels[0][1].p_etat === 'abime' && x.appels[0][1].p_qte === 2 && x.appels[0][1].p_cle === 'sav-7-ancienne' && /choix précédent/.test(x.toasts.join()) && x.mem.mx_sav_cles === '{}', x.appels); }
  b = await fiche({ confirme: false }, D); test('confirmation refusée : rien', b.appels.length === 0);
  b = await fiche({ rpc: { liv_sav_reprise_decider: { httpOk: true, corps: { ok: false, erreur: 'sav_pas_livre' } } } }, D); test('refus de la base : dit clairement', /livré/.test(b.toasts.join()) && b.rechargements === 0, b.toasts);
  b = await fiche({}, "savDecisionAnnuler('#SAV1', 3)"); test('annulation : motif envoyé', J(b.appels[0]) === J(['liv_sav_reprise_annuler', { p_decision: 3, p_motif: 'erreur de clic' }]));

  console.log('\n' + ok + ' OK, ' + ko + ' échec(s)'); process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ERREUR ' + e.stack); process.exit(1); });
