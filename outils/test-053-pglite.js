// Banc de test RÉEL de la migration 053 (régularisation sûre des coûts « inconnus » : aperçu sans écriture, ne complète que les coûts
// figés VIDES, jamais un coût connu, idempotente, journal avant/après, retour arrière) sur une base PostgreSQL JETABLE, EN MÉMOIRE
// (@electric-sql/pglite 0.2.17 : rien n'est écrit sur le disque, aucune connexion à la vraie base).
// Usage : node outils/test-053-pglite.js   (SAUTER_PGLITE=1 : « SAUTÉ », ne vaut jamais preuve)
// VALEURS FICTIVES uniquement (dépôt PUBLIC) : aucun client, aucun produit, aucun prix réel.
// Schéma : relevé de la vraie base (banc 041), puis 004 … 045, 048, 049, puis 053, son retour arrière, puis 053 de nouveau.
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 053 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 053 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 053 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
const lireRetour = (n) => fs.readFileSync(path.join(racine, 'supabase', 'retours', n), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 053 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { RELEVE, SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 053 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
  const db = new PGlite();
  const SESS = { admin: ['admin', ''], collab: ['collab', ''], livreur: ['livreur', 'livreur-a'], aucune: ['', ''] };
  async function contexte(qui) {
    await db.exec('reset role');
    const s = SESS[qui] || ['', ''];
    await db.query("select set_config('l41i.session_role', $1, false), set_config('l41i.session_livreur', $2, false)", s);
    if (qui === 'proprio') await db.exec('set role l41i_postgres'); else await db.exec('set role anon');
  }
  async function q(qui, sql, params) { await contexte(qui); try { return (await db.query(sql, params || [])).rows; } finally { await db.exec('reset role'); } }
  const un = async (qui, sql, params) => (await q(qui, sql, params))[0];
  const rpc = async (qui, appel, params) => (await un(qui, 'select ' + appel + ' as r', params)).r;
  const P = 'proprio';
  const AUJ = (await db.query("select to_char(current_date, 'YYYY-MM-DD') as d")).rows[0].d;
  const nb = async (sql, params) => Number((await un(P, 'select count(*)::int as n from ' + sql, params)).n);
  async function appliquer(nom, sql) {
    await db.exec('set role l41i_postgres');
    let err = null; try { await db.exec(sql); } catch (e) { err = e.message; }
    await db.exec('reset role');
    return err;
  }

  console.log('\n1. SCHÉMA RELEVÉ, MIGRATIONS EN SERVICE 038b → 045 ET 048 (la 053 viendra après un achat saisi à l\'ancienne)');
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
                   '045_encaissements_gls.sql', '048_caisse_achat_paye_reel.sql', '049_enlevement_paye_reel.sql']) {
    const err = await appliquer(m, lireMigration(m));
    if (err) { test('migration ' + m + ' appliquée telle quelle', false, err); console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }
  }
  test('041 → 045 et 048 appliquées telles quelles', true);

  const lire = (f) => fs.readFileSync(path.join(racine, 'supabase', f), 'utf8');
  let err = await appliquer('053', lire('migrations/053_regularisation_couts.sql'));
  test('migration 053 appliquée telle quelle', err === null, err);
  err = await appliquer('053 bis', lire('migrations/053_regularisation_couts.sql'));
  test('… et une seconde fois (rejouable)', err === null, err);
  const n = (x) => (x == null ? null : Number(x));
  await q(P, "update public.parametres set valeur = '20' where cle = 'benefice_taux_charges_pct'");
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pa', 'Matelas fictif A', 'Matelas', 300, 5), ('pb', 'Matelas fictif B', 'Matelas', 300, 5)");
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pa', 100, 'test')");   // pb : AUCUN prix de revient
  const D = '2026-12-15';
  async function cmd(id, o) {
    o = o || {};
    await q(P, 'insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, stock_deduit) values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, true)',
      [id, 'Client fictif', JSON.stringify([{ produit: 'Matelas', qte: 1 }]), o.prix || 240, 'Livreur-A', o.transp || 'RANOU', 'livré', o.date || D]);
    await q(P, "insert into public.commande_pieces (cmd_id, ligne_idx, piece_idx, produit_id, libelle, empreinte, provenance, livraison) values ($1, 0, 0, $2, 'Pièce fictive', 'e', 'depot', 'livree')", [id, o.produit === undefined ? 'pa' : o.produit]);
    const pid = (await un(P, 'select id from public.commande_pieces where cmd_id = $1', [id])).id;
    await q(P, "insert into public.pieces_couts (piece_id, cycle, cmd_id, cout_ht, source) values ($1, 1, $2, $3, $4)", [pid, id, o.cout === undefined ? null : o.cout, o.cout === undefined ? 'inconnu' : 'revient']);
    return pid;
  }
  const p1 = await cmd('#C1');                       // pièce reliée à un produit AVEC prix de revient : régularisable (100)
  const p2 = await cmd('#C2', { produit: 'pb' });    // produit SANS prix de revient : reste inconnu
  const p3 = await cmd('#C3', { produit: null });    // produit non relié
  const p4 = await cmd('#C4', { cout: 50 });         // coût déjà CONNU : jamais touché
  const p5 = await cmd('#C5', { transp: 'GLS' });    // GLS : son propre bouton
  const p6 = await cmd('#C6', { date: '2026-12-09' });   // avant la date demandée
  const cout = async (id) => un(P, 'select cout_ht, source, achat_id from public.pieces_couts where piece_id = $1', [id]);
  const jn = async () => Number((await un(P, "select count(*)::int as n from public.drop_journal where action like 'regularisation_cout%'")).n);

  console.log('\n2. GARDES : administrateur seul, date valide, jamais avant l\'inventaire du 08/12');
  test('collaborateur refusé', (await rpc('collab', "public.liv_regulariser_couts('2026-12-10', false)")).erreur === 'admin_requis');
  test('livreur refusé', (await rpc('livreur', "public.liv_regulariser_couts('2026-12-10', false)")).erreur === 'admin_requis');
  test('date invalide refusée', (await rpc('admin', "public.liv_regulariser_couts('hier', false)")).erreur === 'date_invalide');
  test('avant le 08/12 : refusé (inventaire de départ)', (await rpc('admin', "public.liv_regulariser_couts('2026-12-01', true)")).erreur === 'avant_inventaire');

  console.log('\n3. APERÇU (par défaut) : commande par commande, RIEN n\'est écrit');
  let r = await rpc('admin', "public.liv_regulariser_couts('2026-12-10')");
  const cm = (id) => (r.commandes || []).find((x) => x.cmd_id === id);
  test('mode « apercu »', r.ok && r.mode === 'apercu', r);
  test('seules les commandes à coût figé VIDE livrées (Ranou) depuis la date sont listées : #C1 #C2 #C3', (r.commandes || []).map((x) => x.cmd_id).join(',') === '#C1,#C2,#C3', (r.commandes || []).map((x) => x.cmd_id));
  test('#C1 : coût 100 (prix de revient de la fiche reliée), bénéfice après = 200 × 0,8 − 100 = 60', cm('#C1') && cm('#C1').pieces[0].statut === 'regularisable' && n(cm('#C1').pieces[0].apres.cout_ht) === 100 && n(cm('#C1').benefice_apres) === 60 && cm('#C1').etat_apres === 'complet', cm('#C1'));
  test('#C2 : fiche sans prix de revient → reste inconnu, « toujours_incomplet »', cm('#C2') && cm('#C2').pieces[0].statut === 'toujours_inconnu' && cm('#C2').etat_apres === 'toujours_incomplet' && cm('#C2').benefice_apres === null, cm('#C2'));
  test('#C3 : produit non relié → laissé, listé « produit_non_relie »', cm('#C3') && cm('#C3').pieces[0].statut === 'produit_non_relie', cm('#C3'));
  test('totaux : 1 pièce régularisable, 2 restantes, coût ajouté 100, bénéfice total 60', r.pieces_regularisables === 1 && r.pieces_restantes === 2 && n(r.cout_ajoute_ht) === 100 && n(r.benefice_apres_total) === 60 && r.pieces_ecrites === 0, r);
  test('aperçu : AUCUN coût modifié, AUCUNE ligne de journal', (await cout(p1)).cout_ht === null && (await cout(p1)).source === 'inconnu' && (await jn()) === 0);

  console.log('\n4. LE DÉCLENCHEUR RESTE « AJOUT SEUL » HORS DE LA FONCTION');
  test('modification directe d\'un coût inconnu : refusée', (await q(P, "update public.pieces_couts set cout_ht = 1, source = 'revient' where piece_id = $1", [p1]).then(() => false, () => true)));
  test('suppression directe : refusée', (await q(P, 'delete from public.pieces_couts where piece_id = $1', [p1]).then(() => false, () => true)));
  test('même avec le marqueur posé à la main : un coût CONNU ne change jamais', await (async () => { try { await db.exec("set role l41i_postgres"); await db.exec("select set_config('l053.regul', '1', false)"); await db.exec('update public.pieces_couts set cout_ht = 1 where piece_id = ' + p4); return false; } catch (e) { return true; } finally { await db.exec("select set_config('l053.regul', '', false)"); await db.exec('reset role'); } })());
  test('… ni une suppression, marqueur posé', await (async () => { try { await db.exec("set role l41i_postgres"); await db.exec("select set_config('l053.regul', '1', false)"); await db.exec('delete from public.pieces_couts where piece_id = ' + p1); return false; } catch (e) { return true; } finally { await db.exec("select set_config('l053.regul', '', false)"); await db.exec('reset role'); } })());
  test('… ni vers un coût vide ou une source « inconnu » : coût 4 inchangé à 50', n((await cout(p4)).cout_ht) === 50);

  console.log('\n5. APPLICATION : seuls les coûts vides régularisables sont complétés, journal avant/après');
  r = await rpc('admin', "public.liv_regulariser_couts('2026-12-10', true)");
  test('mode « applique », 1 pièce écrite', r.ok && r.mode === 'applique' && r.pieces_ecrites === 1, r);
  const c1 = await cout(p1);
  test('#C1 : coût 100, source « revient »', n(c1.cout_ht) === 100 && c1.source === 'revient', c1);
  test('#C2 (sans prix), #C3 (non relié) : toujours inconnus', (await cout(p2)).cout_ht === null && (await cout(p3)).cout_ht === null);
  test('#C4 (coût connu 50), #C5 (GLS), #C6 (avant la date) : INCHANGÉS', n((await cout(p4)).cout_ht) === 50 && (await cout(p5)).cout_ht === null && (await cout(p6)).cout_ht === null);
  const j = await q(P, "select action, cmd_id, piece_id, montant, details from public.drop_journal where action like 'regularisation_cout%' order by id");
  test('journal : 1 ligne pièce (avant vide / après 100) + 1 ligne de lot', j.length === 2 && j[0].action === 'regularisation_cout' && j[0].cmd_id === '#C1' && j[0].details.avant.source === 'inconnu' && j[0].details.avant.cout_ht === null && n(j[0].details.apres.cout_ht) === 100 && j[1].action === 'regularisation_couts_lot', j);
  const bj = await rpc('admin', "public.liv_benefice_jour($1)", [D]);
  const b1 = (bj.commandes || []).find((x) => x.cmd_id === '#C1');
  test('le bénéfice du jour lit le coût régularisé : #C1 « complet », 60 €', b1 && b1.etat === 'complet' && n(b1.benefice) === 60, b1);

  console.log('\n6. IDEMPOTENCE ET JAMAIS D\'ÉCRASEMENT');
  const j0 = await jn();
  r = await rpc('admin', "public.liv_regulariser_couts('2026-12-10', true)");
  test('second passage : 0 pièce écrite, 0 régularisable, journal inchangé (lot excepté)', r.pieces_ecrites === 0 && r.pieces_regularisables === 0 && (await jn()) === j0 + 1);
  await q(P, "update public.produits_revient set prix_revient_ht = 999 where produit_id = 'pa'");
  r = await rpc('admin', "public.liv_regulariser_couts('2026-12-10', true)");
  test('prix de revient changé ensuite : le coût déjà connu de #C1 reste 100', n((await cout(p1)).cout_ht) === 100 && r.pieces_ecrites === 0);
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pb', 80, 'test')");
  r = await rpc('admin', "public.liv_regulariser_couts('2026-12-10', true)");
  test('fiche #C2 dont le prix devient connu : complétée à son tour (80), #C3 toujours non reliée', r.pieces_ecrites === 1 && n((await cout(p2)).cout_ht) === 80 && (await cout(p3)).cout_ht === null, r);

  console.log('\n6 bis. LIAISON EXPLICITE DES PIÈCES SANS PRODUIT, PUIS RÉGULARISATION DU COÛT');
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pc1', 'Matelas fictif C', 'Matelas', 300, 5)");
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pc1', 70, 'test')");
  const L = (...a) => JSON.stringify(a);
  const p7 = await cmd('#C7', { transp: 'GLS', produit: null }), p8 = await cmd('#C8', { date: '2026-12-05', produit: null });
  let lr = await rpc('collab', 'public.liv_relier_pieces($1::jsonb, false)', [L({ piece_id: p3, produit_id: 'pc1' })]);
  test('liaison : collaborateur refusé', lr.erreur === 'admin_requis');
  test('liaison : liste vide / mal formée refusée', (await rpc('admin', "public.liv_relier_pieces('[]'::jsonb, false)")).erreur === 'liens_invalides'
    && (await rpc('admin', 'public.liv_relier_pieces($1::jsonb, false)', [L({ piece_id: 'x', produit_id: 'pc1' })])).erreur === 'liens_invalides');
  lr = await rpc('admin', 'public.liv_relier_pieces($1::jsonb, false)', [L({ piece_id: p3, produit_id: 'pc1' }, { piece_id: p1, produit_id: 'pc1' }, { piece_id: p7, produit_id: 'pc1' },
    { piece_id: p8, produit_id: 'pc1' }, { piece_id: p3, produit_id: 'inexistant' }, { piece_id: 999999, produit_id: 'pc1' })]);
  const st = (id, i) => lr.pieces.filter((x) => x.piece_id === id)[i || 0].statut;
  test('aperçu : #C3 reliable (prix de revient 70 annoncé) ; déjà reliée, GLS, avant la date, fiche inconnue, pièce inconnue : REFUSÉES',
    st(p3) === 'reliable' && n(lr.pieces[0].prix_revient_ht) === 70 && st(p1) === 'deja_reliee' && st(p7) === 'hors_perimetre' && st(p8) === 'hors_perimetre' && st(p3, 1) === 'fiche_introuvable' && st(999999) === 'piece_introuvable', lr);
  test('aperçu : RIEN d\'écrit (produit_id de #C3 toujours vide)', (await un(P, 'select produit_id from public.commande_pieces where id = $1', [p3])).produit_id === null);
  lr = await rpc('admin', 'public.liv_relier_pieces($1::jsonb, true)', [L({ piece_id: p3, produit_id: 'pc1' }, { piece_id: p1, produit_id: 'pc1' })]);
  test('application : #C3 reliée à la fiche choisie, #C1 (déjà reliée) intacte', lr.reliables === 1 && (await un(P, 'select produit_id from public.commande_pieces where id = $1', [p3])).produit_id === 'pc1'
    && (await un(P, 'select produit_id from public.commande_pieces where id = $1', [p1])).produit_id === 'pa');
  const jl = await q(P, "select action, details from public.drop_journal where action like 'liaison_piece%' order by id");
  test('journal : liaison avant (vide) / après (fiche) + ligne de lot', jl.length === 2 && jl[0].details.avant.produit_id === null && jl[0].details.apres.produit_id === 'pc1');
  lr = await rpc('admin', 'public.liv_relier_pieces($1::jsonb, true)', [L({ piece_id: p3, produit_id: 'pa' })]);
  test('rejouée vers une AUTRE fiche : refusée (jamais de changement d\'une liaison existante)', lr.reliables === 0 && lr.pieces[0].statut === 'deja_reliee' && (await un(P, 'select produit_id from public.commande_pieces where id = $1', [p3])).produit_id === 'pc1');
  r = await rpc('admin', "public.liv_regulariser_couts('2026-12-10', true)");
  test('puis régularisation : le coût de #C3 devient 70 (prix de revient de la fiche reliée)', r.pieces_ecrites === 1 && n((await cout(p3)).cout_ht) === 70 && (await cout(p3)).source === 'revient', r);

  console.log('\n6 ter. COÛT SAISI PAR L\'ADMINISTRATEUR (ensemble en une pièce, frais, sommier à prix de grille)');
  const M = (qui, piece, cout, motif, app) => rpc(qui, 'public.liv_regulariser_cout_manuel($1, $2, $3, $4)', [piece, cout, motif, app]);
  test('collaborateur refusé ; coût négatif, motif vide ou trop court refusés', (await M('collab', p8, 5, 'motif valable', false)).erreur === 'admin_requis'
    && (await M('admin', p8, -1, 'motif valable', false)).erreur === 'parametres_invalides' && (await M('admin', p8, 5, '', false)).erreur === 'parametres_invalides' && (await M('admin', p8, 5, 'ok', false)).erreur === 'parametres_invalides');
  const pE = await cmd('#C9', { produit: null });
  r = await M('admin', pE, 110.4589, 'Ensemble en une pièce : matelas 55,4589 + sommier tapissier 55,00 (grille)', false);
  test('aperçu : « saisissable », rien d\'écrit', r.statut === 'saisissable' && n(r.cout_ht_propose) === 110.4589 && (await cout(pE)).cout_ht === null);
  test('refus : coût déjà connu (#C4), GLS (#C7), avant le 08/12 (#C8), pièce inconnue', (await M('admin', p4, 1, 'motif valable', true)).statut === 'cout_deja_connu' && (await M('admin', p7, 1, 'motif valable', true)).statut === 'hors_perimetre'
    && (await M('admin', p8, 1, 'motif valable', true)).statut === 'hors_perimetre' && (await M('admin', 999999, 1, 'motif valable', true)).statut === 'piece_introuvable' && n((await cout(p4)).cout_ht) === 50);
  r = await M('admin', pE, 110.4589, 'Ensemble en une pièce : matelas 55,4589 + sommier tapissier 55,00 (grille)', true);
  const cE = await cout(pE);
  test('application : coût 110,4589 posé, source « revient »', r.statut === 'saisissable' && n(cE.cout_ht) === 110.4589 && cE.source === 'revient', cE);
  const jm = await q(P, "select details from public.drop_journal where action = 'regularisation_cout_manuel'");
  test('journal : motif, avant (vide) et après, saisi par l\'administrateur', jm.length === 1 && /sommier tapissier/.test(jm[0].details.motif) && jm[0].details.avant.cout_ht === null && jm[0].details.apres.saisi_par_admin === true);
  r = await M('admin', pE, 1, 'tentative de réécriture', true);
  test('rejouée avec un autre coût : refusée (jamais d\'écrasement), coût inchangé', r.statut === 'cout_deja_connu' && n((await cout(pE)).cout_ht) === 110.4589);

  console.log('\n6 quater. AVIS CODEX SUR 6b5044c : achat annulé compté inconnu ; date de livraison vide refusée');
  await q('admin', "insert into public.fournisseurs (nom, adresse) values ('Fournisseur fictif', '1 rue Fictive')");
  const FF = (await un(P, 'select id from public.fournisseurs limit 1')).id;
  await q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, stock_deduit) values ('#CA', 'Client fictif', '[{\"produit\":\"M\",\"qte\":1}]'::jsonb, 240, 'Livreur-A', 'RANOU', 'livré', '2026-12-15', true)");
  await q(P, "insert into public.commande_pieces (cmd_id, ligne_idx, piece_idx, produit_id, libelle, empreinte, provenance, livraison) values ('#CA', 0, 0, 'pa', 'Pièce A', 'e', 'depot', 'livree'), ('#CA', 0, 1, 'pa', 'Pièce B', 'e', 'fournisseur', 'livree')");
  const [pCA, pCB] = (await q(P, "select id from public.commande_pieces where cmd_id = '#CA' order by piece_idx")).map((x) => x.id);
  await q(P, "insert into public.achats_fournisseur (piece_id, cmd_id, fournisseur_id, prix_prevu_ht, statut) values ($1, '#CA', $2, 40, 'annule')", [pCB, FF]);
  const aCB = (await un(P, 'select id from public.achats_fournisseur where piece_id = $1', [pCB])).id;
  await q(P, "insert into public.pieces_couts (piece_id, cycle, cmd_id, cout_ht, source) values ($1, 1, '#CA', null, 'inconnu')", [pCA]);
  await q(P, "insert into public.pieces_couts (piece_id, cycle, cmd_id, cout_ht, source, achat_id) values ($1, 1, '#CA', 40, 'achat', $2)", [pCB, aCB]);
  r = await rpc('admin', "public.liv_regulariser_couts('2026-12-10')");
  const ca = r.commandes.find((x) => x.cmd_id === '#CA');
  test('achat annulé (coût redevenu inconnu) : #CA reste « toujours_incomplet », pas de bénéfice annoncé, avant = 2 inconnus', ca && ca.etat_apres === 'toujours_incomplet' && ca.benefice_apres === null && ca.cout_inconnu_apres === 1 && ca.cout_inconnu_avant === 2, ca);
  await q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, stock_deduit) values ('#CN', 'Client fictif', '[]'::jsonb, 240, 'Livreur-A', 'RANOU', 'livré', null, true)");
  await q(P, "insert into public.commande_pieces (cmd_id, ligne_idx, piece_idx, produit_id, libelle, empreinte, provenance, livraison) values ('#CN', 0, 0, null, 'Pièce N', 'e', 'depot', 'livree')");
  const pCN = (await un(P, "select id from public.commande_pieces where cmd_id = '#CN'")).id;
  await q(P, "insert into public.pieces_couts (piece_id, cycle, cmd_id, cout_ht, source) values ($1, 1, '#CN', null, 'inconnu')", [pCN]);
  test('date de livraison VIDE : coût saisi refusé (hors périmètre)', (await M('admin', pCN, 5, 'motif valable', true)).statut === 'hors_perimetre' && (await cout(pCN)).cout_ht === null);
  lr = await rpc('admin', 'public.liv_relier_pieces($1::jsonb, false)', [L({ piece_id: pCN, produit_id: 'pc1' })]);
  test('date de livraison VIDE : liaison refusée (hors périmètre)', lr.pieces[0].statut === 'hors_perimetre', lr);

  console.log('\n6 quinquies. AVIS GPT SUR d752965 : marqueur inutilisable hors propriétaire, vraie date, saisie manuelle bornée');
  const pX = await cmd('#CX', { produit: null });
  await db.exec('reset role');
  await db.query("select set_config('l41i.session_role', 'admin', false), set_config('l41i.session_livreur', '', false)");
  await db.exec('set role anon');
  let refus = false;
  try { await db.exec("select set_config('l053.regul', '1', false)"); await db.exec('update public.pieces_couts set cout_ht = 1, source = \'revient\' where piece_id = ' + pX); } catch (e) { refus = true; }
  await db.exec('reset role'); await db.exec("select set_config('l053.regul', '', false)");
  test('session API (anon) qui pose le marqueur à la main puis modifie un coût vide : REFUSÉE', refus && (await cout(pX)).cout_ht === null);
  test('date impossible refusée (2026-99-99, 2026-02-30)', (await rpc('admin', "public.liv_regulariser_couts('2026-99-99', false)")).erreur === 'date_invalide' && (await rpc('admin', "public.liv_regulariser_couts('2026-02-30', false)")).erreur === 'date_invalide');
  const pY = await cmd('#CY', { produit: 'pa' });
  r = await M('admin', pY, 5, 'motif valable ici', true);
  test('saisie manuelle refusée si la règle automatique sait chiffrer (fiche reliée avec prix de revient)', r.statut === 'regle_automatique_possible' && (await cout(pY)).cout_ht === null, r);

  console.log('\n7. RETOUR ARRIÈRE PUIS 053 DE NOUVEAU');
  err = await appliquer('retour', lire('retours/053_regularisation_couts_retour.sql'));
  test('retour arrière appliqué', err === null, err);
  test('fonction supprimée ; déclencheur d\'origine rétabli (aucune modification, même de #C3)', (await q(P, "select 1 as x from pg_proc where proname = 'liv_regulariser_couts'")).length === 0
    && await q(P, "update public.pieces_couts set cout_ht = 5, source = 'revient' where piece_id = $1", [p3]).then(() => false, () => true));
  test('liv_regulariser_cout_manuel supprimée aussi', (await q(P, "select 1 as x from pg_proc where proname = 'liv_regulariser_cout_manuel'")).length === 0);
  test('liv_relier_pieces supprimée aussi', (await q(P, "select 1 as x from pg_proc where proname = 'liv_relier_pieces'")).length === 0);
  test('les coûts déjà complétés restent (100 et 80)', n((await cout(p1)).cout_ht) === 100 && n((await cout(p2)).cout_ht) === 80);
  err = await appliquer('053 ter', lire('migrations/053_regularisation_couts.sql'));
  test('053 réappliquée après le retour', err === null, err);

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  await db.close(); process.exit(ko ? 1 : 0);
})();
