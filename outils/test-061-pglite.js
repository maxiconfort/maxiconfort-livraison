// Banc RÉEL de la migration 061 (SAV à plusieurs produits, retour en stock décidé par le bureau) sur base PostgreSQL JETABLE EN MÉMOIRE
// (@electric-sql/pglite 0.2.17). VALEURS FICTIVES (dépôt PUBLIC). Usage : node outils/test-061-pglite.js
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 061 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 060 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 061 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
const lire = (f) => fs.readFileSync(path.join(racine, 'supabase', f), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 061 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { RELEVE, SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 061 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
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

  console.log('\n1. SCHÉMA RELEVÉ, migrations 038b → 060 puis 061');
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
                   '054_lignes_reliees_a_l_entree.sql', '055_correction_cout_connu.sql',
                   '057_resync_commande_livree.sql', '058_resync_piece_cout_inconnu.sql', '059_camion_sans_lignes_fantomes.sql', '060_achat_avant_livraison.sql']) {
    const err = await appliquer(lireMigration(m));
    if (err) { test('migration ' + m + ' appliquée telle quelle', false, err); console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }
  }
  test('038b → 060 appliquées telles quelles', true);

  // Données FICTIVES
  await q(P, "update public.parametres set valeur = '1' where cle = 'livreur_auto_actif'");
  await q(P, `insert into public.produits (id, nom, cat, prix, stock, composants) values ('mat', 'Matelas fictif', 'Matelas', 200, 5, null), ('som', 'Sommier fictif', 'Sommier', 100, 0, null),
    ('duo', 'Ensemble fictif', 'Ensemble', 300, 0, '[{"id":"mat","qte":1},{"id":"som","qte":1}]'::jsonb), ('aut', 'Autre fictif', 'Lit', 90, 3, null)`);
  await q('admin', "insert into public.fournisseurs (nom, adresse) values ('Fournisseur fictif', '1 rue Fictive')");
  await q('admin', "insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) select 'som', id, 50 from public.fournisseurs");
  const J0 = (await un(P, "select to_char((now() at time zone 'Europe/Paris')::date, 'YYYY-MM-DD') as d")).d;
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T1', 'Livreur-A', $1, 'en cours', $2::jsonb)", [J0, JSON.stringify(['#O1', '#SAV1', '#SAV2', '#SAV3', '#SAV4', '#SAV5', '#SAV6', '#O4', '#O5', '#SAV8', '#SAV9', '#O6', '#SAV10', '#SAV11'].map((c) => ({ cmdId: c })))]);
  const cmd = (id, lignes, origine, ref, st, prod) => q(P, "insert into public.commandes (id, client, lignes, produit, prix, livreur, transporteur, statut, date_livraison, paie, stpaie, origine, ref_marketplace) values ($1, 'Client fictif', $2::jsonb, $6, 0, 'Livreur-A', 'RANOU', $5, $3, 'CB', 'Payé', $4, $7)", [id, JSON.stringify(lignes || []), J0, origine || 'Site', st || 'en-route', prod || 'x', ref || null]);
  const statut = (id, st) => echec('admin', 'update public.commandes set statut = $2 where id = $1', [id, st]);
  const reprenables = async (o) => Object.fromEntries((await rpc('admin', 'public.liv_sav_reprenables($1)', [o])).articles.map((a) => [a.produit_id || a.libelle, [a.livre, a.reste]]));
  const enreg = (sav, o, l, qui) => rpc(qui || 'admin', 'public.liv_sav_reprises_enregistrer($1, $2, $3::jsonb)', [sav, o, JSON.stringify(l)]);
  const lire = async (sav) => (await rpc('admin', 'public.liv_sav_reprises($1)', [sav])).reprises;
  const decider = (id, etat, n, cle, qui) => rpc(qui || 'admin', 'public.liv_sav_reprise_decider($1, $2, $3, $4)', [id, etat, n, cle]);
  const annuler = (id, m, qui) => rpc(qui || 'admin', 'public.liv_sav_reprise_annuler($1, $2)', [id, m === undefined ? 'erreur de clic' : m]);
  const A = (id, n, lib) => ({ produit_id: id, libelle: lib || 'Article ' + id, qte: n });
  let e, r;

  console.log('\n2. INSTALLATION (deux fois)');
  let err = await appliquer(lireMigration('061_sav_reprises.sql')); test('061 appliquée telle quelle', err === null, err);
  err = await appliquer(lireMigration('061_sav_reprises.sql')); test('… et une seconde fois', err === null, err);
  for (const qui of ['admin', 'livreur', 'aucune']) test('tables fermées à l’accès direct (' + qui + ')', /permission denied/.test(await echec(qui, 'select * from public.sav_reprises') || ''));

  console.log('\n3. CAS RÉEL : 2 ENSEMBLES LIVRÉS, 2 SOMMIERS À ÉCHANGER, UNE FICHE');
  await cmd('#O1', [{ produitId: 'duo', produit: 'Ensemble fictif', qte: 2 }]); e = await statut('#O1', 'livré'); await rpc('admin', "public.deduire_stock_livraison('#O1')");
  let a = await reprenables('#O1');
  test('articles réels proposés : 2 matelas et 2 sommiers, pas l’ensemble', e === null && JSON.stringify(a) === JSON.stringify({ mat: [2, 2], som: [2, 2] }), { e, a });
  await cmd('#SAV1', [{ produitId: 'som', produit: 'Sommier fictif', qte: 2 }], 'SAV - Échange', '#O1');
  r = await enreg('#SAV1', '#O1', [A('som', 2)]); test('liste enregistrée', r.ok === true && r.deja === false, r);
  test('envoi rejoué : rien de plus', (await enreg('#SAV1', '#O1', [A('som', 2)])).deja === true && (await nb('public.sav_reprises')) === 1);
  test('autre liste sur le même SAV : refusée', (await enreg('#SAV1', '#O1', [A('mat', 1)])).erreur === 'liste_deja_enregistree');
  let R1 = (await lire('#SAV1'))[0];
  test('pas de décision avant la livraison du SAV', (await decider(R1.id, 'bon', 1, 'cle-avant-01')).erreur === 'sav_pas_livre');
  const s0 = await stock('som'); e = await statut('#SAV1', 'livré'); const pcs = await q(P, "select * from public.commande_pieces where cmd_id = '#SAV1' order by id");
  test('« Livré » non bloqué par le stock à 0 : 2 sommiers achetés chez le fournisseur', e === null && pcs.length === 2 && pcs.every((x) => x.provenance === 'fournisseur' && x.livraison === 'livree') && (await nb("public.achats_fournisseur where cmd_id = '#SAV1' and statut = 'paye'")) === 2, { e, pcs });
  test('rien d’automatique : stock inchangé à la livraison du SAV', (await stock('som')) === s0);

  console.log('\n4. DÉCISIONS DU BUREAU');
  r = await decider(R1.id, 'bon', 1, 'cle-bon-0001'); test('« Bon état » : 1 remis en stock, 1 restant', r.ok && r.en_stock === true && r.reste === 1 && (await stock('som')) === s0 + 1, r);
  r = await decider(R1.id, 'bon', 1, 'cle-bon-0001'); test('même clé (double clic, réponse perdue) : une seule fois', r.ok && r.deja === true && (await stock('som')) === s0 + 1, r);
  test('même clé pour un autre choix : refusée', (await decider(R1.id, 'abime', 1, 'cle-bon-0001')).erreur === 'cle_deja_utilisee');
  test('plus que le reste : refusé', (await decider(R1.id, 'bon', 2, 'cle-bon-0002')).erreur === 'quantite_superieure_reste');
  r = await decider(R1.id, 'abime', 1, 'cle-abime-001'); test('« Abîmé » : trace, aucun stock', r.ok && r.en_stock === false && (await stock('som')) === s0 + 1 && (await lire('#SAV1'))[0].decisions.length === 2, r);
  test('tout décidé : plus rien possible', (await decider(R1.id, 'bon', 1, 'cle-bon-0003')).erreur === 'quantite_superieure_reste');
  for (const [nom, x, att] of [['quantité 0', [R1.id, 'bon', 0, 'cle-refus-01'], 'quantite_invalide'], ['quantité absente', [R1.id, 'bon', null, 'cle-refus-01'], 'quantite_invalide'], ['état inconnu', [R1.id, 'neuf', 1, 'cle-refus-01'], 'etat_invalide'], ['clé absente', [R1.id, 'bon', 1, null], 'cle_invalide'], ['reprise inconnue', [9999, 'bon', 1, 'cle-refus-01'], 'reprise_introuvable']]) test(nom + ' : refusé', (await decider(...x)).erreur === att);

  console.log('\n5. ANNULER UNE DÉCISION, SAV REMIS EN ATTENTE, RELIVRÉ');
  await statut('#SAV1', 'en-attente'); await rpc('admin', "public.recrediter_stock_livraison('#SAV1')"); const s1 = await stock('som'); e = await statut('#SAV1', 'livré');
  test('relivré : aucun second retour en stock, décisions gardées', e === null && (await stock('som')) === s1 && (await decider(R1.id, 'bon', 1, 'cle-bon-0004')).erreur === 'quantite_superieure_reste', { e });
  const D = (await lire('#SAV1'))[0].decisions, bon = D.find((d) => d.etat === 'bon'), ab = D.find((d) => d.etat === 'abime');
  test('motif obligatoire', (await annuler(bon.id, 'x')).erreur === 'motif_requis');
  await q(P, "update public.produits set stock = 0 where id = 'som'"); test('stock déjà reparti : annulation refusée, rien ne change', (await annuler(bon.id)).erreur === 'stock_insuffisant' && (await stock('som')) === 0);
  await q(P, "update public.produits set stock = 4 where id = 'som'"); r = await annuler(bon.id); test('annulation : stock repris', r.ok && (await stock('som')) === 3, r);
  test('annulée deux fois : sans effet', (await annuler(bon.id)).deja === true && (await stock('som')) === 3);
  test('clé d’une décision annulée, rejouée après coup : refusée, stock inchangé', (await decider(R1.id, 'bon', 1, 'cle-bon-0001')).erreur === 'decision_annulee' && (await stock('som')) === 3);
  r = await annuler(ab.id); test('« Abîmé » annulé : stock inchangé, 2 à décider', r.ok && (await stock('som')) === 3 && (await lire('#SAV1'))[0].reste === 2, r);
  r = await decider(R1.id, 'non_repris', 2, 'cle-non-0001'); test('« Pas repris » : aucun stock', r.ok && (await stock('som')) === 3);

  console.log('\n6. PLUSIEURS SAV SUR LA MÊME COMMANDE');
  a = await reprenables('#O1'); test('non repris = encore chez le client (2 d’origine + 2 livrés par le SAV)', a.som[0] === 4 && a.som[1] === 4 && a.mat[1] === 2, a);
  await cmd('#SAV2', [], 'SAV - Reprise', '#O1'); await cmd('#SAV3', [], 'SAV - Reprise', '#O1');
  r = await enreg('#SAV2', '#O1', [A('mat', 2), { produit_id: null, libelle: 'Housse hors catalogue', qte: 1 }]); test('second SAV : 2 matelas et un article libre', r.ok, r);
  test('troisième SAV au-delà de la quantité livrée : refusé', (await enreg('#SAV3', '#O1', [A('mat', 1)])).erreur === 'quantite_superieure_livree' && (await nb("public.sav_reprises where cmd_sav = '#SAV3'")) === 0);
  test('même article sur deux lignes : additionné', (await enreg('#SAV3', '#O1', [A('som', 3), A('som', 2)])).erreur === 'quantite_superieure_livree');
  test('article relié absent de la commande : refusé', (await enreg('#SAV3', '#O1', [A('aut', 1)])).erreur === 'quantite_superieure_livree');
  await statut('#SAV2', 'annulé'); test('SAV annulé : quantité libérée', (await reprenables('#O1')).mat[1] === 2);
  const R2 = await lire('#SAV2'); test('SAV annulé : aucune décision', (await decider(R2[0].id, 'bon', 1, 'cle-annule-01')).erreur === 'sav_pas_livre');
  await statut('#SAV2', 'en-route'); e = await statut('#SAV2', 'livré'); const sa = await stock('mat');
  r = await decider(R2[1].id, 'bon', 1, 'cle-libre-001'); test('article hors catalogue en bon état : jamais en stock', e === null && r.ok && r.en_stock === false && (await nb("public.stock_operations where cle like 'sav061-cle-libre%'")) === 0, { e, r });
  r = await decider(R2[0].id, 'bon', 1, 'cle-mat-0001', 'collab'); test('collaboratrice : peut décider', r.ok && (await stock('mat')) === sa + 1, r);
  await q(P, "delete from public.commandes where id = '#SAV2'"); a = await reprenables('#O1'); test('SAV supprimé : seul l’article réellement repris reste compté', a.mat[1] === 1, a);

  console.log('\n7. DROITS ET LISTES REFUSÉES');
  for (const qui of ['livreur', 'aucune']) { const x = [await enreg('#SAV3', '#O1', [A('som', 1)], qui), await decider(R1.id, 'bon', 1, 'cle-droit-01', qui), await annuler(1, 'essai fictif', qui), await rpc(qui, "public.liv_sav_reprises('#SAV1')"), await rpc(qui, "public.liv_sav_reprenables('#O1')")];
    test(qui + ' : tout est refusé', x.every((y) => y.ok === false && ['droits_insuffisants', 'session_requise'].includes(y.erreur)), x); }
  for (const [nom, l] of [['vide', []], ['pas une liste', { a: 1 }], ['quantité 0', [A('som', 0)]], ['quantité 1.5', [A('som', 1.5)]], ['quantité négative', [A('som', -1)]], ['sans libellé', [{ produit_id: 'som', libelle: ' ', qte: 1 }]], ['élément mal formé', ['x']], ['quantité texte', [A('som', 'abc')]]]) test('liste ' + nom + ' : refusée', (await enreg('#SAV3', '#O1', l)).erreur === 'liste_invalide');
  test('commande d’origine différente : refusée', (await enreg('#SAV3', '#O9', [A('som', 1)])).erreur === 'origine_differente');
  test('SAV pas encore enregistré : à renvoyer', (await enreg('#SAV99', '#O1', [A('som', 1)])).erreur === 'sav_introuvable');
  test('commande ordinaire : jamais une liste de reprise', (await enreg('#O1', '#O1', [A('som', 1)])).erreur === 'sav_introuvable');

  console.log('\n8. COMMANDE D’ORIGINE SANS LIEN CATALOGUE');
  await cmd('#O2', [], 'Site', null, 'livré', 'Vieux meuble libre'); a = await reprenables('#O2'); test('libellé proposé sans lien', JSON.stringify(a) === JSON.stringify({ 'Vieux meuble libre': [1, 1] }), a);
  await cmd('#SAV4', [], 'SAV - Reprise + Remboursement', '#O2'); r = await enreg('#SAV4', '#O2', [{ produit_id: null, libelle: 'Vieux meuble libre', qte: 1 }]);
  test('liste acceptée, puis plus rien à reprendre', r.ok && (await reprenables('#O2'))['Vieux meuble libre'][1] === 0, r);
  test('commande inconnue', (await rpc('admin', "public.liv_sav_reprenables('#O404')")).erreur === 'origine_introuvable');
  await cmd('#SAV5', [], 'SAV - Reprise', '#O2'); test('ancien SAV sans liste : lecture vide, sans erreur', (await lire('#SAV5')).length === 0);

  console.log('\n8 bis. COMMANDE D’ORIGINE PAS LIVRÉE, OU EN PARTIE');
  await cmd('#O3', [{ produitId: 'duo', produit: 'Ensemble fictif', qte: 1 }]); await cmd('#SAV6', [], 'SAV - Reprise', '#O3');
  test('pas livrée : rien à reprendre, liste refusée', Object.keys(await reprenables('#O3')).length === 0 && (await enreg('#SAV6', '#O3', [A('mat', 1)])).erreur === 'quantite_superieure_livree');
  await cmd('#O4', [{ produitId: 'duo', produit: 'Ensemble fictif', qte: 1 }]); await cmd('#SAV7', [], 'SAV - Reprise', '#O4');
  e = await statut('#O4', 'livré'); await q(P, "update public.commande_pieces set livraison = 'non_livree' where cmd_id = '#O4' and produit_id = 'som'");
  a = await reprenables('#O4'); test('livrée en partie : seulement l’article reçu', e === null && JSON.stringify(a) === JSON.stringify({ mat: [1, 1] }), { e, a });
  await q(P, "update public.commande_pieces set livraison = 'non_livree' where cmd_id = '#O4'");
  test('« livré » mais toutes les pièces déclarées non livrées : rien à reprendre, liste refusée', Object.keys(await reprenables('#O4')).length === 0 && (await enreg('#SAV7', '#O4', [A('mat', 1)])).erreur === 'quantite_superieure_livree');

  console.log('\n8 ter. SAV ANNULÉ, QUANTITÉ REPRISE PAR UN AUTRE SAV, PUIS ROUVERT');
  await cmd('#O5', [{ produitId: 'mat', produit: 'Matelas fictif', qte: 1 }]); e = await statut('#O5', 'livré');
  await cmd('#SAV8', [], 'SAV - Reprise', '#O5'); await cmd('#SAV9', [], 'SAV - Reprise', '#O5');
  await enreg('#SAV8', '#O5', [A('mat', 1)]); await statut('#SAV8', 'annulé'); r = await enreg('#SAV9', '#O5', [A('mat', 1)]);
  await statut('#SAV8', 'en-route'); await statut('#SAV8', 'livré'); await statut('#SAV9', 'livré');
  const i8 = (await lire('#SAV8'))[0].id, i9 = (await lire('#SAV9'))[0].id, sm = await stock('mat'), d9 = await decider(i9, 'bon', 1, 'cle-rouvre-09'), d8 = await decider(i8, 'bon', 1, 'cle-rouvre-08');
  test('un seul article livré : un seul retour en stock, même avec deux SAV', e === null && r.ok && d9.ok && d8.erreur === 'quantite_superieure_livree' && (await stock('mat')) === sm + 1, { e, r, d9, d8 });
  test('… « Abîmé » refusé aussi, « Pas repris » possible', (await decider(i8, 'abime', 1, 'cle-rouvre-0a')).erreur === 'quantite_superieure_livree' && (await decider(i8, 'non_repris', 1, 'cle-rouvre-0b')).ok === true);

  await cmd('#O6', [{ produitId: 'mat', produit: 'Matelas fictif', qte: 1 }]); await statut('#O6', 'livré');
  await cmd('#SAV10', [{ produitId: 'mat', produit: 'Matelas fictif', qte: 1 }], 'SAV - Échange', '#O6'); await enreg('#SAV10', '#O6', [A('mat', 1)]); e = await statut('#SAV10', 'livré');
  await cmd('#SAV11', [], 'SAV - Reprise', '#O6'); r = await enreg('#SAV11', '#O6', [A('mat', 1)]); await statut('#SAV11', 'livré');
  const i10 = (await lire('#SAV10'))[0].id, i11 = (await lire('#SAV11'))[0].id, x11 = await decider(i11, 'bon', 1, 'cle-ordre-0011'), x10 = await decider(i10, 'abime', 1, 'cle-ordre-0010');
  test('échange puis reprise du remplacement, décidés dans le désordre : les deux acceptés', e === null && r.ok && x11.ok && x10.ok, { e, r, x11, x10 });

  console.log('\n9. RETOUR ARRIÈRE ÉCRIT EN TÊTE');
  const m061 = lireMigration('061_sav_reprises.sql').replace(/\r/g, ''), arr = m061.slice(m061.indexOf('--   begin;'), m061.indexOf('--   commit;')).split('\n').slice(1).map((l) => l.replace(/^--/, '')).join('\n');
  const sf = await stock('mat'); err = await appliquer(arr); test('retour arrière exécutable, stock rendu gardé', err === null && (await un(P, "select to_regclass('public.sav_reprises') as t")).t === null && (await stock('mat')) === sf, err);
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ERREUR DU BANC 061 : ' + (e && e.stack || e)); process.exit(1); });
