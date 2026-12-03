// Banc de CONCURRENCE RÉELLE de la migration 044 (livreur simplifié) : DEUX connexions PostgreSQL simultanées passent « livré »
// deux commandes qui se disputent la DERNIÈRE unité du dépôt. Attendu : la 2e connexion ATTEND le verrou du produit (pg_locks),
// puis une seule commande est servie par le dépôt et l'autre devient un achat ; stock 1 → 0, jamais négatif ni retiré deux fois.
// Usage : node outils/test-044-concurrence.js
// Il lui faut un PostgreSQL LOCAL déjà installé (initdb, pg_ctl, psql) : dossier des binaires dans la variable MX_PG_BIN, ou ces
// programmes dans le PATH. Rien n'est téléchargé ni installé. Sans PostgreSQL local : « SAUTÉ » (code 0), ce qui NE VAUT PAS preuve.
// Instance JETABLE (dossier temporaire, 127.0.0.1, port libre), schéma RELEVÉ repris du banc d'intégration de la 041 (une seule
// source), garde de la 019, puis les VRAIES migrations 004 … 044 telles quelles. Arrêt et suppression de l'instance à la fin.
// Jamais la vraie base. VALEURS FICTIVES uniquement (dépôt public).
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
  console.log('SAUTÉ : PostgreSQL local introuvable (MX_PG_BIN ou PATH). Ce banc n\'a PAS été joué : aucune preuve à deux connexions.');
  process.exit(0);
}
const lire = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
const { SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { SQL_ROLES, SQL_BASE };')();
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };
const portLibre = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'pg044-'));
  const donnees = path.join(dossier, 'donnees');
  const port = await portLibre();
  let demarre = false, n = 0;
  const psqlArgs = ['-h', '127.0.0.1', '-p', String(port), '-U', 'essai', '-d', 'postgres', '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
  const fichierSql = (sql) => { const f = path.join(dossier, 'q' + (++n) + '.sql'); fs.writeFileSync(f, sql); return f; };
  const psqlSync = (sql) => { const r = spawnSync(BIN.psql, psqlArgs.concat(['-f', fichierSql(sql)]), { encoding: 'utf8' }); if (r.status !== 0) throw new Error('psql : ' + String(r.stderr).split(String.fromCharCode(10)).filter((l) => !/NOTICE/.test(l)).join(' ').slice(0, 800)); return String(r.stdout).trim(); };
  const psqlAsync = (sql) => new Promise((res) => {
    const t0 = Date.now(); const p = spawn(BIN.psql, psqlArgs.concat(['-f', fichierSql(sql)]));
    let out = '', err = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => res({ code, out: out.trim(), err: err.trim(), ms: Date.now() - t0 }));
  });
  try {
    let r = spawnSync(BIN.initdb, ['-D', donnees, '-U', 'essai', '--auth=trust', '-E', 'UTF8', '--locale-provider=builtin', '--builtin-locale=C.UTF-8', '--locale=C'], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('initdb : ' + r.stderr);
    r = spawnSync(BIN.pg_ctl, ['-D', donnees, '-l', path.join(dossier, 'journal.txt'), '-w', '-o', '-p ' + port + ' -c listen_addresses=127.0.0.1', 'start'], { stdio: 'ignore' });
    if (r.status !== 0) throw new Error('pg_ctl start (code ' + r.status + ')');
    demarre = true;
    console.log('Instance PostgreSQL JETABLE : ' + psqlSync('select version();').split(' on ')[0] + ' — port local ' + port);
    const m019 = lire('019_incident_cles_2026-09-27.sql');
    const iG = m019.indexOf('create or replace function public._garde_livreur_commandes()');
    const fG = m019.indexOf('for each row execute function public._garde_livreur_commandes();', iG);
    psqlSync(SQL_ROLES + '\nset role l41i_postgres;\n' + SQL_BASE + '\n' + m019.slice(iG, fG) + 'for each row execute function public._garde_livreur_commandes();\nreset role;');
    for (const m of ['004_add_composants_to_produits.sql', '020_depenses_livreur_restreint.sql', '024_stock_correspondance.sql', '025_stock_comptage_fiabilite.sql',
                     '031_ancienne_offre.sql', '038b_depenses_verrou_caisse_validee.sql', '039_arrivages_prix_revient.sql', '040_deduction_stock_serveur.sql',
                     '041_dropshipping_provenance.sql', '042_livre_garde_non_concernee.sql', '043_tournees_ordre_ecritures.sql', '044_livreur_automatique.sql']) {
      psqlSync('set role l41i_postgres;\n' + lire(m) + '\nreset role;');
    }
    test('PostgreSQL réel : 004 … 044 appliquées telles quelles', psqlSync("select count(*) from pg_trigger where tgname in ('commandes_auto_044', 'commandes_auto_044_apres');") === '2');
    psqlSync(`set role l41i_postgres;
      insert into public.produits (id, nom, cat, prix, stock) values ('pc', 'Matelas fictif C', 'Matelas', 400, 1);
      insert into public.fournisseurs (nom, adresse) values ('Fournisseur fictif', '1 rue Fictive');
      insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) select 'pc', id, 160 from public.fournisseurs;
      insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison) values
        ('#C1', 'Client fictif', '[{"produitId":"pc","qte":1}]', 480, 'Livreur-A', 'RANOU', 'en-route', to_char(current_date, 'YYYY-MM-DD')),
        ('#C2', 'Client fictif', '[{"produitId":"pc","qte":1}]', 480, 'Livreur-A', 'RANOU', 'en-route', to_char(current_date, 'YYYY-MM-DD'));
      update public.parametres set valeur = '1' where cle = 'livreur_auto_actif';
      reset role;`);
    const livrer = (id, attente) => `begin;
      select set_config('l41i.session_role', 'livreur', false), set_config('l41i.session_livreur', 'livreur-a', false);
      set local role anon;
      update public.commandes set statut = 'livré' where id = '${id}';
      ${attente ? 'select pg_sleep(3);' : ''}
      commit;`;
    const p1 = psqlAsync(livrer('#C1', true));
    await dormir(1000);
    const p2 = psqlAsync(livrer('#C2', false));
    await dormir(1000);
    const attente = psqlSync("select count(*) from pg_stat_activity where wait_event_type = 'Lock' and query like '%#C2%';");
    const [r1, r2] = await Promise.all([p1, p2]);
    const fin = psqlSync(`select string_agg(cmd_id || ':' || provenance, ',' order by cmd_id) || '|' || (select stock from public.produits where id = 'pc')
      || '|' || (select count(*) from public.achats_fournisseur) || '|' || (select count(*) from public.stock_sorties_livraison where qte_retiree > 0)
      from public.commande_pieces;`);
    test('la 2e connexion ATTEND le verrou (pg_stat_activity : en attente de verrou), puis passe', attente === '1' && r1.code === 0 && r2.code === 0 && r2.ms >= 1500,
      { attente, ms2: r2.ms, e1: r1.err, e2: r2.err });
    test('dernière unité : #C1 Dépôt, #C2 achat ; stock 1 → 0 ; un seul achat ; une seule sortie du dépôt', fin === '#C1:depot,#C2:fournisseur|0|1|1', fin);
    // RETOUR ARRIÈRE COMPLET de la 044 (texte de son en-tête, joué tel quel) sur PostgreSQL réel, puis 044 réappliquée
    const src44 = lire('044_livreur_automatique.sql').split('\r').join('');
    const ra = src44.indexOf('--   begin;'), rb = src44.indexOf('--   commit;', ra);
    psqlSync(src44.slice(ra, rb + '--   commit;'.length).split('\n').map((l) => l.replace(/^--   /, '')).join('\n'));
    const restes = psqlSync("select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where (s.nspname = 'interne' and p.proname like 'l044\\_%') or (s.nspname = 'public' and p.proname like 'liv\\_%');");
    test('PostgreSQL réel : retour arrière COMPLET sans erreur, plus aucune fonction de la 044', restes === '0', restes);
    psqlSync('set role l41i_postgres;\n' + lire('044_livreur_automatique.sql') + '\nreset role;');
    test('PostgreSQL réel : 044 réappliquée après le retour arrière', psqlSync("select count(*) from pg_trigger where tgname in ('commandes_auto_044', 'commandes_auto_044_apres', 'depenses_auto_044');") === '3');
  } catch (e) { ko++; console.log('ERREUR DU BANC : ' + (e && e.message)); }
  finally {
    if (demarre) spawnSync(BIN.pg_ctl, ['-D', donnees, '-m', 'fast', '-w', 'stop'], { encoding: 'utf8' });
    try { fs.rmSync(dossier, { recursive: true, force: true }); } catch (e) { console.log('dossier temporaire non supprimé : ' + dossier); }
  }
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
