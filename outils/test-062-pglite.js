// Banc RÉEL de la migration 062 (stock des livraisons GLS, encaissement jamais effacé, arrêts invisibles du livreur) sur base PostgreSQL JETABLE EN MÉMOIRE
// (@electric-sql/pglite 0.2.17). VALEURS FICTIVES (dépôt PUBLIC). Usage : node outils/test-062-pglite.js
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 062 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 062 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 062 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
const lire = (f) => fs.readFileSync(path.join(racine, 'supabase', f), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 062 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { RELEVE, SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 062 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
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

  console.log('\n1. SCHÉMA RELEVÉ, migrations 038b → 061, paiement 027-029, puis 062');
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
                   '057_resync_commande_livree.sql', '058_resync_piece_cout_inconnu.sql', '059_camion_sans_lignes_fantomes.sql', '060_achat_avant_livraison.sql', '061_sav_reprises.sql']) {
    const err = await appliquer(lireMigration(m));
    if (err) { test('migration ' + m + ' appliquée telle quelle', false, err); console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }
  }
  test('038b → 061 appliquées telles quelles', true);

  // Verrou de paiement : fonctions RÉELLES de la 027 et de la 029 (les déclencheurs du reste de la 027 ne sont pas utiles ici)
  const m027 = lireMigration('027_paiement_verrou_journal.sql').replace(/\r/g, ''), m029 = lireMigration('029_paiement_avant_livraison.sql').replace(/\r/g, '');
  const morceau = (t, debut, fin) => { const i = t.indexOf(debut), j = t.indexOf(fin, i); if (i < 0 || j < 0) throw new Error('introuvable : ' + debut); return t.slice(i, j + fin.length); };
  for (const col of ['payment_source text', 'payment_transactions jsonb', 'ticket_cb text', 'encaisse_par text', 'encaisse_at timestamptz', 'encaisse_tournee text', 'origine text', 'ref_marketplace text', 'instr text']) await appliquer('alter table public.commandes add column if not exists ' + col);
  for (const bloc of [morceau(m027, 'create table if not exists public.journal_financier', '\n);'), morceau(m027, 'create or replace function interne._payment_source_derive', '\n$$;'),
    morceau(m027, 'create or replace function interne._acteur_paiement', 'end $$;'), 'create or replace function interne.appel_fonction(a text, b jsonb, c integer) returns void language sql as $$ select $$;',
    morceau(m029, 'create or replace function public._paiement_verrou()', 'end $$;'),
    'drop trigger if exists paiement_verrou on public.commandes; create trigger paiement_verrou before insert or update on public.commandes for each row execute function public._paiement_verrou();']) {
    const err = await appliquer(bloc); if (err) { test('verrou de paiement (027-029) installé', false, err); process.exit(1); }
  }

  const sansCron = await appliquer(lireMigration('062_stock_gls_et_paiements.sql'));
  // pg_cron n'existe pas ici : relevé des appels seulement (mêmes noms, même remplacement par nom)
  await db.exec(`create schema cron; create table cron.job (jobname text primary key, schedule text, command text);
    create function cron.schedule(text, text, text) returns bigint language sql as $$ insert into cron.job values ($1, $2, $3) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command; select 1::bigint $$;
    create function cron.unschedule(text) returns boolean language sql as $$ delete from cron.job where jobname = $1; select true $$; grant usage on schema cron to l41i_postgres; grant all on cron.job to l41i_postgres;`);

  // Données FICTIVES
  await q(P, "update public.parametres set valeur = '1' where cle = 'livreur_auto_actif'");
  await q(P, `insert into public.produits (id, nom, cat, prix, stock, composants) values ('pm', 'Matelas fictif', 'Matelas', 100, 10, null), ('ps', 'Sommier fictif', 'Sommier', 90, 10, null),
    ('pv', 'Article sans stock', 'Lit', 90, 0, null), ('pd', 'Article dropshipping', 'Lit', 90, 0, null), ('pack', 'Ensemble fictif', 'Ensemble', 190, 0, '[{"id":"pm","qte":1},{"id":"ps","qte":1}]'::jsonb)`);
  await q('admin', "insert into public.drop_produits (produit_id, actif) values ('pd', true)");
  const jour = async (n) => (await un(P, "select to_char(current_date + $1::integer, 'YYYY-MM-DD') as d", [n])).d;
  const J0 = await jour(0), J9 = await jour(9), JV = await jour(-9);
  const cmd = (id, o) => { o = Object.assign({ prod: 'pm', n: 1, liv: '', tr: 'GLS', st: 'en-route', date: J0, paie: 'Site Maxiconfort', stp: 'Payé', enc: 100, or: 'Site Maxiconfort', ref: '123456789' }, o || {});
    return q(P, 'insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, paie, stpaie, montant_enc, origine, ref_marketplace) values ($1, \'Client fictif\', $2::jsonb, 100, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
      [id, JSON.stringify([{ produitId: o.prod, produit: o.nom || '', qte: o.n }]), o.liv, o.tr, o.st, o.date, o.paie, o.stp, o.enc, o.or, o.ref]); };
  const lire1 = (id) => un(P, 'select * from public.commandes where id = $1', [id]);
  const alertes = (cle) => q(P, 'select * from public.drop_alertes where cle = $1', [cle]);
  const glsSync = (id) => echec(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = $1", [id]);   // écriture du serveur : sans session
  const tournee = (id, liv, d, stops, qui) => q(qui || 'admin', "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ($1, $2, $3, 'en cours', $4::jsonb) on conflict (id) do update set livreur = excluded.livreur, stops = excluded.stops", [id, liv, d, JSON.stringify(stops)]);

  console.log('\n2. SANS LA 062 : LES DÉFAUTS');
  await cmd('#G0'); let e = await glsSync('#G0');
  test('témoin A : livraison GLS confirmée par le serveur → stock inchangé, aucune alerte', e === null && (await stock('pm')) === 10 && !(await lire1('#G0')).stock_deduit && (await alertes('deduction:#G0')).length === 0, e);
  const LBC = { tr: 'RANOU', liv: 'Livreur-A', or: 'LeBonCoin', ref: '', paie: 'CB', stp: 'Payé', enc: 100, st: 'livré' };
  const rouvrir = (id, o) => echec('admin', `insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, paie, stpaie, montant_enc, origine, ref_marketplace) values
    ($1, 'Client fictif', '[{"produitId":"pm","produit":"","qte":1}]'::jsonb, 100, 'Livreur-A', 'RANOU', $2, $3, $4, $5, $6, 'LeBonCoin', '') on conflict (id) do update set
    statut = excluded.statut, paie = excluded.paie, stpaie = excluded.stpaie, montant_enc = excluded.montant_enc, client = excluded.client`, [id, o.st, J0, o.paie || 'CB', o.stp, o.enc]);
  await cmd('#P0', LBC); e = await rouvrir('#P0', { st: 'en-attente', stp: 'Payé', enc: 100 }); let c = await lire1('#P0');
  test('témoin B : commande livrée et encaissée, rouverte par le bureau → encaissement effacé', e === null && c.stpaie === 'Non payé' && Number(c.montant_enc) === 0, [e, c.stpaie, c.montant_enc]);

  console.log('\n3. INSTALLATION');
  test('sans pg_cron : migration refusée en entier, aucun reste', /pg_cron absent/.test(sansCron || '') && (await un(P, "select to_regclass('interne.l062_signalements') is null as n")).n, sansCron);
  for (const n of ['telle quelle', 'une seconde fois']) { const err = await appliquer(lireMigration('062_stock_gls_et_paiements.sql')); test('062 appliquée ' + n, err === null, err); }
  test('rien de rétroactif : la livraison d\'avant reste à corriger à part', (await stock('pm')) === 10 && !(await lire1('#G0')).stock_deduit);

  console.log('\n4. STOCK DES LIVRAISONS GLS');
  await cmd('#G1', { prod: 'pack', n: 2 }); e = await glsSync('#G1');
  test('ensemble ×2 : matelas et sommier retirés (10 → 8), commande livrée et marquée déduite', e === null && (await stock('pm')) === 8 && (await stock('ps')) === 8 && (await lire1('#G1')).stock_deduit === true && (await lire1('#G1')).statut === 'livré', e);
  const op = await un(P, "select * from public.stock_operations where cmd_id = '#G1'");
  test('opération tracée « serveur », aucune alerte', op && op.acteur === 'serveur' && (await alertes('deduction:#G1')).length === 0, op);
  await glsSync('#G1'); await q(P, "update public.commandes set statut = 'en-route' where id = '#G1'"); await glsSync('#G1');
  test('suivi relu, ou livraison confirmée deux fois : jamais retiré deux fois', (await stock('pm')) === 8);
  await cmd('#G2'); await q('admin', "update public.commandes set statut = 'livré' where id = '#G2'");
  const av = await stock('pm'); let r = await rpc('admin', "public.deduire_stock_livraison('#G2')");
  test('« livré » posé par le bureau : rien de la base, puis déduction par l\'appli, une fois', av === 8 && r.ok === true && (await stock('pm')) === 7, r);
  await cmd('#G3', { prod: 'pv' }); e = await glsSync('#G3');
  test('stock insuffisant : livraison enregistrée, alerte nommant l\'article', e === null && (await lire1('#G3')).statut === 'livré' && /Article sans stock \(1\)/.test(((await alertes('deduction:#G3'))[0] || {}).message || ''));
  await cmd('#G4', { prod: 'pd' }); await glsSync('#G4'); test('article dropshipping à stock 0 : aucune alerte', (await alertes('deduction:#G4')).length === 0);
  await cmd('#G5', { prod: 'inconnu', nom: 'Article jamais vu' }); e = await glsSync('#G5'); test('article non relié : alerte, livraison enregistrée', e === null && (await alertes('deduction:#G5')).length === 1, e);
  await cmd('#G6'); await q(P, `insert into public.commande_pieces (cmd_id, ligne_idx, piece_idx, produit_id, libelle, empreinte, provenance) values ('#G6', 0, 0, 'pm', 'Matelas fictif', 'x', 'depot')`);
  e = await glsSync('#G6'); test('pièces déjà déclarées par le livreur : rien retiré, alerte', e === null && (await stock('pm')) === 7 && (await alertes('deduction:#G6')).length === 1, e);
  await cmd('#G7', { tr: 'RANOU', liv: '' }); await echec(P, "update public.commandes set statut = 'livré' where id = '#G7'"); test('commande hors GLS : inchangé', (await stock('pm')) === 7);
  await cmd('#G8', { n: 99 }); await q(P, "alter table public.stock_operations add constraint panne check (cmd_id <> '#G8')"); e = await glsSync('#G8');
  test('panne pendant la déduction : livraison enregistrée, RIEN retiré à moitié, alerte', e === null && (await lire1('#G8')).statut === 'livré' && !(await lire1('#G8')).stock_deduit && (await stock('pm')) === 7 && (await alertes('deduction:#G8')).length === 1, e);
  r = await rpc('aucune', "public.deduire_stock_livraison('#G0')"); test('sans session, la déduction directe reste refusée', r.ok === false && r.erreur === 'session_requise', r);

  // panne de la création d'alerte (table refusant ces clés), puis reprise par la tâche planifiée
  const tache = await un(P, "select * from cron.job where jobname = 'reprise-062'");
  const jouer = async () => { await contexte('aucune'); await db.exec('reset role; set role l41i_postgres'); try { return (await db.query(tache.command)).rows[0].l062_reprendre; } finally { await db.exec('reset role'); } };
  test('tâche planifiée installée une seule fois, toutes les 5 minutes', tache && tache.schedule === '*/5 * * * *' && (await nb('cron.job')) === 1, tache);
  await cmd('#G9', { prod: 'pv' }); await q(P, "alter table public.drop_alertes add constraint panne_alerte check (cmd_id is distinct from '#G9') not valid"); e = await glsSync('#G9');
  let sig = await q(P, "select * from interne.l062_signalements");
  test('alerte impossible à créer : livraison enregistrée, trace de secours gardée avec le message', e === null && (await lire1('#G9')).statut === 'livré' && sig.length === 1 && /Article sans stock/.test(sig[0].message) && /panne_alerte/.test(sig[0].erreur), [e, sig]);
  r = await jouer(); sig = await q(P, "select * from interne.l062_signalements"); test('reprise pendant la panne : trace toujours gardée, essai compté', r.alertes === 0 && sig.length === 1 && sig[0].essais === 1, [r, sig]);
  await q(P, 'alter table public.drop_alertes drop constraint panne_alerte'); r = await jouer();
  test('panne finie : alerte créée par la reprise, trace effacée', r.alertes === 1 && (await alertes('deduction:#G9')).length === 1 && (await nb('interne.l062_signalements')) === 0, r);
  await cmd('#G10', { prod: 'pv', n: 1 }); await q(P, "update public.commandes set lignes = '[{\"produitId\":\"inconnu\",\"produit\":\"Jamais vu\",\"qte\":1}]'::jsonb where id = '#G10'");
  await q(P, "alter table public.drop_journal add constraint panne_journal check (cmd_id is distinct from '#G10') not valid"); await q(P, "insert into public.commande_pieces (cmd_id, ligne_idx, piece_idx, produit_id, libelle, empreinte, provenance) values ('#G10', 0, 0, 'pm', 'x', 'x', 'depot')");
  e = await glsSync('#G10'); test('journal en panne : l\'alerte part quand même', e === null && (await alertes('deduction:#G10')).length === 1, e);
  test('traces de secours invisibles des sessions de l\'appli', /permission denied|refus/i.test(await echec('admin', 'select * from interne.l062_signalements') || ''));

  console.log('\n5. ENCAISSEMENT JAMAIS EFFACÉ');
  await cmd('#P1', LBC); e = await rouvrir('#P1', { st: 'en-attente', stp: 'Payé', enc: 100 }); c = await lire1('#P1');
  test('commande rouverte par le bureau : reste « Payé », 100 €', e === null && c.statut === 'en-attente' && c.stpaie === 'Payé' && Number(c.montant_enc) === 100, [e, c.stpaie, c.montant_enc]);
  await rouvrir('#P1', { st: 'en-attente', stp: 'Non payé', enc: 0 }); c = await lire1('#P1'); test('remise à « Non payé » demandée par le bureau : toujours possible', c.stpaie === 'Non payé');
  await rouvrir('#P1', { st: 'en-attente', stp: 'Payé', enc: 100 }); c = await lire1('#P1'); test('« Payé » en carte avant livraison sur une commande existante : toujours refusé', c.stpaie === 'Non payé' && Number(c.montant_enc) === 0);
  await rouvrir('#P2', { st: 'en-attente', stp: 'Payé', enc: 100 }); c = await lire1('#P2'); test('vraie création « Payé » en carte avant livraison : toujours refusée', c.stpaie === 'Non payé' && Number(c.montant_enc) === 0);

  console.log('\n6. TOURNÉES');
  await cmd('#T1', { tr: 'RANOU' }); await cmd('#T2', { tr: 'RANOU', liv: 'Livreur-B' }); await cmd('#T3', { tr: 'GLS' }); await cmd('#T4', { tr: 'RANOU', st: 'annulé' });
  const arr = (id, o) => Object.assign({ cmdId: id, statut: 'en-attente' }, o || {});
  await tournee('T-1', 'Livreur-A', J0, [arr('#T1'), arr('#T2'), arr('#T3'), arr('#T4'), { client: 'sans commande' }]);
  test('livreur attribué à la commande qui n\'en a pas, et à elle seule', (await lire1('#T1')).livreur === 'Livreur-A' && (await lire1('#T2')).livreur === 'Livreur-B' && !(await lire1('#T3')).livreur && !(await lire1('#T4')).livreur);
  test('le téléphone du livreur voit alors la commande', (await q('livreur', "select id from public.commandes where id = '#T1'")).length === 1);
  await cmd('#T5', { tr: 'RANOU' }); await tournee('T-V', 'Livreur-A', JV, [arr('#T5')]); test('ancienne tournée réenregistrée : rien', !(await lire1('#T5')).livreur);
  const livrerArrets = (stops) => echec('livreur', "update public.tournees set stops = $1::jsonb where id = 'T-1'", [JSON.stringify(stops)]);
  e = await livrerArrets([arr('#T1', { statut: 'livré', encTournee: { esp: 0, cb: 209 } }), arr('#T2', { statut: 'livré' })]);
  test('commande d\'un autre livreur livrée dans la tournée : alerte ; la tournée est enregistrée', e === null && /PAS enregistrée livrée/.test(((await alertes('tournee_livre:#T2'))[0] || {}).message || ''), e);
  test('commande visible sur le téléphone : pas de fausse alerte pendant l\'enregistrement', (await alertes('tournee_livre:#T1')).length === 0);
  const de = (await alertes('double_encaissement:#T1'))[0]; test('encaissement noté sur une commande payée en ligne : alerte avec le montant', de && Number(de.montant) === 209, de);
  await q(P, "update public.drop_alertes set vue_at = now() where cle = 'double_encaissement:#T1'");
  await livrerArrets([arr('#T1', { statut: 'livré', encTournee: { esp: 0, cb: 209 } }), arr('#T2', { statut: 'livré' })]);
  test('alerte marquée « vue » : pas rouverte à chaque enregistrement', (await alertes('double_encaissement:#T1'))[0].vue_at !== null);
  await q(P, "update public.commandes set livreur = 'Livreur-A', date_livraison = $1 where id = '#T2'", [J9]); await livrerArrets([arr('#T2', { statut: 'livré' })]);
  test('date de la commande hors de la fenêtre du téléphone : signalée', /date de livraison/.test((await alertes('tournee_livre:#T2'))[0].message));
  e = await livrerArrets([arr('#T1', { statut: 'livré', encTournee: { esp: 'abc', cb: null } }), null, 3, { cmdId: 5 }]); test('arrêts mal formés : tournée enregistrée', e === null, e);

  console.log('\n6 bis. REPRISE DES COMMANDES SANS LIVREUR');
  await cmd('#L1', { tr: 'RANOU' }); await cmd('#L2', { tr: 'RANOU' }); await cmd('#L3', { tr: 'RANOU' }); await cmd('#L4', { tr: 'RANOU' });
  await tournee('T-L', 'Livreur-A', J0, [arr('#L1'), arr('#L2', { statut: 'reporté' })]); await tournee('T-F', 'Livreur-A', J0, [arr('#L3')]); await tournee('T-J9', 'Livreur-B', J9, [arr('#L4')]); await tournee('T-J0', 'Livreur-A', J0, [arr('#L4')]);
  await q(P, "update public.tournees set statut = 'terminée' where id = 'T-F'");
  await q(P, "update public.commandes set livreur = '' where id in ('#L1', '#L3', '#L4')");   // état laissé par une commande verrouillée, ou par un téléphone qui réenregistre son ancienne copie
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T-MAL', 'Livreur-A', $1, 'en cours', '{}'::jsonb)", [J0]);
  r = await jouer();
  test('commande restée sans livreur : attribuée par la reprise, SANS réenregistrer la tournée', r.livreurs === 2 && (await lire1('#L1')).livreur === 'Livreur-A', r);
  test('commande dans deux tournées : livreur de la tournée à sa date', (await lire1('#L4')).livreur === 'Livreur-A');
  test('arrêt reporté ou tournée terminée : laissés au bureau', !(await lire1('#L2')).livreur && !(await lire1('#L3')).livreur);
  // avis sur d01fe93, point 1 : deux tournées, chacune avec une commande à sa date ; chaque commande garde SA tournée
  const J2P = await jour(2); await cmd('#M1', { tr: 'RANOU', date: J0 }); await cmd('#M2', { tr: 'RANOU', date: J2P }); await cmd('#M3', { tr: 'RANOU', date: J0 }); await cmd('#M4', { tr: 'RANOU', date: J9 });
  const M = [arr('#M1'), arr('#M2')];
  await tournee('T-MA', 'Livreur-A', J0, M.concat([arr('#M3')])); await tournee('T-MB', 'Livreur-B', J2P, M);
  test('dès l\'enregistrement : la commande d\'une autre date va à la tournée de sa date', (await lire1('#M1')).livreur === 'Livreur-A');
  await q(P, "update public.commandes set livreur = '' where id in ('#M1', '#M2', '#M3')"); r = await jouer();
  test('reprise : chaque commande reçoit le livreur de la tournée à SA date', (await lire1('#M1')).livreur === 'Livreur-A' && (await lire1('#M2')).livreur === 'Livreur-B' && (await lire1('#M3')).livreur === 'Livreur-A', r);
  await q(P, "update public.commandes set livreur = '' where id = '#M3'"); await tournee('T-MC', 'Livreur-B', J0, [arr('#M3')]); r = await jouer();
  test('deux livreurs possibles à la même date : aucun choix au hasard, bureau alerté une fois', !(await lire1('#M3')).livreur && (await alertes('livreur_a_choisir:#M3')).length === 1, r);
  await q(P, "update public.commandes set livreur = 'Livreur-A' where id = '#M3'");
  // point 2 : alerte ET trace de secours refusées pour un arrêt, les autres arrêts restent contrôlés
  await cmd('#N1', { tr: 'RANOU', liv: 'Livreur-A' }); await cmd('#N2', { tr: 'RANOU', liv: 'Livreur-A' });
  await q(P, "alter table public.drop_alertes add constraint panne_n check (cmd_id is distinct from '#N1') not valid"); await q(P, "alter table interne.l062_signalements add constraint panne_n check (cmd_id is distinct from '#N1') not valid");
  const enc = { statut: 'livré', encTournee: { esp: 10, cb: 0 } }; e = null; try { await tournee('T-N', 'Livreur-A', J0, [arr('#N1', enc), arr('#N2', enc)]); } catch (x) { e = String(x.message); }
  test('signalement impossible pour un arrêt : tournée enregistrée, arrêt suivant signalé', e === null && (await alertes('double_encaissement:#N1')).length === 0 && (await alertes('double_encaissement:#N2')).length === 1, e);
  r = await jouer(); test('reprise suivante : rien à faire', r.livreurs === 0 && r.alertes === 0, r);

  console.log('\n7. RETOUR ARRIÈRE');
  let err = await appliquer(lire('retours/062_stock_gls_et_paiements_retour.sql')) || await appliquer(morceau(m029, 'create or replace function public._paiement_verrou()', 'end $$;')); test('retour arrière appliqué', err === null, err);
  await cmd('#R1'); e = await glsSync('#R1'); test('comportement d\'avant retrouvé, tâche planifiée retirée', (await nb('cron.job')) === 0 && e === null && (await stock('pm')) === 7, e);

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ÉCHEC DU BANC 062 :', e); process.exit(1); });
