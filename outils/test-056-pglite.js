// Banc RÉEL de la migration 056 (régularisation explicite du coût d'UNE livraison GLS au coût figé vide : aperçu sans écriture, une commande, GLS livrée non retirée,
// coût vide seulement, sauvegarde + journal avant / après, idempotence, retour arrière) sur base PostgreSQL JETABLE EN MÉMOIRE (@electric-sql/pglite 0.2.17).
// VALEURS FICTIVES (dépôt PUBLIC). Usage : node outils/test-056-pglite.js
// Schéma : relevé de la vraie base (banc 041), puis 004 … 045, 047, 048, 049, puis 056 deux fois, son retour arrière, puis 056 de nouveau.
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 056 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 056 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 056 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
const lireRetour = (n) => fs.readFileSync(path.join(racine, 'supabase', 'retours', n), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 056 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { RELEVE, SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 056 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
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

  console.log('\n1. SCHÉMA RELEVÉ, MIGRATIONS EN SERVICE 038b → 049 (la 056 s\'y ajoute)');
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
                   '045_encaissements_gls.sql', '047_gls_court.sql', '048_caisse_achat_paye_reel.sql', '049_enlevement_paye_reel.sql']) {
    const err = await appliquer(m, lireMigration(m));
    if (err) { test('migration ' + m + ' appliquée telle quelle', false, err); console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }
  }
  test('041 → 049 appliquées telles quelles', true);

  const lire = (f) => fs.readFileSync(path.join(racine, 'supabase', f), 'utf8');
  let err = await appliquer('056', lire('migrations/056_regularisation_couts_gls.sql'));
  test('migration 056 appliquée telle quelle', err === null, err);
  err = await appliquer('056 bis', lire('migrations/056_regularisation_couts_gls.sql'));
  test('… et une seconde fois (rejouable)', err === null, err);
  const TX = 33.4, CH = 22;
  async function cmd(id, o) {
    o = o || {};
    await q(P, 'insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, stock_deduit) values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, true)',
      [id, 'Client fictif', JSON.stringify([{ produit: 'Matelas fictif', qte: 1 }]), 240, 'Livreur-A', o.transp || 'GLS', 'livré', '2026-12-19']);
    await q(P, "delete from public.gls_benefice_evenements where cmd_id = $1", [id]);   // le suivi automatique ne compte pas ici : on pose l'entrée à la main
    const pieces = o.pieces || [{ ligne_idx: 0, libelle: 'Matelas fictif', cout: null }, { ligne_idx: 0, libelle: 'Matelas fictif', cout: null }];
    await q(P, "insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, colis, taux_pct, colis_ht, gls_ht, cout_ht, cout_inconnu, couts_pieces, etat, benefice) values ($1, 'livre', '2026-12-19', 240, 200, 1, $2, $3, 22, 0, $4, $5::jsonb, 'incomplet', null)",
      [id, TX, CH, pieces.filter((p) => p.cout === null).length, JSON.stringify(pieces)]);
    if (o.retrait) await q(P, "insert into public.gls_benefice_evenements (cmd_id, nature, jour) values ($1, 'retour', '2026-12-20')", [id]);
  }
  const ev = async (id) => un(P, "select * from public.gls_benefice_evenements where cmd_id = $1 and nature = 'livre' order by id desc limit 1", [id]);
  const nbSauv = async () => Number((await un(P, 'select count(*)::int as n from public.sauv_couts_gls')).n);
  const jn = async () => Number((await un(P, "select count(*)::int as n from public.drop_journal where action = 'regularisation_cout_gls'")).n);
  const F = (c, couts, m, a) => rpc('admin', 'public.liv_regulariser_couts_gls($1, $2::jsonb, $3, $4)', [c, JSON.stringify(couts), m, a]);
  const DEUX = [{ position: 0, cout_ht: 40 }, { position: 1, cout_ht: 40 }];
  await cmd('#G1'); await cmd('#G2', { pieces: [{ ligne_idx: 0, libelle: 'Pièce reliée', cout: null, piece_id: 5 }] });
  await cmd('#G3', { pieces: [{ ligne_idx: 0, libelle: 'Pièce connue', cout: 10 }, { ligne_idx: 0, libelle: 'Pièce vide', cout: null }] });
  await cmd('#G4', { transp: 'RANOU' }); await cmd('#G5', { retrait: true }); await cmd('#G6'); await cmd('#G7'); await cmd('#G8'); await cmd('#G9'); await cmd('#G10'); await cmd('#G11'); await cmd('#G12'); await cmd('#G13'); await cmd('#G14');
  await q(P, "update public.gls_benefice_evenements set taux_pct = 150 where cmd_id = '#G9'");   // taux FIGÉ invalide
  console.log('\n2. GARDES');
  test('collaborateur refusé', (await rpc('collab', 'public.liv_regulariser_couts_gls($1, $2::jsonb, $3, false)', ['#G1', JSON.stringify(DEUX), 'prix de grille'])).erreur === 'admin_requis');
  test('livreur refusé', (await rpc('livreur', 'public.liv_regulariser_couts_gls($1, $2::jsonb, $3, false)', ['#G1', JSON.stringify(DEUX), 'prix de grille'])).erreur === 'admin_requis');
  test('aucune session refusée', (await rpc('aucune', 'public.liv_regulariser_couts_gls($1, $2::jsonb, $3, false)', ['#G1', JSON.stringify(DEUX), 'prix de grille'])).erreur === 'admin_requis');
  test('motif trop court refusé', (await F('#G1', DEUX, 'ok', true)).erreur === 'parametres_invalides');
  test('liste vide refusée', (await F('#G1', [], 'prix de grille', true)).erreur === 'parametres_invalides');
  test('coût négatif refusé', (await F('#G1', [{ position: 0, cout_ht: -5 }], 'prix de grille', true)).erreur === 'parametres_invalides');
  test('coût au-delà de 100000 refusé', (await F('#G1', [{ position: 0, cout_ht: 100001 }], 'prix de grille', true)).erreur === 'parametres_invalides');
  test('coût non numérique refusé', (await F('#G1', [{ position: 0, cout_ht: 'abc' }], 'prix de grille', true)).erreur === 'parametres_invalides');
  test('position dupliquée refusée', (await F('#G1', [{ position: 0, cout_ht: 1 }, { position: 0, cout_ht: 2 }], 'prix de grille', true)).erreur === 'parametres_invalides');
  test('position négative refusée', (await F('#G1', [{ position: -1, cout_ht: 1 }], 'prix de grille', true)).erreur === 'parametres_invalides');
  test('… rien n\'a été écrit par les refus', (await nbSauv()) === 0 && (await jn()) === 0 && (await ev('#G1')).benefice === null);
  console.log('\n3. APERÇU : rien n\'est écrit');
  let r = await F('#G1', DEUX, 'prix de grille du matelas', false);
  test('aperçu : régularisable, avant 0 € / 2 inconnus / incomplet, après 80 € / complet', r.ok && r.mode === 'apercu' && r.statut === 'regularisable'
    && Number(r.avant.cout_ht) === 0 && Number(r.avant.cout_inconnu) === 2 && r.avant.etat === 'incomplet' && Number(r.apres.cout_ht) === 80 && Number(r.apres.cout_inconnu) === 0 && r.apres.etat === 'complet', r);
  test('aperçu : bénéfice = 200 × (1 − 33,4 %) − 80 − 1 colis × 22 = 31,20', Number(r.apres.benefice) === 31.2, r.apres);
  test('aperçu : 2 pièces détaillées', Array.isArray(r.pieces) && r.pieces.length === 2 && Number(r.pieces[0].cout_apres) === 40, r.pieces);
  test('… rien écrit (livraison intacte, aucune sauvegarde, aucun journal)', (await ev('#G1')).benefice === null && Number((await ev('#G1')).cout_ht) === 0 && (await nbSauv()) === 0 && (await jn()) === 0);
  console.log('\n4. PÉRIMÈTRE');
  test('commande inconnue : commande_introuvable', (await F('#ZZZ', DEUX, 'prix de grille', true)).statut === 'commande_introuvable');
  test('commande non GLS : hors_perimetre', (await F('#G4', DEUX, 'prix de grille', true)).statut === 'hors_perimetre');
  test('commande retirée (retour) : commande_retiree', (await F('#G5', DEUX, 'prix de grille', true)).statut === 'commande_retiree');
  test('pièce reliée à la 041 : piece_reliee_ailleurs', (await F('#G2', [{ position: 0, cout_ht: 40 }], 'prix de grille', true)).statut === 'piece_reliee_ailleurs');
  test('coût déjà connu : cout_deja_connu (jamais écrasé)', (await F('#G3', [{ position: 0, cout_ht: 99 }], 'prix de grille', true)).statut === 'cout_deja_connu' && Number((await ev('#G3')).couts_pieces[0].cout) === 10);
  test('position hors liste : position_invalide', (await F('#G1', [{ position: 7, cout_ht: 1 }], 'prix de grille', true)).statut === 'position_invalide');
  test('… aucune écriture dans tous ces cas', (await nbSauv()) === 0 && (await jn()) === 0);
  console.log('\n5. COMPLÉMENT PARTIEL : une pièce sur deux');
  r = await F('#G6', [{ position: 0, cout_ht: 40 }], 'prix de grille', true);
  test('partiel appliqué : reste 1 inconnu, état incomplet, bénéfice vide', r.ok && r.mode === 'applique' && Number(r.apres.cout_inconnu) === 1 && r.apres.etat === 'incomplet' && r.apres.benefice === null, r);
  r = await F('#G6', [{ position: 0, cout_ht: 40 }], 'prix de grille', true);
  test('répétition du même appel après complément partiel : deja_applique, rien écrit (idempotent)', r.statut === 'deja_applique' && (await nbSauv()) === 1 && (await jn()) === 1, r);
  console.log('\n6. APPLICATION : sauvegardée, journalisée, idempotente');
  r = await F('#G1', DEUX, 'prix de grille du matelas', true);
  const e1 = await ev('#G1');
  test('appliquée : coût 80, 0 inconnu, complet, bénéfice 31,20', r.ok && r.mode === 'applique' && Number(e1.cout_ht) === 80 && Number(e1.cout_inconnu) === 0 && e1.etat === 'complet' && Number(e1.benefice) === 31.2, [r, e1]);
  test('valeurs déjà figées inchangées (vente HT 200, colis 1, taux 33,4, colis 22)', Number(e1.vente_ht) === 200 && Number(e1.colis) === 1 && Number(e1.taux_pct) === 33.4 && Number(e1.colis_ht) === 22);
  test('pièces marquées complétées à la main', e1.couts_pieces.every((p) => Number(p.cout) === 40 && p.manuel === true));
  test('sauvegarde de la ligne d\'avant écrite (coût vide, bénéfice vide)', (await nbSauv()) === 2 && (await un(P, "select avant from public.sauv_couts_gls where cmd_id = '#G1'")).avant.benefice === null);
  const j = await un(P, "select details, acteur from public.drop_journal where action = 'regularisation_cout_gls' and cmd_id = '#G1'");
  test('journal avant / après (avant incomplet, après complet) + motif', j && j.details.avant.etat === 'incomplet' && j.details.apres.etat === 'complet' && j.details.motif === 'prix de grille du matelas', j);
  r = await F('#G1', DEUX, 'prix de grille du matelas', true);
  test('second appel : deja_complete, aucun doublon de sauvegarde ni de journal', r.statut === 'deja_complete' && (await nbSauv()) === 2 && (await jn()) === 2, r);
  console.log('\n6 bis. NULL = APERÇU, VALEURS FIGÉES INVALIDES, DONNÉES POSTÉRIEURES');
  r = await rpc('admin', 'public.liv_regulariser_couts_gls($1, $2::jsonb, $3, null)', ['#G7', JSON.stringify(DEUX), 'prix de grille du matelas']);
  test('p_appliquer NULL : aperçu, RIEN écrit', r.ok && r.mode === 'apercu' && (await ev('#G7')).benefice === null && (await nbSauv()) === 2 && (await jn()) === 2, r);
  r = await F('#G9', DEUX, 'prix de grille du matelas', true);
  test('taux figé invalide : refus valeur_figee_invalide, taux conservé (jamais effacé), rien écrit', r.statut === 'valeur_figee_invalide' && Number((await ev('#G9')).taux_pct) === 150 && (await ev('#G9')).benefice === null && (await nbSauv()) === 2, r);
  r = await F('#G7', DEUX, 'prix de grille du matelas', true);
  test('#G7 régularisée', r.ok && r.mode === 'applique' && Number((await ev('#G7')).benefice) === 31.2, r);
  r = await F('#G8', DEUX, 'prix de grille du matelas', true);
  const g8 = await ev('#G8');
  await q(P, "insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, colis, taux_pct, colis_ht, gls_ht, cout_ht, cout_inconnu, etat, benefice) values ('#G8', 'retour', '2026-12-20', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    [g8.vente_ttc, g8.vente_ht, g8.colis, g8.taux_pct, g8.colis_ht, g8.gls_ht, g8.cout_ht, g8.cout_inconnu, g8.etat, g8.benefice]);   // retrait dérivé : recopie les montants corrigés
  await q(P, "update public.gls_benefice_evenements set benefice = 99 where cmd_id = '#G7' and nature = 'livre'");   // modifiée APRÈS la régularisation
  r = await F('#G12', [{ position: 0, cout_ht: 40 }], 'prix de grille, 1er complément', true);
  await q(P, "update public.gls_benefice_evenements set colis_ht = 25 where cmd_id = '#G12' and nature = 'livre'");   // modification extérieure INTERCALÉE (ex. « Régulariser » de la 045)
  r = await F('#G12', [{ position: 1, cout_ht: 40 }], 'prix de grille, 2e complément', true);
  test('#G12 : 2 compléments successifs avec une modification extérieure entre les deux', r.ok && Number((await ev('#G12')).cout_ht) === 80 && Number((await ev('#G12')).colis_ht) === 25, r);
  r = await F('#G13', [{ position: 0, cout_ht: 40 }], 'prix de grille, 1er complément', true);
  r = await F('#G13', [{ position: 1, cout_ht: 40 }], 'prix de grille, 2e complément', true);
  test('#G13 : 2 compléments successifs sans rien entre les deux : complet', r.ok && Number((await ev('#G13')).cout_ht) === 80 && (await ev('#G13')).etat === 'complet', r);
  r = await F('#G14', DEUX, 'prix de grille du matelas', true);
  await q(P, "update public.gls_benefice_evenements set jour = '2026-12-22' where cmd_id = '#G14' and nature = 'livre'");   // champ HORS coûts modifié après (jour)
  r = await F('#G10', DEUX, 'prix de grille du matelas', true);
  await q(P, "update public.gls_benefice_evenements set taux_pct = 30 where cmd_id = '#G10' and nature = 'livre'");   // autre valeur figée modifiée après (ex. « Régulariser » de la 045)
  r = await F('#G11', DEUX, 'prix de grille du matelas', true);
  const g11 = await ev('#G11');
  await q(P, "insert into public.gls_benefice_evenements (cmd_id, nature, jour, vente_ttc, vente_ht, colis, taux_pct, colis_ht, gls_ht, cout_ht, cout_inconnu, etat, benefice) values ('#G11', 'retour', '2026-12-20', $1, 999, $2, $3, $4, $5, $6, $7, $8, $9)",
    [g11.vente_ttc, g11.colis, g11.taux_pct, g11.colis_ht, g11.gls_ht, g11.cout_ht, g11.cout_inconnu, g11.etat, g11.benefice]);   // retrait dont la VENTE a été changée après
  console.log('\n7. TABLE DE SAUVEGARDE ET FONCTION FERMÉES AUX SESSIONS DE L\'APPLI');
  let eX = null; try { await q('admin', 'select * from public.sauv_couts_gls'); } catch (e) { eX = e.message; }
  test('lecture directe de la sauvegarde par une session de l\'appli : refusée', eX !== null && /permission|policy/i.test(eX), eX);
  eX = null; try { await q('admin', "update public.gls_benefice_evenements set cout_ht = 1 where cmd_id = '#G6'"); } catch (e) { eX = e.message; }
  test('modification directe du suivi par une session de l\'appli : refusée', eX !== null && /permission|policy/i.test(eX), eX);
  console.log('\n8. RETOUR ARRIÈRE PUIS RÉINSTALLATION');
  err = await appliquer('056 retour', lire('retours/056_regularisation_couts_gls_retour.sql'));
  test('retour arrière appliqué', err === null, err);
  const e2 = await ev('#G1'), e3 = await ev('#G6');
  test('livraison modifiée depuis la régularisation (#G7) : NON restaurée', Number((await ev('#G7')).benefice) === 99 && Number((await ev('#G7')).cout_ht) === 80);
  const e8 = await ev('#G8'), r8 = await un(P, "select * from public.gls_benefice_evenements where cmd_id = '#G8' and nature = 'retour'");
  test('#G8 restaurée ET son retrait dérivé remis aux valeurs d\'avant (coût 0, bénéfice vide, incomplet)', Number(e8.cout_ht) === 0 && e8.benefice === null && Number(r8.cout_ht) === 0 && r8.benefice === null && r8.etat === 'incomplet', [e8, r8]);
  test('livraisons remises dans leur état d\'avant (coût 0, 2 inconnus, incomplet, bénéfice vide)', Number(e2.cout_ht) === 0 && Number(e2.cout_inconnu) === 2 && e2.etat === 'incomplet' && e2.benefice === null
    && e2.couts_pieces.every((p) => p.cout === null) && e3.etat === 'incomplet' && Number(e3.cout_inconnu) === 2, [e2, e3]);
  test('fonction retirée, sauvegarde et journal conservés', (await un(P, "select to_regprocedure('public.liv_regulariser_couts_gls(text, jsonb, text, boolean)') as f")).f === null && (await nbSauv()) === 11 && (await jn()) === 11);
  test('autre valeur figée modifiée après (#G10, taux) : NON restaurée', Number((await ev('#G10')).taux_pct) === 30 && Number((await ev('#G10')).cout_ht) === 80);
  const e11 = await ev('#G11'), r11 = await un(P, "select * from public.gls_benefice_evenements where cmd_id = '#G11' and nature = 'retour'");
  test('#G11 : un retrait a changé depuis (vente) : la livraison N\'EST PAS restaurée non plus (tout ou rien, jamais un retrait resté aux anciens montants)', Number(e11.cout_ht) === 80 && Number(e11.benefice) === 31.2 && Number(r11.vente_ht) === 999 && Number(r11.cout_ht) === 80, [e11, r11]);
  test('#G14 : champ hors coûts modifié après (jour) : NON restaurée', Number((await ev('#G14')).cout_ht) === 80 && new Date((await ev('#G14')).jour).getUTCDate() === 22);
  const e12 = await ev('#G12'), e13 = await ev('#G13');
  test('#G12 : modification extérieure intercalée entre deux compléments : chaîne rompue, NON restaurée (taux/colis figés conservés)', Number(e12.cout_ht) === 80 && Number(e12.colis_ht) === 25, e12);
  test('#G13 : deux compléments continus : restaurée d\'un coup à l\'état d\'avant le premier (coût 0, incomplet)', Number(e13.cout_ht) === 0 && e13.benefice === null && e13.etat === 'incomplet', e13);
  const jr = await q(P, "select cmd_id, details from public.drop_journal where action = 'regularisation_cout_gls_retour' order by cmd_id");
  const jf = await q(P, "select cmd_id from public.drop_journal where action = 'regularisation_cout_gls_retour_refuse' order by cmd_id");
  test('journal du retour arrière : 1 entrée avant / après par livraison restaurée (G1, G13, G6, G8), 1 entrée « refusé » par livraison laissée (G10, G11, G12, G7, G14)', jr.length === 4 && jf.length === 5 && jr.every((x) => x.details.avant && x.details.apres), [jr.length, jf.length]);
  const j8 = jr.find((x) => x.cmd_id === '#G8');
  test('… l\'entrée du retrait dérivé (#G8) montre le bénéfice du retrait avant (31,20) et après (vide)', j8 && Number(j8.details.retraits_avant[0].benefice) === 31.2 && j8.details.retraits_apres[0].benefice === null, j8);
  test('sauvegardes utilisées marquées annulées (G1, G6, G8, G13 = 5 lignes) ; celles des livraisons laissées (G7, G10, G11, G12, G14) restent actives', Number((await un(P, 'select count(*)::int as n from public.sauv_couts_gls where annule_at is not null')).n) === 5);
  err = await appliquer('056 ter', lire('migrations/056_regularisation_couts_gls.sql'));
  test('056 réinstallée', err === null, err);
  console.log('\n9. DEUX CYCLES COMPLETS (régularisation, retour arrière, réinstallation, nouvelle régularisation, retour arrière)');
  await q(P, "update public.gls_benefice_evenements set colis_ht = 25 where cmd_id = '#G1' and nature = 'livre'");   // valeur figée entre les deux cycles
  r = await F('#G1', [{ position: 0, cout_ht: 45 }, { position: 1, cout_ht: 45 }], 'prix de grille, 2e cycle', true);
  test('2e cycle appliqué (coût 90, colis 25 : bénéfice 200 × 0,666 − 90 − 25 = 18,20)', r.ok && Number((await ev('#G1')).cout_ht) === 90 && Number((await ev('#G1')).benefice) === 18.2, r);
  err = await appliquer('056 retour 2', lire('retours/056_regularisation_couts_gls_retour.sql'));
  test('2e retour arrière appliqué', err === null, err);
  const c2 = await ev('#G1');
  test('2e retour : retour à l\'état d\'AVANT le 2e cycle (coût 0, colis_ht 25 conservé), pas à celui d\'avant le 1er cycle (22)', Number(c2.cout_ht) === 0 && Number(c2.colis_ht) === 25 && c2.benefice === null && c2.etat === 'incomplet', c2);
  err = await appliquer('056 quater', lire('migrations/056_regularisation_couts_gls.sql'));
  test('056 réinstallée une dernière fois', err === null, err);
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
