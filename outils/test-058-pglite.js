// Banc RÉEL de la migration 058 (resynchronisation d'une commande livrée dont la ligne texte libre vient d'être reliée : pièce au coût « inconnu » déjà figé)
// sur base PostgreSQL JETABLE EN MÉMOIRE (@electric-sql/pglite 0.2.17). VALEURS FICTIVES (dépôt PUBLIC). Usage : node outils/test-058-pglite.js
// Schéma : relevé de la vraie base (banc 041), puis 004 … 049, 053, 054, 055, puis 057 ; scénarios « livraison annulée puis lignes corrigées » et « pièce retirée déjà payée » rejoués avec des données fictives.
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 058 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 057 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 058 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
const lire = (f) => fs.readFileSync(path.join(racine, 'supabase', f), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 058 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { RELEVE, SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 058 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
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
  console.log('\n3. INSTALLATION DE LA 057 SEULE (état actuel de la base en service)');
  let err = await appliquer(lireMigration('057_resync_commande_livree.sql'));
  test('057 appliquée telle quelle', err === null, err);
  err = await appliquer(lireMigration('057_resync_commande_livree.sql'));
  test('rien n\'a été modifié par l\'installation (#G0 toujours à 2 pièces, 1 dérogation)', (await pieces('#G0')).length === 2 && (await derog('#G0')) === 1);

  // ===================================================================================================================
  console.log('\n4. REPRODUCTION DU DÉFAUT RÉEL (#2441) AVEC LA 057 SEULE : ligne texte libre livrée, puis reliée au catalogue');
  await q(P, "update public.produits set stock = 5 where id in ('pm', 'ps')");
  const LIBRE = [{ produitId: '_custom_Ensemble libre fictif', produit: 'Ensemble libre fictif', qte: 1 }];
  const RELIEE = [{ produitId: 'pm', produit: 'Ensemble libre fictif', qte: 1 }];
  await cmd('#C1', LIBRE, 199);
  e = await livrer('#C1');
  const pC0 = await pieces('#C1');
  const cC0 = await q(P, 'select * from public.pieces_couts where cmd_id = $1', ['#C1']);
  console.log('   (état de départ #C1 : pièces=' + JSON.stringify(pC0.map((p) => [p.produit_id, p.provenance, p.cycle, p.livraison])) + ' coûts=' + JSON.stringify(cC0.map((c) => [c.source, c.cout_ht])) + ' dérog=' + (await derog('#C1')) + ' err=' + e + ')');
  test('#C1 livrée sur une ligne texte libre : 1 pièce SANS produit relié et un coût figé « inconnu » (état réel de #2441)', pC0.length === 1 && pC0[0].produit_id === null && cC0.length === 1 && cC0[0].source === 'inconnu' && cC0[0].cout_ht === null, { pC0, cC0, e });
  await lignesDe('#C1', RELIEE, 199);                              // l'administrateur relie la ligne au catalogue
  r = await rpc('admin', "public.liv_resync_commande_livree('#C1', false)");
  test('aperçu : « pieces_a_refaire » (la ligne est reliée, la pièce ne l\'est pas)', r.ok && r.etat === 'pieces_a_refaire', r);
  const stPm0 = await stock('pm');
  r = await rpc('admin', "public.liv_resync_commande_livree('#C1', true)");
  const pC1 = await pieces('#C1');
  test('DÉFAUT REPRODUIT (057 seule) : la resynchronisation n\'a PAS refait les pièces — la pièce reste sans produit', pC1.length === 1 && pC1[0].produit_id === null, { r, pC1 });
  test('DÉFAUT REPRODUIT : refus « pieces_couts_piece_id_fkey » enregistré dans une dérogation automatique', (await nb("public.drop_derogations d where d.cmd_id = '#C1' and d.motif like '%pieces_couts_piece_id_fkey%'")) >= 1);
  test('(la commande, elle, n\'a pas bougé : toujours livrée, stock inchangé)', (await un(P, "select statut from public.commandes where id = '#C1'")).statut === 'livré' && (await stock('pm')) === stPm0);

  // ===================================================================================================================
  console.log('\n5. INSTALLATION DE LA 058 (deux fois)');
  err = await appliquer(lireMigration('058_resync_piece_cout_inconnu.sql'));
  test('058 appliquée telle quelle', err === null, err);
  err = await appliquer(lireMigration('058_resync_piece_cout_inconnu.sql'));
  test('… et une seconde fois (rejouable)', err === null, err);

  // ===================================================================================================================
  console.log('\n6. CORRECTIF : MÊME COMMANDE (#C1), MÊME ACTION, DÉSORMAIS RÉUSSIE');
  const stPm1 = await stock('pm');
  r = await rpc('admin', "public.liv_resync_commande_livree('#C1', true)");
  const pC2 = await pieces('#C1');
  test('resynchronisation réussie : « livré » conservé, pièce reliée au produit', r.ok && pC2.length === 1 && pC2[0].produit_id === 'pm' && (await un(P, "select statut from public.commandes where id = '#C1'")).statut === 'livré', { r, pC2 });
  test('pièce confirmée (livrée) sur le dépôt, au nouveau cycle, empreinte à jour', pC2[0].livraison === 'livree' && pC2[0].provenance === 'depot' && pC2[0].cycle > pC1[0].cycle, pC2);
  test('stock du matelas retiré UNE fois (5 → 4)', (await stock('pm')) === stPm1 - 1 && r.stock_deduit_apres === true, { st: await stock('pm'), stPm1, r });
  const cC2 = await q(P, "select * from public.pieces_couts where cmd_id = '#C1' order by fige_at, piece_id");
  test('coût figé du nouveau cycle = prix de revient du produit (150), l\'ancien « inconnu » reste en trace (aucune suppression)', cC2.some((c) => Number(c.cout_ht) === 150) && cC2.some((c) => c.source === 'inconnu'), cC2);
  test('l\'ancienne pièce n\'est pas supprimée : mise de côté', (await nb("public.commande_pieces where cmd_id like '~#C1~%'")) === 1);
  r = await rpc('admin', "public.liv_resync_commande_livree('#C1', false)");
  test('aperçu suivant : « a_jour »', r.etat === 'a_jour' && r.structure_conforme === true, r);
  r = await rpc('admin', "public.liv_resync_commande_livree('#C1', true)");
  test('appliquer de nouveau : rien n\'est refait (idempotent, stock inchangé)', r.ok && (await stock('pm')) === stPm1 - 1 && (await pieces('#C1'))[0].cycle === pC2[0].cycle, r);

  // ===================================================================================================================
  console.log('\n7. NON-RÉGRESSION : commande jamais livrée, pièces jamais déclarées, sans coût figé → redécoupage automatique comme avant');
  await cmd('#C2', [{ produitId: 'pm', qte: 1 }], 400);
  await lignesDe('#C2', [{ produitId: 'pm', qte: 1 }, { produitId: 'ps', qte: 1 }], 500);
  e = await livrer('#C2');
  const pC3 = await pieces('#C2');
  test('#C2 : livrée, 2 pièces (découpage refait sur les lignes actuelles), aucune dérogation', e === null && pC3.length === 2 && (await derog('#C2')) === 0, { e, pC3 });

  // ===================================================================================================================
  console.log('\n8. RETOUR ARRIÈRE PUIS RÉINSTALLATION');
  err = await appliquer(lire('retours/058_resync_piece_cout_inconnu_retour.sql'));
  test('retour arrière appliqué', err === null, err);
  test('préparation rendue à la version 057 (plus de test sur les coûts figés)', !/058/.test((await un(P, "select pg_get_functiondef('interne.l044_preparer(text)'::regprocedure) as d")).d) && /l057_reconcilier_pieces/.test((await un(P, "select pg_get_functiondef('interne.l044_preparer(text)'::regprocedure) as d")).d));
  test('les données ne sont pas touchées par le retour (#C1 : pièce reliée, cycle inchangé)', (await pieces('#C1'))[0].produit_id === 'pm');
  err = await appliquer(lireMigration('058_resync_piece_cout_inconnu.sql'));
  test('058 réinstallée', err === null, err);

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
