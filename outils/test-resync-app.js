// Banc de l'appli pour la migration 057 (commande livrée corrigée par l'administrateur) : bloc RESYNC-DEBUT … RESYNC-FIN de maxiconfort-v7.html.
// Usage : node outils/test-resync-app.js — le VRAI code est extrait et exécuté dans un bac à sable (aucune connexion ; dropRpc est un faux qui note les appels).
// VALEURS FICTIVES (dépôt public). La base est testée par outils/test-057-pglite.js.
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(process.env.MX_HTML || path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
function extraireBloc(debut, fin) { const i = html.indexOf(debut), j = html.indexOf(fin, i + 1); if (i < 0 || j < 0) throw new Error('bloc introuvable : ' + debut); return html.slice(i, j); }
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det).slice(0, 300) : '')); } };

const CODE = extraireBloc('// RESYNC-DEBUT', '// RESYNC-FIN');
const ECHAP = html.slice(html.indexOf('function dropEchap(s)'), html.indexOf('\n', html.indexOf('function dropEchap(s)')));

function bac(role, reponses, cmds) {
  const els = {}, appels = [], toasts = [], ouverts = [], fermes = [];
  const el = (id) => (els[id] = els[id] || { id, style: {}, innerHTML: '', disabled: false });
  const b = {
    console, Math, JSON, String, Array, Object, Number, Promise, setTimeout: (f) => { f(); return 0; },
    role, commandes: cmds || [], currentCmdId: null,
    document: { getElementById: el },
    toast: (m, t) => toasts.push([m, t]), openModal: (i) => ouverts.push(i), closeModal: (i) => fermes.push(i),
    dropFicheCommande: () => { b._fiche = true; },
    dropRpc: async (nom, p) => { appels.push([nom, JSON.parse(JSON.stringify(p))]); const f = reponses[nom]; return f ? f(p) : { reseau: true }; },
  };
  vm.createContext(b); vm.runInContext(ECHAP + '\n' + CODE, b);
  return { b, appels, toasts, ouverts, fermes, els };
}
const reponse = (corps) => ({ httpOk: true, statut: 200, corps });
const ARRET = { tournee_id: 'T1', point_caisse_valide: false, prix_arret: 580, prix_commande: 560, ecart_prix: true, paie_arret: 'CB', paie_commande: 'CB', ecart_paie: false };

