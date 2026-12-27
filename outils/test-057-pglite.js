// Banc RÉEL de la migration 057 (commande déjà livrée corrigée par l'administrateur : pièces, coût figé, arrêt de la tournée)
// sur base PostgreSQL JETABLE EN MÉMOIRE (@electric-sql/pglite 0.2.17). VALEURS FICTIVES (dépôt PUBLIC). Usage : node outils/test-057-pglite.js
// Schéma : relevé de la vraie base (banc 041), puis 004 … 049, 053, 054, 055, puis 057 ; scénarios « livraison annulée puis lignes corrigées » et « pièce retirée déjà payée » rejoués avec des données fictives.
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 057 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 057 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 057 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
const lire = (f) => fs.readFileSync(path.join(racine, 'supabase', f), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 057 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { RELEVE, SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 057 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
  const db = new PGlite();
  const SESS = { admin: ['admin', ''], collab: ['collab', ''], livreur: ['livreur', 'livreur-a'], aucune: ['', ''] };
  async function contexte(qui) {
    await db.exec('reset role');
    const s = SESS[qui] || ['', ''];
    await db.query("select set_config('l41i.session_role', $1, false), set_config('l41i.session_livreur', $2, false)", s);
    if (qui === 'proprio') await db.exec('set role l41i_postgres'); else await db.exec('set role anon');
  }
  async function q(qui, sql, params) { await contexte(qui); try { return (await db.query(sql, params || [])).rows; } finally { await db.exec('reset role'); } }
  async function echec(qui, sql, params) { await contexte(qui); try { await db.query(sql, params || []); return null; } catch (e) { return String(e && e.message || e); } finally { await db.exec('reset role'); } }
  const un = async (qui, sql, params) => (await q(qui, sql, params))[0];
  const rpc = async (qui, appel, params) => (await un(qui, 'select ' + appel + ' as r', params)).r;
  const P = 'proprio';
  const AUJ = (await db.query("select to_char(current_date, 'YYYY-MM-DD') as d")).rows[0].d;
  const nb = async (sql, params) => Number((await un(P, 'select count(*)::int as n from ' + sql, params)).n);
  const stock = async (id) => Number((await un(P, 'select stock from public.produits where id = $1', [id])).stock);
  async function appliquer(sql) {
    await db.exec('set role l41i_postgres');
    let err = null; try { await db.exec(sql); } catch (e) { err = e.message; }
    await db.exec('reset role');
    return err;
  }

  console.log('\n1. SCHÉMA RELEVÉ, MIGRATIONS EN SERVICE 038b → 049, PUIS 053, 054, 055, PUIS 057 (deux fois)');
  await db.exec(SQL_ROLES);
  await db.exec('set role l41i_postgres');
  await db.exec(SQL_BASE);
  const m019 = lireMigration('019_incident_cles_2026-09-27.sql');
  const iG = m019.indexOf('create or replace function public._garde_livreur_commandes()');
  const fG = m019.indexOf('for each row execute function public._garde_livreur_commandes();', iG);
  await db.exec(m019.slice(iG, fG) + 'for each row execute function public._garde_livreur_commandes();');
  await db.exec('alter table public.commandes add column if not exists gls_livraison_etat text; alter table public.commandes add column if not exists gls_livraison_detail text; alter table public.commandes add column if not exists litige_statut text;');
  await db.exec('reset role');
  for (const m of ['004_add_composants_to_produits.sql', '020_depenses_livreur_restreint.sql', '024_stock_correspondance.sql', '025_stock_comptage_fiabilite.sql',
                   '031_ancienne_offre.sql', '038b_depenses_verrou_caisse_validee.sql', '039_arrivages_prix_revient.sql', '040_deduction_stock_serveur.sql',
                   '041_dropshipping_provenance.sql', '042_livre_garde_non_concernee.sql', '043_tournees_ordre_ecritures.sql', '044_livreur_automatique.sql',
                   '045_encaissements_gls.sql', '048_caisse_achat_paye_reel.sql', '049_enlevement_paye_reel.sql', '053_regularisation_couts.sql',
                   '054_lignes_reliees_a_l_entree.sql', '055_correction_cout_connu.sql']) {
    const err = await appliquer(lireMigration(m));
    if (err) { test('migration ' + m + ' appliquée telle quelle', false, err); console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }
  }
  test('038b → 049, 053, 054 et 055 appliquées telles quelles', true);

  // Données FICTIVES
  await q(P, "update public.parametres set valeur = '1' where cle = 'livreur_auto_actif'");
  await q(P, `insert into public.produits (id, nom, cat, prix, stock) values
    ('pm', 'Matelas fictif', 'Matelas', 400, 1), ('pn', 'Lit fictif', 'Lit', 300, 0), ('pt', 'Surmatelas fictif', 'Accessoire', 80, 0), ('ps', 'Sommier fictif', 'Sommier', 100, 5)`);
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pm', 150, 'CUMP'), ('ps', 40, 'CUMP')");
  await q('admin', "insert into public.fournisseurs (nom, adresse) values ('Fournisseur fictif', '1 rue Fictive')");
  const F1 = (await un(P, 'select id from public.fournisseurs order by id limit 1')).id;
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $2, 90), ($3, $2, 30)', ['pn', F1, 'pt']);
  const cmd = (id, lignes, prix) => q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, paie, stpaie) values ($1, 'Client fictif', $2::jsonb, $3, 'Livreur-A', 'RANOU', 'en-route', $4, 'CB', 'Payé')",
    [id, JSON.stringify(lignes), prix, AUJ]);
  const livrer = (id) => echec('admin', "update public.commandes set statut = 'livré' where id = $1", [id]);
  const pieces = (id) => q(P, 'select * from public.commande_pieces where cmd_id = $1 order by ligne_idx, piece_idx', [id]);
  const derog = async (id) => nb('public.drop_derogations where cmd_id = $1', [id]);
  const lignesDe = (id, lignes, prix) => q(P, 'update public.commandes set lignes = $2::jsonb, prix = $3 where id = $1', [id, JSON.stringify(lignes), prix]);
  const L2 = [{ produitId: 'pm', qte: 1 }, { produitId: 'pn', qte: 1 }];       // matelas du dépôt + lit acheté au fournisseur
  const L3 = [{ produitId: 'pm', qte: 1 }, { produitId: 'pn', qte: 2 }];       // un 2e lit (un article compté en trop / un article non compté)
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T1', 'Livreur-A', $1, 'en cours', $2::jsonb)",
    [AUJ, JSON.stringify(['#G1', '#G0', '#R1', '#N1'].map((c) => ({ cmdId: c, client: 'Client fictif', prix: 580, paie: 'CB', stpaie: 'Payé', produit: 'Ancien libellé', enc: { v: 580, m: 'CB' }, encTournee: { esp: 0, cb: 580 } })))]);

  // ===================================================================================================================
  console.log('\n2. TÉMOIN : LE DÉFAUT DE LA 044 (préparation d\'avant la 057) — annuler, corriger les lignes, relivrer');
  await cmd('#G0', L2, 580);
  let e = await livrer('#G0');
  test('#G0 livrée normalement : 2 pièces confirmées, un achat payé, stock du matelas 1 → 0', e === null && (await pieces('#G0')).length === 2 && (await nb("public.achats_fournisseur where cmd_id = '#G0' and statut = 'paye'")) === 1 && (await stock('pm')) === 0, e);
  await q('admin', "update public.commandes set statut = 'en-attente' where id = '#G0'");
  let r = await rpc('admin', "public.recrediter_stock_livraison('#G0')");
  await lignesDe('#G0', L3, 880);
  e = await livrer('#G0');
  const derogAvant = await derog('#G0');
  const nbPieces0 = (await pieces('#G0')).length;
  test('SANS 057 : « livré » accepté mais par DÉROGATION automatique et découpage resté à 2 pièces (le défaut d\'origine)', e === null && derogAvant === 1 && nbPieces0 === 2, { e, derogAvant, nbPieces0 });
  test('SANS 057 : la confirmation a été refusée « decoupage_perime » (journal)', (await nb("public.drop_journal where cmd_id = '#G0' and action = 'auto_livre' and details::text like '%decoupage_perime%'")) >= 1);

  // ===================================================================================================================
  console.log('\n3. INSTALLATION DE LA 057 (deux fois)');
  let err = await appliquer(lireMigration('057_resync_commande_livree.sql'));
  test('057 appliquée telle quelle', err === null, err);
  err = await appliquer(lireMigration('057_resync_commande_livree.sql'));
  test('… et une seconde fois (rejouable)', err === null, err);
  test('rien n\'a été modifié par l\'installation (#G0 toujours à 2 pièces, 1 dérogation)', (await pieces('#G0')).length === 2 && (await derog('#G0')) === 1);

  // ===================================================================================================================
  console.log('\n4. LOT 1 — ANNULER, CORRIGER, RELIVRER : tout suit, sans dérogation');
  await q(P, "update public.produits set stock = 1 where id = 'pm'");
  await cmd('#G1', L2, 580);
  e = await livrer('#G1');
  const pAvant = await pieces('#G1');
  const lit1 = pAvant.find((p) => p.produit_id === 'pn');
  const achatLit1 = lit1.achat_id;
  test('#G1 livrée : lit acheté (achat payé 90), matelas du dépôt', e === null && lit1.provenance === 'fournisseur' && pAvant.find((p) => p.produit_id === 'pm').provenance === 'depot' && (await stock('pm')) === 0, { e, pAvant });
  await q('admin', "update public.commandes set statut = 'en-attente' where id = '#G1'");
  r = await rpc('admin', "public.recrediter_stock_livraison('#G1')");
  test('annulation : stock du matelas rendu (0 → 1), cycle 2 ouvert', r.ok && (await stock('pm')) === 1 && (await pieces('#G1')).every((p) => p.cycle === 2 && p.livraison === null), r);
  await lignesDe('#G1', L3, 880);                                // le client prend un 2e lit
  e = await livrer('#G1');
  const pApres = await pieces('#G1');
  const lits = pApres.filter((p) => p.produit_id === 'pn');
  test('« livré » de nouveau accepté', e === null, e);
  test('AUCUNE dérogation (la préparation a redécoupé sur les lignes actuelles)', (await derog('#G1')) === 0, await q(P, 'select * from public.drop_derogations where cmd_id = $1', ['#G1']));
  test('3 pièces : matelas + 2 lits, toutes confirmées livrées, cycle 2, empreinte à jour', pApres.length === 3 && pApres.every((p) => p.livraison === 'livree' && p.cycle === 2) && new Set(pApres.map((p) => p.empreinte)).size === 1, pApres);
  test('le 1er lit GARDE sa pièce, son achat et sa provenance (pas de double achat)', lits.some((p) => String(p.id) === String(lit1.id) && String(p.achat_id) === String(achatLit1) && p.provenance === 'fournisseur'), lits);
  test('le 2e lit a son PROPRE achat payé (2 achats payés pour 2 lits, rien d\'annulé)', (await nb("public.achats_fournisseur where cmd_id = '#G1' and statut = 'paye'")) === 2 && (await nb("public.achats_fournisseur where cmd_id = '#G1' and statut = 'annule'")) === 0);
  test('2 dépenses automatiques sur la tournée T1 (une par lit), aucune de plus', (await nb("public.depenses where id like 'auto-%' and tournee_id = 'T1' and comment like '%#G1%'")) === 2);
  test('stock du matelas : retiré UNE seule fois pour ce cycle (1 → 0)', (await stock('pm')) === 0 && (await un(P, "select stock_deduit from public.commandes where id = '#G1'")).stock_deduit === true);
  test('coûts figés du cycle 2 = achat payé (90) pour les deux lits ; le cycle 1 reste figé à l\'ancien coût', (await nb("public.pieces_couts where cmd_id = '#G1' and cycle = 2 and source = 'achat' and cout_ht = 90")) === 2
    && (await nb("public.pieces_couts where cmd_id = '#G1' and cycle = 1")) === 2);

  // ===================================================================================================================
  console.log('\n5. LOT 2 — LE COÛT FIGÉ SUIT L\'ACHAT CORRIGÉ');
  r = await rpc('admin', 'public.liv_achat_auto_corriger_paye($1, $2, $3)', [achatLit1, 195, 'ticket fictif : 195 payés']);
  test('achat corrigé à 195 (administrateur, motif)', r.ok === true && Number(r.montant_paye_ht) === 195, r);
  const cf = await q(P, 'select cycle, cout_ht, source from public.pieces_couts where piece_id = $1 order by cycle', [lit1.id]);
  test('le coût figé du cycle EN COURS passe à 195 (source « achat »)', cf.length === 2 && cf[1].cycle === 2 && Number(cf[1].cout_ht) === 195 && cf[1].source === 'achat', cf);
  test('le coût du cycle 1 (livraison annulée) ne bouge pas', Number(cf[0].cout_ht) === 90, cf);
  test('journal « cout_realigne » avant 90 / après 195', (await nb("public.drop_journal where action = 'cout_realigne' and details::text like '%195%' and details::text like '%90%'")) === 1);
  const m = (await un(P, "select interne.l041_marge('#G1') as r")).r;
  test('marge de la commande : coût réel = 195 + 90 + coût du matelas (plus de mélange ancien / nouveau)', m && Number(m.cout_ht) === 195 + 90 + 150, m && m.cout_ht);
  let e1 = await echec(P, "update public.pieces_couts set cout_ht = 1 where piece_id = $1 and cycle = 2", [lit1.id]);
  test('une modification directe reste REFUSÉE (ajout seul), même pour le propriétaire', e1 !== null && /ajout seul/.test(e1), e1);
  r = await rpc('admin', 'public.liv_achat_auto_corriger_paye($1, $2, $3)', [achatLit1, 195, 'même montant, rien à faire']);
  test('second appel au même montant : aucun doublon de journal', (await nb("public.drop_journal where action = 'cout_realigne'")) === 1, r);

  // ===================================================================================================================
  console.log('\n6. LOT 3 — CHEMIN A : lignes modifiées SANS annuler la livraison, puis resynchronisation par l\'administrateur');
  await q(P, "update public.produits set stock = 1 where id = 'pm'");
  await cmd('#R1', [{ produitId: 'pm', qte: 1 }], 480);
  e = await livrer('#R1');
  test('#R1 livrée (matelas du dépôt)', e === null && (await stock('pm')) === 0);
  await lignesDe('#R1', [{ produitId: 'pm', qte: 1 }, { produitId: 'pt', qte: 1 }], 560);
  test('lignes corrigées après livraison : AUCUN effet automatique (le trou d\'origine) — 1 pièce, pas de dérogation', (await pieces('#R1')).length === 1 && (await derog('#R1')) === 0);
  r = await rpc('collab', "public.liv_resync_commande_livree('#R1', false)");
  test('collaboratrice refusée', r.erreur === 'admin_requis', r);
  r = await rpc('admin', "public.liv_resync_commande_livree('#R1', false)");
  test('APERÇU : état « pieces_a_refaire », 1 pièce, rien de modifié', r.ok && r.mode === 'apercu' && r.etat === 'pieces_a_refaire' && r.pieces === 1 && r.structure_conforme === false && (await pieces('#R1')).length === 1, r);
  test('aperçu : l\'arrêt de la tournée T1 est signalé (prix de l\'arrêt 580 ≠ commande 560)', (r.arrets || []).some((a) => a.tournee_id === 'T1' && a.ecart_prix === true && Number(a.prix_commande) === 560), r.arrets);
  r = await rpc('admin', "public.liv_resync_commande_livree('#R1', true)");
  const pR = await pieces('#R1');
  test('APPLIQUÉ : toujours « livré », cycle 2, 2 pièces confirmées, aucune dérogation', r.ok && r.mode === 'applique' && r.cycle_apres === 2 && r.derogation_apres === false && pR.length === 2 && pR.every((p) => p.livraison === 'livree' && p.cycle === 2)
    && (await un(P, "select statut from public.commandes where id = '#R1'")).statut === 'livré', r);
  test('le surmatelas a été acheté et payé (achat automatique), stock du matelas retiré une seule fois (1 → 0)', (await nb("public.achats_fournisseur where cmd_id = '#R1' and statut = 'paye'")) === 1 && (await stock('pm')) === 0 && r.stock_deduit_apres === true);
  r = await rpc('admin', "public.liv_resync_commande_livree('#R1', false)");
  test('second aperçu : « a_jour » (idempotent)', r.etat === 'a_jour' && r.structure_conforme === true, r);
  r = await rpc('admin', "public.liv_resync_commande_livree('#R1', true)");
  test('appliquer sur une commande à jour : rien n\'est refait (cycle inchangé)', r.ok && (await pieces('#R1')).every((p) => p.cycle === 2), r);

  // simple changement de prix : la structure est identique, seule l'empreinte est rafraîchie (aucun recrédit, aucun achat)
  await q(P, "update public.produits set stock = 3 where id = 'ps'");
  await cmd('#R2', [{ produitId: 'ps', qte: 1 }], 140);
  e = await livrer('#R2');
  await lignesDe('#R2', [{ produitId: 'ps', qte: 1, prix: 120 }], 120);
  r = await rpc('admin', "public.liv_resync_commande_livree('#R2', false)");
  test('prix seul modifié : état « empreinte_a_rafraichir »', r.etat === 'empreinte_a_rafraichir' && r.structure_conforme === true, r);
  const stockAvant = await stock('ps');
  r = await rpc('admin', "public.liv_resync_commande_livree('#R2', true)");
  test('appliqué : empreinte rafraîchie, MÊME cycle, stock inchangé, aucune dérogation', r.ok && (await pieces('#R2')).every((p) => p.cycle === 1) && (await stock('ps')) === stockAvant && (await derog('#R2')) === 0, r);

  // ===================================================================================================================
  console.log('\n7. LOT 1 — PIÈCE RETIRÉE : pièce retirée alors qu\'elle était déjà achetée et payée');
  await cmd('#N1', [{ produitId: 'pn', qte: 1 }, { produitId: 'pt', qte: 1 }], 380);
  e = await livrer('#N1');
  const achatsN = await q(P, "select a.*, q.produit_id from public.achats_fournisseur a join public.commande_pieces q on q.id = a.piece_id where a.cmd_id = '#N1' order by a.id");
  test('#N1 livrée : deux achats payés (lit 90, surmatelas 30)', e === null && achatsN.length === 2 && achatsN.every((a) => a.statut === 'paye'), { e, achatsN });
  await lignesDe('#N1', [{ produitId: 'pn', qte: 1 }], 300);   // le surmatelas est retiré de la commande
  r = await rpc('admin', "public.liv_resync_commande_livree('#N1', true)");
  const pN = await pieces('#N1');
  test('resynchronisée : 1 pièce (le lit, avec son achat conservé), pas de dérogation', r.ok && pN.length === 1 && pN[0].produit_id === 'pn' && String(pN[0].achat_id) === String(achatsN.find((a) => a.produit_id === 'pn').id) && (await derog('#N1')) === 0, { r, pN });
  const surm = achatsN.find((a) => a.produit_id === 'pt');
  test('l\'article retiré (déjà payé) est dans le STOCK DU CAMION, sa dépense est conservée', (await nb('public.stock_camion where achat_id = $1', [surm.id])) === 1 && (await nb('public.depenses where id = $1', ['auto-' + surm.id])) === 1);
  test('alerte « à vérifier » pour le bureau (pièce retirée avec achat payé)', (await nb("public.drop_alertes where type = 'a_regulariser' and cmd_id = '#N1' and cle like 'retiree:%'")) === 1);
  test('la pièce retirée est détachée, jamais supprimée', (await nb("public.commande_pieces where cmd_id like '~#N1~%'")) === 1);

  // (avis Codex sur 124843b, point 1) plusieurs unités du même produit, provenances différentes : la pièce PAYÉE est gardée, pas celle du même rang
  await cmd('#M1', [{ produitId: 'pt', qte: 2 }], 120);
  e = await livrer('#M1');
  const pM = await pieces('#M1');
  await q(P, "update public.achats_fournisseur set statut = 'prevu' where id = $1", [pM[0].achat_id]);   // la pièce de rang 0 devient « achat prévu, non payé » ; celle de rang 1 reste payée
  const achatPaye = pM[1].achat_id;
  await lignesDe('#M1', [{ produitId: 'pt', qte: 1 }], 60);
  r = await rpc('admin', "public.liv_resync_commande_livree('#M1', true)");
  const pM2 = await pieces('#M1');
  test('2 unités (rang 0 non payée, rang 1 payée), une retirée : la pièce PAYÉE est conservée, la non payée détachée (jamais d\'achat refait)',
    e === null && r.ok && pM2.length === 1 && String(pM2[0].achat_id) === String(achatPaye) && (await nb("public.achats_fournisseur where cmd_id = '#M1' and statut = 'paye'")) === 1, { e, r, pM, pM2 });

  // (avis Codex sur 2624c6e, natif P2) lignes HORS CATALOGUE : le libellé est l'identité (sinon deux articles différents paraissent identiques)
  await cmd('#H1', [{ produit: 'Article libre A', qte: 1, prix: 50 }], 50);
  e = await livrer('#H1');
  const pH = await pieces('#H1');
  await lignesDe('#H1', [{ produit: 'Article libre B', qte: 1, prix: 50 }], 50);
  r = await rpc('admin', "public.liv_resync_commande_livree('#H1', false)");
  test('hors catalogue : article remplacé par un autre (même quantité) → « pieces_a_refaire », jamais un simple rafraîchissement d\'empreinte', e === null && pH.length === 1 && pH[0].produit_id === null && r.ok && r.etat === 'pieces_a_refaire', { e, pH, r });

  // ===================================================================================================================
  console.log('\n8. LOT 3 — COPIE DE L\'ARRÊT DANS LA TOURNÉE');
  r = await rpc('collab', "public.liv_arret_synchroniser('#R1', 560, '(+1 autre)', false)");
  test('collaboratrice refusée', r.erreur === 'admin_requis', r);
  r = await rpc('admin', "public.liv_arret_synchroniser('#R1', 999, 'x', true)");
  test('un prix différent de la commande est refusé (le prix vient de la commande, jamais de l\'appelant)', r.erreur === 'prix_different', r);
  r = await rpc('admin', "public.liv_arret_synchroniser('#R1', 560, '(+1 autre)', false)");
  test('aperçu : « a_mettre_a_jour », rien d\'écrit', r.ok && r.tournees[0].statut === 'a_mettre_a_jour', r);
  const stopAvant = async (c) => (await un(P, "select e.value as s from public.tournees t, jsonb_array_elements(t.stops::jsonb) e where t.id = 'T1' and e.value ->> 'cmdId' = $1", [c])).s;
  test('… la copie de l\'arrêt est inchangée (580)', Number((await stopAvant('#R1')).prix) === 580);
  // (avis Codex sur f005dc3, point 2) le libellé fourni doit être celui des lignes ACTUELLES (calculé côté base, même règle que l'appli)
  r = await rpc('admin', "public.liv_arret_synchroniser('#R1', 560, 'Ancien libellé périmé', true)");
  test('libellé périmé (lignes changées entre l\'aperçu et l\'application, prix identique) : REFUSÉ, arrêt intact, libellé attendu renvoyé', r.ok === false && r.erreur === 'libelle_different' && r.libelle_commande === '(+1 autre)' && (await un(P, "select (stops::jsonb -> 2 ->> 'produit') as p from public.tournees where id = 'T1'")).p === 'Ancien libellé', r);
  r = await rpc('admin', "public.liv_arret_synchroniser('#R1', 560, '(+1 autre)', true)");
  const s1 = await stopAvant('#R1');
  test('appliqué : prix 560 et libellé mis à jour', r.ok && r.tournees[0].statut === 'mis_a_jour' && Number(s1.prix) === 560 && s1.produit === '(+1 autre)', { r, s1 });
  test('les montants ENCAISSÉS (enc, encTournee, paie) ne sont jamais touchés', s1.enc.v === 580 && s1.enc.m === 'CB' && s1.encTournee.esp === 0 && s1.encTournee.cb === 580 && s1.paie === 'CB');
  test('les autres arrêts de la tournée sont intacts', Number((await stopAvant('#N1')).prix) === 580 && (await stopAvant('#N1')).produit === 'Ancien libellé');
  r = await rpc('admin', "public.liv_arret_synchroniser('#R1', 560, '(+1 autre)', true)");
  test('rejouée : « deja_a_jour »', r.tournees[0].statut === 'deja_a_jour', r);
  const c38 = await un(P, "select interne.l038b_depenses_especes('T1') as d, interne.l038b_arrets_caisse((select t.stops::jsonb from public.tournees t where t.id = 'T1')) as a");
  await echec('admin', "insert into public.caisse_remises (key_remise, livreur, periode, validee, par, controle_depenses, controle_arrets) values ('t_T1', 'Livreur-A', $1, true, 'admin', $2, $3)", [AUJ, c38.d, JSON.stringify(c38.a)]);
  const valide = (await nb("public.caisse_remises where key_remise = 't_T1' and validee")) === 1;
  if (valide) {
    r = await rpc('admin', "public.liv_arret_synchroniser('#N1', 300, '', true)");
    test('point de caisse VALIDÉ : l\'arrêt n\'est pas modifié (statut « point_caisse_valide »)', r.ok && r.tournees[0].statut === 'point_caisse_valide' && (await stopAvant('#N1')).produit === 'Ancien libellé', r);
    await lignesDe('#N1', [{ produitId: 'pn', qte: 2 }], 600);
    r = await rpc('admin', "public.liv_resync_commande_livree('#N1', true)");
    test('point de caisse VALIDÉ : la resynchronisation des pièces est refusée (achats et dépenses ne peuvent plus bouger)', r.erreur === 'point_caisse_valide' && (await pieces('#N1')).length === 1, r);
    r = await rpc('admin', "public.liv_resync_commande_livree('#N1', false)");
    test('… l\'aperçu le dit (point_caisse_valide = vrai)', r.point_caisse_valide === true && r.etat === 'pieces_a_refaire', r);
  } else {
    test('validation du point de caisse de T1 (préparation du test)', false, 'insertion refusée');
  }

  // (avis Codex sur a6f8cc0) libellé seul différent : signalé quand l'appli donne le libellé attendu ; sans libellé, pas de comparaison
  r = await rpc('admin', "public.liv_resync_commande_livree('#R1', false, $1)", ['(+1 autre)']);
  test('libellé identique : aucun écart de libellé', r.arrets.every((a) => a.ecart_produit === false), r.arrets);
  r = await rpc('admin', "public.liv_resync_commande_livree('#R1', false, $1)", ['Autre libellé fictif']);
  test('libellé différent (prix et paiement identiques) : écart de libellé signalé', r.arrets.some((a) => a.ecart_produit === true && a.produit_commande === 'Autre libellé fictif'), r.arrets);
  r = await rpc('admin', "public.liv_resync_commande_livree('#R1', false)");
  test('sans libellé fourni : pas de comparaison (aucun écart de libellé inventé)', r.arrets.every((a) => a.ecart_produit === false), r.arrets);
  // (avis Codex sur a6f8cc0, P1) la tournée est verrouillée avant la lecture de ses arrêts
  test('la synchronisation de l\'arrêt verrouille la tournée avant de la lire (contrôle du code : deux sessions simultanées non simulables sur la base jetable à une connexion)',
    /where x\.stops::jsonb @> jsonb_build_array\(jsonb_build_object\('cmdId', p_cmd\)\) order by x\.id for update loop/.test((await un(P, "select pg_get_functiondef('public.liv_arret_synchroniser(text, numeric, text, boolean)'::regprocedure) as d")).d));
  // (avis Codex sur b94c764, point 3) les deux fonctions prennent le verrou consultatif de la validation du point de caisse avant de lire l'état « validé »
  const defs = [(await un(P, "select pg_get_functiondef('public.liv_resync_commande_livree(text, boolean, text)'::regprocedure) as d")).d, (await un(P, "select pg_get_functiondef('public.liv_arret_synchroniser(text, numeric, text, boolean)'::regprocedure) as d")).d];
  test('verrou consultatif des tournées (celui de la validation de caisse) pris avant la lecture de l\'état validé, dans les deux fonctions (contrôle du code)',
    defs.every((d) => /interne\.l038b_verrouiller\(array\(select/.test(d)) && defs[0].indexOf('l038b_verrouiller') < defs[0].indexOf('l038b_validee'), defs.map((d) => d.indexOf('l038b_verrouiller')));
  // commande livrée SANS pièces : signalée par l'état « sans_pieces » (aucune action automatique : pas d'achat rétroactif)
  await q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison) values ('#S1', 'Client fictif', '[{\"produitId\":\"ps\",\"qte\":1}]'::jsonb, 100, 'Livreur-A', 'RANOU', 'livré', $1)", [AUJ]);
  r = await rpc('admin', "public.liv_resync_commande_livree('#S1', false)");
  test('livrée sans aucune pièce : état « sans_pieces » signalé', r.ok && r.etat === 'sans_pieces' && r.pieces === 0, r);
  r = await rpc('admin', "public.liv_resync_commande_livree('#S1', true)");
  test('… et rien n\'est créé ni acheté en l\'appliquant', r.ok && (await pieces('#S1')).length === 0 && (await nb("public.achats_fournisseur where cmd_id = '#S1'")) === 0, r);

  // ===================================================================================================================
  console.log('\n9. PÉRIMÈTRE');
  await q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison) values ('#X1', 'Client fictif', '[{\"produitId\":\"pm\",\"qte\":1}]'::jsonb, 100, 'Livreur-A', 'GLS', 'livré', $1)", [AUJ]);
  r = await rpc('admin', "public.liv_resync_commande_livree('#X1', true)");
  test('livraison GLS : hors périmètre, rien d\'écrit', r.erreur === 'hors_perimetre', r);
  await cmd('#X2', [{ produitId: 'pm', qte: 1 }], 100);
  r = await rpc('admin', "public.liv_resync_commande_livree('#X2', true)");
  test('commande pas livrée : refusée', r.erreur === 'pas_livree', r);
  r = await rpc('admin', "public.liv_resync_commande_livree('#NEANT', true)");
  test('commande inconnue : refusée', r.erreur === 'commande_introuvable', r);
  r = await rpc('livreur', "public.liv_resync_commande_livree('#R1', true)");
  test('livreur refusé', r.erreur === 'admin_requis', r);

  // ===================================================================================================================
  console.log('\n10. ÉCHEC À MI-CHEMIN : tout est annulé');
  await q(P, "update public.produits set stock = 2 where id = 'pm'");
  await cmd('#F1', [{ produitId: 'pm', qte: 1 }], 400);
  e = await livrer('#F1');
  await lignesDe('#F1', [{ produitId: 'pm', qte: 1 }, { produitId: 'pt', qte: 1 }], 480);
  await q(P, "update public.parametres set valeur = '0' where cle = 'livreur_auto_actif'");   // interrupteur éteint : la relivraison serait refusée par la garde
  const avant = { cyc: (await pieces('#F1'))[0].cycle, st: await stock('pm') };
  r = await rpc('admin', "public.liv_resync_commande_livree('#F1', true)");
  test('refus de la base : réponse claire « rien_modifie », commande toujours livrée', r.ok === false && r.rien_modifie === true && (await un(P, "select statut from public.commandes where id = '#F1'")).statut === 'livré', r);
  test('… cycle et stock exactement comme avant', (await pieces('#F1'))[0].cycle === avant.cyc && (await stock('pm')) === avant.st && (await un(P, "select stock_deduit from public.commandes where id = '#F1'")).stock_deduit === true);
  await q(P, "update public.parametres set valeur = '1' where cle = 'livreur_auto_actif'");

  // ===================================================================================================================
  console.log('\n11. RETOUR ARRIÈRE PUIS RÉINSTALLATION');
  err = await appliquer(lire('retours/057_resync_commande_livree_retour.sql'));
  test('retour arrière appliqué', err === null, err);
  test('fonctions de la 057 retirées', (await un(P, "select to_regprocedure('public.liv_resync_commande_livree(text, boolean, text)') as f")).f === null && (await un(P, "select to_regprocedure('interne.l057_reconcilier_pieces(text)') as f")).f === null);
  test('déclencheur de réalignement retiré', (await nb("pg_trigger where tgname = 'achats_aligner_cout_057'")) === 0);
  e1 = await echec('admin', 'select 1');
  test('la préparation de la 044 est rendue (plus de réconciliation)', !/l057/.test((await un(P, "select pg_get_functiondef('interne.l044_preparer(text)'::regprocedure) as d")).d));
  test('la garde de pieces_couts est celle de la 055 (plus de marqueur l057)', !/l057/.test((await un(P, "select pg_get_functiondef('interne.l053_pieces_couts_garde()'::regprocedure) as d")).d));
  test('les données ne sont pas touchées par le retour (pièces, journal)', (await pieces('#G1')).length === 3 && (await nb("public.drop_journal where action = 'cout_realigne'")) === 1);
  err = await appliquer(lireMigration('057_resync_commande_livree.sql'));
  test('057 réinstallée', err === null, err);

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
