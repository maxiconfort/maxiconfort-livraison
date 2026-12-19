// Banc de test RÉEL de la migration 052 (SAV échange structuré) sur une base PostgreSQL JETABLE EN MÉMOIRE (pglite 0.2.17). Usage : node outils/test-052-pglite.js
// colonne) sur une base PostgreSQL JETABLE, EN MÉMOIRE (@electric-sql/pglite 0.2.17 : rien n'est écrit sur le disque, aucune
// connexion à la vraie base). Usage : node outils/test-050-pglite.js   (SAUTER_PGLITE=1 : « SAUTÉ », ne vaut jamais preuve)
// VALEURS FICTIVES uniquement (dépôt PUBLIC). Schéma : relevé de la vraie base repris du banc d'intégration de la 041, garde du
// livreur de la 019, puis 004 … 045 (en service ou à venir) et les 048 et 049 de la caisse, et la 050 (deux fois), puis son RETOUR ARRIÈRE et une nouvelle application.
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 052 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 050 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 052 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det).slice(0, 400) : '')); } };

const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 052 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 052 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
  const db = new PGlite();
  const SESS = { admin: ['admin', ''], collab: ['collab', ''], livreur: ['livreur', 'livreur-a'], livreurB: ['livreur', 'livreur-b'], aucune: ['', ''] };
  async function contexte(qui) {
    await db.exec('reset role');
    const s = SESS[qui] || ['', ''];
    await db.query("select set_config('l41i.session_role', $1, false), set_config('l41i.session_livreur', $2, false)", s);
    if (qui === 'proprio') await db.exec('set role l41i_postgres'); else await db.exec('set role anon');
  }
  async function q(qui, sql, params) { await contexte(qui); try { return (await db.query(sql, params || [])).rows; } finally { await db.exec('reset role'); } }
  async function echec(qui, sql, params) { await contexte(qui); try { await db.query(sql, params || []); return null; } catch (e) { return String(e && e.message || e); } finally { await db.exec('reset role'); } }
  const un = async (qui, sql, params) => (await q(qui, sql, params))[0];
  const P = 'proprio';
  const ajouter = async (qui, cmd, e) => (await un(qui, 'select public.ajouter_report($1, $2::jsonb) as r', [cmd, JSON.stringify(e)])).r;
  const reports = async (id) => (await un(P, 'select reports from public.commandes where id = $1', [id])).reports;
  const E = (id, plus) => Object.assign({ id, type: 'report', de: '2026-12-12', vers: null, quand: '2026-12-12T18:00:00.000Z', tournee: 'T12', par: { role: 'livreur', nom: 'Nom fictif' } }, plus || {});

  // =========================================================================================================================
  console.log('\n1. SCHÉMA RELEVÉ, MIGRATIONS 004 → 045, 048, 049, PUIS 050 (deux fois)');
  await db.exec(SQL_ROLES);
  await db.exec('set role l41i_postgres');
  await db.exec(SQL_BASE);
  const m019 = lireMigration('019_incident_cles_2026-09-27.sql');
  const iG = m019.indexOf('create or replace function public._garde_livreur_commandes()');
  const fG = m019.indexOf('for each row execute function public._garde_livreur_commandes();', iG);
  await db.exec(m019.slice(iG, fG) + 'for each row execute function public._garde_livreur_commandes();');
  await db.exec('alter table public.commandes add column if not exists gls_livraison_etat text; alter table public.commandes add column if not exists gls_livraison_detail text; alter table public.commandes add column if not exists litige_statut text;');
  await db.exec(`insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison) values
    ('#ANCIENNE', 'Client fictif', '[{"produit":"Article fictif","qte":1}]'::jsonb, 100, 'Livreur-A', 'RANOU', 'reporté', '2026-12-01')`);
  let arret = false;
  for (const m of ['004_add_composants_to_produits.sql', '020_depenses_livreur_restreint.sql', '024_stock_correspondance.sql', '025_stock_comptage_fiabilite.sql',
                   '031_ancienne_offre.sql', '038b_depenses_verrou_caisse_validee.sql', '039_arrivages_prix_revient.sql', '040_deduction_stock_serveur.sql',
                   '041_dropshipping_provenance.sql', '042_livre_garde_non_concernee.sql', '043_tournees_ordre_ecritures.sql', '044_livreur_automatique.sql',
                   '045_encaissements_gls.sql', '048_caisse_achat_paye_reel.sql', '049_enlevement_paye_reel.sql', '050_suivi_reports.sql', '052_sav_echange.sql', '052_sav_echange.sql']) {
    let err = null; try { await db.exec(lireMigration(m)); } catch (e) { err = e.message; }
    if (m.startsWith('052') || err) test('migration ' + m + ' appliquée telle quelle', err === null, err);
    if (err) { arret = true; break; }
  }
  await db.exec('reset role');
  if (arret) { console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }
  // =========================================================================================================================
  console.log('\n2. DONNÉES FICTIVES');
  await q(P, `insert into public.produits (id, nom, cat, dim, prix, stock) values ('pm90', 'Matelas fictif 90x190', 'matelas', '90x190', 209, 10), ('pe140', 'Ensemble fictif 140x190', 'ensemble', '140x190', 259, 20)`);
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pm90', 80, 'CUMP')");
  await q(P, `insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, ref_marketplace, origine) values
    ('#2264', 'Client fictif', '[{"produit":"Ensemble fictif 90x190","qte":1}]'::jsonb, 400, 'Livreur-A', 'RANOU', 'livré', '2026-12-10', '2264', 'Appel direct'),
    ('#SAV1234567', 'Client fictif', '[{"produitId":"pe140","produit":"Ensemble fictif 140x190","qte":1,"prixUnit":0}]'::jsonb, 120.27, 'Livreur-A', 'RANOU', 'en-attente', '2026-12-20', '#2264', 'SAV - Échange'),
    ('#SAV7654321', 'Client fictif', '[{"produitId":"pe140","qte":1,"prixUnit":60}]'::jsonb, 50, 'Livreur-A', 'RANOU', 'en-attente', '2026-12-20', '#AUTRE', 'SAV - Échange')`);
  const enr = async (qui, sav, orig, rp, lib, qte, cr, lp, pl, fr, ret) => (await un(qui, 'select public.liv_sav_echange_enregistrer($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as r', [sav, orig, rp, lib, qte, cr, lp, pl, fr, ret])).r;
  const stock = async (id) => (await un(P, 'select stock from public.produits where id = $1', [id])).stock;

  console.log('\n3. ENREGISTREMENT');
  let r = await enr('livreur', '#SAV1234567', '#2264', 'pm90', 'Matelas 90x190 non ouvert', 1, 178.63, 'pe140', 259, 39.90, 'a_remettre');
  test('livreur : refusé (droits)', r.ok === false && r.erreur === 'droits_insuffisants', r);
  r = await enr('aucune', '#SAV1234567', '#2264', 'pm90', 'x', 1, 178.63, 'pe140', 259, 39.90, 'a_remettre');
  test('sans session : refusé', r.ok === false && r.erreur === 'session_requise', r);
  r = await enr('admin', '#SAV1234567', '#2264', 'pm90', 'Matelas 90x190 non ouvert', 1, 178.63, 'pe140', 259, 30, 'a_remettre');
  test('montant incohérent avec le prix de la commande SAV : refusé, rien écrit', r.ok === false && r.erreur === 'montant_incoherent' && (await un(P, 'select count(*)::int n from public.sav_echanges')).n === 0, r);
  r = await enr('admin', '#SAV7654321', '#2264', 'pm90', 'x', 1, 10, 'pe140', 60, 0, 'a_remettre');
  test('SAV lié à une autre commande d\'origine : refusé', r.ok === false && r.erreur === 'origine_differente', r);
  r = await enr('admin', '#SAV1234567', '#2264', 'pm90', 'Matelas', 1, 500, 'pe140', 259, 39.90, 'a_remettre');
  test('crédit supérieur à la commande d\'origine : refusé', r.ok === false && r.erreur === 'credit_superieur_commande', r);
  r = await enr('admin', '#SAV1234567', '#2264', '', 'Sommier monté', 1, 178.63, 'pe140', 259, 39.90, 'a_remettre');
  test('retour « à remettre » sans fiche de produit repris : refusé', r.ok === false && r.erreur === 'produit_repris_requis', r);
  r = await enr('admin', '#SAV1234567', '#2264', 'pm90', 'Matelas 90x190 non ouvert', 1, 178.63, 'pe140', 259, 39.90, 'a_remettre');
  test('échange enregistré (259 + 39,90 − 178,63 = 120,27) : CA produit 80,37 et frais 39,90 séparés', r.ok === true && r.ca_produit_ttc === 80.37 && r.frais_ttc === 39.9, r);
  r = await enr('collab', '#SAV1234567', '#2264', 'pm90', 'Matelas 90x190 non ouvert', 1, 178.63, 'pe140', 259, 39.90, 'a_remettre');
  test('rejeu identique : mise à jour sans doublon', r.ok === true && (await un(P, 'select count(*)::int n from public.sav_echanges')).n === 1, r);

  console.log('\n4. RETOUR EN STOCK');
  r = (await un('admin', "select public.liv_sav_retour_stock('#SAV1234567') as r")).r;
  test('SAV pas encore livré : aucun retour en stock', r.ok === false && r.erreur === 'sav_pas_livre' && await stock('pm90') === 10, r);
  await q(P, "update public.commandes set statut = 'livré' where id = '#SAV1234567'");
  r = (await un('livreur', "select public.liv_sav_retour_stock('#SAV1234567') as r")).r;
  test('livreur : refusé', r.ok === false && r.erreur === 'droits_insuffisants' && await stock('pm90') === 10, r);
  r = (await un('admin', "select public.liv_sav_retour_stock('#SAV1234567') as r")).r;
  test('SAV livré : matelas repris remis en stock (+1), exactement une fois', r.ok === true && r.deja === false && await stock('pm90') === 11, r);
  r = (await un('admin', "select public.liv_sav_retour_stock('#SAV1234567') as r")).r;
  test('rejeu : « deja », stock inchangé (jamais de double retour)', r.ok === true && r.deja === true && await stock('pm90') === 11, r);
  const ops = await q(P, "select count(*)::int n from public.stock_operations where cle = 'sav-#SAV1234567-retour'");
  test('une seule opération de stock au journal, clé idempotente', ops[0].n === 1, ops);
  r = await enr('admin', '#SAV1234567', '#2264', 'pm90', 'Matelas', 1, 178.63, 'pe140', 259, 39.90, 'a_remettre');
  test('échange modifié après remise en stock : refusé', r.ok === false && r.erreur === 'retour_deja_remis', r);
  await q(P, "update public.sav_echanges set retour_stock = 'a_remettre', retour_at = null where cmd_sav = '#SAV1234567'");
  r = (await un('admin', "select public.liv_sav_retour_etat('#SAV1234567', 'a_controler') as r")).r;
  test('sommier monté : état « à contrôler », jamais remis automatiquement', r.ok === true && r.retour_stock === 'a_controler', r);
  r = (await un('admin', "select public.liv_sav_retour_stock('#SAV1234567') as r")).r;
  test('état « à contrôler » : retour en stock refusé', r.ok === false && r.erreur === 'retour_non_remettable' && await stock('pm90') === 11, r);
  await q(P, "update public.sav_echanges set retour_stock = 'remis', retour_at = now() where cmd_sav = '#SAV1234567'");

  console.log('\n4 bis. ENSEMBLE REPRIS : retour par les COMPOSANTS (avis natif P1 sur 5bb29d2)');
  await q(P, `insert into public.produits (id, nom, cat, dim, prix, stock, composants) values ('pc1', 'Matelas composant fictif', 'matelas', '120x190', 150, 3, '[]'::jsonb), ('pc2', 'Sommier composant fictif', 'sommier', '120x190', 90, 4, '[]'::jsonb)`);
  await q(P, `insert into public.produits (id, nom, cat, dim, prix, stock, composants) values ('pens', 'Ensemble fictif 120x190', 'ensemble', '120x190', 259, 0, '[{"id":"pc1","qte":1},{"id":"pc2","qte":1}]'::jsonb), ('pbad', 'Ensemble cassé fictif', 'ensemble', '120x190', 259, 0, '[{"id":"pc1","qte":1},{"id":"inexistant","qte":1}]'::jsonb)`);
  await q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, ref_marketplace, origine) values ('#2265', 'Client fictif', '[]'::jsonb, 400, 'Livreur-A', 'RANOU', 'livré', '2026-12-10', '2265', 'Appel direct'), ('#2266', 'Client fictif', '[]'::jsonb, 100, 'Livreur-A', 'RANOU', 'livré', '2026-12-10', '2266', 'Appel direct')");
  await q(P, `insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, ref_marketplace, origine) values
    ('#SAV3333333', 'Client fictif', '[{"produitId":"pe140","qte":1,"prixUnit":150}]'::jsonb, 50, 'Livreur-A', 'RANOU', 'livré', '2026-12-21', '#2265', 'SAV - Échange'),
    ('#SAV4444444', 'Client fictif', '[{"produitId":"pe140","qte":1,"prixUnit":150}]'::jsonb, 50, 'Livreur-A', 'RANOU', 'livré', '2026-12-21', '#2265', 'SAV - Échange')`);
  r = await enr('admin', '#SAV3333333', '#2265', 'pens', 'Ensemble 120x190 repris', 1, 100, 'pe140', 150, 0, 'a_remettre');
  test('ensemble : échange enregistré', r.ok === true, r);
  r = (await un('admin', "select public.liv_sav_retour_stock('#SAV3333333') as r")).r;
  test('ensemble repris : les COMPOSANTS rentrent en stock (+1 chacun), pas la fiche ensemble', r.ok === true && await stock('pc1') === 4 && await stock('pc2') === 5 && await stock('pens') === 0, r);
  r = (await un('admin', "select public.liv_sav_retour_stock('#SAV3333333') as r")).r;
  test('rejeu : « deja », composants inchangés', r.ok === true && r.deja === true && await stock('pc1') === 4 && await stock('pc2') === 5, r);
  r = await enr('admin', '#SAV4444444', '#2265', 'pbad', 'Ensemble cassé repris', 1, 100, 'pe140', 150, 0, 'a_remettre');
  const eb = await echec('admin', "select public.liv_sav_retour_stock('#SAV4444444')");
  test('composant introuvable : TOUT est annulé (exception), aucun composant remis, échange toujours « à remettre »', eb !== null && await stock('pc1') === 4
    && (await un(P, "select retour_stock from public.sav_echanges where cmd_sav = '#SAV4444444'")).retour_stock === 'a_remettre', eb);

  // avis chatgpt-review sur 6187408 : composant sans identifiant, cohérence produit/prix, coût figé
  await q(P, `insert into public.produits (id, nom, cat, dim, prix, stock, composants) values ('pnoid', 'Ensemble composant sans id', 'ensemble', '120x190', 259, 0, '[{"id":"pc1","qte":1},{"qte":1}]'::jsonb)`);
  await q(P, `insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, ref_marketplace, origine) values
    ('#SAV5555555', 'Client fictif', '[{"produitId":"pe140","qte":1,"prixUnit":150}]'::jsonb, 50, 'Livreur-A', 'RANOU', 'livré', '2026-12-21', '#2265', 'SAV - Échange')`);
  r = await enr('admin', '#SAV5555555', '#2265', 'pnoid', 'Ensemble composant sans id', 1, 100, 'pe140', 150, 0, 'a_remettre');
  const en = await echec('admin', "select public.liv_sav_retour_stock('#SAV5555555')");
  test('composant sans identifiant : TOUT refusé (exception), pc1 inchangé, échange toujours « à remettre »', en !== null && await stock('pc1') === 4
    && (await un(P, "select retour_stock from public.sav_echanges where cmd_sav = '#SAV5555555'")).retour_stock === 'a_remettre', en);
  r = await enr('admin', '#SAV5555555', '#2265', 'pm90', 'x', 1, 100, 'pc1', 150, 0, 'a_remettre');
  test('produit livré qui n\'est pas une ligne de la commande SAV : refusé', r.ok === false && r.erreur === 'produit_livre_hors_commande', r);
  r = await enr('admin', '#SAV5555555', '#2265', 'pm90', 'x', 1, 50, 'pe140', 100, 0, 'a_remettre');
  test('prix livré ni celui de la ligne ni celui de la fiche : refusé', r.ok === false && r.erreur === 'prix_livre_incoherent', r);
  // avis chatgpt-review sur a04c07d : cumul des crédits par commande d'origine ; « à contrôler » exige une fiche
  await q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, ref_marketplace, origine) values ('#SAV6666666', 'Client fictif', '[{\"produitId\":\"pe140\",\"qte\":1,\"prixUnit\":259}]'::jsonb, 199, 'Livreur-A', 'RANOU', 'en-attente', '2026-12-22', '#2266', 'SAV - Échange'), ('#SAV6666667', 'Client fictif', '[{\"produitId\":\"pe140\",\"qte\":1,\"prixUnit\":259}]'::jsonb, 209, 'Livreur-A', 'RANOU', 'en-attente', '2026-12-22', '#2266', 'SAV - Échange'), ('#SAV6666668', 'Client fictif', '[{\"produitId\":\"pe140\",\"qte\":1,\"prixUnit\":259}]'::jsonb, 219, 'Livreur-A', 'RANOU', 'en-attente', '2026-12-22', '#2266', 'SAV - Échange')");
  r = await enr('admin', '#SAV6666666', '#2266', 'pc1', 'Matelas', 1, 60, 'pe140', 259, 0, 'a_remettre');
  test('premier SAV de la commande d\'origine (100 €) : crédit 60 accepté', r.ok === true, r);
  r = await enr('admin', '#SAV6666667', '#2266', 'pc1', 'Matelas', 1, 50, 'pe140', 259, 0, 'a_remettre');
  test('CUMUL : 2e SAV de la même origine, 60 + 50 > 100 : refusé', r.ok === false && r.erreur === 'credit_cumule_superieur_commande', r);
  await q(P, "update public.commandes set statut = 'annulé' where id = '#SAV6666666'");
  r = await enr('admin', '#SAV6666667', '#2266', 'pc1', 'Matelas', 1, 50, 'pe140', 259, 0, 'a_remettre');
  test('échange ANNULÉ avant livraison : son crédit ne compte plus dans le cumul (50 accepté)', r.ok === true, r);
  await q(P, "update public.commandes set statut = 'en-attente' where id = '#SAV6666666'");
  await enr('admin', '#SAV6666667', '#2266', 'pc1', 'Matelas', 1, 50, 'pe140', 259, 0, 'a_remettre');
  await q(P, "delete from public.sav_echanges where cmd_sav = '#SAV6666667'");
  r = await enr('admin', '#SAV6666668', '#2266', 'pc1', 'Matelas', 1, 40, 'pe140', 259, 0, 'a_remettre');
  test('2e SAV dans la limite (60 + 40 = 100) : accepté ; re-enregistrer le 1er (60) ne compte pas son propre crédit deux fois', r.ok === true
    && (await enr('admin', '#SAV6666666', '#2266', 'pc1', 'Matelas', 1, 60, 'pe140', 259, 0, 'a_remettre')).ok === true, r);
  r = await enr('admin', '#SAV6666666', '#2266', '', 'Sommier à contrôler', 1, 0, 'pe140', 259, 0, 'a_controler');
  test('« à contrôler » sans fiche : refusé (il ne pourrait jamais être remis en stock)', r.ok === false && r.erreur === 'produit_repris_requis', r);
  // avis chatgpt-review sur 9f79c6d : produit et quantité repris rapprochés de la commande d'origine
  await q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, ref_marketplace, origine) values ('#2267', 'Client fictif', '[{\"produitId\":\"pm90\",\"qte\":1}]'::jsonb, 300, 'Livreur-A', 'RANOU', 'livré', '2026-12-10', '2267', 'Appel direct'), ('#SAV7777777', 'Client fictif', '[{\"produitId\":\"pe140\",\"qte\":1,\"prixUnit\":259}]'::jsonb, 259, 'Livreur-A', 'RANOU', 'en-attente', '2026-12-22', '#2267', 'SAV - Échange'), ('#SAV7777778', 'Client fictif', '[{\"produitId\":\"pe140\",\"qte\":1,\"prixUnit\":259}]'::jsonb, 259, 'Livreur-A', 'RANOU', 'en-attente', '2026-12-22', '#2267', 'SAV - Échange')");
  r = await enr('admin', '#SAV7777777', '#2267', 'pc1', 'Produit jamais vendu', 1, 0, 'pe140', 259, 0, 'a_remettre');
  test('produit repris absent de la commande d\'origine : refusé', r.ok === false && r.erreur === 'produit_repris_hors_origine', r);
  r = await enr('admin', '#SAV7777777', '#2267', 'pm90', 'Matelas vendu', 2, 0, 'pe140', 259, 0, 'a_remettre');
  test('quantité reprise supérieure à la quantité vendue (2 > 1) : refusée', r.ok === false && r.erreur === 'quantite_reprise_superieure_origine', r);
  r = await enr('admin', '#SAV7777777', '#2267', 'pm90', 'Matelas vendu', 1, 0, 'pe140', 259, 0, 'a_remettre');
  test('produit vendu, quantité 1 : accepté', r.ok === true, r);
  r = await enr('admin', '#SAV7777778', '#2267', 'pm90', 'Matelas vendu', 1, 0, 'pe140', 259, 0, 'a_remettre');
  test('quantité CUMULÉE sur deux SAV de la même origine (1 + 1 > 1) : refusée', r.ok === false && r.erreur === 'quantite_reprise_superieure_origine', r);
  console.log('\n5. AJUSTEMENT DE CA ET COÛT RÉCUPÉRÉ');
  await q(P, "update public.commandes set date_livraison = '2026-12-20' where id = '#SAV1234567'");
  r = (await un('collab', "select public.liv_sav_ajustement('2026-12-01', '2026-12-20') as r")).r;
  test('ajustement réservé à l\'administrateur', r.ok === false && r.erreur === 'droits_insuffisants', r);
  r = (await un('admin', "select public.liv_sav_ajustement('2026-12-01', '2026-12-20') as r")).r;
  test('ajustement de CA : produit 80,37 TTC, frais 39,90 à part ; CA de la commande d\'origine non touché', r.ok === true && r.ca_produit_ttc === 80.37 && r.frais_ttc === 39.9 && r.lignes.length === 1
    && (await un(P, "select prix from public.commandes where id = '#2264'")).prix == 400, r);
  test('coût du repris récupéré (remis en stock, revient 80 HT ; l ensemble repris sans revient connu = 1 inconnu, compté à la date du retour)', r.cout_repris_recupere_ht === 80 && r.cout_repris_inconnu === 1, r);
  r = (await un('admin', "select public.liv_sav_ajustement('2026-11-01', '2026-11-30') as r")).r;
  test('hors période : rien', r.ok === true && r.lignes.length === 0 && r.ca_produit_ttc === 0, r);
  r = (await un('admin', "select public.liv_sav_ajustement('xx', '2026-11-30') as r")).r;
  test('période invalide : refusée', r.ok === false && r.erreur === 'periode_invalide', r);
  const ro = await q(P, "select relrowsecurity from pg_class where oid = 'public.sav_echanges'::regclass");
  test('table protégée (RLS) et fermée aux accès directs', ro[0].relrowsecurity === true && (await echec('admin', 'select * from public.sav_echanges')) !== null);

  // coût FIGÉ au retour : un changement ultérieur du prix de revient ne réécrit pas le passé
  const av = (await un('admin', "select (public.liv_sav_ajustement('2026-12-01', '2026-12-20')::jsonb ->> 'cout_repris_recupere_ht')::numeric as c")).c;
  await q(P, "update public.produits_revient set prix_revient_ht = 999 where produit_id = 'pm90'");
  const ap = (await un('admin', "select (public.liv_sav_ajustement('2026-12-01', '2026-12-20')::jsonb ->> 'cout_repris_recupere_ht')::numeric as c")).c;
  test('coût récupéré STABLE après changement du prix de revient (figé au retour)', Number(av) === Number(ap) && Number(av) >= 80, { av, ap });
  await q(P, "update public.produits_revient set prix_revient_ht = 80 where produit_id = 'pm90'");
  // avis chatgpt-review sur 426f65a : coût compté à la date du RETOUR (deux périodes) et journal des modifications
  const auj = (await un(P, "select (now() at time zone 'Europe/Paris')::date::text as d")).d;
  const avant = (await un('admin', "select (public.liv_sav_ajustement('2026-01-01', '2026-01-31')::jsonb ->> 'cout_repris_recupere_ht')::numeric as c")).c;
  const pendant = (await un('admin', "select (public.liv_sav_ajustement('" + auj + "', '" + auj + "')::jsonb ->> 'cout_repris_recupere_ht')::numeric as c")).c;
  test('coût du repris compté à la date du RETOUR : 0 avant, ≥ 80 le jour du retour (jamais rattaché à la livraison du SAV)', Number(avant) === 0 && Number(pendant) >= 80, { avant, pendant });
  const jr = (await un(P, "select count(*)::int n from public.sav_echanges_journal where cmd_sav = '#SAV1234567'")).n;
  test('journal : les ré-enregistrements AVANT remise en stock sont conservés (ancien contenu + auteur)', jr >= 1, jr);
  r = (await un('admin', "select public.liv_sav_retour_etat('#SAV5555555', 'a_controler') as r")).r;
  const jr3 = await un(P, "select count(*)::int n from public.sav_echanges_journal where cmd_sav = '#SAV5555555' and avant ->> 'retour_stock' = 'a_remettre' and apres ->> 'retour_stock' = 'a_controler' and par is not null");
  test('changement d\'état du retour : tracé au journal (ancien, nouveau, auteur) ; « à contrôler » → « à remettre » possible', r.ok === true && jr3.n === 1
    && ((await un('admin', "select public.liv_sav_retour_etat('#SAV5555555', 'a_remettre') as r")).r.ok === true), { r, jr3 });
  r = await enr('admin', '#SAV5555555', '#2265', 'pc1', 'Matelas', 1, 110, 'pe140', 150, 10, 'a_remettre');
  const jr2 = await un(P, "select count(*)::int n, bool_or((avant ->> 'credit_ttc')::numeric = 100 and (apres ->> 'credit_ttc')::numeric = 110 and par is not null) as ok from public.sav_echanges_journal where cmd_sav = '#SAV5555555'");
  test('journal : le changement de crédit 100 → 110 est tracé avec son auteur', r.ok === true && jr2.n >= 1 && jr2.ok === true, { r, jr2 });
  console.log('\n6. RETOUR ARRIÈRE puis nouvelle application');
  const sql = lireMigration('052_sav_echange.sql');
  const debut = sql.indexOf('--   begin;'), fin = sql.indexOf('--   commit;', debut);
  const retour = sql.slice(debut, fin + '--   commit;'.length).split('\n').map((x) => x.replace(/^--\s{0,3}/, '')).join('\n');
  await db.exec('set role l41i_postgres');
  let er = null; try { await db.exec(retour); } catch (x) { er = x.message; }
  await db.exec('reset role');
  test('retour arrière exécuté tel quel', er === null, er);
  test('après retour arrière : table et fonctions absentes, commandes et stock intacts', (await un(P, "select (select count(*)::int from pg_proc where proname like 'liv_sav_%') as f, (select count(*)::int from pg_class where relname = 'sav_echanges') as t")).f === 0
    && (await un(P, "select count(*)::int n from public.commandes where id like '#SAV%'")).n === 10 && await stock('pm90') === 11);
  await db.exec('set role l41i_postgres'); er = null; try { await db.exec(sql); } catch (x) { er = x.message; } await db.exec('reset role');
  test('nouvelle application après le retour arrière : sans erreur', er === null, er);

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ERREUR DU BANC 052 :', e && e.stack || e); process.exit(1); });
