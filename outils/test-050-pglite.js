// Banc de test RÉEL de la migration 050 (suivi des reports : colonne commandes.reports, fonction public.ajouter_report, garde de la
// colonne) sur une base PostgreSQL JETABLE, EN MÉMOIRE (@electric-sql/pglite 0.2.17 : rien n'est écrit sur le disque, aucune
// connexion à la vraie base). Usage : node outils/test-050-pglite.js   (SAUTER_PGLITE=1 : « SAUTÉ », ne vaut jamais preuve)
// VALEURS FICTIVES uniquement (dépôt PUBLIC). Schéma : relevé de la vraie base repris du banc d'intégration de la 041, garde du
// livreur de la 019, puis 004 … 045 (en service ou à venir) et les 048 et 049 de la caisse, et la 050 (deux fois), puis son RETOUR ARRIÈRE et une nouvelle application.
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 050 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 050 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 050 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det).slice(0, 400) : '')); } };

const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 050 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 050 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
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
                   '045_encaissements_gls.sql', '048_caisse_achat_paye_reel.sql', '049_enlevement_paye_reel.sql', '050_suivi_reports.sql', '050_suivi_reports.sql']) {
    let err = null; try { await db.exec(lireMigration(m)); } catch (e) { err = e.message; }
    if (m.startsWith('050') || err) test('migration ' + m + ' appliquée telle quelle', err === null, err);
    if (err) { arret = true; break; }
  }
  await db.exec('reset role');
  if (arret) { console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }
  const col = await un(P, "select data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = 'commandes' and column_name = 'reports'");
  test('colonne reports : jsonb, non nulle, liste vide par défaut', col && col.data_type === 'jsonb' && col.is_nullable === 'NO' && /'\[\]'::jsonb/.test(col.column_default), col);
  test('ANCIENNE commande (avant la migration) : liste vide, rien d\'autre changé', JSON.stringify(await reports('#ANCIENNE')) === '[]'
    && (await un(P, "select statut from public.commandes where id = '#ANCIENNE'")).statut === 'reporté');

  await q(P, `insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison) values
    ('#R1', 'Client fictif', '[{"produit":"Article fictif","qte":1}]'::jsonb, 100, 'Livreur-A', 'RANOU', 'reporté', '2026-12-12'),
    ('#R2', 'Client fictif', '[{"produit":"Article fictif","qte":1}]'::jsonb, 100, 'Livreur-B', 'RANOU', 'en-attente', '2026-12-12')`);

  // =========================================================================================================================
  console.log('\n2. AJOUT SEUL, REJOUABLE, RÔLE POSÉ PAR LA BASE');
  let r = await ajouter('livreur', '#R1', E('lv|#R1|T12|report|2026-12-12|'));
  let l = await reports('#R1');
  test('livreur, SA commande : entrée ajoutée (date à fixer = null), rôle et nom posés par la base, heure de réception', r.ok === true && r.ajoute === true && l.length === 1
    && l[0].vers === null && l[0].par.role === 'livreur' && l[0].par.nom === 'LIVREUR-A' && /^\d{4}-\d{2}-\d{2}T/.test(l[0].recu), { r, l });
  r = await ajouter('livreur', '#R1', E('lv|#R1|T12|report|2026-12-12|'));
  test('REJEU de la même entrée (file hors ligne, double clic) : « ajoute: false », toujours UNE entrée', r.ok === true && r.ajoute === false && (await reports('#R1')).length === 1, r);
  r = await ajouter('admin', '#R1', E('date|x', { type: 'date', de: '2026-12-12', vers: '2026-12-14', tournee: null, par: { role: 'livreur', nom: 'Faux nom' } }));
  l = await reports('#R1');
  test('admin : changement de date consigné ; le rôle annoncé par l\'appareil est IGNORÉ (rôle de la session)', r.ok && l.length === 2 && l[1].type === 'date' && l[1].par.role === 'admin' && l[1].vers === '2026-12-14', l);
  r = await ajouter('collab', '#R2', E('c1', { tournee: null }));
  test('collaboratrice : ajout accepté', r.ok && (await reports('#R2')).length === 1);
  r = await ajouter('livreurB', '#R1', E('autre'));
  test('livreur sur la commande d\'un AUTRE livreur : refusé, rien ajouté', r.ok === false && r.erreur === 'interdit' && (await reports('#R1')).length === 2, r);
  r = await ajouter('livreur', '#R1', E('lv-date', { type: 'date', de: '2026-12-12', vers: '2026-12-15', tournee: null }));
  test('livreur, SA commande, changement de DATE (réservé au bureau, avis Codex sur 2710884, point 5) : refusé « interdit », rien ajouté', r.ok === false && r.erreur === 'interdit' && (await reports('#R1')).length === 2, r);
  r = await ajouter('livreur', '#R1', E('lv-absent', { type: 'absent', vers: '2026-12-16' }));
  test('livreur, SA commande : « absent » / « report » toujours acceptés', r.ok === true && r.ajoute === true && (await reports('#R1')).length === 3, r);
  await q(P, "update public.commandes set reports = reports - 2 where id = '#R1'");
  test('(maintenance du banc : entrée de contrôle retirée)', (await reports('#R1')).length === 2);
  r = await ajouter('admin', '#R2', E('avec-avant', { avant: '2026-12-20' }));
  test('date de la commande au moment du report (« avant », avis Codex sur a4c4d3c, point 1) : gardée par la base', r.ok === true && (await reports('#R2')).some((x) => x.id === 'avec-avant' && x.avant === '2026-12-20'), r);
  r = await ajouter('admin', '#R2', E('avant-faux', { avant: '20/12/2026' }));
  test('« avant » mal formé : refusé (entree_invalide)', r.ok === false && r.erreur === 'entree_invalide', r);
  await q(P, "update public.commandes set reports = (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(reports) x where x->>'id' <> 'avec-avant') where id = '#R2'");
  r = await ajouter('aucune', '#R1', E('sans-session'));
  test('sans session de l\'appli : refusé', r.ok === false && r.erreur === 'session_requise', r);
  for (const [nom, e] of [['type inconnu', E('t1', { type: 'autre' })], ['date mal formée', E('t2', { vers: '14/12/2026' })], ['sans identifiant', E('', {})], ['identifiant trop long', E('x'.repeat(200))]]) {
    r = await ajouter('admin', '#R1', e);
    test('entrée refusée (' + nom + ') : rien ajouté', r.ok === false && r.erreur === 'entree_invalide' && (await reports('#R1')).length === 2, r);
  }
  for (const [nom, e] of [['report vers une date ANTÉRIEURE à la date d\'origine', E('p1', { vers: '2026-12-11' })], ['report vers la MÊME date', E('p2', { vers: '2026-12-12' })], ['absent vers une date passée', E('p3', { type: 'absent', vers: '2026-12-01' })]]) {
    r = await ajouter('livreur', '#R1', e);
    test('refusé (' + nom + ') : « date_passee », rien ajouté', r.ok === false && r.erreur === 'date_passee' && (await reports('#R1')).length === 2, r);
  }
  r = await ajouter('admin', '#R1', E('d-avant', { type: 'date', de: '2026-12-14', vers: '2026-12-13', tournee: null }));
  test('changement de date par le bureau vers une date plus tôt : accepté (le bureau fixe la date)', r.ok === true && r.ajoute === true && (await reports('#R1')).length === 3, r);
  await q(P, "update public.commandes set reports = reports - 2 where id = '#R1'");
  r = (await un('admin', "select public.ajouter_report('#R1', '[1,2]'::jsonb) as r")).r;
  test('entrée qui n\'est pas un objet : refusée', r.ok === false && r.erreur === 'entree_invalide');
  r = await ajouter('admin', '#INCONNUE', E('i1'));
  test('commande inconnue : refus définitif « commande_introuvable »', r.ok === false && r.erreur === 'commande_introuvable');
  // deux appareils l'un après l'autre (concurrence simulée : une seule connexion dans pglite ; la ligne est verrouillée par for update)
  await ajouter('admin', '#R2', E('c2')); await ajouter('livreurB', '#R2', E('c3'));
  test('deux appareils ajoutent chacun une entrée : les deux sont gardées', (await reports('#R2')).map((x) => x.id).join() === 'c1,c2,c3');
  // retour 5 (avis chatgpt-review sur 3e1e014, point 2) : ordre attribué PAR LA BASE à l'insertion, indépendant des horloges
  test('ordre de la base : 1, 2, 3 dans l\'ordre réel d\'arrivée', (await reports('#R2')).map((x) => x.ordre).join() === '1,2,3', (await reports('#R2')).map((x) => x.ordre));
  await q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison) values ('#R5', 'Client fictif', '[]'::jsonb, 10, 'Livreur-A', 'RANOU', 'reporté', '2026-12-12')");
  await ajouter('admin', '#R5', E('o1', { type: 'date', vers: '2026-12-14', quand: '2026-12-12T19:00:00.000Z', tournee: null }));
  await ajouter('livreur', '#R5', E('o2', { quand: '2026-12-12T18:00:00.000Z' })); // livreur en retard d'horloge
  test('deux appareils aux horloges différentes : report arrivé APRÈS la confirmation numéroté après (2), malgré son heure antérieure', (await reports('#R5')).map((x) => x.id + ':' + x.ordre).join() === 'o1:1,o2:2', await reports('#R5'));
  await ajouter('livreur', '#R5', E('o2'));
  test('rejeu d\'une entrée déjà présente : aucun numéro consommé', (await reports('#R5')).length === 2);
  await ajouter('admin', '#R5', E('o3', { ordre: 1, quand: '2000-01-01T00:00:00.000Z' }));
  const o3 = (await reports('#R5')).find((x) => x.id === 'o3');
  test('ordre fourni par l\'appareil (ou heure très ancienne) : ignoré, la base pose le suivant (3)', o3 && o3.ordre === 3, o3);
  await q(P, "update public.commandes set reports = reports - 0 where id = '#R5'");
  await ajouter('admin', '#R5', E('o4'));
  test('après retrait d\'une entrée par la maintenance : numéro suivant = plus grand + 1 (jamais de doublon)', (await reports('#R5')).find((x) => x.id === 'o4').ordre === 4);
  await q(P, "update public.commandes set reports = '[{\"id\":\"vieux\",\"type\":\"report\"}]'::jsonb where id = '#R5'");
  await ajouter('admin', '#R5', E('o5'));
  test('ancienne trace sans ordre : la suivante reçoit 1 (repli de l\'appli : sans ordre = après, par heure)', (await reports('#R5')).find((x) => x.id === 'o5').ordre === 1);
  const ua = await un(P, "select updated_at from public.commandes where id = '#R2'");
  test('date de mise à jour de la commande posée (temps réel des autres appareils)', !!ua.updated_at);
  test('statut et date de livraison NON modifiés par l\'ajout', (await un(P, "select statut, date_livraison from public.commandes where id = '#R1'")).statut === 'reporté'
    && (await un(P, "select date_livraison from public.commandes where id = '#R1'")).date_livraison === '2026-12-12');

  // =========================================================================================================================
  console.log('\n3. GARDE : une écriture ordinaire ne modifie ni ne vide la trace');
  let e = await echec('admin', "update public.commandes set reports = '[]'::jsonb, client = 'Client fictif 2' where id = '#R1'");
  test('admin vide la colonne par une écriture ordinaire : trace GARDÉE, le reste de la fiche enregistré', e === null && (await reports('#R1')).length === 2
    && (await un(P, "select client from public.commandes where id = '#R1'")).client === 'Client fictif 2', e);
  e = await echec('livreur', "update public.commandes set reports = '[{\"id\":\"faux\",\"type\":\"report\"}]'::jsonb, statut = 'en-route' where id = '#R1'");
  test('livreur réécrit la colonne : trace GARDÉE (rien d\'inventé)', e === null && (await reports('#R1')).length === 2 && !(await reports('#R1')).some((x) => x.id === 'faux'), e);
  e = await echec('admin', "update public.commandes set statut = 'reporté' where id = '#R1'");
  test('enregistrement ordinaire SANS la colonne (comme l\'appli) : trace intacte', e === null && (await reports('#R1')).length === 2);
  e = await echec('admin', `insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, reports) values
    ('#R3', 'Client fictif', '[]'::jsonb, 10, '', 'RANOU', 'en-attente', '2026-12-20', '[{"id":"faux","type":"report"}]'::jsonb)`);
  test('création par une session avec une trace fournie : liste vide', e === null && JSON.stringify(await reports('#R3')) === '[]', e);
  await q(P, "update public.commandes set reports = '[{\"id\":\"m\",\"type\":\"date\"}]'::jsonb where id = '#R3'");
  test('maintenance (sans session de l\'appli) : non concernée', (await reports('#R3')).length === 1);
  // avis Codex sur a4c4d3c, point 5 : « sans session » n'est une maintenance que pour un rôle de base EXPLICITEMENT autorisé
  const fm = await un(P, "select to_regprocedure('interne.l050_maintenance(text, text, text)') is not null as f");
  test('décision « maintenance » à part (interne.l050_maintenance), vérifiable', fm.f === true, fm);
  if (fm.f) {
    const dec = async (r, su, o) => (await un(P, 'select interne.l050_maintenance($1, $2, $3) as m', [r, su, o])).m;
    test('maintenance : service_role, postgres, supabase_admin, propriétaire de la table (rôle posé) → autorisés',
      (await dec('service_role', 'authenticator', 'postgres')) && (await dec('postgres', 'postgres', 'postgres')) && (await dec('supabase_admin', 'x', 'postgres')) && (await dec('proprio_x', 'x', 'proprio_x')));
    test('maintenance : aucun rôle posé, connexion directe postgres / propriétaire (éditeur SQL) → autorisée', (await dec('none', 'postgres', 'proprio_x')) && (await dec('', 'proprio_x', 'proprio_x')));
    test('PAS une maintenance : anon, authenticated, authenticator, rôle inconnu, valeurs vides ou nulles',
      !(await dec('anon', 'authenticator', 'postgres')) && !(await dec('authenticated', 'authenticator', 'postgres')) && !(await dec('none', 'authenticator', 'postgres'))
      && !(await dec('autre_role', 'autre_role', 'postgres')) && !(await dec(null, null, null)) && !(await dec('none', '', 'postgres')));
  }
  await db.exec("reset role; create role l50_autre nologin bypassrls; grant usage on schema public to l50_autre; grant select, update on public.commandes to l50_autre; grant execute on all functions in schema public to l50_autre;");
  const avantAutre = JSON.stringify(await reports('#R1'));
  await db.exec("reset role"); await db.query("select set_config('l41i.session_role', '', false), set_config('l41i.session_livreur', '', false)");
  await db.exec('set role l50_autre'); e = null;
  try { await db.query("update public.commandes set reports = '[]'::jsonb where id = '#R1'"); } catch (x) { e = String(x.message); }
  await db.exec('reset role');
  test('rôle de base NON autorisé, sans session de l\'appli (accès direct) : la trace n\'est ni vidée ni modifiée', e === null && JSON.stringify(await reports('#R1')) === avantAutre, e);
  await db.exec('set role service_role'); e = null;
  try { await db.query("update public.commandes set reports = reports where id = '#R1'"); } catch (x) { e = String(x.message); }
  await db.exec('reset role');
  test('service_role (programmes serveur) : écriture possible (non concernée)', e === null, e);
  const lus = await q('admin', "select id from public.commandes where reports <> '[]'::jsonb order by id");
  test('requête de l\'appli (commandes qui ont une trace) : seulement celles-là', lus.map((x) => x.id).join() === '#R1,#R2,#R3,#R5', lus);

  // =========================================================================================================================
  console.log('\n4. DROITS ET LIMITE');
  const dr = await un(P, "select has_function_privilege('anon', 'public.ajouter_report(text, jsonb)', 'execute') as a, has_function_privilege('anon', 'interne.l050_reports_garde()', 'execute') as g, has_function_privilege('authenticated', 'public.ajouter_report(text, jsonb)', 'execute') as au");
  test('ajouter_report exécutable par les sessions de l\'appli (anon), PAS par authenticated ; garde interne non exécutable', dr.a === true && dr.g === false && dr.au === false, dr);
  for (let i = 0; i < 197; i++) await ajouter('admin', '#R2', E('n' + i));
  r = await ajouter('admin', '#R2', E('trop'));
  test('200 entrées au plus par commande (refus clair au-delà)', (await reports('#R2')).length === 200 && r.ok === false && r.erreur === 'trop_d_entrees', r);
  r = await ajouter('admin', '#R2', E('c1'));
  test('rejeu d\'une entrée déjà présente sur une commande pleine : « ajoute: false » (pas une erreur)', r.ok === true && r.ajoute === false);

  // =========================================================================================================================
  console.log('\n5. RETOUR ARRIÈRE (en tête du fichier) puis nouvelle application');
  const sql = lireMigration('050_suivi_reports.sql');
  const debut = sql.indexOf('--   begin;'), fin = sql.indexOf('--   commit;', debut);
  const retour = sql.slice(debut, fin + '--   commit;'.length).split('\n').map((x) => x.replace(/^--\s{0,3}/, '')).join('\n');
  await db.exec('set role l41i_postgres');
  let er = null; try { await db.exec(retour); } catch (x) { er = x.message; }
  await db.exec('reset role');
  test('retour arrière exécuté tel quel', er === null, er);
  const reste = await un(P, "select (select count(*)::int from pg_proc where proname in ('ajouter_report', 'l050_reports_garde')) as f, (select count(*)::int from pg_trigger where tgname = 'commandes_reports_garde') as t");
  test('retour arrière (avis Codex sur 6132f34, point E) : fonction d\'ajout retirée, PROTECTION de la colonne GARDÉE (garde + déclencheur), trace conservée', reste.f === 1 && reste.t === 1 && (await reports('#R1')).length === 2, reste);
  e = await echec('admin', "update public.commandes set statut = 'en-attente' where id = '#R1'");
  test('après le retour arrière, l\'enregistrement ordinaire fonctionne', e === null, e);
  e = await echec('admin', "update public.commandes set reports = '[]'::jsonb where id = '#R1'");
  test('après le retour arrière, une écriture ordinaire qui VIDE la trace : sans effet (trace intacte)', e === null && (await reports('#R1')).length === 2, e);
  e = await echec('livreur', "update public.commandes set reports = '[{\"id\":\"faux\",\"type\":\"report\"}]'::jsonb where id = '#R1'");
  test('après le retour arrière, une écriture ordinaire qui MODIFIE la trace : sans effet', e === null && !(await reports('#R1')).some((x) => x.id === 'faux'), e);
  r = await echec('admin', "select public.ajouter_report('#R1', '{}'::jsonb)");
  test('après le retour arrière, plus aucun ajout possible (fonction absente)', r !== null && /ajouter_report/.test(r), r);
  const iAC = sql.indexOf('-- AUTO-CONTRÔLE');
  await db.exec('set role l41i_postgres'); er = null; try { if (iAC < 0) throw new Error('bloc AUTO-CONTRÔLE introuvable'); await db.exec(sql.slice(iAC)); er = 'aucune erreur'; } catch (x) { er = x.message; } await db.exec('reset role');
  test('AUTO-CONTRÔLE de fin : rejoué sur une base SANS la fonction ni le déclencheur, il ARRÊTE (erreur claire)', iAC > 0 && /050/.test(er) && er !== 'aucune erreur', er);
  await db.exec('set role l41i_postgres'); er = null; try { await db.exec(sql); } catch (x) { er = x.message; } await db.exec('reset role');
  test('nouvelle application après le retour arrière : sans erreur, trace gardée, ajout de nouveau possible', er === null && (await reports('#R1')).length === 2 && (await ajouter('admin', '#R1', E('apres'))).ajoute === true, er);

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ERREUR DU BANC 050 :', e && e.stack || e); process.exit(1); });
