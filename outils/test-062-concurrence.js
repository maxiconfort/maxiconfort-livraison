// Banc de CONCURRENCE RÉELLE de la migration 062 : une commande est en cours d'écriture (verrouillée) dans une connexion pendant que le
// bureau enregistre sa tournée dans une autre. La tournée n'attend pas, et la reprise planifiée attribue ensuite le livreur.
// Usage : node outils/test-062-concurrence.js (PostgreSQL LOCAL : MX_PG_BIN ou PATH ; sinon « SAUTÉ », ce qui ne vaut pas preuve).
// Instance JETABLE, 127.0.0.1 seulement, jamais la vraie base. Partie « tournées » de la 062 TELLE QUELLE. VALEURS FICTIVES (dépôt public).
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
  process.exit(0);
}
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };
const portLibre = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'pg062-'));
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
    const m = fs.readFileSync(path.join(racine, 'supabase', 'migrations', '062_stock_gls_et_paiements.sql'), 'utf8').replace(/\r/g, '');
    const a = m.indexOf('-- ── Signalement au bureau'), b = m.indexOf('-- ── A : déduction'), c = m.indexOf('-- ── C : tournées'), d = m.indexOf('select cron.schedule');
    if (!(a > 0 && b > a && c > b && d > c)) throw new Error('repères de la 062 introuvables');
    psqlSync(`create role anon nologin; create role authenticated nologin; create schema interne;
      create table public.commandes (id text primary key, livreur text, transporteur text, statut text, date_livraison text, payment_source text, stpaie text, adresse text, updated_at timestamptz);
      create table public.tournees (id text primary key, livreur text, date_tournee text, statut text, stops jsonb);
      create function public.session_role() returns text language sql stable as $$ select 'admin'::text $$; create function public.session_livreur() returns text language sql stable as $$ select null::text $$;
      create function interne.l041_alerte(text, text, text, bigint, bigint, text, numeric) returns void language sql as $$ select $$;`);
    psqlSync(m.slice(a, b) + m.slice(c, d));
    const jour = psqlSync("select to_char(current_date, 'YYYY-MM-DD');");
    psqlSync(`insert into public.commandes (id, livreur, transporteur, statut, date_livraison) values ('#V', '', 'RANOU', 'en-attente', '${jour}'), ('#L', '', 'RANOU', 'en-attente', '${jour}');`);
    const liv = (id) => psqlSync(`select coalesce(livreur, '') from public.commandes where id = '${id}';`);
    const p1 = psqlAsync("begin; update public.commandes set adresse = 'x' where id = '#V'; select pg_sleep(4); commit;");
    await dormir(1200);
    const p2 = await psqlAsync(`insert into public.tournees values ('T-1', 'Livreur-A', '${jour}', 'préparée', '[{"cmdId":"#V"},{"cmdId":"#L"}]'::jsonb);`);
    test('commande verrouillée : la tournée s\'enregistre sans attendre, l\'autre commande reçoit son livreur', p2.code === 0 && p2.ms < 2500 && liv('#V') === '' && liv('#L') === 'Livreur-A', { ms: p2.ms, e: p2.err, v: liv('#V'), l: liv('#L') });
    const pendant = psqlSync('select interne.l062_reprendre();');
    test('reprise pendant le verrou : n\'attend pas, ne force rien', /"livreurs": 0/.test(pendant) && liv('#V') === '', pendant);
    const r1 = await p1;
    const apres = psqlSync('select interne.l062_reprendre();');
    test('verrou rendu : livreur attribué par la reprise, sans réenregistrer la tournée, adresse conservée', r1.code === 0 && /"livreurs": 1/.test(apres) && liv('#V') === 'Livreur-A' && psqlSync("select adresse from public.commandes where id = '#V';") === 'x', { apres, e: r1.err });
  } catch (e) { ko++; console.log('ERREUR DU BANC : ' + (e && e.message)); }
  finally {
    if (demarre) spawnSync(BIN.pg_ctl, ['-D', donnees, '-m', 'fast', '-w', 'stop'], { encoding: 'utf8' });
    try { fs.rmSync(dossier, { recursive: true, force: true }); } catch (e) { console.log('dossier temporaire non supprimé : ' + dossier); }
  }
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
