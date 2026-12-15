// Banc de test RÉEL de la migration 049 (achat saisi à la main par le livreur, « Enlevé et payé », 041 : montant RÉELLEMENT payé
// en HT ; écart comparé au prix prévu HT ; TTC = HT payé × 1,20 pour la comptabilité) sur une base PostgreSQL JETABLE, EN MÉMOIRE
// (@electric-sql/pglite 0.2.17 : rien n'est écrit sur le disque, aucune connexion à la vraie base).
// Usage : node outils/test-049-pglite.js   (SAUTER_PGLITE=1 : « SAUTÉ », ne vaut jamais preuve)
// VALEURS FICTIVES uniquement (dépôt PUBLIC) : aucun client, aucun fournisseur, aucun prix réel.
// Schéma : relevé de la vraie base repris du banc d'intégration de la 041, puis 004 … 045, 048, puis 049 (deux fois), puis son
// retour arrière (supabase/retours/049_enlevement_paye_reel_retour.sql), puis 049 de nouveau.
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 049 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 049 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 049 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
const lireRetour = (n) => fs.readFileSync(path.join(racine, 'supabase', 'retours', n), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 049 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { RELEVE, SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 049 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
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

  console.log('\n1. SCHÉMA RELEVÉ, MIGRATIONS EN SERVICE 038b → 045 ET 048 (la 049 viendra après un achat saisi à l\'ancienne)');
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
                   '045_encaissements_gls.sql', '048_caisse_achat_paye_reel.sql']) {
    const err = await appliquer(m, lireMigration(m));
    if (err) { test('migration ' + m + ' appliquée telle quelle', false, err); console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }
  }
  test('041 → 045 et 048 appliquées telles quelles', true);

  // Données fictives : un lit à 185 € HT chez un fournisseur fictif (TTC attendu 222), activé en dropshipping
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pl', 'Lit fictif', 'Lit', 400, 0)");
  await q('admin', "insert into public.fournisseurs (nom, adresse) values ('Fournisseur fictif', '1 rue Fictive')");
  const F = (await un(P, 'select id from public.fournisseurs')).id;
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $2, 185)', ['pl', F]);
  await q('admin', "insert into public.drop_produits (produit_id, actif, motif) values ('pl', true, 'rupture')");
  const CMDS = ['#A0', '#M0', '#N1', '#N2', '#V1', '#V2', '#V3', '#V4', '#R1', '#R2', '#R3'];
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T1', 'Livreur-A', $1, 'en cours', $2::jsonb)",
    [AUJ, JSON.stringify(CMDS.map((id) => ({ cmdId: id, client: 'Client fictif' })))]);
  async function piece(id) {
    await q(P, 'insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison) values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8)',
      [id, 'Client fictif', JSON.stringify([{ produitId: 'pl', qte: 1 }]), 449, 'Livreur-A', 'RANOU', 'en-route', AUJ]);
    const p = (await rpc('livreur', 'public.drop_pieces($1)', [id])).pieces[0];
    const d = await rpc('livreur', 'public.drop_declarer($1, $2, $3, null)', [p.id, 'fournisseur', F]);
    if (!d || !d.ok) throw new Error('déclaration refusée ' + id + ' ' + JSON.stringify(d));
    return p.id;
  }
  const achat = (id) => un(P, 'select * from public.achats_fournisseur where cmd_id = $1', [id]);
  const depense = async (id) => { const a = await achat(id); return a && un(P, 'select * from public.depenses where id = $1', [a.depense_id]); };
  const alerteEcart = async (id) => un(P, "select * from public.drop_alertes where type = 'ecart_prix' and cmd_id = $1", [id]);
  const n = (x) => (x == null ? null : Number(x));

  console.log('\n2. ACHAT SAISI À L\'ANCIENNE (TTC 222, HT vide) AVANT LA 049, PUIS 049 APPLIQUÉE DEUX FOIS : RIEN N\'EST RÉÉCRIT');
  const pA0 = await piece('#A0');
  let r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4, $5)', [pA0, 222, 'especes', null, null]);
  test('avant la 049 : achat enregistré (dépense 222, HT 185, TTC 222)', r.ok && n((await depense('#A0')).montant) === 222 && n((await achat('#A0')).montant_paye_ht) === 185, r);
  // avis Codex sur 3eef305, point 3 : le MARQUEUR de la v7.5.217 (p_mode « especes:paye_reel ») envoyé à une base SANS la 049 est REFUSÉ
  const pM0 = await piece('#M0');
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4, $5)', [pM0, 185, 'especes:paye_reel', null, null]);
  test('avant la 049 : nouveau format (marqueur) REFUSÉ « mode_invalide », rien enregistré (jamais lu comme un TTC)', r.ok === false && r.erreur === 'mode_invalide'
    && (await achat('#M0')).statut === 'prevu' && !(await depense('#M0')), r);
  const photo = async () => JSON.stringify({ a: await q(P, 'select id, statut, montant_paye_ht, montant_paye_ttc, tva_pct, mode, depense_id from public.achats_fournisseur order by id'),
    d: await q(P, 'select id, montant, comment, mode_paie, tournee_id from public.depenses order by id'), al: await q(P, 'select type, cle, message, montant from public.drop_alertes order by id') });
  const avant = await photo();
  const defs = async () => (await q(P, "select string_agg(pg_get_functiondef(p.oid), E'\\n' order by p.proname) as d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'interne' and p.proname in ('l041_piece_json', 'l041_marge')"))[0].d.replace(/\r/g, '');   // fins de ligne du fichier sans importance
  const defs041 = await defs();
  for (let i = 1; i <= 2; i++) {
    let m049 = null; try { m049 = lireMigration('049_enlevement_paye_reel.sql'); } catch (e) { /* absente */ }
    const err = m049 === null ? 'fichier 049_enlevement_paye_reel.sql absent' : await appliquer('049', m049);
    test('migration 049 appliquée telle quelle (passage ' + i + ')', err === null, err);
  }
  test('aucun achat, aucune dépense, aucune alerte réécrits par la 049 (pas de rétro-correction)', (await photo()) === avant);

  console.log('\n3. NOUVEAU FORMAT (appli v7.5.217 : MARQUEUR EXPLICITE p_mode « especes:paye_reel » / « cb:paye_reel », montant réellement payé dans p_montant_ttc)');
  const pN1 = await piece('#N1');
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4, $5)', [pN1, 185, 'especes:paye_reel', null, null]);
  const aN1 = await achat('#N1'), dN1 = await depense('#N1');
  test('paiement conforme de 185 : dépense de la tournée 185 (caisse), espèces', r.ok && dN1 && n(dN1.montant) === 185 && dN1.mode_paie === 'Espèces' && dN1.tournee_id === 'T1', { r, dN1 });
  test('coût HT 185 (marge), TTC 222 = 185 × 1,20 (comptabilité)', n(aN1.montant_paye_ht) === 185 && n(aN1.montant_paye_ttc) === 222, aN1);
  test('AUCUNE alerte « Écart de prix » (plus de fausse alerte −37)', !(await alerteEcart('#N1')) && n(r.ecart) === 0, { r, al: await alerteEcart('#N1') });
  test('réponse : dépense 185, montant payé 185, HT 185, TTC 222', n(r.depense && r.depense.montant) === 185 && n(r.montant_paye) === 185 && n(r.montant_paye_ht) === 185 && n(r.montant_paye_ttc) === 222, r);
  test('libellé de la dépense : « 185 € payés ; 222 € TTC comptabilité »', /185(\.00)? € payés/.test(dN1.comment) && /222(\.00)? € TTC comptabilité/.test(dN1.comment), dN1.comment);
  test('caisse (038b) : 185 € déduits des espèces de la tournée pour cet achat', Number((await un(P, "select interne.l038b_depenses_especes('T1') as d")).d) === 222 + 185);
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4, $5)', [pN1, 185, 'especes:paye_reel', null, null]);
  test('rejoué (file d\'attente) : « deja », rien en double', r.ok && r.deja === true && (await nb("public.depenses where id like 'drop-%'")) === 2, r);
  const pN2 = await piece('#N2');
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4, $5)', [pN2, 190, 'cb:paye_reel', null, null]);
  const alN2 = await alerteEcart('#N2');
  test('payé 190 au lieu de 185 HT prévus : alerte d\'écart +5, comparée au HT', r.ok && n(r.ecart) === 5 && alN2 && n(alN2.montant) === 5 && /190(\.00)? € .*185(\.00)? € HT prévus/.test(alN2.message), { r, alN2 });
  test('… dépense 190 en CB, coût HT 190, TTC 228', n((await depense('#N2')).montant) === 190 && (await depense('#N2')).mode_paie === 'CB'
    && n((await achat('#N2')).montant_paye_ht) === 190 && n((await achat('#N2')).montant_paye_ttc) === 228);

  console.log('\n3 bis. AFFICHAGE : LA BASE DONNE LA DÉPENSE RÉELLEMENT ENREGISTRÉE (avis Codex sur d0dd8d2, point 1)');
  const achatLu = async (qui, id) => ((await rpc(qui, 'public.drop_pieces_lire($1)', [id])).pieces || [])[0];
  let pl = await achatLu('livreur', '#N1');
  test('écran du livreur (pièce) : achat.depense_id = drop-<achat>, achat.depense_montant = 185 (pas le TTC 222)', pl && pl.achat && pl.achat.depense_id === aN1.depense_id
    && n(pl.achat.depense_montant) === 185 && n(pl.achat.montant_paye_ttc) === 222, pl && pl.achat);
  pl = await achatLu('livreur', '#A0');
  test('… ancien achat (TTC saisi) : depense_montant = 222', pl && n(pl.achat.depense_montant) === 222, pl && pl.achat);
  pl = await achatLu('collab', '#N1');
  test('collaboratrice : toujours AUCUN achat ni montant (droits de la 041 inchangés)', pl && pl.achat === undefined && pl.depense_montant === undefined, pl);
  let mp = ((await rpc('admin', 'public.drop_marge_commande($1)', ['#N1'])).pieces || [])[0];
  test('fiche commande / détail de tournée (marge) : achat_id, depense_id, depense_montant 185 par pièce', mp && n(mp.achat_id) === n(aN1.id) && mp.depense_id === aN1.depense_id && n(mp.depense_montant) === 185, mp);
  mp = ((await rpc('admin', 'public.drop_marge_commande($1)', ['#A0'])).pieces || [])[0];
  test('… ancien achat : depense_montant 222', mp && n(mp.depense_montant) === 222, mp);
  mp = ((await rpc('admin', 'public.drop_marge_commande($1)', ['#N2'])).pieces || [])[0];
  test('… payé en CB 190 : depense_montant 190, mode cb', mp && n(mp.depense_montant) === 190 && mp.mode === 'cb', mp);

  console.log('\n4. ANCIEN FORMAT ENCORE REÇU (téléphone en cache ancien, file hors ligne) : comportement de la 041 inchangé');
  const pV1 = await piece('#V1');
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4, $5)', [pV1, 222, 'especes', null, null]);
  test('TTC 222, HT vide : dépense 222, HT 185 (222 ÷ 1,20), TTC 222, aucune alerte', r.ok && n((await depense('#V1')).montant) === 222 && n((await achat('#V1')).montant_paye_ht) === 185
    && n((await achat('#V1')).montant_paye_ttc) === 222 && !(await alerteEcart('#V1')), r);
  const pV2 = await piece('#V2');
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4)', [pV2, 230, 'especes', null]);
  test('appel à 4 paramètres (TTC 230) : dépense 230, alerte d\'écart +8 comparée au TTC attendu (règle de la 041)', r.ok && n((await depense('#V2')).montant) === 230
    && n((await alerteEcart('#V2')).montant) === 8, { r, al: await alerteEcart('#V2') });
  const pV3 = await piece('#V3');
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4, $5)', [pV3, 228, 'especes', null, 190]);
  test('TTC 228 avec HT de facture 190 : dépense 228, HT 190, TTC 228 (règle de la 041)', r.ok && n((await depense('#V3')).montant) === 228
    && n((await achat('#V3')).montant_paye_ht) === 190 && n((await achat('#V3')).montant_paye_ttc) === 228, r);
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4, $5)', [await piece('#R1'), 200, 'especes', null, 201]);
  test('HT supérieur au montant : refusé « montant_ht_invalide » (inchangé)', r.ok === false && r.erreur === 'montant_ht_invalide', r);
  // avis Codex sur 3eef305, point 3 : un ANCIEN envoi avec un HT de facture ÉGAL au TTC reste lu selon la 041 (plus de comparaison de montants)
  const pV4 = await piece('#V4');
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4, $5)', [pV4, 185, 'especes', null, 185]);
  test('ancien envoi HT = TTC (185 / 185) : règle de la 041 (dépense 185, HT 185, TTC 185, écart −37 comparé au TTC attendu, pas « payé réel »)', r.ok && r.paye_reel_ht === false
    && n((await depense('#V4')).montant) === 185 && n((await achat('#V4')).montant_paye_ht) === 185 && n((await achat('#V4')).montant_paye_ttc) === 185 && n((await alerteEcart('#V4')).montant) === -37, { r, al: await alerteEcart('#V4') });
  const pR3 = await piece('#R3');
  for (const [mode, ht, attendu] of [['especes:paye_reel', 150, 'montant_ht_invalide'], ['especes:autre', null, 'mode_invalide'], [':paye_reel', null, 'mode_invalide'], ['virement:paye_reel', null, 'mode_invalide'], ['  CB:PAYE_REEL  ', 0, 'montant_ht_invalide']]) {
    r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4, $5)', [pR3, 185, mode, null, ht]);
    if (!(r.ok === false && r.erreur === attendu)) test('marqueur mal formé ou HT contradictoire refusé (' + mode + ' / ' + ht + ')', false, r);
  }
  test('marqueur mal formé (especes:autre, :paye_reel, virement:paye_reel) ou HT contradictoire avec le marqueur : refusé, rien enregistré', (await achat('#R3')).statut === 'prevu' && !(await depense('#R3')));
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4, $5)', [pR3, 185, '  CB:Paye_Reel ', null, 185]);
  test('marqueur en majuscules / espaces, HT égal au montant : accepté (CB, payé réel 185, TTC 222)', r.ok && r.paye_reel_ht === true && (await depense('#R3')).mode_paie === 'CB' && n((await achat('#R3')).montant_paye_ttc) === 222, r);

  console.log('\n5. RETOUR ARRIÈRE (supabase/retours/049_enlevement_paye_reel_retour.sql) PUIS 049 DE NOUVEAU');
  let retour = null; try { retour = lireRetour('049_enlevement_paye_reel_retour.sql'); } catch (e) { /* absent */ }
  let err = retour === null ? 'fichier de retour absent' : await appliquer('retour 049', retour);
  test('retour arrière exécuté tel quel', err === null, err);
  test('retour arrière : fonctions d\'affichage de la 041 rétablies À L\'IDENTIQUE (définitions comparées)', (await defs()) === defs041);
  pl = await achatLu('livreur', '#N1');
  test('… après retour : plus de depense_montant (affichage de la 041)', pl && pl.achat && pl.achat.depense_montant === undefined, pl && pl.achat);
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4, $5)', [await piece('#R2'), 185, 'especes', null, 185]);
  test('après retour : règle de la 041 (TTC enregistré = 185, alerte d\'écart −37 comparée au TTC)', r.ok && n((await achat('#R2')).montant_paye_ttc) === 185 && n((await alerteEcart('#R2')).montant) === -37, r);
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4, $5)', [pM0, 185, 'especes:paye_reel', null, null]);
  test('après retour : le marqueur de la v7.5.217 est de nouveau REFUSÉ (« mode_invalide »), rien enregistré', r.ok === false && r.erreur === 'mode_invalide' && (await achat('#M0')).statut === 'prevu', r);
  err = await appliquer('049', lireMigration('049_enlevement_paye_reel.sql'));
  test('049 réappliquée après le retour', err === null, err);
  pl = await achatLu('livreur', '#N1');
  test('… réappliquée : depense_montant 185 de nouveau', pl && n(pl.achat.depense_montant) === 185);

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ÉCHEC DU BANC 049 : ' + (e && e.stack || e)); process.exit(1); });
