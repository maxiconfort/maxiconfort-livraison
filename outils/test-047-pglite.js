// Banc de test RÉEL de la migration 047 (facture automatique par SMS : interrupteur ÉTEINT + réservation atomique de l'envoi,
// revue Codex #36) sur une base PostgreSQL JETABLE, EN MÉMOIRE (@electric-sql/pglite 0.2.17 : rien n'est écrit sur le disque,
// aucune connexion à la vraie base).
// Usage : node outils/test-047-pglite.js   (SAUTER_PGLITE=1 : « SAUTÉ », ne vaut jamais preuve)
// VALEURS FICTIVES uniquement (dépôt PUBLIC). Schéma minimal : rôles Supabase et table parametres (cle, valeur).
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 047 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 047 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 047 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const M047 = fs.readFileSync(path.join(racine, 'supabase', 'migrations', '047_facture_sms_auto.sql'), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

(async () => {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create table public.parametres (cle text primary key, valeur text);
    grant usage on schema public to anon, authenticated, service_role;`);
  const val = async (sql, p) => (await db.query(sql, p || [])).rows[0];
  const erreur = async (role, sql, p) => { await db.exec('set role ' + role); try { await db.query(sql, p || []); return null; } catch (e) { return String(e.message || e); } finally { await db.exec('reset role'); } };
  const comme = async (role, sql, p) => { await db.exec('set role ' + role); try { return (await db.query(sql, p || [])).rows[0]; } finally { await db.exec('reset role'); } };

  console.log('\n1. MIGRATION (deux fois : rejouable), INTERRUPTEUR ÉTEINT, VALEUR EXISTANTE JAMAIS ÉCRASÉE');
  await db.exec(M047);
  test('interrupteur posé à « eteint »', (await val("select valeur from public.parametres where cle = 'facture_sms_auto'")).valeur === 'eteint');
  await db.exec("update public.parametres set valeur = 'apercu' where cle = 'facture_sms_auto'");
  await db.exec(M047);
  test('rejouée : la valeur existante n\'est pas écrasée', (await val("select valeur from public.parametres where cle = 'facture_sms_auto'")).valeur === 'apercu');
  test('aucune autre valeur créée', Number((await val('select count(*)::int as n from public.parametres')).n) === 1);

  console.log('\n2. RÉSERVATION ATOMIQUE (une seule par commande)');
  const resa = async (c, fact = false) => (await comme('service_role', 'select public.reserver_avis_sms($1, $2) as r', [c, fact])).r;
  const lib = async (c) => (await comme('service_role', 'select public.liberer_avis_sms($1) as r', [c])).r;
  test('1re réservation : obtenue', (await resa('#9001')).reserve === true);
  test('2e réservation de la même commande : refusée', (await resa('#9001')).reserve === false);
  test('autre commande : obtenue', (await resa('#9002')).reserve === true);
  test('une seule ligne par commande', Number((await val("select count(*)::int as n from public.sms_avis_envoi where cmd_id = '#9001'")).n) === 1);
  test('libération (refus certain) : confirmée', (await lib('#9001')) === true);
  test('libération d\'une réservation absente : non confirmée', (await lib('#9001')) === false);
  test('après libération : réservable de nouveau', (await resa('#9001')).reserve === true);
  test('« facture + avis » réservé : la colonne facture le dit', (await resa('#9004', true)).reserve === true && (await val("select facture from public.sms_avis_envoi where cmd_id = '#9004'")).facture === true);
  test('avis seul puis « facture + avis » sur la même commande : le second est refusé (réservation COMMUNE)', (await resa('#9005', false)).reserve === true && (await resa('#9005', true)).reserve === false);
  test('p_facture absent (null) refusé', /parametres invalides/.test(await erreur('service_role', "select public.reserver_avis_sms('#9006', null)") || ''));
  test('paramètre vide refusé', /parametres invalides/.test(await erreur('service_role', "select public.reserver_avis_sms('', false)") || ''));
  test('paramètre trop long refusé', /parametres invalides/.test(await erreur('service_role', 'select public.reserver_avis_sms($1, false)', ['#' + '9'.repeat(45)]) || ''));
  // deux réservations dans la même requête (pglite = une seule connexion : la course entre deux connexions n'est PAS simulée ici)
  const r2 = (await db.query("select public.reserver_avis_sms('#9003', false) as a, public.reserver_avis_sms('#9003', false) as b")).rows[0];
  test('deux réservations de la même commande dans UNE requête : une seule obtenue', [r2.a.reserve, r2.b.reserve].filter(Boolean).length === 1, r2);

  console.log('\n3. DROITS : serveur seulement');
  for (const role of ['anon', 'authenticated']) {
    test(role + ' : lecture de la table refusée', !!(await erreur(role, 'select * from public.sms_avis_envoi')));
    test(role + ' : écriture de la table refusée', !!(await erreur(role, "insert into public.sms_avis_envoi (cmd_id) values ('#x')")));
    test(role + ' : réservation refusée', !!(await erreur(role, "select public.reserver_avis_sms('#9100', false)")));
    test(role + ' : libération refusée', !!(await erreur(role, "select public.liberer_avis_sms('#9001')")));
  }
  test('RLS active sur la table', (await val("select relrowsecurity as r from pg_class where oid = 'public.sms_avis_envoi'::regclass")).r === true);

  console.log('\n4. RETOUR ARRIÈRE (bloc commenté de la migration, exécuté tel quel)');
  const bloc = (M047.match(/-- RETOUR ARRIÈRE[^\n]*\n((?:--[^\n]*\n)+)/) || [])[1] || '';
  // seules les lignes du bloc begin … commit (la suppression facultative de la table et de la lecture, plus bas, n'est PAS exécutée)
  const lignes = bloc.split('\n').map((l) => l.replace(/^--\s?/, ''));
  const sqlRetour = lignes.slice(lignes.findIndex((l) => /^\s*begin;/.test(l)), lignes.findIndex((l) => /^\s*commit;/.test(l)) + 1).join('\n');
  await db.exec(sqlRetour);
  test('réglages supprimés', Number((await val("select count(*)::int as n from public.parametres where cle like 'facture_sms_auto%'")).n) === 0);
  test('fonctions de réservation GARDÉES (empêchent un second avis)', (await val("select to_regprocedure('public.reserver_avis_sms(text, boolean)') is not null as a, to_regprocedure('public.liberer_avis_sms(text)') is not null as b")).a === true);
  test('table des réservations GARDÉE (preuve des avis partis)', (await val("select to_regclass('public.sms_avis_envoi') is not null as r")).r === true);
  test('après retour arrière, une commande déjà servie reste bloquée', (await resa('#9002')).reserve === false);

  console.log('\n' + (ko ? 'ÉCHEC DU BANC 047 : ' + ko + ' échec(s), ' + ok + ' réussite(s)' : 'BANC 047 RÉUSSI : ' + ok + ' vérifications'));
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ÉCHEC DU BANC 047 : ' + (e && e.stack || e)); process.exit(2); });
