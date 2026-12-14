// Banc de test RÉEL de la migration 047 (facture automatique par SMS : interrupteur ÉTEINT + réservation atomique commune des SMS,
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

  console.log('\n2. RÉSERVATION COMMUNE ATOMIQUE (clés commande, facture, numéro ; tout ou rien)');
  const tab = (l) => 'array[' + l.map((x) => (x === null ? 'null' : typeof x === 'number' ? String(x) : "'" + x + "'")).join(',') + ']';
  const resa = async (cles, jours) => (await comme('service_role', 'select public.reserver_sms(' + tab(cles) + '::text[], ' + tab(jours) + '::integer[]) as r')).r;
  const lib = async (cles) => (await comme('service_role', 'select public.liberer_sms(' + tab(cles) + '::text[]) as r')).r;
  const nb = async (cle) => Number((await val('select count(*)::int as n from public.sms_reservation where cle = $1', [cle])).n);
  test('avis + numéro : obtenus', (await resa(['avis:#9001', 'tel:611111111'], [null, 60])).reserve === true);
  const r1 = await resa(['avis:#9002', 'tel:611111111'], [null, 60]);
  test('autre commande, MÊME numéro : refusée (clé tel)', r1.reserve === false && r1.cle === 'tel', r1);
  test('tout ou rien : la clé avis:#9002 n’a PAS été gardée', (await nb('avis:#9002')) === 0);
  const r2 = await resa(['avis:#9001', 'facture:#9001', 'tel:622222222'], [null, null, 60]);
  test('même commande avec facture : refusée (clé avis), rien d’autre gardé', r2.reserve === false && r2.cle === 'avis' && (await nb('facture:#9001')) === 0 && (await nb('tel:622222222')) === 0, r2);
  test('facture déjà réservée (autre parcours) : refusée (clé facture)', (await resa(['facture:#9003'], [null])).reserve === true && (await resa(['avis:#9003', 'facture:#9003', 'tel:633333333'], [null, null, 60])).cle === 'facture');
  test('numéro : expiration à 60 jours', Math.round(Number((await val("select extract(epoch from expire_at - now()) / 86400 as j from public.sms_reservation where cle = 'tel:611111111'")).j)) === 60);
  test('commande : définitive (sans expiration)', (await val("select expire_at is null as d from public.sms_reservation where cle = 'avis:#9001'")).d === true);
  await db.exec("update public.sms_reservation set expire_at = now() - interval '1 day' where cle = 'tel:611111111'");
  test('clé numéro EXPIRÉE : reprise par une autre commande', (await resa(['avis:#9002', 'tel:611111111'], [null, 60])).reserve === true);
  test('clé définitive jamais reprise', (await resa(['avis:#9001'], [null])).reserve === false);
  test('libération (refus certain) : nombre de clés supprimées', (await lib(['avis:#9002', 'tel:611111111'])) === 2);
  test('après libération : réservable de nouveau', (await resa(['avis:#9002', 'tel:611111111'], [null, 60])).reserve === true);
  for (const [nom, cles, jours] of [['clé mal formée', ["avis:#9 1"], [null]], ['préfixe inconnu', ['sms:#1'], [null]], ['tableaux de tailles différentes', ['avis:#1'], [null, 60]],
    ['durée hors bornes', ['tel:611111119'], [0]], ['trop de clés', ['avis:#1', 'avis:#2', 'avis:#3', 'avis:#4', 'avis:#5', 'avis:#6'], [null, null, null, null, null, null]]]) {
    test('paramètres invalides refusés : ' + nom, /parametres invalides/.test(await erreur('service_role', 'select public.reserver_sms(' + tab(cles) + '::text[], ' + tab(jours) + '::integer[])') || ''));
  }
  // deux réservations dans la même requête (pglite = une seule connexion : la course entre deux connexions n'est PAS simulée ici)
  const r3 = (await db.query("select public.reserver_sms(array['avis:#9010','tel:644444444'], array[null,60]::integer[]) as a, public.reserver_sms(array['avis:#9011','tel:644444444'], array[null,60]::integer[]) as b")).rows[0];
  test('deux commandes du même numéro dans UNE requête : une seule obtenue', [r3.a.reserve, r3.b.reserve].filter(Boolean).length === 1, r3);

  console.log('\n3. DROITS : serveur seulement');
  for (const role of ['anon', 'authenticated']) {
    test(role + ' : lecture de la table refusée', !!(await erreur(role, 'select * from public.sms_reservation')));
    test(role + ' : écriture de la table refusée', !!(await erreur(role, "insert into public.sms_reservation (cle) values ('avis:#x')")));
    test(role + ' : réservation refusée', !!(await erreur(role, "select public.reserver_sms(array['avis:#9100'], array[null]::integer[])")));
    test(role + ' : libération refusée', !!(await erreur(role, "select public.liberer_sms(array['avis:#9001'])")));
  }
  test('RLS active sur la table', (await val("select relrowsecurity as r from pg_class where oid = 'public.sms_reservation'::regclass")).r === true);

  console.log('\n4. RETOUR ARRIÈRE (bloc commenté de la migration, exécuté tel quel)');
  const bloc = (M047.match(/-- RETOUR ARRIÈRE[^\n]*\n((?:--[^\n]*\n)+)/) || [])[1] || '';
  // seules les lignes du bloc begin … commit (la suppression facultative, plus bas, n'est PAS exécutée)
  const lignes = bloc.split('\n').map((l) => l.replace(/^--\s?/, ''));
  const sqlRetour = lignes.slice(lignes.findIndex((l) => /^\s*begin;/.test(l)), lignes.findIndex((l) => /^\s*commit;/.test(l)) + 1).join('\n');
  await db.exec(sqlRetour);
  test('réglages supprimés', Number((await val("select count(*)::int as n from public.parametres where cle like 'facture_sms_auto%'")).n) === 0);
  test('fonctions de réservation GARDÉES', (await val("select to_regprocedure('public.reserver_sms(text[], integer[])') is not null and to_regprocedure('public.liberer_sms(text[])') is not null as a")).a === true);
  test('table des réservations GARDÉE', (await val("select to_regclass('public.sms_reservation') is not null as r")).r === true);
  test('après retour arrière, une commande déjà servie reste bloquée', (await resa(['avis:#9001'], [null])).reserve === false);

  console.log('\n' + (ko ? 'ÉCHEC DU BANC 047 : ' + ko + ' échec(s), ' + ok + ' réussite(s)' : 'BANC 047 RÉUSSI : ' + ok + ' vérifications'));
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ÉCHEC DU BANC 047 : ' + (e && e.stack || e)); process.exit(2); });
