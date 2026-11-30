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
  async function envoyer(db, entetes, id, statut, stops, extraCol) {
    await db.exec('begin');
    try {
      await db.query("select set_config('request.headers', $1, true)", [JSON.stringify(Object.assign({ 'content-type': 'application/json' }, entetes || {}))]);
      await db.exec('set local role anon');
      if (extraCol) await db.query('insert into public.tournees (id, livreur, date_tournee, statut, stops, ordre_ecritures) values ($1, $2, $3, $4, $5::jsonb, $6::jsonb) on conflict (id) do update set statut = excluded.statut, stops = excluded.stops, ordre_ecritures = excluded.ordre_ecritures',
        [id, 'LIVREUR-TEST', '2026-11-30', statut, stops, extraCol]);
      else await db.query(UPSERT, [id, 'LIVREUR-TEST', '2026-11-30', statut, stops]);
      await db.exec('commit'); return null;
    } catch (e) { await db.exec('rollback'); return String(e && e.message || e); }
  }
  const ligne = async (db, id) => (await db.query('select * from public.tournees where id = $1', [id])).rows[0] || null;
  const statutArret = (l) => l && l.stops && l.stops[0] && l.stops[0].statut;
  const H = (marque) => ({ 'x-tournee-ordre': marque });

  console.log('\n1. MIGRATION 043 TELLE QUELLE');
  const { db, err } = await nouvelleBase(true);
  console.log('Base jetable en mémoire : ' + (await db.query('select version() as v')).rows[0].v.split(' on ')[0] + ' (@electric-sql/pglite ' + pkg.version + ')');
  test('migration 043 appliquée TELLE QUELLE (auto-contrôle passé)', err === null, err);
  if (err) { console.log('\nRÉSULTAT : arrêt, la migration 043 ne s\'applique pas.'); process.exit(1); }
  await db.exec('set role l43_postgres'); let e2 = null; try { await db.exec(SQL_043); } catch (e) { e2 = e.message; try { await db.exec('rollback'); } catch (_e) { /* rien */ } } await db.exec('reset role');
  test('migration 043 rejouable une 2e fois sans erreur', e2 === null, e2);
  const anc = await ligne(db, 'T-ANC');
  test('tournée créée avant la migration : intacte, carte des repères vide', anc && anc.statut === 'terminée' && statutArret(anc) === 'livré' && JSON.stringify(anc.ordre_ecritures) === '{}', anc);
  test('aucune autre ligne créée ni supprimée par la migration', (await db.query('select count(*)::int as n from public.tournees')).rows[0].n === 1);

  console.log('\n2. APPAREILS EN v7.5.210 (aucun repère) : comme avant');
  test('création sans repère acceptée', (await envoyer(db, {}, 'T-1', 'en-cours', ARRET('en-route'))) === null);
  test('mise à jour sans repère acceptée, carte vide', (await envoyer(db, {}, 'T-1', 'en-cours', ARRET('livré'))) === null && statutArret(await ligne(db, 'T-1')) === 'livré' && JSON.stringify((await ligne(db, 'T-1')).ordre_ecritures) === '{}');
  test('mise à jour sans repère sur une tournée d\'avant la migration acceptée', (await envoyer(db, {}, 'T-ANC', 'terminée', ARRET('livré'))) === null);

  console.log('\n3. L\'ÉCRITURE TARDIVE (cas de l\'avis sur cd08494)');
  const marqueA = appareil();
  const s0 = marqueA(), s1 = marqueA(), s2 = marqueA(); // s0 : création ; s1 : envoi abandonné au délai (« livré ») ; s2 : remise (« en-route »)
  test('repères de l\'appli : « appareil:numéro », numéros croissants', /^[a-z0-9]{16}:\d+$/.test(s1) && Number(s2.split(':')[1]) > Number(s1.split(':')[1]), [s1, s2]);
  test('création avec repère acceptée', (await envoyer(db, H(s0), 'T-2', 'en-cours', ARRET('en-route'))) === null);
  test('envoi suivant (arrêt remis « en-route ») écrit en premier : accepté', (await envoyer(db, H(s2), 'T-2', 'en-cours', ARRET('en-route'))) === null);
  const eTard = await envoyer(db, H(s1), 'T-2', 'en-cours', ARRET('livré'));
  const l2 = await ligne(db, 'T-2');
  test('envoi ABANDONNÉ écrit en base APRÈS (arrêt « livré ») → IGNORÉ : l\'arrêt reste « en-route », SANS erreur rendue (aucune relance de l\'appli)',
    eTard === null && statutArret(l2) === 'en-route' && l2.ordre_ecritures[s2.split(':')[0]] === Number(s2.split(':')[1]), [eTard, l2]);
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

  console.log('\n4. PLUSIEURS APPAREILS, REPÈRES INVALIDES, VALEURS ENVOYÉES PAR LE CLIENT');
  const marqueB = appareil(); let sB = marqueB();
  sB = sB.split(':')[0] + ':1000'; // horloge de B très en retard : petit numéro
  test('autre appareil, numéro plus PETIT que ceux de A : accepté (comparaison par appareil seulement)',
    (await envoyer(db, H(sB), 'T-2', 'en-cours', ARRET('livré'))) === null && statutArret(await ligne(db, 'T-2')) === 'livré');
  const carte = (await ligne(db, 'T-2')).ordre_ecritures;
  test('carte : un numéro par appareil', Object.keys(carte).length === 2 && carte[sB.split(':')[0]] === 1000, carte);
  for (const mauvais of ['', 'abc', 'ABCDEFGHIJKLMNOP:12', 'abcdefghijklmnop:', 'abcdefghijklmnop:1234567890123456789', 'abcdefghijklmnop:-5', 'abcdefghijklmnop:12:13']) {
    const r = await envoyer(db, H(mauvais), 'T-2', 'en-cours', ARRET('mauvais'));
    const l = await ligne(db, 'T-2');
    test('repère invalide « ' + mauvais + ' » → traité comme SANS repère : accepté, carte inchangée', r === null && statutArret(l) === 'mauvais' && JSON.stringify(l.ordre_ecritures) === JSON.stringify(carte), [r, l && l.ordre_ecritures]);
  }
  test('sans repère après des écritures repérées : accepté, carte gardée', (await envoyer(db, {}, 'T-2', 'en-cours', ARRET('livré'))) === null && JSON.stringify((await ligne(db, 'T-2')).ordre_ecritures) === JSON.stringify(carte));
  const triche = JSON.stringify({ [s3.split(':')[0]]: 1 });
  test('carte envoyée par le client (mise à jour) → ignorée, carte de la base gardée',
    (await envoyer(db, {}, 'T-2', 'en-cours', ARRET('livré'), triche)) === null && JSON.stringify((await ligne(db, 'T-2')).ordre_ecritures) === JSON.stringify(carte));
  test('carte envoyée par le client (création) → ignorée', (await envoyer(db, {}, 'T-3', 'en-cours', ARRET('en-route'), triche)) === null && JSON.stringify((await ligne(db, 'T-3')).ordre_ecritures) === '{}');

  console.log('\n5. AVEC LES AUTRES DÉCLENCHEURS (verrou de caisse)');
  const s4 = marqueA();
  const eVer = await envoyer(db, H(s4), 'T-2', 'verrouillée', ARRET('livré'));
  test('écriture repérée REFUSÉE par le verrou de caisse : erreur du verrou, rien d\'écrit, numéro NON noté', /POINT_CAISSE_VALIDE/.test(eVer || '') && (await ligne(db, 'T-2')).ordre_ecritures[s4.split(':')[0]] === Number(s3.split(':')[1]), eVer);
  const s5 = marqueA();
  test('… l\'envoi suivant du même appareil passe ensuite', (await envoyer(db, H(s5), 'T-2', 'en-cours', ARRET('en-route'))) === null && statutArret(await ligne(db, 'T-2')) === 'en-route');
  const eSup = await (async () => { await db.exec('begin'); try { await db.exec('set local role anon'); await db.query("delete from public.tournees where id = 'T-3'"); await db.exec('commit'); return null; } catch (e) { await db.exec('rollback'); return e.message; } })();
  test('suppression d\'une tournée : non concernée (inchangée)', eSup === null && (await ligne(db, 'T-3')) === null);

  console.log('\n6. TAILLE BORNÉE ET RETOUR ARRIÈRE');
  await db.exec('set role l43_postgres');
  await db.exec('alter table public.tournees disable trigger tournees_043_ordre');
  await db.query("update public.tournees set ordre_ecritures = (select jsonb_object_agg('a' || lpad(g::text, 15, '0'), g) from generate_series(1, 200) g) where id = 'T-2'");
  await db.exec('alter table public.tournees enable trigger tournees_043_ordre');
  await db.exec('reset role');
  const s6 = marqueA();
  const l6 = (await envoyer(db, H(s6), 'T-2', 'en-cours', ARRET('livré'))) === null ? await ligne(db, 'T-2') : null;
  test('200 appareils notés : la carte repart de l\'appareil courant (taille bornée), écriture acceptée', l6 && Object.keys(l6.ordre_ecritures).length === 1 && statutArret(l6) === 'livré', l6 && Object.keys(l6.ordre_ecritures).length);
  const retour = (SQL_043.match(/-- RETOUR ARRIÈRE[\s\S]*?--   commit;/) || [''])[0].split('\n').filter((x) => /^--   (begin|drop|commit)/.test(x)).map((x) => x.slice(5)).join('\n');
  await db.exec('set role l43_postgres'); let eR = null; try { await db.exec(retour); } catch (e) { eR = e.message; } await db.exec('reset role');
  test('retour arrière (tel qu\'écrit dans la migration) : exécuté sans erreur', eR === null && /drop trigger if exists tournees_043_ordre/.test(retour), eR || retour);
  test('… ensuite une écriture « ancienne » repérée passe comme avant la 043', (await envoyer(db, H(s1), 'T-2', 'en-cours', ARRET('ancien'))) === null && statutArret(await ligne(db, 'T-2')) === 'ancien');

  await db.close();
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ERREUR DU BANC :', e); process.exit(1); });
