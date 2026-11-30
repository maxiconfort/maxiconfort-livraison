// Banc de test RÉEL de la migration 043 (ordre des écritures d'une tournée) sur une base PostgreSQL JETABLE, EN MÉMOIRE
// (@electric-sql/pglite = PostgreSQL 16 compilé en WebAssembly, rien n'est écrit sur le disque, aucune connexion).
// Usage : node outils/test-043-pglite.js
// Prérequis : la dépendance de développement déclarée dans package.json (@electric-sql/pglite, version EXACTE 0.2.17) : npm install
//   Sans ce paquet, ou avec une autre version, le banc ÉCHOUE (code 2). Pour le sauter VOLONTAIREMENT :
//   SAUTER_PGLITE=1 node outils/test-043-pglite.js   (message « SAUTÉ », code 0 ; ne vaut jamais preuve que la 043 est testée).
// VALEURS FICTIVES uniquement (dépôt PUBLIC).
//
// Ce que fait le banc :
//   1. recrée le strict nécessaire : rôle anon (navigateur), rôle propriétaire, schéma interne, table tournees (colonnes envoyées
//      par l'appli), une politique RLS ouverte à anon (remplace les politiques de session de la 019, sans effet sur l'ordre) et un
//      déclencheur AVANT écriture qui peut refuser (bouchon du verrou de caisse de la 038b, même nom) ;
//   2. applique TELLE QUELLE la migration 043, puis une 2e fois ;
//   3. reproduit les écritures de l'appli comme PostgREST : une transaction par requête, rôle anon, en-têtes de la requête dans
//      request.headers, POST merge-duplicates = insert … on conflict (id) do update. Les repères x-tournee-ordre sont produits par
//      le VRAI code de l'appli (tourneeOrdreMarque, extrait de maxiconfort-v7.html) ;
//   4. SIMULE L'ÉCRITURE TARDIVE : l'envoi abandonné au délai (arrêt « livré ») est écrit en base APRÈS l'envoi suivant (arrêt
//      remis « en-route »), avec et sans la 043.
// LIMITES : pas de PostgREST réel (requêtes reproduites en SQL) ; une seule connexion (deux écritures réellement simultanées ne
// sont pas jouées : le contrôle se fait sur la ligne verrouillée, garanti par PostgreSQL pour un déclencheur AVANT mise à jour).
const fs = require('fs'), path = require('path'), vm = require('vm');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';

