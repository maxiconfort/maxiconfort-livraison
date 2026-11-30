// Banc de CONCURRENCE RÉELLE de la migration 043 (verrou consultatif par tournée, 14e et 15e retours Codex sur la PR 31) :
// DEUX connexions PostgreSQL simultanées écrivent la même tournée (existante, puis nouvelle), dans les deux ordres d'arrivée.
// Usage : node outils/test-043-concurrence.js
// Il lui faut un PostgreSQL LOCAL déjà installé (initdb, pg_ctl, psql) : dossier des binaires dans la variable MX_PG_BIN, ou ces
// programmes dans le PATH. Rien n'est téléchargé ni installé. Sans PostgreSQL local : « SAUTÉ » (code 0), ce qui NE VAUT PAS
// preuve : la preuve à deux connexions reste alors la 5e vérification sur la vraie base (compte rendu du 14e retour).
// Ce que fait le banc : instance JETABLE (initdb dans un dossier temporaire, port local libre, 127.0.0.1 seulement, accès sans
// mot de passe limité à cette instance), schéma minimal (rôles anon / authenticated, schéma interne, table tournees), la 043 TELLE
// QUELLE ; pour chaque cas, la 1re connexion écrit puis garde sa transaction ouverte 3 s ; la 2e arrive pendant ce temps ; une
// 3e lit pg_locks (verrou 43 accordé à la 1re, en attente pour la 2e). Arrêt et suppression de l'instance à la fin, même en
// cas d'échec. Jamais la vraie base. VALEURS FICTIVES uniquement (dépôt public).
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net');
const { spawn, spawnSync } = require('child_process');
const racine = path.join(__dirname, '..');
const exe = (n) => n + (process.platform === 'win32' ? '.exe' : '');
function trouver(n) {
  if (process.env.MX_PG_BIN) { const f = path.join(process.env.MX_PG_BIN, exe(n)); return fs.existsSync(f) ? f : null; }
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [n], { encoding: 'utf8' });
  return r.status === 0 ? String(r.stdout).split(/\r?\n/)[0].trim() || null : null;
}
const BIN = { initdb: trouver('initdb'), pg_ctl: trouver('pg_ctl'), psql: trouver('psql') };
if (!BIN.initdb || !BIN.pg_ctl || !BIN.psql) {
  console.log('SAUTÉ : PostgreSQL local introuvable (initdb / pg_ctl / psql absents de MX_PG_BIN et du PATH). Ce banc n\'a PAS été joué :');
  console.log('        la preuve à deux connexions reste la 5e vérification sur la vraie base (tournée fictive, blocs auto-annulés).');
  process.exit(0);
}
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };
const portLibre = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'pg043-'));
  const donnees = path.join(dossier, 'donnees');
  const port = await portLibre();
  let demarre = false;
  const psqlArgs = ['-h', '127.0.0.1', '-p', String(port), '-U', 'essai', '-d', 'postgres', '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
  const fichierSql = (nom, sql) => { const f = path.join(dossier, nom + '.sql'); fs.writeFileSync(f, sql); return f; };
  const psqlSync = (sql) => { const r = spawnSync(BIN.psql, psqlArgs.concat(['-f', fichierSql('s' + Date.now() + Math.random().toString(36).slice(2), sql)]), { encoding: 'utf8' }); if (r.status !== 0) throw new Error('psql : ' + r.stderr); return String(r.stdout).trim(); };
  const psqlAsync = (sql) => new Promise((res) => {
    const t0 = Date.now(); const p = spawn(BIN.psql, psqlArgs.concat(['-f', fichierSql('a' + Date.now() + Math.random().toString(36).slice(2), sql)]));
    let out = '', err = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => res({ code, out: out.trim(), err: err.trim(), ms: Date.now() - t0 }));
  });
  try {
    let r = spawnSync(BIN.initdb, ['-D', donnees, '-U', 'essai', '--auth=trust', '-E', 'UTF8', '--no-locale'], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('initdb : ' + r.stderr);
    r = spawnSync(BIN.pg_ctl, ['-D', donnees, '-l', path.join(dossier, 'journal.txt'), '-w', '-o', '-p ' + port + ' -c listen_addresses=127.0.0.1', 'start'], { stdio: 'ignore' });   // sous Windows, le serveur hérite des tuyaux de pg_ctl : avec des tuyaux, l'attente ne finit jamais
    if (r.status !== 0) { let j = ''; try { j = fs.readFileSync(path.join(dossier, 'journal.txt'), 'utf8').slice(-600); } catch (e) {} throw new Error('pg_ctl start (code ' + r.status + ') : ' + j); }
    demarre = true;
    console.log('Instance PostgreSQL JETABLE : ' + psqlSync('select version();').split(' on ')[0] + ' — port local ' + port);
    psqlSync(`create role anon nologin; create role authenticated nologin; create schema interne;
      create table public.tournees (id text primary key, livreur text, date_tournee text, statut text, stops jsonb, updated_at timestamptz);
      grant usage on schema public to anon; grant all on public.tournees to anon;`);
    psqlSync(fs.readFileSync(path.join(racine, 'supabase', 'migrations', '043_tournees_ordre_ecritures.sql'), 'utf8'));
    test('043 appliquée TELLE QUELLE sur PostgreSQL réel (auto-contrôle passé)', psqlSync("select count(*) from pg_trigger where tgname like 'tournees_043_%';") === '2');
    const APP = 'aaaaaaaaaaaaaaaa';
    const ecriture = (tid, no, statut, attente) => `begin;
      select set_config('request.headers', '{"x-tournee-ordre":"${APP}:${no}"}', true);
      set local role anon;
      insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('${tid}', 'ESSAI', '2000-01-01', '${statut}', '[]'::jsonb)
        on conflict (id) do update set statut = excluded.statut, stops = excluded.stops;
      ${attente ? 'select pg_sleep(3);' : ''}
      commit;`;
    const cas = [['existante', 'ancien d\'abord'], ['existante', 'récent d\'abord'], ['nouvelle', 'ancien d\'abord'], ['nouvelle', 'récent d\'abord']];
    let i = 0;
    for (const [genre, ordre] of cas) {
      const tid = 'T-CONC-' + (++i);
      if (genre === 'existante') psqlSync(`insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('${tid}', 'ESSAI', '2000-01-01', 'départ', '[]'::jsonb);`);
      const premier = ordre.startsWith('ancien') ? [100, 'ancien'] : [200, 'récent'], second = ordre.startsWith('ancien') ? [200, 'récent'] : [100, 'ancien'];
      const p1 = psqlAsync(ecriture(tid, premier[0], premier[1], true));
      await dormir(800);
      const p2 = psqlAsync(ecriture(tid, second[0], second[1], false));
      await dormir(800);
      const verrous = psqlSync(`select string_agg(granted::text, ',' order by granted desc) from pg_locks where locktype = 'advisory' and classid = 43 and objid = ((hashtext('${tid}')::bigint & 4294967295)::oid);`);
      const [r1, r2] = await Promise.all([p1, p2]);
      const fin = psqlSync(`select statut || '|' || (select no from interne.tournees_ordre where tournee_id = '${tid}' and appareil = '${APP}') from public.tournees where id = '${tid}';`);
      test('tournée ' + genre + ', ' + ordre + ' : la 2e connexion ATTEND le verrou 43 (pg_locks : accordé + en attente), puis la tournée garde l\'état RÉCENT et le numéro 200',
        r1.code === 0 && r2.code === 0 && verrous === 'true,false' && r2.ms >= 1000 && fin === 'récent|200', { verrous, attente2: r2.ms, fin, e1: r1.err, e2: r2.err });
    }
  } catch (e) { ko++; console.log('ERREUR DU BANC : ' + (e && e.message)); }
  finally {
    if (demarre) spawnSync(BIN.pg_ctl, ['-D', donnees, '-m', 'fast', '-w', 'stop'], { encoding: 'utf8' });
    try { fs.rmSync(dossier, { recursive: true, force: true }); } catch (e) { console.log('dossier temporaire non supprimé : ' + dossier); }
  }
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
