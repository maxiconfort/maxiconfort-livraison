// Banc RÉEL de la migration 055 (correction explicite d'UN coût figé « grille » par le coût réel d'achat : aperçu sans écriture, une pièce, Ranou livrée, source revient seulement, journal, retour arrière)
// sur base PostgreSQL JETABLE EN MÉMOIRE (@electric-sql/pglite 0.2.17). VALEURS FICTIVES (dépôt PUBLIC). Usage : node outils/test-055-pglite.js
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
  err = await appliquer('055', lire('migrations/055_correction_cout_connu.sql'));
  test('migration 055 appliquée telle quelle', err === null, err);
  err = await appliquer('055 bis', lire('migrations/055_correction_cout_connu.sql'));
  test('… et une seconde fois (rejouable)', err === null, err);
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pa', 'Lit fictif A', 'Lit', 300, 5)");
  async function cmd(id, o) {
    o = o || {};
    await q(P, 'insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, stock_deduit) values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, true)',
      [id, 'Client fictif', JSON.stringify([{ produit: 'Lit', qte: 1 }]), 240, 'Livreur-A', o.transp || 'RANOU', o.statut || 'livré', '2026-11-30']);
    await q(P, "insert into public.commande_pieces (cmd_id, ligne_idx, piece_idx, produit_id, libelle, empreinte, provenance, livraison) values ($1, 0, 0, 'pa', 'Pièce fictive', 'e', 'depot', 'livree')", [id]);
    const pid = (await un(P, 'select id from public.commande_pieces where cmd_id = $1', [id])).id;
    await q(P, "insert into public.pieces_couts (piece_id, cycle, cmd_id, cout_ht, source) values ($1, 1, $2, $3, $4)", [pid, id, o.cout === undefined ? 70 : o.cout, o.source || 'revient']);
    return pid;
  }
  const cout = async (id) => un(P, 'select cout_ht, source from public.pieces_couts where piece_id = $1', [id]);
  const jn = async () => Number((await un(P, "select count(*)::int as n from public.drop_journal where action = 'correction_cout'")).n);
  const p1 = await cmd('#E1');                                   // grille 70 → réel 185
  const p2 = await cmd('#E2', { source: 'achat', cout: 90 });    // déjà un coût d'achat : non corrigeable ici
  const p3 = await cmd('#E3', { cout: null, source: 'inconnu' });// coût vide : c'est la 053
  const p4 = await cmd('#E4', { transp: 'GLS' });                // GLS : hors périmètre
  const p5 = await cmd('#E5', { statut: 'en-attente' });         // non livrée : hors périmètre
  const F = (p, c, m, a) => rpc('admin', "public.liv_corriger_cout_connu($1, $2, $3, $4)", [p, c, m, a]);
  console.log('\n2. GARDES');
  test('collaborateur refusé', (await rpc('collab', 'public.liv_corriger_cout_connu($1, 185, $2, false)', [p1, 'dropshipping réel'])).erreur === 'admin_requis');
  test('livreur refusé', (await rpc('livreur', 'public.liv_corriger_cout_connu($1, 185, $2, false)', [p1, 'dropshipping réel'])).erreur === 'admin_requis');
  test('motif trop court refusé', (await F(p1, 185, 'ok', true)).erreur === 'parametres_invalides');
  test('coût négatif refusé', (await F(p1, -5, 'dropshipping réel', true)).erreur === 'parametres_invalides');
  console.log('\n3. APERÇU : rien n\'est écrit');
  let r = await F(p1, 185, 'dropshipping réel, plus de stock propre', false);
  test('aperçu : statut corrigeable, avant 70 « revient », après 185', r.ok && r.mode === 'apercu' && r.statut === 'corrigeable' && Number(r.cout_ht_avant) === 70 && Number(r.cout_ht_apres) === 185, r);
  test('… rien écrit', Number((await cout(p1)).cout_ht) === 70 && (await cout(p1)).source === 'revient' && (await jn()) === 0);
  console.log('\n4. PÉRIMÈTRE');
  test('déjà un coût d\'achat : source_non_corrigeable', (await F(p2, 185, 'dropshipping réel', true)).statut === 'source_non_corrigeable' && Number((await cout(p2)).cout_ht) === 90);
  test('coût vide : source_non_corrigeable (c\'est la 053)', (await F(p3, 185, 'dropshipping réel', true)).statut === 'source_non_corrigeable' && (await cout(p3)).cout_ht === null);
  test('GLS : hors_perimetre', (await F(p4, 185, 'dropshipping réel', true)).statut === 'hors_perimetre' && Number((await cout(p4)).cout_ht) === 70);
  test('commande non livrée : hors_perimetre', (await F(p5, 185, 'dropshipping réel', true)).statut === 'hors_perimetre');
  test('pièce inconnue : piece_introuvable', (await F(999999, 185, 'dropshipping réel', false)).statut === 'piece_introuvable');
  console.log('\n5. APPLICATION : une pièce, journalisée, idempotente');
  r = await F(p1, 185, 'dropshipping réel, plus de stock propre', true);
  test('appliquée : 185 source « achat »', r.ok && r.mode === 'applique' && r.statut === 'corrigeable' && Number((await cout(p1)).cout_ht) === 185 && (await cout(p1)).source === 'achat', r);
  test('journal avant / après écrit (70 revient → 185 achat)', (await jn()) === 1 && (await un(P, "select details from public.drop_journal where action = 'correction_cout'")).details.avant.cout_ht == 70);
  r = await F(p1, 185, 'dropshipping réel, plus de stock propre', true);
  test('second appel à la même valeur : deja_a_cette_valeur, aucun doublon de journal', r.statut === 'deja_a_cette_valeur' && (await jn()) === 1, r);
  r = await F(p1, 190, 'dropshipping réel, plus de stock propre', true);
  test('source « achat » avec une autre valeur : source_non_corrigeable (jamais écrasée ici)', r.statut === 'source_non_corrigeable' && Number((await cout(p1)).cout_ht) === 185, r);
  const p6 = await cmd('#E6', { cout: 185 });                    // grille égale au coût réel saisi : la source doit passer à « achat »
  r = await F(p6, 185, 'dropshipping réel confirmé', true);
  test('coût réel ÉGAL au coût figé : la source passe à « achat » et c\'est journalisé', r.statut === 'corrigeable' && (await cout(p6)).source === 'achat' && (await jn()) === 2, r);
  const src = (await un(P, "select pg_get_functiondef('public.liv_corriger_cout_connu(bigint, numeric, text, boolean)'::regprocedure) as d")).d;
  test('la commande est verrouillée (for update) AVANT la vérification du statut et du transporteur (contrôle du code ; deux sessions simultanées non simulables sur la base jetable à une connexion)', /from public\.commandes where id = \(select cmd_id from public\.commande_pieces where id = p_piece\) for update/.test(src) && src.indexOf('public.commandes where id') < src.indexOf('select qq.id, qq.cmd_id'));
  console.log('\n6. LE DÉCLENCHEUR RESTE FERMÉ AILLEURS');
  let e1 = null; try { await q('admin', "update public.pieces_couts set cout_ht = 1 where piece_id = $1", [p2]); } catch (e) { e1 = e.message; }
  test('modification directe par une session de l\'appli : refusée', e1 !== null && /ajout seul|permission|policy/i.test(e1), e1);
  e1 = null; try { await q(P, "update public.pieces_couts set cout_ht = 1 where piece_id = $1", [p2]); } catch (e) { e1 = e.message; }
  test('même le propriétaire, hors fonction : refusé (ajout seul)', e1 !== null && /ajout seul/.test(e1), e1);
  e1 = null; try { await db.exec("reset role"); await db.exec("set role anon"); await db.exec("select set_config('l055.corr', '1', false)"); await db.exec("update public.pieces_couts set cout_ht = 1, source = 'achat' where source = 'revient'"); } catch (e) { e1 = e.message; }
  await db.exec('reset role');
  test('marqueur posé à la main par une session de l\'appli (anon) : modification refusée', e1 !== null, e1);
  e1 = null; try { await q(P, "delete from public.pieces_couts where piece_id = $1", [p2]); } catch (e) { e1 = e.message; }
  test('suppression : refusée', e1 !== null && /ajout seul/.test(e1), e1);
  console.log('\n7. RETOUR ARRIÈRE PUIS RÉINSTALLATION');
  err = await appliquer('055 retour', lire('retours/055_correction_cout_connu_retour.sql'));
  test('retour arrière appliqué', err === null, err);
  test('fonction retirée', (await un(P, "select to_regprocedure('public.liv_corriger_cout_connu(bigint, numeric, text, boolean)') as f")).f === null);
  err = await appliquer('055 ter', lire('migrations/055_correction_cout_connu.sql'));
  test('055 réinstallée', err === null, err);
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
