// Banc de test RÉEL de la migration 044 (livreur simplifié : provenance et achat déclarés par la base au « livré », bénéfice
// du jour, liste du matin) sur une base PostgreSQL JETABLE, EN MÉMOIRE (@electric-sql/pglite 0.2.17 = PostgreSQL 16 en
// WebAssembly : rien n'est écrit sur le disque, aucune connexion à la vraie base).
// Usage : node outils/test-044-pglite.js   (SAUTER_PGLITE=1 pour le sauter volontairement : « SAUTÉ », ne vaut jamais preuve)
// VALEURS FICTIVES uniquement (dépôt PUBLIC) : aucun client, aucun fournisseur, aucun prix réel.
//
// Schéma : le RELEVÉ de la vraie base (tables historiques, types, politiques) est lu TEL QUEL dans le banc d'intégration
// outils/test-041-integration-pglite.js (une seule source), puis les migrations sont appliquées telles quelles :
// garde du livreur de la 019, 004, 020, 024, 025, 031, puis 038b → 039 → 040 → 041 → 042 → 043 → 044 (044 rejouée).
// LIMITES : une seule connexion (la « dernière unité disputée » est jouée l'une après l'autre ; en production, le verrou
// FOR UPDATE des produits, pris dans l'ordre, sérialise deux « livré » simultanés) ; pas de PostgREST (appels en SQL) ;
// session par paramètre au lieu des en-têtes.
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 044 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 044 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 044 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