(async () => {
  console.log('\n1. LIBELLÉ DE L\'ARRÊT (même règle que le formulaire)');
  const { b } = bac('admin', {});
  test('une ligne', b.resyncLibelleArret({ lignes: [{ produit: 'Matelas fictif' }] }) === 'Matelas fictif');
  test('deux lignes : « (+1 autre) »', b.resyncLibelleArret({ lignes: [{ produit: 'Matelas fictif' }, { produit: 'Lit fictif' }] }) === 'Matelas fictif (+1 autre)');
  test('trois lignes : « (+2 autres) »', b.resyncLibelleArret({ lignes: [{ produit: 'A' }, { produit: 'B' }, { produit: 'C' }] }) === 'A (+2 autres)');
  test('sans lignes : le produit de la commande', b.resyncLibelleArret({ lignes: [], produit: 'Produit fictif' }) === 'Produit fictif');

  console.log('\n2. LECTURE DE L\'ÉTAT');
  let a = b.resyncAnalyser({ ok: true, etat: 'a_jour', arrets: [] });
  test('à jour : rien à dire', a.problemes.length === 0 && !a.action && !a.arrets);
  a = b.resyncAnalyser({ ok: true, etat: 'pieces_a_refaire', point_caisse_valide: false, arrets: [ARRET] });
  test('pièces à refaire : action « pieces » + arrêt à mettre à jour', a.action === 'pieces' && a.arrets === true && a.problemes.length === 2 && /580/.test(a.problemes[1]) && /560/.test(a.problemes[1]), a);
  a = b.resyncAnalyser({ ok: true, etat: 'pieces_a_refaire', point_caisse_valide: true, arrets: [] });
  test('point de caisse validé : BLOQUÉ, aucune action, la raison est donnée', a.action === null && /point de caisse/.test(a.bloque), a);
  a = b.resyncAnalyser({ ok: true, etat: 'empreinte_a_rafraichir', arrets: [] });
  test('prix seul : action « empreinte » (stock et achats inchangés)', a.action === 'empreinte' && /inchangés/.test(a.problemes[0]), a);
  a = b.resyncAnalyser({ ok: true, etat: 'a_jour', derogation: true, arrets: [Object.assign({}, ARRET, { ecart_prix: false, ecart_paie: true, paie_arret: 'Espèces' })] });
  test('paiement de l\'arrêt différent : DIT clairement, sans promettre de le corriger', a.problemes.some((p) => /PAS modifié/.test(p)) && a.problemes.some((p) => /dérogation/.test(p)) && !a.arrets, a);
  a = b.resyncAnalyser({ ok: true, etat: 'a_jour', arrets: [Object.assign({}, ARRET, { point_caisse_valide: true })] });
  test('arrêt d\'un point de caisse validé : signalé mais jamais modifié', a.problemes.length === 1 && /validé/.test(a.problemes[0]) && a.arrets === false, a);
  test('réponse absente ou en erreur : rien d\'affiché', b.resyncAnalyser(null).problemes.length === 0 && b.resyncAnalyser({ ok: false }).problemes.length === 0);

  console.log('\n3. DROITS ET BASE ABSENTE');
  let s = bac('collab', { liv_resync_commande_livree: () => reponse({ ok: true, etat: 'pieces_a_refaire', arrets: [] }) });
  test('collaboratrice : aucun appel', (await s.b.resyncApercu('#R1')) === null && s.appels.length === 0);
  s = bac('admin', { liv_resync_commande_livree: () => ({ httpOk: false, statut: 404, absente: true, corps: { code: 'PGRST202' } }) });
  test('base sans la 057 : rien n\'est affiché', (await s.b.resyncApercu('#R1')) === null && (await s.b.resyncBandeauHtml('#R1')) === '');
  s = bac('admin', { liv_resync_commande_livree: () => ({ reseau: true }) });
  test('hors ligne : rien n\'est affiché', (await s.b.resyncApercu('#R1')) === null);
  s = bac('admin', { liv_resync_commande_livree: () => reponse({ ok: true, etat: 'a_jour', arrets: [] }) });
  test('commande à jour : pas de bandeau', (await s.b.resyncBandeauHtml('#R1')) === '');
  s = bac('admin', { liv_resync_commande_livree: () => reponse({ ok: true, etat: 'pieces_a_refaire', point_caisse_valide: false, arrets: [ARRET] }) });
  const band = await s.b.resyncBandeauHtml('#R1');
  test('commande modifiée : bandeau avec le bouton « Voir et resynchroniser »', /Commande modifiée après sa livraison/.test(band) && /resyncOuvrir\('#R1'\)/.test(band), band.slice(0, 200));

  console.log('\n4. APPLICATION : pièces puis arrêt, avec le prix de la COMMANDE');
  const CMD = { id: '#R1', prix: 560, lignes: [{ produit: 'Matelas fictif' }, { produit: 'Surmatelas fictif' }] };
  s = bac('admin', {
    liv_resync_commande_livree: (p) => p.p_appliquer ? reponse({ ok: true, mode: 'applique', cycle_apres: 2, derogation_apres: false }) : reponse({ ok: true, etat: 'pieces_a_refaire', point_caisse_valide: false, arrets: [ARRET] }),
    liv_arret_synchroniser: () => reponse({ ok: true, tournees: [{ tournee_id: 'T1', statut: 'mis_a_jour' }] }) }, [CMD]);
  await s.b.resyncOuvrir('#R1');
  test('fenêtre ouverte, bouton « Resynchroniser » affiché', s.ouverts[0] === 'm-resync' && s.els['resync-go'].style.display === '', s.els['resync-go']);
  await s.b.resyncAppliquer();
  const noms = s.appels.map((x) => x[0] + (x[1].p_appliquer === true ? ':appliquer' : ''));
  test('appels : aperçu (ouverture), aperçu (contrôle), application, synchronisation de l\'arrêt', noms.join(',') === 'liv_resync_commande_livree,liv_resync_commande_livree,liv_resync_commande_livree:appliquer,liv_arret_synchroniser:appliquer', noms);
  const aArret = s.appels.find((x) => x[0] === 'liv_arret_synchroniser')[1];
  test('l\'arrêt reçoit le prix de la commande (560) et le libellé « Matelas fictif (+1 autre) »', aArret.p_prix === 560 && aArret.p_produit === 'Matelas fictif (+1 autre)', aArret);
  test('message de réussite, fenêtre fermée, fiche relue', /pièces et stock refaits/.test(s.toasts.at(-1)[0]) && /arrêt de 1 tournée/.test(s.toasts.at(-1)[0]) && s.fermes.includes('m-resync'));
  s = bac('admin', {
    liv_resync_commande_livree: (p) => p.p_appliquer ? reponse({ ok: false, erreur: 'recredit_refuse', rien_modifie: true, detail: 'x' }) : reponse({ ok: true, etat: 'pieces_a_refaire', point_caisse_valide: false, arrets: [ARRET] }),
    liv_arret_synchroniser: () => reponse({ ok: true, tournees: [] }) }, [CMD]);
  await s.b.resyncOuvrir('#R1'); await s.b.resyncAppliquer();
  test('refus de la base : message d\'erreur clair, l\'arrêt n\'est PAS touché, fenêtre laissée ouverte', s.toasts.at(-1)[1] === 'err' && /rien n'a été modifié/.test(s.toasts.at(-1)[0])
    && !s.appels.some((x) => x[0] === 'liv_arret_synchroniser') && !s.fermes.includes('m-resync'), s.toasts);
  s = bac('admin', {
    liv_resync_commande_livree: () => reponse({ ok: true, etat: 'a_jour', arrets: [Object.assign({}, ARRET, { point_caisse_valide: true })] }),
    liv_arret_synchroniser: () => reponse({ ok: true, tournees: [] }) }, [CMD]);
  await s.b.resyncOuvrir('#R1');
  test('rien à appliquer (arrêt d\'un point validé seulement) : pas de bouton', s.els['resync-go'].style.display === 'none');
  s = bac('admin', { liv_resync_commande_livree: () => reponse({ ok: true, etat: 'empreinte_a_rafraichir', arrets: [] }) }, [CMD]);
  await s.b.resyncOuvrir('#R1'); s.b._resyncOccupe = true; await s.b.resyncAppliquer();
  test('double clic : une seule application à la fois', !s.appels.some((x) => x[1].p_appliquer === true));

  console.log('\n5. APRÈS L\'ENREGISTREMENT D\'UNE COMMANDE LIVRÉE');
  s = bac('admin', { liv_resync_commande_livree: () => reponse({ ok: true, etat: 'pieces_a_refaire', point_caisse_valide: false, arrets: [] }) }, [CMD]);
  await s.b.resyncApresEnregistrement('#R1');
  test('quelque chose ne suit pas : avertissement et fenêtre ouverte', s.toasts.some((t) => /ne suivent pas/.test(t[0])) && s.ouverts.includes('m-resync'));
  s = bac('admin', { liv_resync_commande_livree: () => reponse({ ok: true, etat: 'a_jour', arrets: [] }) }, [CMD]);
  await s.b.resyncApresEnregistrement('#R1');
  test('tout est à jour : silence, une seule lecture, aucune fenêtre', s.ouverts.length === 0 && s.toasts.length === 0 && s.appels.length === 1, s.appels.length);

  console.log('\n7. AVIS CODEX SUR a6f8cc0');
  a = b.resyncAnalyser({ ok: true, etat: 'a_jour', arrets: [{ tournee_id: 'T1', point_caisse_valide: false, ecart_prix: false, ecart_paie: false, ecart_produit: true, produit_arret: 'Ancien', produit_commande: 'Nouveau (+1 autre)' }] });
  test('libellé seul différent : signalé, arrêt à synchroniser (bouton proposé)', a.arrets === true && /Ancien/.test(a.problemes[0]) && /Nouveau/.test(a.problemes[0]), a);
  a = b.resyncAnalyser({ ok: true, etat: 'sans_pieces', arrets: [] });
  test('livrée sans aucune pièce : signalée, aucune action automatique', a.problemes.length === 1 && /SANS aucune pièce/.test(a.problemes[0]) && a.action === null, a);
  s = bac('admin', { liv_resync_commande_livree: () => reponse({ ok: true, etat: 'a_jour', arrets: [] }) }, [CMD]);
  await s.b.resyncApercu('#R1');
  test('l\'aperçu transmet le libellé attendu de l\'arrêt', s.appels[0][1].p_produit === 'Matelas fictif (+1 autre)', s.appels[0]);
  const aprec = (extra) => ({ liv_resync_commande_livree: (p) => p.p_appliquer ? reponse({ ok: true, mode: 'applique', cycle_apres: 2, derogation_apres: false }) : reponse({ ok: true, etat: 'pieces_a_refaire', point_caisse_valide: false, arrets: [ARRET] }), liv_arret_synchroniser: extra });
  s = bac('admin', aprec(() => ({ reseau: true })), [CMD]);
  await s.b.resyncOuvrir('#R1'); await s.b.resyncAppliquer();
  test('arrêt : réponse perdue → AUCUNE réussite affichée, partiel dit clairement, fenêtre non fermée, état relu', s.toasts.at(-1)[1] === 'err' && /Fait : pièces et stock refaits/.test(s.toasts.at(-1)[0]) && /réponse perdue/.test(s.toasts.at(-1)[0])
    && !s.toasts.some((t) => /^✅/.test(t[0])) && !s.fermes.includes('m-resync') && s.appels.filter((x) => x[1].p_appliquer === false).length >= 3, s.toasts);
  s = bac('admin', aprec(() => reponse({ ok: false, erreur: 'point_caisse_valide' })), [CMD]);
  await s.b.resyncOuvrir('#R1'); await s.b.resyncAppliquer();
  test('arrêt : refus de la base → échec partiel dit, jamais « ✅ »', /NON mis à jour/.test(s.toasts.at(-1)[0]) && !s.toasts.some((t) => /^✅/.test(t[0])) && !s.fermes.includes('m-resync'), s.toasts);
  s = bac('admin', { liv_resync_commande_livree: (p) => p.p_appliquer ? ({ reseau: true }) : reponse({ ok: true, etat: 'pieces_a_refaire', point_caisse_valide: false, arrets: [] }) }, [CMD]);
  await s.b.resyncOuvrir('#R1'); await s.b.resyncAppliquer();
  test('réponse perdue pendant l\'application : message « a peut-être été faite » (jamais « rien n\'a été modifié »), état relu', /peut-être/.test(s.toasts.at(-1)[0]) && !/rien n'a été modifié/.test(s.toasts.at(-1)[0]) && s.appels.filter((x) => x[1].p_appliquer === false).length >= 3, s.toasts);
  s = bac('admin', { liv_resync_commande_livree: () => reponse({ ok: true, etat: 'a_jour', arrets: [Object.assign({}, ARRET, { ecart_prix: false, ecart_produit: true, produit_arret: 'X', produit_commande: 'Y' })] }), liv_arret_synchroniser: () => reponse({ ok: true, tournees: [{ tournee_id: 'T1', statut: 'mis_a_jour' }] }) }, [CMD]);
  await s.b.resyncOuvrir('#R1'); await s.b.resyncAppliquer();
  test('écart de libellé seul : appliqué sans toucher aux pièces, message de réussite', !s.appels.some((x) => x[0] === 'liv_resync_commande_livree' && x[1].p_appliquer === true) && s.appels.some((x) => x[0] === 'liv_arret_synchroniser') && /^✅ arrêt de 1 tournée/.test(s.toasts.at(-1)[0]), s.toasts);

  console.log('\n8. AVIS CODEX SUR b94c764');
  s = bac('admin', { liv_resync_commande_livree: () => ({ reseau: true }) }, [CMD]);
  await s.b.resyncApresEnregistrement('#R1');
  test('après enregistrement, lecture impossible (hors ligne) : l\'état inconnu est DIT, aucune fenêtre ni faux « tout va bien »', s.toasts.length === 1 && /pas pu être vérifié/.test(s.toasts[0][0]) && s.ouverts.length === 0, s.toasts);
  s = bac('admin', { liv_resync_commande_livree: () => ({ httpOk: false, statut: 404, absente: true, corps: null }) }, [CMD]);
  await s.b.resyncApresEnregistrement('#R1');
  test('base sans la 057 (fonction absente) après enregistrement : l\'indisponibilité de la vérification est DITE (la confirmation l\'avait promise)', s.toasts.length === 1 && /INDISPONIBLE/.test(s.toasts[0][0]) && s.ouverts.length === 0, s.toasts);
  s = bac('admin', { liv_resync_commande_livree: () => reponse({ ok: false, erreur: 'erreur_interne' }) }, [CMD]);
  await s.b.resyncApresEnregistrement('#R1');
  test('lecture refusée par la base (ok:false) : l\'état inconnu est dit', s.toasts.length === 1 && /pas pu être vérifié/.test(s.toasts[0][0]), s.toasts);
  s = bac('admin', { liv_resync_commande_livree: (p) => p.p_appliquer ? reponse({ ok: true }) : ({ reseau: true }) }, [CMD]);
  s.b._resyncCmd = '#R1'; await s.b.resyncAppliquer();
  test('« Resynchroniser » : relecture de contrôle impossible → rien envoyé, jamais « ✅ Rien à faire », fenêtre gardée', !s.appels.some((x) => x[1].p_appliquer === true) && !s.toasts.some((t) => /^✅/.test(t[0])) && /Impossible de vérifier/.test(s.toasts.at(-1)[0]) && !s.fermes.includes('m-resync'), s.toasts);
  s = bac('admin', { liv_resync_commande_livree: () => reponse({ ok: false, erreur: 'erreur_interne' }) }, [CMD]);
  s.b._resyncCmd = '#R1'; await s.b.resyncAppliquer();
  test('… idem avec un aperçu {ok:false}', /Impossible de vérifier/.test(s.toasts.at(-1)[0]) && !s.toasts.some((t) => /^✅/.test(t[0])), s.toasts);
  s = bac('admin', aprec(() => reponse({ ok: true, tournees: [{ tournee_id: 'T9', statut: 'point_caisse_valide' }] })), [CMD]);
  await s.b.resyncOuvrir('#R1'); await s.b.resyncAppliquer();
  test('arrêt refusé (point de caisse validé entre-temps, ok:true + statut) : échec partiel dit, jamais « ✅ », état relu', /NON mis à jour/.test(s.toasts.at(-1)[0]) && /T9/.test(s.toasts.at(-1)[0]) && !s.toasts.some((t) => /^✅/.test(t[0])) && !s.fermes.includes('m-resync'), s.toasts);
  test('commande non livrée au découpage périmé : le message ne promet plus un bandeau absent (issue : valider la livraison au bureau)', /sinon le bureau valide la livraison/.test(b.dropRaisonLivraison ? '' : '') || (/sinon le bureau valide la livraison/.test(html.slice(html.indexOf('function dropRaisonLivraison'), html.indexOf('function dropRaisonLivraison') + 1500)) && /sinon le bureau valide la livraison/.test(html.slice(html.indexOf('decoupage_perime:'), html.indexOf('decoupage_perime:') + 300))));

  console.log('\n9. AVIS CODEX SUR 124843b');
  s = bac('admin', { liv_resync_commande_livree: () => ({ reseau: true }) }, [CMD]);
  let h = await s.b.resyncBandeauHtml('#R1');
  test('fiche ouverte, lecture impossible : bandeau « non vérifié » avec bouton Réessayer', /non vérifié/.test(h) && /Réessayer la vérification/.test(h) && /resyncOuvrir/.test(h), h);
  s = bac('admin', { liv_resync_commande_livree: () => ({ httpOk: false, statut: 404, absente: true, corps: null }) }, [CMD]);
  h = await s.b.resyncBandeauHtml('#R1');
  test('base sans la 057 : aucun bandeau (silence)', h === '', h);
  s = bac('admin', { liv_resync_commande_livree: () => reponse({ ok: true, etat: 'a_jour', arrets: [] }) }, [CMD]);
  h = await s.b.resyncBandeauHtml('#R1');
  test('tout est à jour : aucun bandeau', h === '', h);

  s = bac('admin', aprec(() => reponse({ ok: false, erreur: 'libelle_different' })), [CMD]);
  await s.b.resyncOuvrir('#R1'); await s.b.resyncAppliquer();
  test('libellé périmé refusé par la base : message clair (lignes changées, rouvrir la fiche), jamais « ✅ »', /lignes de la commande ont changé/.test(s.toasts.at(-1)[0]) && !s.toasts.some((t) => /^✅/.test(t[0])), s.toasts);
  s = bac('admin', { liv_resync_commande_livree: () => reponse({ ok: false, erreur: 'erreur_interne' }) }, [CMD]);
  h = await s.b.resyncBandeauHtml('#R1');
  test('aperçu refusé (ok:false) à l\'ouverture de la fiche : bandeau « non vérifié » + Réessayer (jamais l\'état comme vérifié)', /non vérifié/.test(h) && /Réessayer/.test(h), h);
  test('fiche : la commande ouverte est revérifiée APRÈS l\'attente du bandeau (course entre deux fiches)', (() => { const i = html.indexOf('var _bandRs = '); const seg = html.slice(i, i + 700); return /currentCmdId !== cmdId/.test(seg.slice(seg.indexOf('\n'))); })());

  console.log('\n10. AVIS CODEX SUR 2624c6e');
  { const att = {}; const dif = (id) => new Promise((ok) => { att[id] = ok; });
    s = bac('admin', { liv_resync_commande_livree: (p) => dif(p.p_appliquer + ':' + (s.appels.length)) }, [CMD, Object.assign({}, CMD, { id: '#R2' })]);
    const pA = s.b.resyncOuvrir('#R1'); const pB = s.b.resyncOuvrir('#R2');
    const ks = Object.keys(att);   // A = 1re requête, B = 2e
    att[ks[1]](reponse({ ok: true, etat: 'pieces_a_refaire', pieces: 2, cycle: 1, point_caisse_valide: false, arrets: [] }));   // B répond d'abord
    await pB;
    const htmlB = s.els['resync-corps'].innerHTML;
    att[ks[0]](reponse({ ok: true, etat: 'a_jour', pieces: 9, cycle: 1, arrets: [] }));   // A répond en retard
    await pA;
    test('réponses dans le désordre : la réponse tardive de A n\'écrase pas la fenêtre de B (contenu et cible identiques)', s.els['resync-corps'].innerHTML === htmlB && /#R2/.test(htmlB) && s.b._resyncCmd === '#R2', [htmlB.slice(0, 80), s.els['resync-corps'].innerHTML.slice(0, 80)]); }
  test('fermer la fenêtre invalide les lectures en cours (jeton) : boutons « Fermer » passent par resyncFermer', (html.match(/onclick="resyncFermer\(\)"/g) || []).length === 2 && !/onclick="closeModal\('m-resync'\)"/.test(html));

  console.log('\n11. AVIS CODEX SUR 2b7f306');
  s = bac('admin', aprec(() => reponse({ ok: true, tournees: [] })), []);
  await s.b.resyncOuvrir('#R1'); await s.b.resyncAppliquer();
  test('commande absente de la liste locale : synchro de l\'arrêt non faite DITE (jamais « ✅ »), fenêtre gardée ouverte, état relu, aucun appel liv_arret_synchroniser', /NON synchronisé/.test(s.toasts.at(-1)[0]) && /Fait : pièces et stock refaits/.test(s.toasts.at(-1)[0]) && !s.toasts.some((t) => /^✅/.test(t[0])) && !s.fermes.includes('m-resync') && !s.appels.some((x) => x[0] === 'liv_arret_synchroniser') && s.appels.filter((x) => x[1].p_appliquer === false).length >= 2, s.toasts);

  console.log('\n6. LE CODE DE LA FICHE ET DE L\'ENREGISTREMENT');
  test('la fiche administrateur affiche le bandeau (resyncBandeauHtml dans dropFicheCommande)', /await resyncBandeauHtml\(cmdId\)/.test(html));
  test('la vérification est lancée APRÈS la confirmation de l\'enregistrement (dans le then de sbSaveCommande), jamais avant', /sbSaveCommande\(cmdData\)\.then\(function\(r\)\{ _rptFait = true; if \(r && r\.definitif\) return; if \(existingCmd && livEstLivre\(existingCmd\.statut\) && role === 'admin' && \(!r \|\| r\.ok !== false\)[^}]*resyncApresEnregistrement\(cmdData\.id\)/.test(html));
  test('la fenêtre existe dans la page', /id="m-resync"/.test(html) && /id="resync-go"/.test(html));
  test('plus de message « réinitialiser les pièces » sans issue', !/le bureau doit réinitialiser les pièces/.test(html));
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