let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 043 PGLITE SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 043 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 043 PGLITE : dépendance @electric-sql/pglite absente — la migration 043 n\'a PAS été testée.');
  console.error('Installer les dépendances déclarées (package.json, devDependencies : @electric-sql/pglite ' + VERSION_ATTENDUE + ') : npm install');
  process.exit(2);
}
const SQL_043 = fs.readFileSync(path.join(racine, 'supabase', 'migrations', '043_tournees_ordre_ecritures.sql'), 'utf8');
const html = fs.readFileSync(path.join(racine, 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

// vrai code de l'appli : repère d'ordre d'un onglet (sessionStorage simulé)
function appareil() {
  const i = html.indexOf('function tourneeOrdreMarque()'); if (i < 0) throw new Error('tourneeOrdreMarque introuvable');
  const code = html.slice(i, html.indexOf('\n}\n', i) + 2);
  const stock = {};
  const bac = { JSON, Math, Number, Date, sessionStorage: { getItem: (k) => (k in stock ? stock[k] : null), setItem: (k, v) => { stock[k] = String(v); } } };
  vm.createContext(bac); vm.runInContext('var _tourneeOrdre = null;\n' + code, bac);
  return () => bac.tourneeOrdreMarque();
}

const SQL_SCHEMA = `
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role l43_postgres nologin bypassrls;
grant usage, create on schema public to l43_postgres;
grant usage on schema public to anon;
alter default privileges for role l43_postgres in schema public grant all on tables to anon;
create schema interne authorization l43_postgres;
`;
const SQL_BASE = `
create table public.tournees (id text primary key, livreur text, date_tournee text, statut text, stops jsonb, updated_at timestamptz);
alter table public.tournees enable row level security;
create policy essai_ouvert on public.tournees for all to anon using (true) with check (true);
-- bouchon du verrou de caisse (038b, même nom de déclencheur) : refuse une tournée au statut « verrouillée »
create or replace function interne._tournee_verrou_caisse() returns trigger language plpgsql as $$
begin
  if tg_op <> 'DELETE' and new.statut = 'verrouillée' then raise exception using errcode = 'P0001', message = 'POINT_CAISSE_VALIDE : essai'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger tournees_verrou_caisse before insert or update or delete on public.tournees for each row execute function interne._tournee_verrou_caisse();
`;
const UPSERT = 'insert into public.tournees (id, livreur, date_tournee, statut, stops, updated_at) values ($1, $2, $3, $4, $5::jsonb, now()) '
  + 'on conflict (id) do update set id = excluded.id, livreur = excluded.livreur, date_tournee = excluded.date_tournee, statut = excluded.statut, stops = excluded.stops, updated_at = excluded.updated_at';
const ARRET = (statut) => JSON.stringify([{ num: 1, cmdId: '#E1', client: 'Client essai', statut }]);

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) {
    console.error('ÉCHEC DU BANC 043 PGLITE : @electric-sql/pglite ' + pkg.version + ' installé, version exigée ' + VERSION_ATTENDUE + ' — migration 043 NON testée.');
    process.exit(2);
  }

  async function nouvelleBase(avec043) {
    const db = new PGlite();
    await db.exec(SQL_SCHEMA);
    await db.exec('set role l43_postgres');
    await db.exec(SQL_BASE);
    // une tournée créée AVANT la migration (doit rester intacte)
    await db.query("insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T-ANC', 'LIVREUR-TEST', '2026-11-20', 'terminée', $1::jsonb)", [ARRET('livré')]);
    let err = null;
    if (avec043) { try { await db.exec(SQL_043); } catch (e) { err = e.message; try { await db.exec('rollback'); } catch (_e) { /* pas de transaction ouverte */ } } }
    await db.exec('reset role');
    return { db, err };
  }
  // une requête de l'appli, comme PostgREST : transaction, rôle anon, en-têtes dans request.headers
  async function envoyer(db, entetes, id, statut, stops, sqlLibre) {
    await db.exec('begin');
    try {
      await db.query("select set_config('request.headers', $1, true)", [JSON.stringify(Object.assign({ 'content-type': 'application/json' }, entetes || {}))]);
      await db.exec('set local role anon');
      if (sqlLibre) await db.query(sqlLibre);
      else await db.query(UPSERT, [id, 'LIVREUR-TEST', '2026-11-30', statut, stops]);
      await db.exec('commit'); return null;
    } catch (e) { await db.exec('rollback'); return String(e && e.message || e); }
  }
  const ligne = async (db, id) => (await db.query('select * from public.tournees where id = $1', [id])).rows[0] || null;
  const statutArret = (l) => l && l.stops && l.stops[0] && l.stops[0].statut;
  const H = (marque) => ({ 'x-tournee-ordre': marque });
  const app = (m) => m.split(':')[0], num = (m) => Number(m.split(':')[1]);
  // repères notés (lus en propriétaire : la table est privée)
  const notes = async (db, id) => { const r = (await db.query('select appareil, no::text as no from interne.tournees_ordre where tournee_id = $1 order by appareil', [id])).rows; const o = {}; r.forEach((x) => { o[x.appareil] = Number(x.no); }); return o; };

  console.log('\n1. MIGRATION 043 TELLE QUELLE');
  const { db, err } = await nouvelleBase(true);
  console.log('Base jetable en mémoire : ' + (await db.query('select version() as v')).rows[0].v.split(' on ')[0] + ' (@electric-sql/pglite ' + pkg.version + ')');
  test('migration 043 appliquée TELLE QUELLE (auto-contrôle passé)', err === null, err);
  if (err) { console.log('\nRÉSULTAT : arrêt, la migration 043 ne s\'applique pas.'); process.exit(1); }
  await db.exec('set role l43_postgres'); let e2 = null; try { await db.exec(SQL_043); } catch (e) { e2 = e.message; try { await db.exec('rollback'); } catch (_e) { /* rien */ } } await db.exec('reset role');
  test('migration 043 rejouable une 2e fois sans erreur', e2 === null, e2);
  const anc = await ligne(db, 'T-ANC');
  test('tournée créée avant la migration : intacte ; table public.tournees NON modifiée (aucune colonne ajoutée)',
    anc && anc.statut === 'terminée' && statutArret(anc) === 'livré' && JSON.stringify(Object.keys(anc).sort()) === JSON.stringify(['date_tournee', 'id', 'livreur', 'statut', 'stops', 'updated_at']), anc && Object.keys(anc));
  test('aucune autre ligne créée ni supprimée par la migration ; table des repères vide',
    (await db.query('select count(*)::int as n from public.tournees')).rows[0].n === 1 && (await db.query('select count(*)::int as n from interne.tournees_ordre')).rows[0].n === 0);
  const eLire = await envoyer(db, {}, null, null, null, 'select * from interne.tournees_ordre');
  const eEcrire = await envoyer(db, {}, null, null, null, "insert into interne.tournees_ordre (tournee_id, appareil, no) values ('T-2', 'aaaaaaaaaaaaaaaa', 99999999999999)");
  test('navigateur (anon) : AUCUN accès à la table des repères (ni lecture, ni écriture)', /permission denied/.test(eLire || '') && /permission denied/.test(eEcrire || ''), [eLire, eEcrire]);

  console.log('\n2. APPAREILS EN v7.5.210 (aucun repère) : comme avant');
  test('création sans repère acceptée', (await envoyer(db, {}, 'T-1', 'en-cours', ARRET('en-route'))) === null);
  test('mise à jour sans repère acceptée, rien de noté', (await envoyer(db, {}, 'T-1', 'en-cours', ARRET('livré'))) === null && statutArret(await ligne(db, 'T-1')) === 'livré' && JSON.stringify(await notes(db, 'T-1')) === '{}');
  test('mise à jour sans repère sur une tournée d\'avant la migration acceptée', (await envoyer(db, {}, 'T-ANC', 'terminée', ARRET('livré'))) === null);

  console.log('\n3. L\'ÉCRITURE TARDIVE (cas de l\'avis sur cd08494)');
  const marqueA = appareil();
  const s0 = marqueA(), s1 = marqueA(), s2 = marqueA(); // s0 : création ; s1 : envoi abandonné au délai (« livré ») ; s2 : remise (« en-route »)
  test('repères de l\'appli : « appareil:numéro », numéros croissants', /^[a-z0-9]{16}:\d+$/.test(s1) && num(s2) > num(s1), [s1, s2]);
  test('création avec repère acceptée, numéro noté', (await envoyer(db, H(s0), 'T-2', 'en-cours', ARRET('en-route'))) === null && (await notes(db, 'T-2'))[app(s0)] === num(s0));
  test('envoi suivant (arrêt remis « en-route ») écrit en premier : accepté', (await envoyer(db, H(s2), 'T-2', 'en-cours', ARRET('en-route'))) === null);
  const eTard = await envoyer(db, H(s1), 'T-2', 'en-cours', ARRET('livré'));
  const l2 = await ligne(db, 'T-2');
  test('envoi ABANDONNÉ écrit en base APRÈS (arrêt « livré ») → IGNORÉ : l\'arrêt reste « en-route », SANS erreur rendue (aucune relance de l\'appli), numéro noté inchangé',
    eTard === null && statutArret(l2) === 'en-route' && (await notes(db, 'T-2'))[app(s2)] === num(s2), [eTard, l2]);
  {
    const sans = await nouvelleBase(false);
    const m = appareil(), a0 = m(), a1 = m(), a2 = m();
    await envoyer(sans.db, H(a0), 'T-2', 'en-cours', ARRET('en-route'));
    await envoyer(sans.db, H(a2), 'T-2', 'en-cours', ARRET('en-route'));
    await envoyer(sans.db, H(a1), 'T-2', 'en-cours', ARRET('livré'));
    test('TÉMOIN sans la 043 : même suite → la tournée périmée est RÉTABLIE (arrêt « livré ») — le défaut signalé ; en-tête sans effet, aucune erreur',
      statutArret(await ligne(sans.db, 'T-2')) === 'livré');
    await sans.db.close();
  }
  const s3 = marqueA();
  test('envoi plus récent du même appareil ensuite : accepté', (await envoyer(db, H(s3), 'T-2', 'en-cours', ARRET('arrivé'))) === null && statutArret(await ligne(db, 'T-2')) === 'arrivé');
  test('même repère rejoué → ignoré', (await envoyer(db, H(s3), 'T-2', 'en-cours', ARRET('livré'))) === null && statutArret(await ligne(db, 'T-2')) === 'arrivé');

  console.log('\n4. PLUSIEURS APPAREILS, REPÈRES INVALIDES');
  const marqueB = appareil(); const sB = app(marqueB()) + ':1000'; // horloge de B très en retard : petit numéro
  test('autre appareil, numéro plus PETIT que ceux de A : accepté (comparaison par appareil seulement)',
    (await envoyer(db, H(sB), 'T-2', 'en-cours', ARRET('livré'))) === null && statutArret(await ligne(db, 'T-2')) === 'livré');
  const carte = await notes(db, 'T-2');
  test('un numéro noté par appareil', Object.keys(carte).length === 2 && carte[app(sB)] === 1000 && carte[app(s3)] === num(s3), carte);
  for (const mauvais of ['', 'abc', 'ABCDEFGHIJKLMNOP:12', 'abcdefghijklmnop:', 'abcdefghijklmnop:1234567890123456789', 'abcdefghijklmnop:-5', 'abcdefghijklmnop:12:13']) {
    const r = await envoyer(db, H(mauvais), 'T-2', 'en-cours', ARRET('mauvais'));
    test('repère invalide « ' + mauvais + ' » → traité comme SANS repère : accepté, rien de noté', r === null && statutArret(await ligne(db, 'T-2')) === 'mauvais' && JSON.stringify(await notes(db, 'T-2')) === JSON.stringify(carte), r);
  }
  test('sans repère après des écritures repérées : accepté, repères gardés', (await envoyer(db, {}, 'T-2', 'en-cours', ARRET('livré'))) === null && JSON.stringify(await notes(db, 'T-2')) === JSON.stringify(carte));

  console.log('\n5. AVEC LES AUTRES DÉCLENCHEURS (verrou de caisse), SUPPRESSION');
  const s4 = marqueA();
  const eVer = await envoyer(db, H(s4), 'T-2', 'verrouillée', ARRET('livré'));
  test('écriture repérée REFUSÉE par le verrou de caisse : erreur du verrou, rien d\'écrit, numéro NON noté', /POINT_CAISSE_VALIDE/.test(eVer || '') && (await notes(db, 'T-2'))[app(s4)] === num(s3), eVer);
  const s5 = marqueA();
  test('… l\'envoi suivant du même appareil passe ensuite', (await envoyer(db, H(s5), 'T-2', 'en-cours', ARRET('en-route'))) === null && statutArret(await ligne(db, 'T-2')) === 'en-route');
  const s6old = marqueA(), s6 = marqueA();
  await envoyer(db, H(s6), 'T-3', 'en-cours', ARRET('en-route'));
  const eSup = await envoyer(db, {}, null, null, null, "delete from public.tournees where id = 'T-3'");
  test('suppression d\'une tournée : acceptée (non concernée)', eSup === null && (await ligne(db, 'T-3')) === null, eSup);
  test('… un ANCIEN envoi arrivé après la suppression ne RECRÉE pas la tournée', (await envoyer(db, H(s6old), 'T-3', 'en-cours', ARRET('livré'))) === null && (await ligne(db, 'T-3')) === null);
  test('… un envoi plus récent la recrée (création légitime jamais bloquée)', (await envoyer(db, H(marqueA()), 'T-3', 'en-cours', ARRET('arrivé'))) === null && statutArret(await ligne(db, 'T-3')) === 'arrivé');

  console.log('\n6. AUCUNE LIMITE DU NOMBRE D\'APPAREILS (avis chatgpt-review sur 5ac174e), RETOUR ARRIÈRE');
  // 300 appareils écrivent la tournée APRÈS l'appareil A (au-delà de l'ancienne limite de 200) ; puis l'ancien envoi de A arrive
  const sA1 = marqueA(), sA2 = marqueA();
  await envoyer(db, H(sA2), 'T-4', 'en-cours', ARRET('en-route'));
  let refusLeg = 0;
  for (let k = 0; k < 300; k++) { const m = appareil(); if ((await envoyer(db, H(m()), 'T-4', 'en-cours', ARRET('en-route'))) !== null) refusLeg++; }
  const n4 = Object.keys(await notes(db, 'T-4')).length;
  test('300 autres appareils ensuite : toutes leurs écritures acceptées et notées (301 repères gardés, aucun effacé)', refusLeg === 0 && n4 === 301, [refusLeg, n4]);
  const eA1 = await envoyer(db, H(sA1), 'T-4', 'en-cours', ARRET('livré'));
  test('… puis l\'ANCIEN envoi de A arrive → toujours IGNORÉ (son repère n\'a pas été effacé)', eA1 === null && statutArret(await ligne(db, 'T-4')) === 'en-route', eA1);
  test('… et un envoi plus récent de A passe', (await envoyer(db, H(marqueA()), 'T-4', 'en-cours', ARRET('arrivé'))) === null && statutArret(await ligne(db, 'T-4')) === 'arrivé');
  console.log('\n6 bis. SÉRIALISATION PAR TOURNÉE (avis chatgpt-review sur 7bd71d4) — LIMITE : pglite n\'a qu\'UNE connexion, deux transactions réellement simultanées ne peuvent PAS être jouées ici');
  {
    const src = (await db.query("select prosrc from pg_proc where oid = 'interne.l043_tournee_ordre()'::regprocedure")).rows[0].prosrc;
    const iRep = src.indexOf('interne.l043_repere()'), iSans = src.indexOf('if r.appareil is null then return new;'), iVer = src.indexOf('pg_advisory_xact_lock'), iLit = src.indexOf('interne.tournees_ordre');
    test('ordre dans le déclencheur AVANT (création ET mise à jour) : repère lu → sans repère, sortie SANS verrou → verrou de la tournée → PUIS lecture du numéro noté',
      iRep > -1 && iRep < iSans && iSans < iVer && iVer < iLit, [iRep, iSans, iVer, iLit]);
    test('clé du verrou : espace 43 (distinct du verrou de caisse 38002 de la 038b), par tournée', /\(43::bigint << 32\) \| \(hashtext\(new\.id::text\)::bigint & 4294967295::bigint\)/.test(src));
    // verrou tenu pendant la transaction de l'écriture (lu dans pg_locks avant sa fin), rendu à la fin
    const verrous = async (id) => Number((await db.query("select count(*)::int as n from pg_locks where locktype = 'advisory' and classid = 43 and objid = ((hashtext($1)::bigint & 4294967295)::oid) and pid = pg_backend_pid()", [id])).rows[0].n);
    const dansTransaction = async (entetes, id) => {
      await db.exec('begin');
      try {
        await db.query("select set_config('request.headers', $1, true)", [JSON.stringify(entetes)]);
        await db.exec('set local role anon');
        await db.query(UPSERT, [id, 'LIVREUR-TEST', '2026-11-30', 'en-cours', ARRET('en-route')]);
        await db.exec('reset role');
        return await verrous(id);
      } finally { await db.exec('rollback'); }
    };
    const mV = appareil();
    const avecNeuve = await dansTransaction(H(mV()), 'T-V1');                       // création (upsert d'une tournée absente)
    await envoyer(db, H(mV()), 'T-V2', 'en-cours', ARRET('en-route'));
    const avecExist = await dansTransaction(H(mV()), 'T-V2');                       // mise à jour
    const sans = await dansTransaction({}, 'T-V2');                                 // v7.5.210 : aucun repère
    const apres = await verrous('T-V2');
    test('repère valable : verrou de la tournée TENU dans la transaction de l\'écriture, création comme mise à jour (lu dans pg_locks)', avecNeuve === 1 && avecExist === 1, [avecNeuve, avecExist]);
    test('écriture SANS repère (v7.5.210, serveur) : AUCUN verrou pris (jamais ralentie) ; verrou rendu à la fin de la transaction', sans === 0 && apres === 0, [sans, apres]);
    // ce que le verrou garantit, joué dans l'ordre qu'impose le verrou (le second arrivé passe APRÈS la fin du premier) : création
    // simultanée, le récent puis l'ancien → l'ancien est ignoré, la tournée garde l'état récent (dans les deux sens)
    const mS = appareil(); const ancien = mS(), recent = mS();
    await envoyer(db, H(recent), 'T-V3', 'en-cours', ARRET('livré'));
    await envoyer(db, H(ancien), 'T-V3', 'en-cours', ARRET('en-route'));
    test('création « simultanée » sérialisée, le récent d\'abord puis l\'ancien : l\'ancien est IGNORÉ, la tournée garde l\'état récent, le numéro noté est le récent',
      statutArret(await ligne(db, 'T-V3')) === 'livré' && (await notes(db, 'T-V3'))[app(recent)] === num(recent));
    await envoyer(db, H(ancien), 'T-V4', 'en-cours', ARRET('en-route'));
    await envoyer(db, H(recent), 'T-V4', 'en-cours', ARRET('livré'));
    test('… l\'ancien d\'abord puis le récent : le récent l\'emporte (état et numéro)', statutArret(await ligne(db, 'T-V4')) === 'livré' && (await notes(db, 'T-V4'))[app(recent)] === num(recent));
  }
  const retour = (SQL_043.match(/-- RETOUR ARRIÈRE[\s\S]*?--   commit;/) || [''])[0].split('\n').filter((x) => /^--   (begin|drop|commit)/.test(x)).map((x) => x.slice(5)).join('\n');
  await db.exec('set role l43_postgres'); let eR = null; try { await db.exec(retour); } catch (e) { eR = e.message; } await db.exec('reset role');
  test('retour arrière (tel qu\'écrit dans la migration) : exécuté sans erreur', eR === null && /drop trigger if exists tournees_043_ordre/.test(retour) && /drop trigger if exists tournees_043_noter/.test(retour), eR || retour);
  const nTrig = (await db.query("select count(*)::int as n from pg_trigger where tgrelid = 'public.tournees'::regclass and tgname like 'tournees_043%'")).rows[0].n;
  test('… plus aucun déclencheur 043, et une écriture « ancienne » repérée passe comme avant la 043', nTrig === 0 && (await envoyer(db, H(s1), 'T-2', 'en-cours', ARRET('ancien'))) === null && statutArret(await ligne(db, 'T-2')) === 'ancien');
  await db.exec('set role l43_postgres'); let eR2 = null; try { await db.exec(SQL_043); } catch (e) { eR2 = e.message; try { await db.exec('rollback'); } catch (_e) { /* rien */ } } await db.exec('reset role');
  test('… migration réappliquée après le retour arrière : sans erreur, repères d\'avant toujours là, protection revenue',
    eR2 === null && (await notes(db, 'T-4'))[app(sA2)] > 0 && (await envoyer(db, H(sA1), 'T-4', 'en-cours', ARRET('livré'))) === null && statutArret(await ligne(db, 'T-4')) === 'arrivé', eR2);

  await db.close();
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ERREUR DU BANC :', e); process.exit(1); });