// RELEVÉ, rôles et tables historiques : repris TELS QUELS du banc d'intégration de la 041 (texte entre deux repères)
const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 044 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { RELEVE, SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 044 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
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
  const rpc = async (qui, appel, params) => (await un(qui, 'select ' + appel + ' as r', params)).r;
  const P = 'proprio';
  const AUJ = (await db.query("select to_char(current_date, 'YYYY-MM-DD') as d")).rows[0].d;
  const stock = async (id) => (await un(P, 'select stock from public.produits where id = $1', [id])).stock;
  const nb = async (sql, params) => Number((await un(P, 'select count(*)::int as n from ' + sql, params)).n);
  const interrupteur = (v) => q(P, "update public.parametres set valeur = $1 where cle = 'livreur_auto_actif'", [v]);
  const livrer = (qui, id) => echec(qui, "update public.commandes set statut = 'livré' where id = $1", [id]);
  const pieces = (id) => q(P, 'select * from public.commande_pieces where cmd_id = $1 order by id', [id]);
  const cmd = (id, lignes, prix, champs) => q(P, 'insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison) values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8)',
    [id, 'Client fictif', JSON.stringify(lignes), prix, (champs && champs.livreur !== undefined) ? champs.livreur : 'Livreur-A', (champs && champs.transporteur) || 'RANOU', (champs && champs.statut) || 'en-route', AUJ]);

  // =========================================================================================================================
  console.log('\n1. SCHÉMA RELEVÉ, MIGRATIONS EN SERVICE, PUIS 038b → 043, PUIS 044 (deux fois)');
  await db.exec(SQL_ROLES);
  await db.exec('set role l41i_postgres');
  await db.exec(SQL_BASE);
  const m019 = lireMigration('019_incident_cles_2026-09-27.sql');
  const iG = m019.indexOf('create or replace function public._garde_livreur_commandes()');
  const fG = m019.indexOf('for each row execute function public._garde_livreur_commandes();', iG);
  await db.exec(m019.slice(iG, fG) + 'for each row execute function public._garde_livreur_commandes();');
  // commande DÉJÀ LIVRÉE avant toute mise en ligne
  await db.query(`insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison) values
    ('#OLD', 'Client fictif', '[{"produit":"Matelas fictif","qte":1}]'::jsonb, 100, 'Livreur-A', 'RANOU', 'livré', to_char(current_date, 'YYYY-MM-DD'))`);
  let arret = false;
  for (const m of ['004_add_composants_to_produits.sql', '020_depenses_livreur_restreint.sql', '024_stock_correspondance.sql', '025_stock_comptage_fiabilite.sql',
                   '031_ancienne_offre.sql', '038b_depenses_verrou_caisse_validee.sql', '039_arrivages_prix_revient.sql', '040_deduction_stock_serveur.sql',
                   '041_dropshipping_provenance.sql', '042_livre_garde_non_concernee.sql', '043_tournees_ordre_ecritures.sql', '044_livreur_automatique.sql', '044_livreur_automatique.sql']) {
    let err = null; try { await db.exec(lireMigration(m)); } catch (e) { err = e.message; }
    if (m.startsWith('044') || err) test('migration ' + m + ' appliquée telle quelle', err === null, err);
    if (err) { arret = true; break; }
  }
  await db.exec('reset role');
  if (arret) { console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }
  test('interrupteur livreur_auto_actif présent et ÉTEINT par défaut', (await un(P, "select valeur from public.parametres where cle = 'livreur_auto_actif'")).valeur === '0');
  test('taux de charges du bénéfice VIDE par défaut (aucune valeur dans le code)', (await un(P, "select valeur from public.parametres where cle = 'benefice_taux_charges_pct'")).valeur === '');

  // Données FICTIVES
  await q(P, `insert into public.produits (id, nom, cat, prix, stock) values
    ('pm', 'Matelas fictif', 'Matelas', 400, 1), ('ps', 'Sommier fictif', 'Sommier', 100, 0), ('pn', 'Lit fictif', 'Lit', 300, 0),
    ('px', 'Oreiller fictif', 'Accessoire', 50, 2), ('pt', 'Surmatelas fictif', 'Accessoire', 80, 0)`);
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pm', 150, 'CUMP'), ('ps', 40, 'CUMP'), ('pn', 120, 'CUMP')");
  await q('admin', "insert into public.fournisseurs (nom, adresse) values ('Fournisseur fictif 1', '1 rue Fictive'), ('Fournisseur fictif 2', '2 rue Fictive')");
  const [F1, F2] = (await q(P, 'select id from public.fournisseurs order by id')).map((x) => x.id);
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $2, 160), ($1, $3, 160), ($4, $2, 90), ($5, $2, 30)', ['pm', F1, F2, 'pn', 'pt']);
  test('fournisseur par défaut réglable par l\'administrateur (un seul par référence)',
    (await echec('admin', 'update public.fournisseur_prix set par_defaut = true where produit_id = $1 and fournisseur_id = $2', ['pm', F2])) === null
    && (await echec('admin', 'update public.fournisseur_prix set par_defaut = true where produit_id = $1 and fournisseur_id = $2', ['pm', F1])) !== null);

  // =========================================================================================================================
  console.log('\n2. INTERRUPTEUR ÉTEINT : comportement INCHANGÉ');
  await cmd('#Z1', [{ produitId: 'pm', qte: 1 }], 480);
  test('liv_auto_actif = faux pour une session, rien sans session', (await rpc('livreur', 'public.liv_auto_actif()')) === false && (await rpc('aucune', 'public.liv_auto_actif()')) === null);
  let e = await livrer('livreur', '#Z1');
  test('« livré » d\'une commande concernée jamais découpée : refusé DECOUPAGE_REQUIS (comme la 041)', /DECOUPAGE_REQUIS/.test(e || ''), e);
  test('rien n\'a été créé (ni pièce, ni achat, ni dépense)', (await nb("public.commande_pieces where cmd_id = '#Z1'")) === 0 && (await nb('public.achats_fournisseur')) === 0 && (await nb('public.depenses')) === 0);

  // =========================================================================================================================
  console.log('\n3. LISTE DU MATIN (interrupteur indifférent) : même règle que le « livré », aucun prix');
  await cmd('#A1', [{ produitId: 'pm', qte: 1 }], 480);
  await cmd('#A2', [{ produitId: 'pm', qte: 1 }], 480);
  await cmd('#A3', [{ produitId: 'pn', qte: 1 }], 360);
  await cmd('#A4', [{ produitId: 'ps', qte: 1 }], 120);
  await cmd('#A5', [{ produit: 'Article hors catalogue', qte: 1 }], 60);
  await cmd('#A6', [{ produitId: 'pm', qte: 1 }], 480);
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T1', 'Livreur-A', $1, 'en cours', $2::jsonb)",
    [AUJ, JSON.stringify(['#A1', '#A2', '#A3', '#A4', '#A5'].map((c) => ({ cmdId: c, client: 'Client fictif' })))]);
  let L = await rpc('livreur', 'public.liv_liste_matin($1)', ['T1']);
  const depot = (L.depot || []).map((x) => x.libelle + '×' + x.qte).join(',');
  const achat = (L.acheter || []).map((x) => x.fournisseur + ':' + x.articles.map((a) => a.libelle + '×' + a.qte + '[' + a.commandes.join('/') + ']').join('+')).join(';');
  test('liste du matin : « Au dépôt » = la dernière unité pour le 1er arrêt seulement', depot === 'Matelas fictif×1' && L.depot[0].commandes[0] === '#A1', L.depot);
  test('liste du matin : « À acheter » chez le fournisseur par défaut (matelas, 2e arrêt) et chez le seul fournisseur (lit)',
    achat === 'Fournisseur fictif 1:Lit fictif×1[#A3];Fournisseur fictif 2:Matelas fictif×1[#A2]', achat);
  test('liste du matin : sans fournisseur ni catalogue → « À régulariser »', (L.a_regulariser || []).map((x) => x.cmd_id).sort().join(',') === '#A4,#A5', L.a_regulariser);
  test('liste du matin : aucun prix dans la réponse', !/prix|_ht|ttc/i.test(JSON.stringify(L)));
  test('liste du matin : un autre livreur ne la lit pas', (await rpc('livreurB', 'public.liv_liste_matin($1)', ['T1'])).erreur === 'tournee_introuvable');
  test('liste du matin : rien n\'est écrit', (await nb("public.commande_pieces where cmd_id like '#A%'")) === 0);

  // =========================================================================================================================
  console.log('\n4. INTERRUPTEUR ALLUMÉ : DÉPÔT, PUIS ACHAT SUR LA DERNIÈRE UNITÉ DISPUTÉE');
  await interrupteur('1');
  test('liv_auto_actif = vrai', (await rpc('livreur', 'public.liv_auto_actif()')) === true);
  e = await livrer('livreur', '#A1');
  let pA1 = await pieces('#A1');
  test('#A1 « livré » par le livreur SANS aucune déclaration : accepté', e === null, e);
  test('#A1 : pièce Dépôt, livrée, déclarée « auto »', pA1.length === 1 && pA1[0].provenance === 'depot' && pA1[0].livraison === 'livree' && /^auto:/.test(pA1[0].declare_par), pA1);
  test('#A1 : stock retiré UNE fois, dans la même écriture (1 → 0), aucun achat', (await stock('pm')) === 0
    && (await un(P, "select stock_deduit from public.commandes where id = '#A1'")).stock_deduit === true && (await nb('public.achats_fournisseur')) === 0);
  let r = await rpc('livreur', 'public.deduire_stock_livraison($1)', ['#A1']);
  test('#A1 : la déduction demandée ensuite par l\'appli répond « déjà fait » (stock inchangé)', r.ok && r.deja === true && (await stock('pm')) === 0, r);
  e = await livrer('livreur', '#A2');
  const a2 = await un(P, "select * from public.achats_fournisseur where cmd_id = '#A2'");
  const d2 = a2 && await un(P, 'select * from public.depenses where id = $1', ['auto-' + a2.id]);
  test('#A2 (même dernière unité) : « livré » accepté, ACHAT chez le fournisseur par défaut', e === null && a2 && Number(a2.fournisseur_id) === Number(F2), { e, a2 });
  test('#A2 : achat PAYÉ en espèces au prix lu en base (160 HT, 192 TTC)', a2.statut === 'paye' && a2.mode === 'especes' && Number(a2.montant_paye_ht) === 160 && Number(a2.montant_paye_ttc) === 192, a2);
  test('#A2 : dépense « Achat fournisseur » de la tournée T1, espèces, 192 €, marquée [AUTO]', d2 && d2.tournee_id === 'T1' && d2.mode_paie === 'Espèces' && Number(d2.montant) === 192
    && d2.cat === 'Achat fournisseur' && /^\[AUTO\]/.test(d2.comment), d2);
  test('#A2 : stock du dépôt inchangé (0), coût figé = achat 160', (await stock('pm')) === 0
    && Number((await un(P, "select cout_ht from public.pieces_couts where cmd_id = '#A2'")).cout_ht) === 160);
  test('caisse (038b) : la dépense automatique compte dans les espèces de la tournée', Number((await un(P, "select interne.l038b_depenses_especes('T1') as d")).d) === 192);

  console.log('\n5. DOUBLE PASSAGE « LIVRÉ »');
  e = await livrer('livreur', '#A2');
  test('« livré » réenregistré : accepté, AUCUN nouvel achat ni nouvelle dépense', e === null && (await nb("public.achats_fournisseur where cmd_id = '#A2'")) === 1 && (await nb("public.depenses where id like 'auto-%'")) === 1, e);

  // =========================================================================================================================
  console.log('\n6. ACHAT MANUEL ET AUTOMATIQUE SUR LA MÊME TOURNÉE ; FOURNISSEUR UNIQUE');
  await q(P, "insert into public.depenses (id, date_depense, cat, montant, livreur, comment, mode_paie, tournee_id) values ('man-1', $1, 'Achat fournisseur', 50, 'Livreur-A', 'saisie manuelle fictive', 'Espèces', 'T1')", [AUJ]);
  e = await livrer('livreur', '#A3');
  const a3 = await un(P, "select * from public.achats_fournisseur where cmd_id = '#A3'");
  test('#A3 (un seul fournisseur) : achat chez lui, 90 HT', e === null && a3 && Number(a3.fournisseur_id) === Number(F1) && Number(a3.montant_paye_ht) === 90, { e, a3 });
  test('alerte « achat manuel ET automatique » sur la tournée T1 (une seule)', (await nb("public.drop_alertes where type = 'auto_manuel' and cle = 'tournee:T1'")) === 1);

  // =========================================================================================================================
  console.log('\n7. COÛT INCONNU / À RÉGULARISER : JAMAIS BLOQUANT');
  e = await livrer('livreur', '#A4');
  let p4 = await pieces('#A4');
  test('#A4 (plus en stock, aucun fournisseur) : « livré » accepté', e === null, e);
  test('#A4 : pièce livrée, coût figé « inconnu », alerte « à régulariser », stock non touché', p4[0].livraison === 'livree'
    && (await un(P, "select source from public.pieces_couts where cmd_id = '#A4'")).source === 'inconnu'
    && (await nb("public.drop_alertes where type = 'a_regulariser' and cmd_id = '#A4'")) === 1 && (await stock('ps')) === 0, p4);
  e = await livrer('livreur', '#A5');
  test('#A5 (article hors catalogue) : « livré » accepté, alerte « à régulariser »', e === null && (await nb("public.drop_alertes where type = 'a_regulariser' and cmd_id = '#A5'")) === 1, e);
  await cmd('#A7', [{ produitId: 'px', qte: 1 }], 60);
  e = await livrer('livreur', '#A7');
  test('#A7 (en stock, sans prix de revient) : Dépôt, stock 2 → 1', e === null && (await pieces('#A7'))[0].provenance === 'depot' && (await stock('px')) === 1, e);

  // =========================================================================================================================
  console.log('\n8. REPORTÉ / ABSENT / ANNULÉ : RIEN NE BOUGE');
  for (const st of ['reporté', 'absent', 'annulé']) {
    const id = '#R-' + st;
    await cmd(id, [{ produitId: 'pn', qte: 1 }], 360);
    const err = await echec('livreur', 'update public.commandes set statut = $1 where id = $2', [st, id]);
    test('« ' + st + ' » : accepté, aucune pièce déclarée, aucun achat, aucune dépense', err === null && (await nb('public.commande_pieces where cmd_id = $1 and provenance is not null', [id])) === 0
      && (await nb('public.achats_fournisseur where cmd_id = $1', [id])) === 0, err);
  }
  test('stock et dépenses inchangés par ces issues', (await stock('pn')) === 0 && (await nb("public.depenses where id like 'auto-%'")) === 2);

  // =========================================================================================================================
  console.log('\n9. UNITÉ PROMISE : pièce livrée dont le stock n\'est pas encore retiré (ancienne appli, déduction en attente)');
  await q('admin', "select public.mouvement_stock_produit('pm', 'entree', 1, 'arrivage fictif', 'cle-044-1')");
  test('entrée d\'une unité de matelas par la base : stock 0 → 1', (await stock('pm')) === 1);
  await interrupteur('0');
  await cmd('#P1', [{ produitId: 'pm', qte: 1 }], 480);
  const pP1 = (await rpc('livreur', 'public.drop_pieces($1)', ['#P1'])).pieces[0];
  await rpc('livreur', 'public.drop_declarer($1, $2, null, null)', [pP1.id, 'depot']);
  await rpc('livreur', 'public.drop_confirmer_livraison($1, $2::jsonb)', ['#P1', JSON.stringify([{ id: pP1.id, livree: true }])]);
  e = await livrer('livreur', '#P1');
  test('#P1 livrée à la main (ancienne appli), déduction pas encore faite : stock toujours 1', e === null && (await stock('pm')) === 1, e);
  await interrupteur('1');
  e = await livrer('livreur', '#A6');
  test('#A6 : l\'unité est promise à #P1 → ACHAT (pas de double emploi de la dernière unité)', e === null
    && (await un(P, "select provenance from public.commande_pieces where cmd_id = '#A6'")).provenance === 'fournisseur' && (await stock('pm')) === 1, e);
  r = await rpc('livreur', 'public.deduire_stock_livraison($1)', ['#P1']);
  test('#P1 : sa déduction retire bien l\'unité (1 → 0)', r.ok && (await stock('pm')) === 0, r);

  // =========================================================================================================================
  console.log('\n10. POINT DE CAISSE DÉJÀ VALIDÉ (038b) : achat enregistré, dépense non, alerte');
  await cmd('#C1', [{ produitId: 'pn', qte: 1 }], 360);
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T2', 'Livreur-A', $1, 'en cours', $2::jsonb)", [AUJ, JSON.stringify([{ cmdId: '#C1', client: 'Client fictif' }])]);
  const c38 = await un(P, "select interne.l038b_depenses_especes('T2') as d, interne.l038b_arrets_caisse((select t.stops::jsonb from public.tournees t where t.id = 'T2')) as a");
  test('point de caisse de T2 validé', (await echec('admin', "insert into public.caisse_remises (key_remise, livreur, periode, validee, par, controle_depenses, controle_arrets) values ('t_T2', 'Livreur-A', $1, true, 'admin', $2, $3)",
    [AUJ, c38.d, JSON.stringify(c38.a)])) === null);
  e = await livrer('livreur', '#C1');
  const aC1 = await un(P, "select * from public.achats_fournisseur where cmd_id = '#C1'");
  test('#C1 : « livré » accepté, achat payé SANS dépense, alerte « à régulariser »', e === null && aC1 && aC1.statut === 'paye' && aC1.depense_id === null
    && (await nb("public.depenses where tournee_id = 'T2'")) === 0 && (await nb("public.drop_alertes where type = 'a_regulariser' and cle = $1", ['depense:' + aC1.id])) === 1, { e, aC1 });

  // =========================================================================================================================
  console.log('\n11. SESSIONS NON TRAITÉES ET COMMANDES NON CONCERNÉES');
  await cmd('#K1', [{ produitId: 'px', qte: 1 }], 60);
  e = await livrer('collab', '#K1');
  test('collaboratrice : comportement de la 041 inchangé (DECOUPAGE_REQUIS, rien d\'automatique)', /DECOUPAGE_REQUIS/.test(e || '') && (await nb("public.commande_pieces where cmd_id = '#K1'")) === 0, e);
  await cmd('#G1', [{ produitId: 'pn', qte: 1 }], 360, { transporteur: 'GLS' });
  e = await livrer('admin', '#G1');
  test('commande GLS : livrée sans pièces ni achat (non concernée)', e === null && (await nb("public.commande_pieces where cmd_id = '#G1'")) === 0 && (await nb("public.achats_fournisseur where cmd_id = '#G1'")) === 0, e);
  await q(P, "update public.commandes set instr = 'note fictive' where id = '#OLD'");
  test('commande déjà livrée avant l\'activation : jamais retraitée', (await nb("public.commande_pieces where cmd_id = '#OLD'")) === 0);

  // =========================================================================================================================
  console.log('\n12. RETOUR APRÈS LIVRAISON : stock recrédité, dépense gardée');
  await q('admin', "update public.commandes set statut = 'annulé', annulation_motif = 'autre' where id = '#A1'");
  r = await rpc('admin', 'public.recrediter_stock_livraison($1, false)', ['#A1']);
  test('#A1 annulée après livraison : stock du dépôt recrédité (0 → 1)', r.ok && (await stock('pm')) === 1, r);
  await q('admin', "update public.commandes set statut = 'annulé', annulation_motif = 'autre' where id = '#A2'");
  r = await rpc('admin', 'public.recrediter_stock_livraison($1, false)', ['#A2']);
  test('#A2 annulée après livraison : dépense automatique GARDÉE, article acheté → stock du camion', (await nb("public.depenses where id = $1", ['auto-' + a2.id])) === 1
    && (await nb('public.stock_camion where achat_id = $1', [a2.id])) === 1, r);
  test('le livreur ne supprime pas la dépense automatique (020 : aucune suppression livreur)', (await q('livreur', 'delete from public.depenses where id = $1 returning id', ['auto-' + a2.id])).length === 0
    && (await nb('public.depenses where id = $1', ['auto-' + a2.id])) === 1);
  // (relecture sur 39a0b84, point 4) écriture DIRECTE d'une dépense automatique : refusée par la base, même à l'administrateur
  const idA2 = 'auto-' + a2.id, montantA2 = Number((await un(P, 'select montant from public.depenses where id = $1', [idA2])).montant);
  const eUpd = await echec('admin', 'update public.depenses set montant = 190 where id = $1', [idA2]);
  const eDel = await echec('admin', 'delete from public.depenses where id = $1', [idA2]);
  const eUps = await echec('admin', "insert into public.depenses (id, date_depense, cat, montant, livreur, mode_paie, tournee_id) values ($1, $2, 'Achat fournisseur', 1, 'Livreur-A', 'Espèces', 'T1') on conflict (id) do update set montant = excluded.montant", [idA2, AUJ]);
  const eNeuve = await echec('livreur', "insert into public.depenses (id, date_depense, cat, montant, livreur, mode_paie, tournee_id) values ('auto-999999', $1, 'Achat fournisseur', 1, 'LIVREUR-A', 'Espèces', 'T1')", [AUJ]);
  test('dépense automatique : modification, suppression et envoi complet DIRECTS refusés à l\'administrateur (« DEPENSE_AUTOMATIQUE »), création « auto-… » refusée au livreur',
    [eUpd, eDel, eUps, eNeuve].every((x) => /DEPENSE_AUTOMATIQUE/.test(x || '')) && Number((await un(P, 'select montant from public.depenses where id = $1', [idA2])).montant) === montantA2,
    { eUpd, eDel, eUps, eNeuve });
  test('dépense ordinaire : toujours modifiable par l\'administrateur', (await echec('admin', "update public.depenses set montant = 51 where id = 'man-1'")) === null);
  test('maintenance du serveur (sans session) : permise', (await echec(P, 'update public.depenses set comment = comment where id = $1', [idA2])) === null);

  // =========================================================================================================================
  console.log('\n12 bis. RELIVRAISON APRÈS ANNULATION : l\'unité achetée, passée dans le camion, est reprise (aucun 2e achat)');
  await q('admin', "update public.commandes set statut = 'annulé', annulation_motif = 'autre' where id = '#A3'");
  r = await rpc('admin', 'public.recrediter_stock_livraison($1, false)', ['#A3']);
  test('#A3 annulée après livraison : l\'article acheté est dans le camion', r.ok && (await nb("public.stock_camion where achat_id = $1 and status = 'en_camion'", [a3.id])) === 1, r);
  await q('admin', "update public.commandes set statut = 'en-route' where id = '#A3'");
  const depAvant = await nb("public.depenses where id like 'auto-%'");
  L = await rpc('livreur', 'public.liv_liste_matin($1)', ['T1']);
  test('liste du matin : #A3 « Déjà dans le camion », pas « À acheter »', (L.camion || []).some((x) => x.commandes.includes('#A3'))
    && !(L.acheter || []).some((f) => f.articles.some((a) => a.commandes.includes('#A3'))), L);
  e = await livrer('livreur', '#A3');
  const p3 = (await pieces('#A3'))[0];
  test('#A3 relivrée : « Déjà dans le camion » (l\'unité achetée), AUCUN nouvel achat ni nouvelle dépense', e === null && p3.provenance === 'camion'
    && (await nb("public.achats_fournisseur where cmd_id = '#A3'")) === 1 && (await nb("public.depenses where id like 'auto-%'")) === depAvant
    && (await nb("public.stock_camion where achat_id = $1 and status = 'livre'", [a3.id])) === 1, { e, p3 });

  console.log('\n12 ter. LIGNES CHANGÉES ET « LIVRÉ » DANS LA MÊME ÉCRITURE (administrateur) : préparation sur les lignes enregistrées');
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pq', 'Coussin fictif A', 'Accessoire', 20, 3), ('pr', 'Coussin fictif B', 'Accessoire', 20, 3)");
  await cmd('#M1', [{ produitId: 'pq', qte: 1 }], 24);
  e = await echec('admin', "update public.commandes set lignes = $1::jsonb, statut = 'livré' where id = '#M1'", [JSON.stringify([{ produitId: 'pr', qte: 1 }])]);
  const pM1 = await pieces('#M1');
  test('#M1 : pièces = NOUVEL article, son stock retiré (3 → 2), l\'ancien intact (3)', e === null && pM1.length === 1 && pM1[0].produit_id === 'pr'
    && pM1[0].livraison === 'livree' && (await stock('pr')) === 2 && (await stock('pq')) === 3, { e, pM1, pr: await stock('pr'), pq: await stock('pq') });

  // =========================================================================================================================
  console.log('\n13. BÉNÉFICE DU JOUR (administrateur seulement)');
  for (const qui of ['livreur', 'collab', 'aucune']) test('bénéfice refusé à la session « ' + qui + ' »', (await rpc(qui, 'public.liv_benefice_jour($1)', [AUJ])).erreur === 'admin_requis');
  let B = await rpc('admin', 'public.liv_benefice_jour($1)', [AUJ]);
  test('taux de charges vide : bénéfice NON calculé (« réglage manquant »), jamais 0', B.ok && B.reglage_manquant === true && B.benefice === null, B);
  await q(P, "update public.parametres set valeur = '10' where cle = 'benefice_taux_charges_pct'");
  B = await rpc('admin', 'public.liv_benefice_jour($1)', [AUJ]);
  const ligne = (id) => (B.commandes || []).find((x) => x.cmd_id === id);
  test('#A3 : 360 TTC ÷ 1,2 × 0,9 − 90 = 180', ligne('#A3') && ligne('#A3').benefice === 180 && ligne('#A3').etat === 'complet', ligne('#A3'));
  test('#A6 : 480 TTC ÷ 1,2 × 0,9 − 160 = 200', ligne('#A6') && ligne('#A6').benefice === 200, ligne('#A6'));
  test('#A4 (coût inconnu) et #A7 (sans prix de revient) : « incomplet », non comptées', ligne('#A4').etat === 'incomplet' && ligne('#A4').benefice === null && ligne('#A7').etat === 'incomplet');
  test('GLS (province) : à part, « non calculée »', (B.province_non_calculee || []).some((x) => x.cmd_id === '#G1' && x.etat === 'non_calculee') && !ligne('#G1'));
  const attendu = (B.commandes || []).filter((x) => x.benefice !== null).reduce((s, x) => s + x.benefice, 0);
  test('total = somme des seules commandes complètes', Math.abs(B.benefice - attendu) < 0.005 && B.commandes_incompletes >= 3, B);

  // =========================================================================================================================
  console.log('\n13 bis. STOCK TAMPON, ACHAT « PRÉVU » DE L\'ANCIENNE APPLI, COMMANDE HORS BORNES');
  r = await rpc('admin', 'public.drop_tampon_entree($1, $2, $3::date, $4, $5, $6::jsonb)', ['cle-044-t', F1, AUJ, 'especes', null, JSON.stringify([{ produit_id: 'pt', qte: 1, prix_ttc: 36 }])]);
  await cmd('#T1', [{ produitId: 'pt', qte: 1 }], 96);
  e = await livrer('livreur', '#T1');
  const pT1 = (await pieces('#T1'))[0];
  test('#T1 : unité du stock tampon prise en premier (provenance tampon, son fournisseur), lot 1 → 0, coût du lot', r.ok && e === null && pT1.provenance === 'tampon'
    && Number(pT1.fournisseur_id) === Number(F1) && (await un(P, "select sum(quantite_restante)::int as n from public.stock_tampon_lots where produit_id = 'pt'")).n === 0
    && Number((await un(P, "select cout_ht from public.pieces_couts where cmd_id = '#T1'")).cout_ht) === 30, { r, e, pT1 });
  await interrupteur('0');
  await cmd('#V1', [{ produitId: 'pn', qte: 1 }], 360);
  const pV1 = (await rpc('livreur', 'public.drop_pieces($1)', ['#V1'])).pieces[0];
  await q('admin', "insert into public.drop_produits (produit_id, actif, motif) values ('pn', true, 'essai fictif')");
  await rpc('livreur', 'public.drop_declarer($1, $2, $3, null)', [pV1.id, 'fournisseur', F1]);
  const prevu = await un(P, "select statut from public.achats_fournisseur where cmd_id = '#V1'");
  await interrupteur('1');
  e = await livrer('livreur', '#V1');
  const aV1 = await un(P, "select * from public.achats_fournisseur where cmd_id = '#V1' order by id desc limit 1");
  test('achat « prévu » laissé par l\'ancienne appli : payé automatiquement, une seule dépense', !!prevu && prevu.statut === 'prevu' && e === null
    && (await nb("public.achats_fournisseur where cmd_id = '#V1' and statut = 'paye'")) === 1 && (await nb('public.depenses where id = $1', ['auto-' + aV1.id])) === 1, { prevu, e, aV1 });
  await cmd('#H1', [{ produitId: 'px', qte: 60 }], 600);
  e = await livrer('livreur', '#H1');
  test('commande hors bornes (60 unités) : jamais bloquante — dérogation automatique tracée + alerte', e === null
    && (await nb("public.drop_derogations where cmd_id = '#H1' and motif like 'Automatique (044)%'")) === 1
    && (await nb("public.drop_alertes where type = 'a_regulariser' and cmd_id = '#H1'")) === 1, e);

  // =========================================================================================================================
  console.log('\n13 ter. MÊME LOGIQUE POUR LA LISTE DU MATIN ET LE « LIVRÉ » : ligne du camion sans identifiant, achat déjà payé');
  // ligne chargée HIER par l'appli (scEntreeCamion : libellé seul, sans produit_id), restée dans le camion
  await q(P, "insert into public.stock_camion (livreur, produit_libelle, quantite, source_cmd_id, charge_at, status) values ('Livreur-A', 'Coussin fictif A', 1, '#Y0', now() - interval '1 day', 'en_camion')");
  await cmd('#Y1', [{ produitId: 'pq', qte: 1 }], 24);
  await interrupteur('0');
  await cmd('#Y2', [{ produitId: 'pn', qte: 1 }], 360);
  const pY2 = (await rpc('livreur', 'public.drop_pieces($1)', ['#Y2'])).pieces[0];
  await rpc('livreur', 'public.drop_declarer($1, $2, $3, null)', [pY2.id, 'fournisseur', F1]);
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4)', [pY2.id, 108, 'especes', null]);
  await interrupteur('1');
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T3', 'Livreur-A', $1, 'en cours', $2::jsonb)",
    [AUJ, JSON.stringify([{ cmdId: '#Y1', client: 'Client fictif' }, { cmdId: '#Y2', client: 'Client fictif' }])]);
  L = await rpc('livreur', 'public.liv_liste_matin($1)', ['T3']);
  const dansCamion = (id) => (L.camion || []).some((x) => x.commandes.includes(id));
  const aAcheter = (id) => (L.acheter || []).some((f) => f.articles.some((a) => a.commandes.includes(id)));
  test('liste : ligne du camion SANS identifiant reconnue à son libellé → #Y1 « Déjà dans le camion », pas « Au dépôt »', dansCamion('#Y1')
    && !(L.depot || []).some((x) => x.commandes.includes('#Y1')), L);
  test('liste : #Y2 dont l\'achat est DÉJÀ PAYÉ (041) → pas « À acheter »', r.ok && dansCamion('#Y2') && !aAcheter('#Y2'), { r, L });
  const stPq = await stock('pq'), depY = await nb("public.depenses where id like 'auto-%' or id like 'drop-%'");
  e = await livrer('livreur', '#Y1');
  const pY1 = (await pieces('#Y1'))[0];
  test('« livré » #Y1 : même choix que la liste — l\'unité du camion est consommée (fermée « livre », plus jamais reproposée) et retirée UNE fois du dépôt (chargée sans déduction, règle 041)', e === null && pY1.provenance === 'camion'
    && (await stock('pq')) === stPq - 1 && (await nb("public.stock_camion where source_cmd_id = '#Y0' and status = 'livre'")) === 1, { e, pY1 });
  e = await livrer('livreur', '#Y2');
  test('« livré » #Y2 : aucun nouvel achat ni nouvelle dépense', e === null && (await nb("public.achats_fournisseur where cmd_id = '#Y2'")) === 1
    && (await nb("public.depenses where id like 'auto-%' or id like 'drop-%'")) === depY, e);

  // =========================================================================================================================
  console.log('\n13 quater. UNITÉS DU DÉPÔT DANS LE CAMION, ARRÊTS IGNORÉS, TOURNÉE DE LA DÉPENSE, DÉDUCTION EN PANNE');
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pa', 'Article fictif A', 'Accessoire', 30, 1), ('pz', 'Article fictif Z', 'Accessoire', 30, 5), ('pf', 'Article fictif F', 'Accessoire', 30, 5)");
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $2, 10), ($3, $2, 10)', ['pa', F1, 'pz']);
  // stock 1 = l'unité chargée HIER au dépôt (pas encore déduite) : il n'en reste AUCUNE au dépôt
  await q(P, "insert into public.stock_camion (livreur, produit_libelle, quantite, source_cmd_id, charge_at, status, produit_id) values ('Livreur-A', 'Article fictif A', 1, '#Z0', now() - interval '1 day', 'en_camion', 'pa')");
  await cmd('#ZA', [{ produitId: 'pa', qte: 2 }], 72);
  await cmd('#ZR', [{ produitId: 'pz', qte: 1 }], 36);
  await cmd('#ZG', [{ produitId: 'pz', qte: 1 }], 36, { transporteur: 'GLS' });
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T4', 'Livreur-A', $1, 'en cours', $2::jsonb)",
    [AUJ, JSON.stringify([{ cmdId: '#ZA', client: 'Client fictif' }, { cmdId: '#ZR', client: 'Client fictif', statut: 'reporté' }, { cmdId: '#ZG', client: 'Client fictif' }])]);
  L = await rpc('livreur', 'public.liv_liste_matin($1)', ['T4']);
  const qteDe = (grp, id) => (L[grp] || []).reduce((n, x) => n + ((x.commandes || []).includes(id) ? x.qte : 0), 0)
    + (grp === 'acheter' ? (L.acheter || []).reduce((n, f) => n + f.articles.reduce((m, a) => m + (a.commandes.includes(id) ? a.qte : 0), 0), 0) : 0);
  test('liste : stock 1 + 1 unité du dépôt chargée hier, commande de 2 → 1 « Déjà dans le camion » + 1 « À acheter », rien au dépôt',
    qteDe('camion', '#ZA') === 1 && qteDe('acheter', '#ZA') === 1 && qteDe('depot', '#ZA') === 0, L);
  test('liste : arrêt reporté et commande GLS (non concernée par le « livré » automatique) ignorés',
    !JSON.stringify(L.lignes).includes('#ZR') && !JSON.stringify(L.lignes).includes('#ZG'), L.lignes);
  e = await livrer('livreur', '#ZA');
  const pZA = await pieces('#ZA');
  test('« livré » #ZA : 1 camion + 1 achat (l\'unité chargée n\'est pas comptée deux fois)', e === null
    && pZA.map((x) => x.provenance).sort().join(',') === 'camion,fournisseur', { e, pZA });
  // tournée de la dépense : celle du livreur et du jour de livraison, pas la plus récente
  await cmd('#ZE', [{ produitId: 'pa', qte: 1 }], 36);
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T5', 'Livreur-A', $1, 'en cours', $2::jsonb), ('T6', 'Livreur-B', '2099-01-01', 'préparée', $2::jsonb)",
    [AUJ, JSON.stringify([{ cmdId: '#ZE', client: 'Client fictif' }])]);
  e = await livrer('livreur', '#ZE');
  const aZE = await un(P, "select tournee_id from public.achats_fournisseur where cmd_id = '#ZE'");
  test('dépense de #ZE sur la tournée du livreur au jour de livraison (T5), pas la plus récente (T6)', e === null && aZE && aZE.tournee_id === 'T5'
    && (await un(P, "select tournee_id from public.depenses where comment like '%#ZE%'")).tournee_id === 'T5', { e, aZE });
  // déduction en panne sur ce chemin (panne simulée dans la base jetable) : « livré » passe, alerte visible
  await contexte(P); await db.exec(`create function public.test_panne() returns trigger language plpgsql as $$ begin if new.cmd_id = '#ZF' then raise exception 'panne simulée'; end if; return new; end $$;
              create trigger test_panne before insert on public.stock_sorties_livraison for each row execute function public.test_panne();`); await db.exec('reset role');
  await cmd('#ZF', [{ produitId: 'pf', qte: 1 }], 36);
  e = await livrer('livreur', '#ZF');
  test('déduction en échec au « livré » : livré accepté, stock NON retiré, alerte « à régulariser » visible', e === null && (await stock('pf')) === 5
    && (await nb("public.drop_alertes where type = 'a_regulariser' and cle = 'deduction:#ZF' and vue_at is null")) === 1, e);
  await q(P, 'drop trigger test_panne on public.stock_sorties_livraison');

  console.log('\n13 quinquies. FIN DE JOURNÉE : l\'administrateur voit et corrige les achats automatiques, sans SQL');
  for (const qui of ['livreur', 'collab']) test('liste des achats automatiques refusée à « ' + qui + ' »', (await rpc(qui, 'public.liv_achats_auto($1)', [AUJ])).erreur === 'admin_requis');
  let A = await rpc('admin', 'public.liv_achats_auto($1)', [AUJ]);
  const achZE = A.ok && (A.achats || []).find((x) => x.cmd_id === '#ZE');
  test('liste du jour : achats automatiques (montants HT / TTC, dépense) et alertes non vues', !!achZE && Number(achZE.montant_paye_ttc) === 12 && achZE.depense_id
    && (A.alertes || []).some((x) => x.cle === 'deduction:#ZF'), A);
  test('correction refusée au livreur', (await rpc('livreur', 'public.liv_achat_auto_corriger($1, $2, $3)', [achZE.id, 15, 'essai fictif'])).erreur === 'admin_requis');
  r = await rpc('admin', 'public.liv_achat_auto_corriger($1, $2, $3)', [achZE.id, 15, 'ticket fictif : prix réel']);
  test('correction du montant : achat 15 TTC / 12,50 HT, dépense 15 €', r.ok && Number((await un(P, 'select montant_paye_ttc from public.achats_fournisseur where id = $1', [achZE.id])).montant_paye_ttc) === 15
    && Number((await un(P, 'select montant_paye_ht from public.achats_fournisseur where id = $1', [achZE.id])).montant_paye_ht) === 12.5
    && Number((await un(P, 'select montant from public.depenses where id = $1', [achZE.depense_id])).montant) === 15, r);
  B = await rpc('admin', 'public.liv_benefice_jour($1)', [AUJ]);
  const bZE = (B.commandes || []).find((x) => x.cmd_id === '#ZE');
  test('bénéfice : le coût corrigé (12,50 HT) remplace le coût figé', bZE && bZE.cout_ht === 12.5, bZE);
  r = await rpc('admin', 'public.liv_achat_auto_annuler($1, $2)', [achZE.id, 'pas acheté (fictif)']);
  B = await rpc('admin', 'public.liv_benefice_jour($1)', [AUJ]);
  const bZE2 = (B.commandes || []).find((x) => x.cmd_id === '#ZE');
  test('annulation : achat annulé, dépense retirée, commande « incomplet » (coût à revoir), alerte', r.ok
    && (await un(P, 'select statut from public.achats_fournisseur where id = $1', [achZE.id])).statut === 'annule'
    && (await nb('public.depenses where id = $1', [achZE.depense_id])) === 0 && bZE2 && bZE2.etat === 'incomplet'
    && (await nb("public.drop_alertes where type = 'a_regulariser' and cle = $1", ['annule:' + achZE.id])) === 1, { r, bZE2 });
  test('un achat saisi à la main (041) ne se corrige pas par cet écran', (await rpc('admin', 'public.liv_achat_auto_corriger($1, $2, $3)',
    [(await un(P, "select id from public.achats_fournisseur where cmd_id = '#Y2'")).id, 10, 'essai fictif'])).erreur === 'pas_automatique');

  console.log('\n13 sexies. RELECTURE SUR 1f67490 : point de caisse validé, chargé d\'un arrêt reporté, fournisseur par défaut');
  // #C1 : tournée T2 au point de caisse VALIDÉ, achat automatique SANS dépense (aucun déclencheur de depenses ne le protège)
  const aC1b = await un(P, "select * from public.achats_fournisseur where cmd_id = '#C1'");
  r = await rpc('admin', 'public.liv_achat_auto_corriger($1, $2, $3)', [aC1b.id, 50, 'essai fictif de correction']);
  const r2 = await rpc('admin', 'public.liv_achat_auto_annuler($1, $2)', [aC1b.id, 'essai fictif d\'annulation']);
  const aC1c = await un(P, 'select * from public.achats_fournisseur where id = $1', [aC1b.id]);
  test('point de caisse VALIDÉ, achat sans dépense : correction ET annulation refusées (« point_caisse_valide »), achat inchangé',
    r.erreur === 'point_caisse_valide' && r2.erreur === 'point_caisse_valide' && aC1c.statut === 'paye' && Number(aC1c.montant_paye_ttc) === Number(aC1b.montant_paye_ttc), { r, r2, aC1c });
  // article chargé AUJOURD'HUI pour un arrêt reporté : il reste dans le camion, il ne libère pas le dépôt pour une autre commande
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pw', 'Article fictif W', 'Accessoire', 30, 1)");
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $2, 10)', ['pw', F1]);
  await cmd('#WR', [{ produitId: 'pw', qte: 1 }], 36);
  await cmd('#WA', [{ produitId: 'pw', qte: 1 }], 36);
  await q(P, "insert into public.stock_camion (livreur, produit_libelle, quantite, source_cmd_id, source_tournee_id, charge_at, status, produit_id) values ('Livreur-A', 'Article fictif W', 1, '#WR', 'T7', now(), 'en_camion', 'pw')");
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T7', 'Livreur-A', $1, 'en cours', $2::jsonb)",
    [AUJ, JSON.stringify([{ cmdId: '#WR', client: 'Client fictif', statut: 'reporté' }, { cmdId: '#WA', client: 'Client fictif' }])]);
  L = await rpc('livreur', 'public.liv_liste_matin($1)', ['T7']);
  test('liste : l\'unité chargée pour l\'arrêt REPORTÉ reste comptée hors dépôt → #WA « À acheter », pas « Au dépôt »',
    (L.acheter || []).some((f) => f.articles.some((a) => a.commandes.includes('#WA'))) && !(L.depot || []).some((x) => x.commandes.includes('#WA')), L);
  // fournisseur par défaut : changé en une seule transaction par la base
  let rD = null; try { rD = await rpc('admin', 'public.liv_fournisseur_par_defaut($1)', [(await un(P, "select id from public.fournisseur_prix where produit_id = 'pm' and fournisseur_id = $1", [F1])).id]); } catch (err) { rD = { erreur: String(err.message) }; }
  const defs = await q(P, "select fournisseur_id from public.fournisseur_prix where produit_id = 'pm' and par_defaut");
  let rDl = null; try { rDl = await rpc('livreur', 'public.liv_fournisseur_par_defaut($1)', [1]); } catch (err) { rDl = { erreur: String(err.message) }; }
  test('fournisseur par défaut changé en UNE transaction : exactement un, le nouveau ; refusé au livreur', rD && rD.ok === true && defs.length === 1
    && Number(defs[0].fournisseur_id) === Number(F1) && rDl && rDl.erreur === 'admin_requis', { rD, defs, rDl });

  console.log('\n13 septies. RELECTURE SUR 90d6c81 : ligne du camion sans commande d\'origine ; achat payé sans dépense');
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pv', 'Article fictif V', 'Accessoire', 30, 1)");
  await q(P, "insert into public.stock_camion (livreur, produit_libelle, quantite, source_cmd_id, charge_at, status, produit_id) values ('Livreur-A', 'Article fictif V', 1, null, now(), 'en_camion', 'pv')");
  test('unité du dépôt dans le camion SANS commande d\'origine (source_cmd_id vide) : décomptée du dépôt (plus d\'unité libre)',
    Number((await un(P, "select interne.l044_dispo('pv', '#VX', array['#VX']) as d")).d) === 0);
  await q(P, "delete from public.caisse_remises where key_remise = 't_T2'");   // l'administrateur annule la validation de T2
  r = await rpc('admin', 'public.liv_achat_auto_corriger($1, $2, $3)', [aC1b.id, Number(aC1b.montant_paye_ttc), 'dépense manquante, créée par le bureau (fictif)']);
  const dC1 = await un(P, 'select * from public.depenses where id = $1', ['auto-' + aC1b.id]);
  test('achat payé SANS dépense : la correction CRÉE la dépense de la tournée (journalisée), l\'alerte est marquée vue', r.ok && r.depense_creee === true
    && dC1 && dC1.tournee_id === 'T2' && Number(dC1.montant) === Number(aC1b.montant_paye_ttc)
    && (await un(P, 'select depense_id from public.achats_fournisseur where id = $1', [aC1b.id])).depense_id === dC1.id
    && (await nb("public.drop_journal where action = 'auto_achat_corrige' and (details ->> 'depense_creee')::boolean")) === 1
    && (await nb("public.drop_alertes where cle = $1 and vue_at is not null", ['depense:' + aC1b.id])) === 1, { r, dC1 });

  console.log('\n13 octies. RELECTURE SUR bf1368b : livreur attribué avec « livré », articles partagés, clôture non confirmée, libellé ambigu');
  // a) livreur attribué DANS la même écriture que « livré » : préparation sur les valeurs ÉCRITES (son camion)
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pk', 'Article fictif K', 'Accessoire', 30, 0)");
  await q(P, "insert into public.stock_camion (livreur, produit_libelle, quantite, source_cmd_id, charge_at, status, produit_id) values ('Livreur-A', 'Article fictif K', 1, '#K0', now() - interval '1 day', 'en_camion', 'pk')");
  await cmd('#LK', [{ produitId: 'pk', qte: 1 }], 36, { livreur: '' });
  e = await echec('admin', "update public.commandes set livreur = 'Livreur-A', statut = 'livré' where id = '#LK'");
  const pLK = await pieces('#LK');
  test('livreur attribué et « livré » dans la même écriture : unité reprise dans le camion de CE livreur (valeurs écrites)', e === null && pLK.length === 1 && pLK[0].provenance === 'camion', { e, pLK });
  // b) articles partagés dans la liste du matin
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pp', 'Article fictif P', 'Accessoire', 30, 1)");
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $2, 10)', ['pp', F1]);
  await cmd('#P8', [{ produitId: 'pp', qte: 1 }], 36); await cmd('#P9', [{ produitId: 'pp', qte: 1 }], 36);
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T8', 'Livreur-A', $1, 'en cours', $2::jsonb)",
    [AUJ, JSON.stringify([{ cmdId: '#P8', client: 'Client fictif' }, { cmdId: '#P9', client: 'Client fictif' }])]);
  L = await rpc('livreur', 'public.liv_liste_matin($1)', ['T8']);
  const sh = (L.partages || []).find((x) => x.libelle === 'Article fictif P');
  test('liste : dernière unité demandée deux fois → « article partagé » (2 demandés, 1 disponible, 1 manque)', sh && sh.demande === 2 && sh.disponible === 1 && sh.manque === 1, L.partages);
  // c) clôture hors ligne au montant non confirmé : signalée au bureau
  r = await rpc('livreur', 'public.liv_cloture_non_confirmee($1, $2)', ['T1', 123.4]);
  const rB = await rpc('livreurB', 'public.liv_cloture_non_confirmee($1, $2)', ['T1', 1]);
  A = await rpc('admin', 'public.liv_achats_auto($1)', [AUJ]);
  test('clôture hors ligne « non confirmée » : alerte visible du bureau ; refusée pour la tournée d\'un autre livreur', r.ok && rB.erreur === 'tournee_introuvable'
    && (A.alertes || []).some((x) => x.cle === 'cloture_nc:T1' && /NON CONFIRMÉES/.test(x.message)), { r, rB });
  // d) ligne du camion sans produit au libellé ambigu (deux fiches au même nom) : jamais reprise, signalée
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pd1', 'Article double', 'Accessoire', 30, 0), ('pd2', 'Article double', 'Accessoire', 30, 0)");
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $2, 10)', ['pd1', F1]);
  await q(P, "insert into public.stock_camion (livreur, produit_libelle, quantite, source_cmd_id, charge_at, status) values ('Livreur-A', 'Article double', 1, '#D0', now() - interval '1 day', 'en_camion')");
  await cmd('#DB', [{ produitId: 'pd1', qte: 1 }], 36);
  e = await livrer('livreur', '#DB');
  test('libellé ambigu : la ligne du camion n\'est PAS reprise (achat), alerte « à rattacher »', e === null && (await pieces('#DB'))[0].provenance === 'fournisseur'
    && (await nb("public.drop_alertes where type = 'a_regulariser' and cle like 'camion_ambigu:%'")) === 1, e);

  console.log('\n13 nonies. RELECTURE SUR a9535a9 : tournée de la dépense, pièce déclarée « Dépôt » plus loin dans la tournée');
  // 1) la commande n'est que dans la tournée d'un AUTRE livreur : dépense sans tournée + alerte
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pn3', 'Article fictif N3', 'Accessoire', 30, 0), ('po', 'Article fictif O', 'Accessoire', 30, 1)");
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $2, 10)', ['pn3', F1]);
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $2, 10)', ['po', F1]);
  await cmd('#NT', [{ produitId: 'pn3', qte: 1 }], 36);
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T9', 'Livreur-B', $1, 'en cours', $2::jsonb)", [AUJ, JSON.stringify([{ cmdId: '#NT', client: 'Client fictif' }])]);
  e = await livrer('livreur', '#NT');
  const aNT = await un(P, "select * from public.achats_fournisseur where cmd_id = '#NT'");
  test('commande seulement dans la tournée d\'un AUTRE livreur : achat sans tournée (jamais T9), alerte explicite', e === null && aNT && aNT.tournee_id === null
    && (await nb("public.depenses where id = $1 and coalesce(tournee_id, '') = 'T9'", ['auto-' + aNT.id])) === 0
    && (await nb("public.drop_alertes where type = 'a_regulariser' and cle like 'sans_tournee:%' and cmd_id = '#NT'")) === 1, { e, aNT });
  // 2) liste : pièce non déclarée AVANT une pièce déjà déclarée « Dépôt » du même produit (une seule unité)
  await cmd('#O1', [{ produitId: 'po', qte: 1 }], 36); await cmd('#O2', [{ produitId: 'po', qte: 1 }], 36);
  await interrupteur('0');
  const pO2 = (await rpc('livreur', 'public.drop_pieces($1)', ['#O2'])).pieces[0];
  await rpc('livreur', 'public.drop_declarer($1, $2, null, null)', [pO2.id, 'depot']);
  await interrupteur('1');
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T10', 'Livreur-A', $1, 'en cours', $2::jsonb)",
    [AUJ, JSON.stringify([{ cmdId: '#O1', client: 'Client fictif' }, { cmdId: '#O2', client: 'Client fictif' }])]);
  L = await rpc('livreur', 'public.liv_liste_matin($1)', ['T10']);
  const auDepot = (L.depot || []).reduce((n, x) => n + (x.commandes.includes('#O1') ? 1 : 0) + (x.commandes.includes('#O2') ? 1 : 0), 0);
  test('liste : la dernière unité déjà déclarée « Dépôt » pour #O2 n\'est pas redonnée à #O1 (#O1 « À acheter »)', auDepot === 1
    && (L.depot || []).some((x) => x.commandes.includes('#O2')) && (L.acheter || []).some((f) => f.articles.some((a) => a.commandes.includes('#O1'))), L);

  console.log('\n13 decies. 10e RETOUR : ligne du camion au libellé ambigu ni reprise ni décomptée (même règle), signalée');
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pd3', 'Article double B', 'Accessoire', 30, 1), ('pd4', 'Article double B', 'Accessoire', 30, 1)");
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $2, 10)', ['pd3', F1]);
  await q(P, "insert into public.stock_camion (livreur, produit_libelle, quantite, source_cmd_id, charge_at, status) values ('Livreur-A', 'Article double B', 1, '#DX', now() - interval '1 day', 'en_camion')");
  await cmd('#DB2', [{ produitId: 'pd3', qte: 1 }], 36);
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T11', 'Livreur-A', $1, 'en cours', $2::jsonb)", [AUJ, JSON.stringify([{ cmdId: '#DB2', client: 'Client fictif' }])]);
  L = await rpc('livreur', 'public.liv_liste_matin($1)', ['T11']);
  test('liste : stock disponible malgré la ligne ambiguë → « Au dépôt » ; ligne signalée « à rattacher »', (L.depot || []).some((x) => x.commandes.includes('#DB2'))
    && (L.camion_ambigus || []).some((x) => x.libelle === 'Article double B'), L);
  e = await livrer('livreur', '#DB2');
  test('« livré » : même règle — Dépôt (ligne ambiguë ni reprise ni décomptée), stock 1 → 0, alerte « camion_ambigu »', e === null
    && (await pieces('#DB2'))[0].provenance === 'depot' && (await stock('pd3')) === 0
    && (await nb("public.drop_alertes where cle like 'camion_ambigu:%' and cmd_id = '#DB2'")) === 1, e);

  // =========================================================================================================================
  console.log('\n14. INTERRUPTEUR ÉTEINT DE NOUVEAU : retour exact au comportement d\'avant');
  await interrupteur('0');
  await cmd('#Z2', [{ produitId: 'px', qte: 1 }], 60);
  e = await livrer('livreur', '#Z2');
  test('« livré » de nouveau refusé DECOUPAGE_REQUIS, rien créé', /DECOUPAGE_REQUIS/.test(e || '') && (await nb("public.commande_pieces where cmd_id = '#Z2'")) === 0, e);

  // =========================================================================================================================
  console.log('\n15. RETOUR ARRIÈRE COMPLET (texte en tête de la 044, joué tel quel), comportement d\'avant, puis 044 RÉAPPLIQUÉE');
  const src44 = lireMigration('044_livreur_automatique.sql').split('\r').join('');
  const ra = src44.indexOf('--   begin;'), rb = src44.indexOf('--   commit;', ra);
  const retour = src44.slice(ra, rb + '--   commit;'.length).split('\n').map((l) => l.replace(/^--   /, '')).join('\n');
  await interrupteur('1');   // même interrupteur allumé : après le retour arrière, plus rien d'automatique
  let eRa = null; await contexte(P); try { await db.exec(retour); } catch (err) { eRa = err.message; } finally { await db.exec('reset role'); }
  const restes = Number((await un(P, "select count(*)::int as n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where (s.nspname = 'interne' and p.proname like 'l044\\_%') or (s.nspname = 'public' and p.proname like 'liv\\_%')")).n);
  const declRestes = Number((await un(P, "select count(*)::int as n from pg_trigger where tgname in ('commandes_auto_044', 'commandes_auto_044_apres', 'depenses_auto_044')")).n);
  test('retour arrière COMPLET exécuté sans erreur : aucune fonction l044_ / liv_ ni déclencheur de la 044 restant', eRa === null && restes === 0 && declRestes === 0, { eRa, restes, declRestes });
  await interrupteur('1');
  await cmd('#RB', [{ produitId: 'px', qte: 1 }], 60);
  e = await livrer('livreur', '#RB');
  test('après le retour arrière (interrupteur allumé quand même) : comportement d\'avant, « livré » refusé DECOUPAGE_REQUIS',
    /DECOUPAGE_REQUIS/.test(e || '') && (await nb("public.commande_pieces where cmd_id = '#RB'")) === 0, e);
  test('après le retour arrière : dépense « auto-… » de nouveau modifiable directement par l\'administrateur (garde retirée)',
    (await echec('admin', 'update public.depenses set comment = comment where id = $1', [idA2])) === null);
  let eRe = null; try { await db.exec(lireMigration('044_livreur_automatique.sql')); } catch (err) { eRe = err.message; }
  e = await livrer('livreur', '#RB');
  test('044 RÉAPPLIQUÉE après le retour arrière : auto-contrôle passé, « livré » de nouveau traité par la base', eRe === null && e === null
    && (await nb("public.commande_pieces where cmd_id = '#RB' and livraison = 'livree'")) === 1, { eRe, e });

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ÉCHEC DU BANC 044 :', e && e.stack || e); process.exit(1); });
