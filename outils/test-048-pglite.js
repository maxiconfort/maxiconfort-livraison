// Banc de test RÉEL de la migration 048 (caisse du livreur : un achat automatique est déduit pour le montant RÉELLEMENT PAYÉ, le
// prix du fournisseur HT ; le TTC ne sert qu'à la comptabilité) sur une base PostgreSQL JETABLE, EN MÉMOIRE (@electric-sql/pglite
// 0.2.17 : rien n'est écrit sur le disque, aucune connexion à la vraie base).
// Usage : node outils/test-048-pglite.js   (SAUTER_PGLITE=1 : « SAUTÉ », ne vaut jamais preuve)
// VALEURS FICTIVES uniquement (dépôt PUBLIC) : aucun client, aucun fournisseur, aucun prix réel.
// Schéma : relevé de la vraie base repris du banc d'intégration de la 041, puis 004 … 045 telles quelles, un achat automatique
// enregistré sous la règle de la 044, puis 048 (deux fois) : régularisation, deux versions de l'appli, commentaire de la dépense.
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 048 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 048 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 048 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 048 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { RELEVE, SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 048 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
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
  const livrer = (qui, id) => echec(qui, "update public.commandes set statut = 'livré' where id = $1", [id]);
  const cmd = (id, lignes, prix) => q(P, 'insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison) values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8)',
    [id, 'Client fictif', JSON.stringify(lignes), prix, 'Livreur-A', 'RANOU', 'en-route', AUJ]);

  console.log('\n1. SCHÉMA RELEVÉ, MIGRATIONS EN SERVICE, 038b → 045, PUIS 048 (deux fois)');
  await db.exec(SQL_ROLES);
  await db.exec('set role l41i_postgres');
  await db.exec(SQL_BASE);
  const m019 = lireMigration('019_incident_cles_2026-09-27.sql');
  const iG = m019.indexOf('create or replace function public._garde_livreur_commandes()');
  const fG = m019.indexOf('for each row execute function public._garde_livreur_commandes();', iG);
  await db.exec(m019.slice(iG, fG) + 'for each row execute function public._garde_livreur_commandes();');
  await db.exec('alter table public.commandes add column if not exists gls_livraison_etat text; alter table public.commandes add column if not exists gls_livraison_detail text; alter table public.commandes add column if not exists litige_statut text;');
  let arret = false;
  for (const m of ['004_add_composants_to_produits.sql', '020_depenses_livreur_restreint.sql', '024_stock_correspondance.sql', '025_stock_comptage_fiabilite.sql',
                   '031_ancienne_offre.sql', '038b_depenses_verrou_caisse_validee.sql', '039_arrivages_prix_revient.sql', '040_deduction_stock_serveur.sql',
                   '041_dropshipping_provenance.sql', '042_livre_garde_non_concernee.sql', '043_tournees_ordre_ecritures.sql', '044_livreur_automatique.sql',
                   '045_encaissements_gls.sql']) {
    let err = null; try { await db.exec(lireMigration(m)); } catch (e) { err = e.message; }
    if (err) { test('migration ' + m + ' appliquée telle quelle', false, err); arret = true; break; }
  }
  await db.exec('reset role');
  if (arret) { console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }

  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pl', 'Lit fictif', 'Lit', 400, 0), ('pk', 'Lit fictif K', 'Lit', 400, 0)");
  await q('admin', "insert into public.fournisseurs (nom, adresse) values ('Fournisseur fictif', '1 rue Fictive')");
  const F = (await un(P, 'select id from public.fournisseurs')).id;
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $3, 185), ($2, $3, 100)', ['pl', 'pk', F]);
  await q(P, "update public.parametres set valeur = '1' where cle = 'livreur_auto_actif'");
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T1', 'Livreur-A', $1, 'en cours', $2::jsonb)",
    [AUJ, JSON.stringify([{ cmdId: '#L0', client: 'Client fictif' }, { cmdId: '#L1', client: 'Client fictif' }])]);

  console.log('\n1 bis. ACHAT AUTOMATIQUE ENREGISTRÉ AVANT LA 048 (règle de la 044 : dépense au TTC 222), PUIS 048 APPLIQUÉE DEUX FOIS');
  await cmd('#L0', [{ produitId: 'pl', qte: 1 }], 449);
  let e = await livrer('livreur', '#L0');
  const a0 = await un(P, "select * from public.achats_fournisseur where cmd_id = '#L0'");
  const d0 = a0 && await un(P, 'select * from public.depenses where id = $1', [a0.depense_id]);
  test('avant la 048 : dépense de la tournée 222 (TTC), coût HT 185', e === null && d0 && Number(d0.montant) === 222 && Number(a0.montant_paye_ht) === 185, { e, d0 });
  const photo = async () => JSON.stringify({ a: await q(P, 'select * from public.achats_fournisseur order by id'), d: await q(P, 'select * from public.depenses order by id') });
  const avant = await photo();
  for (const passage of [1, 2]) {
    let err = null; await db.exec('set role l41i_postgres');
    try { await db.exec(lireMigration('048_caisse_achat_paye_reel.sql')); } catch (x) { err = x.message; }
    await db.exec('reset role');
    test('migration 048 appliquée telle quelle (passage ' + passage + ')', err === null, err);
    if (err) { console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }
  }
  test('la 048 ne réécrit AUCUNE donnée (achat et dépense d\'avant inchangés : 222)', (await photo()) === avant);

  console.log('\n2. ACHAT AUTOMATIQUE AU « LIVRÉ » : LA CAISSE DU LIVREUR DÉDUIT LE MONTANT PAYÉ (185), PAS LE TTC (222)');
  await cmd('#L1', [{ produitId: 'pl', qte: 1 }], 449);
  e = await livrer('livreur', '#L1');
  const a1 = await un(P, "select * from public.achats_fournisseur where cmd_id = '#L1'");
  const d1 = a1 && await un(P, 'select * from public.depenses where id = $1', ['auto-' + a1.id]);
  test('« livré » accepté, achat PAYÉ en espèces', e === null && a1 && a1.statut === 'paye' && a1.mode === 'especes', { e, a1 });
  test('achat : coût HT 185 (montant payé), TTC 222 gardé pour la comptabilité', Number(a1.montant_paye_ht) === 185 && Number(a1.montant_paye_ttc) === 222, a1);
  test('dépense de la tournée = 185 € (montant réellement payé), espèces, [AUTO], TTC cité pour la comptabilité', d1 && Number(d1.montant) === 185 && d1.mode_paie === 'Espèces'
    && d1.tournee_id === 'T1' && /^\[AUTO\]/.test(d1.comment) && /185(\.00)? € payés/.test(d1.comment) && /222(\.00)? € TTC/.test(d1.comment), d1);
  test('caisse (038b) : 222 (achat d\'avant) + 185 déduits des espèces de la tournée', Number((await un(P, "select interne.l038b_depenses_especes('T1') as d")).d) === 222 + 185);
  test('bénéfice : coût figé = 185 HT (inchangé par la 048)', Number((await un(P, "select cout_ht from public.pieces_couts where cmd_id = '#L1'")).cout_ht) === 185);

  console.log('\n2 bis. ANCIENNES DÉPENSES AU TTC SIGNALÉES À RÉGULARISER (avis Codex sur 832325d, point 1)');
  let A = await rpc('admin', 'public.liv_achats_auto($1)', [AUJ]);
  const l0 = (A.achats || []).find((x) => x.cmd_id === '#L0'), l1 = (A.achats || []).find((x) => x.cmd_id === '#L1');
  test('liste du jour : achat d\'avant signalé (dépense 222 ≠ payé 185), point de caisse non validé', l0 && Number(l0.depense_montant) === 222 && l0.a_regulariser === true && l0.caisse_validee === false, l0);
  test('achat jamais corrigé : montant payé NON ambigu (paye_ambigu = false : prix prévu HT payé)', l0 && l0.paye_ambigu === false, l0);
  test('achat enregistré sous la 048 : non signalé (dépense 185 = payé 185)', l1 && Number(l1.depense_montant) === 185 && l1.a_regulariser === false, l1);
  let r = await rpc('admin', 'public.liv_achat_auto_corriger_paye($1, $2, $3)', [a0.id, 185, 'Régularisation : dépense ramenée au montant payé']);
  const d0b = await un(P, 'select * from public.depenses where id = $1', [a0.depense_id]);
  test('régularisation : dépense 185 €, commentaire remis en cohérence (185 payés ; 222 TTC ; motif)', r.ok && Number(d0b.montant) === 185
    && /185(\.00)? € payés/.test(d0b.comment) && /222(\.00)? € TTC/.test(d0b.comment) && /Régularisation/.test(d0b.comment) && !/\(TTC/.test(d0b.comment), { r, d0b });
  A = await rpc('admin', 'public.liv_achats_auto($1)', [AUJ]);
  test('après régularisation : plus signalé', (A.achats || []).find((x) => x.cmd_id === '#L0').a_regulariser === false);

  console.log('\n3. CORRECTION PAR LE BUREAU : DEUX VERSIONS DE L\'APPLI (avis Codex sur 832325d, point 2)');
  r = await rpc('admin', 'public.liv_achat_auto_corriger($1, $2, $3)', [a1.id, 222, 'ancien appareil : TTC saisi']);
  let a1b = await un(P, 'select * from public.achats_fournisseur where id = $1', [a1.id]);
  test('ANCIENNE appli (liv_achat_auto_corriger, montant = TTC) : sens de la 044 gardé — dépense 222, HT 185, TTC 222 (pas 266,40)', r.ok
    && Number((await un(P, 'select montant from public.depenses where id = $1', [d1.id])).montant) === 222 && Number(a1b.montant_paye_ht) === 185 && Number(a1b.montant_paye_ttc) === 222, { r, a1b });
  // avis Codex sur 3eef305, point 2 (cas #2309, données fictives) : un ancien appareil a saisi le VRAI paiement (185) comme TTC
  r = await rpc('admin', 'public.liv_achat_auto_corriger($1, $2, $3)', [a1.id, 185, 'ancien appareil : 185 saisis']);
  a1b = await un(P, 'select * from public.achats_fournisseur where id = $1', [a1.id]);
  A = await rpc('admin', 'public.liv_achats_auto($1)', [AUJ]);
  let l1c = (A.achats || []).find((x) => x.cmd_id === '#L1');
  test('cas #2309 : ancienne correction « 185 » lue comme TTC → dépense 185, HT 154,17 ; signalé ET montant payé AMBIGU (paye_ambigu = true)',
    r.ok && Number(a1b.montant_paye_ht) === 154.17 && l1c && Number(l1c.depense_montant) === 185 && l1c.a_regulariser === true && l1c.paye_ambigu === true, { r, l1c });
  r = await rpc('admin', 'public.liv_achat_auto_corriger_paye($1, $2, $3)', [a1.id, 180, 'ticket fictif : 180 payés']);
  a1b = await un(P, 'select * from public.achats_fournisseur where id = $1', [a1.id]);
  const d1b = await un(P, 'select * from public.depenses where id = $1', [d1.id]);
  test('NOUVELLE appli (liv_achat_auto_corriger_paye, montant payé) : dépense 180, coût HT 180, TTC 216 (comptabilité)', r.ok && Number(d1b.montant) === 180
    && Number(a1b.montant_paye_ht) === 180 && Number(a1b.montant_paye_ttc) === 216, { r, a1b });
  test('commentaire de la dépense mis en cohérence avec le nouveau montant (avis Codex, point 4)', /180(\.00)? € payés/.test(d1b.comment) && /216(\.00)? € TTC/.test(d1b.comment)
    && !/185(\.00)? € payés/.test(d1b.comment) && /ticket fictif/.test(d1b.comment), d1b.comment);
  test('réponse : montant payé, HT et TTC', Number(r.montant_paye) === 180 && Number(r.montant_paye_ht) === 180 && Number(r.montant_paye_ttc) === 216, r);
  A = await rpc('admin', 'public.liv_achats_auto($1)', [AUJ]);
  l1c = (A.achats || []).find((x) => x.cmd_id === '#L1');
  test('après la correction au montant payé (048) : plus signalé, plus ambigu (la DERNIÈRE correction porte la règle 048)', l1c && l1c.a_regulariser === false && l1c.paye_ambigu === false, l1c);
  test('journal de la correction : avant / après, montant payé', (await nb("public.drop_journal where action = 'auto_achat_corrige' and (details ->> 'apres_paye')::numeric = 180")) === 1);
  test('correction refusée au livreur ; montant invalide, vide ou mal formé refusé ; motif trop court refusé',
    (await rpc('livreur', 'public.liv_achat_auto_corriger_paye($1, $2, $3)', [a1.id, 150, 'essai fictif'])).erreur === 'admin_requis'
    && (await rpc('admin', 'public.liv_achat_auto_corriger_paye($1, $2, $3)', [a1.id, 0, 'essai fictif'])).erreur === 'montant_invalide'
    && (await rpc('admin', 'public.liv_achat_auto_corriger_paye($1, $2, $3)', [a1.id, -5, 'essai fictif'])).erreur === 'montant_invalide'
    && (await rpc('admin', 'public.liv_achat_auto_corriger_paye($1, $2, $3)', [a1.id, 5001, 'essai fictif'])).erreur === 'montant_invalide'
    && (await rpc('admin', 'public.liv_achat_auto_corriger_paye($1, $2, $3)', [a1.id, null, 'essai fictif'])).erreur === 'montant_invalide'
    && (await rpc('admin', 'public.liv_achat_auto_corriger_paye($1, $2, $3)', [a1.id, 150, 'abc'])).erreur === 'motif_requis'
    && (await rpc('admin', 'public.liv_achat_auto_corriger_paye($1, $2, $3)', [999999, 150, 'essai fictif'])).erreur === 'achat_introuvable');
  test('refus : rien n\'a bougé (dépense 180)', Number((await un(P, 'select montant from public.depenses where id = $1', [d1.id])).montant) === 180);

  console.log('\n3 bis. DÉPENSE DE CAISSE INTROUVABLE (avis Codex sur 9992d57, point 3) : correction REFUSÉE et signalée, rien modifié');
  // simulation (données fictives) : l'achat #L0 pointe vers une dépense qui n'existe plus
  await db.exec('set session_replication_role = replica');
  await db.query('update public.achats_fournisseur set depense_id = $1 where id = $2', ['auto-absente-fictive', a0.id]);
  await db.exec('set session_replication_role = origin');
  const a0av = JSON.stringify(await un(P, 'select montant_paye_ht, montant_paye_ttc, depense_id from public.achats_fournisseur where id = $1', [a0.id]));
  const nbDep = await nb('public.depenses');
  r = await rpc('admin', 'public.liv_achat_auto_corriger_paye($1, $2, $3)', [a0.id, 185, 'Régularisation fictive']);
  test('correction refusée « depense_introuvable » (plus de faux succès)', r.ok === false && r.erreur === 'depense_introuvable', r);
  test('… rien modifié : achat inchangé, aucune dépense créée ni modifiée', JSON.stringify(await un(P, 'select montant_paye_ht, montant_paye_ttc, depense_id from public.achats_fournisseur where id = $1', [a0.id])) === a0av
    && (await nb('public.depenses')) === nbDep);
  test('… anomalie « à régulariser » signalée au bureau', (await nb("public.drop_alertes where type = 'a_regulariser' and cle = 'depense:" + a0.id + "' and vue_at is null and message like '%introuvable%'")) === 1);
  A = await rpc('admin', 'public.liv_achats_auto($1)', [AUJ]);
  const l0x = (A.achats || []).find((x) => x.cmd_id === '#L0');
  test('liste du jour : depense_absente = true, depense_montant vide, pas « à régulariser » par comparaison', l0x && l0x.depense_absente === true && l0x.depense_montant === null && l0x.a_regulariser === false, l0x);
  test('… les autres achats : depense_absente = false', (A.achats || []).filter((x) => x.cmd_id !== '#L0').every((x) => x.depense_absente === false), A.achats);
  await db.exec('set session_replication_role = replica');
  await db.query('update public.achats_fournisseur set depense_id = $1 where id = $2', [a0.depense_id, a0.id]);
  await db.exec('set session_replication_role = origin');

  console.log('\n4. POINT DE CAISSE VALIDÉ : rien ne change (règle de la 044 gardée)');
  const c38 = await un(P, "select interne.l038b_depenses_especes('T1') as d, interne.l038b_arrets_caisse((select t.stops::jsonb from public.tournees t where t.id = 'T1')) as a");
  test('point de caisse de T1 validé', (await echec('admin', "insert into public.caisse_remises (key_remise, livreur, periode, validee, par, controle_depenses, controle_arrets) values ('t_T1', 'Livreur-A', $1, true, 'admin', $2, $3)",
    [AUJ, c38.d, JSON.stringify(c38.a)])) === null);
  r = await rpc('admin', 'public.liv_achat_auto_corriger_paye($1, $2, $3)', [a1.id, 170, 'essai fictif après validation']);
  test('correction refusée « point_caisse_valide », dépense inchangée (180)', r.erreur === 'point_caisse_valide' && Number((await un(P, 'select montant from public.depenses where id = $1', [d1.id])).montant) === 180, r);
  A = await rpc('admin', 'public.liv_achats_auto($1)', [AUJ]);
  test('liste du jour : point de caisse validé indiqué (plus de régularisation possible)', (A.achats || []).every((x) => x.caisse_validee === true), A.achats);

  console.log('\n5. LIVREUR SIMPLIFIÉ ÉTEINT : comportement inchangé (aucun achat automatique)');
  await q(P, "update public.parametres set valeur = '0' where cle = 'livreur_auto_actif'");
  await cmd('#K1', [{ produitId: 'pk', qte: 1 }], 200);
  e = await livrer('livreur', '#K1');
  test('« livré » refusé DECOUPAGE_REQUIS (041), aucun achat ni dépense', /DECOUPAGE_REQUIS/.test(e || '') && (await nb("public.achats_fournisseur where cmd_id = '#K1'")) === 0, e);

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ÉCHEC DU BANC 048 : ' + (e && e.stack || e)); process.exit(1); });
