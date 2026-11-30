// Banc d'INTÉGRATION de la migration 041 (v7.5.205, avis chatgpt-review sur b8b7fe0, point 2) sur une base PostgreSQL JETABLE,
// EN MÉMOIRE (@electric-sql/pglite 0.2.17 = PostgreSQL 16 en WebAssembly : rien n'est écrit sur le disque, aucune connexion à
// la vraie base).
// Usage : node outils/test-041-integration-pglite.js   (SAUTER_PGLITE=1 pour le sauter volontairement : « SAUTÉ », ne vaut jamais preuve)
// VALEURS FICTIVES uniquement (dépôt PUBLIC) : aucun client, aucun fournisseur, aucun prix réel.
//
// Différence avec outils/test-041-pglite.js (banc détaillé de la 041) : ICI, AUCUNE table d'une migration n'est recopiée.
//   1. Les tables HISTORIQUES (créées hors migrations) sont recréées avec les types, défauts, NOT NULL, clés et politiques de
//      session RELEVÉS dans la vraie base le 27/11/2026 (SELECT de lecture sur information_schema, pg_constraint, pg_policies,
//      pg_trigger — aucune écriture) : produits, commandes, tournees, depenses, caisse_remises, parametres, stock_camion
//      (id UUID), mouvements_stock (id UUID). Le relevé est embarqué plus bas (RELEVE) et COMPARÉ colonne par colonne à la
//      base du banc après les migrations.
//   2. Les migrations déjà en service dans la vraie base sont appliquées telles quelles : garde du livreur de la 019 (extrait
//      tel quel), 004, 020, 024, 025, 031.
//   3. Puis les VRAIES migrations de la mise en ligne, dans l'ordre obligatoire et telles quelles : 038b → 039 → 040 → 041.
//   4. Parcours principaux rejoués : livré avec pièces (Dépôt, fournisseur payé en espèces dans la caisse de la tournée,
//      stock tampon), livraison partielle → stock du camion (uuid), annulation / recrédit (dépôt, lot tampon, pièce remise à
//      zéro), relivraison « Déjà dans le camion », ligne du camion de plusieurs unités, point de caisse validé (038b), commande
//      concernée jamais découpée.
// LIMITES (documentées) : une seule connexion (pas de concurrence réelle) ; pas de PostgREST ni de Storage (appels reproduits
// en SQL) ; session par paramètre (en production : en-têtes x-app-secret / x-session-token, table sessions_app, digest) ;
// politiques « brain_read » (lecture du cerveau MAXI BRAIN) et déclencheurs de paiement / annulation / Klaviyo / litige de
// commandes NON reproduits (ils ne touchent ni le statut « livré » ni le stock) ; schéma storage minimal.
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
const SAUTER = process.env.SAUTER_PGLITE === '1';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (SAUTER) { console.log('BANC 041 INTÉGRATION SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la mise en ligne 038b → 041 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 041 INTÉGRATION : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  console.error('Installer @electric-sql/pglite ' + VERSION_ATTENDUE + ' (npm install), ou SAUTER_PGLITE=1 pour le sauter volontairement.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

// RELEVÉ de la vraie base (27/11/2026, information_schema.columns) : [colonne, type (udt_name), nullable, défaut résumé]
const RELEVE = {
  stock_camion: [['id', 'uuid', 'NO', 'gen_random_uuid()'], ['livreur', 'text', 'NO'], ['produit_libelle', 'text', 'NO'], ['quantite', 'int4', 'NO', '1'],
    ['source_cmd_id', 'text', 'YES'], ['source_tournee_id', 'text', 'YES'], ['charge_at', 'timestamptz', 'YES', 'now()'], ['charge_par', 'text', 'YES'],
    ['status', 'text', 'YES', "'en_camion'::text"], ['retour_at', 'timestamptz', 'YES'], ['retour_par', 'text', 'YES'], ['notes', 'text', 'YES'],
    ['created_at', 'timestamptz', 'YES', 'now()'], ['updated_at', 'timestamptz', 'YES', 'now()']],
  commandes: [['id', 'text', 'NO'], ['client', 'text', 'NO'], ['tel', 'text', 'YES'], ['email', 'text', 'YES'], ['adresse', 'text', 'YES'], ['etage', 'text', 'YES'],
    ['ascenseur', 'text', 'YES'], ['code', 'text', 'YES'], ['produit', 'text', 'YES'], ['lignes', 'jsonb', 'YES'], ['qte', 'int4', 'YES', '1'], ['prix', 'numeric', 'YES', '0'],
    ['prix_brut', 'numeric', 'YES', '0'], ['remise_globale', 'numeric', 'YES', '0'], ['remise_globale_val', 'numeric', 'YES', '0'], ['remise_globale_type', 'text', 'YES', "'pct'::text"],
    ['remise_motif', 'text', 'YES'], ['paie', 'text', 'YES', "'Espèces'::text"], ['stpaie', 'text', 'YES', "'Non payé'::text"], ['montant_enc', 'numeric', 'YES'],
    ['livreur', 'text', 'YES'], ['statut', 'text', 'YES', "'en-attente'::text"], ['date_livraison', 'text', 'YES'], ['instr', 'text', 'YES'], ['origine', 'text', 'YES'],
    ['ref_marketplace', 'text', 'YES'], ['created_at', 'timestamptz', 'YES', 'now()'], ['updated_at', 'timestamptz', 'YES', 'now()'], ['mode_paie', 'text', 'YES', "'Espèces'::text"],
    ['date_commande', 'date', 'YES', 'CURRENT_DATE'], ['tracking_token', 'uuid', 'YES', 'gen_random_uuid()'], ['transporteur', 'text', 'YES', "'RANOU'::text"],
    ['tracking_transporteur', 'text', 'YES'], ['sms_envoyes', 'jsonb', 'YES', "'[]'::jsonb"], ['frais_port', 'numeric', 'YES', '0'], ['stock_deduit', 'bool', 'YES', 'false'],
    ['payment_source', 'text', 'YES'], ['ticket_cb', 'text', 'YES'], ['encaisse_par', 'text', 'YES'], ['encaisse_at', 'timestamptz', 'YES'], ['encaisse_tournee', 'text', 'YES'],
    ['annulation_motif', 'text', 'YES'], ['annulation_commentaire', 'text', 'YES'], ['annulation_par', 'text', 'YES'], ['annulation_at', 'timestamptz', 'YES']],
  produits: [['id', 'text', 'NO'], ['nom', 'text', 'NO'], ['cat', 'text', 'YES'], ['dim', 'text', 'YES'], ['prix', 'numeric', 'YES', '0'], ['poids', 'numeric', 'YES', '0'],
    ['stock', 'int4', 'YES', '0'], ['seuil', 'int4', 'YES', '2'], ['empl', 'text', 'YES'], ['remarque', 'text', 'YES'], ['actif', 'bool', 'YES', 'true'],
    ['created_at', 'timestamptz', 'YES', 'now()'], ['updated_at', 'timestamptz', 'YES', 'now()'], ['composants', 'jsonb', 'YES'], ['ancienne_offre', 'bool', 'NO', 'false']],
  tournees: [['id', 'text', 'NO'], ['livreur', 'text', 'YES'], ['date_tournee', 'text', 'YES'], ['statut', 'text', 'YES', "'préparée'::text"], ['stops', 'jsonb', 'YES', "'[]'::jsonb"],
    ['created_at', 'timestamptz', 'YES', 'now()'], ['updated_at', 'timestamptz', 'YES', 'now()']],
  depenses: [['id', 'text', 'NO'], ['date_depense', 'text', 'YES'], ['cat', 'text', 'YES'], ['montant', 'numeric', 'YES'], ['livreur', 'text', 'YES'], ['comment', 'text', 'YES'],
    ['created_at', 'timestamptz', 'YES', 'now()'], ['mode_paie', 'text', 'YES', "'Espèces'::text"], ['tournee_id', 'text', 'YES']],
  caisse_remises: [['key_remise', 'text', 'NO'], ['livreur', 'text', 'NO'], ['periode', 'text', 'YES'], ['validee', 'bool', 'YES', 'true'], ['date_remise', 'timestamptz', 'YES', 'now()'],
    ['par', 'text', 'YES'], ['especes_attendues', 'numeric', 'YES'], ['especes_remises', 'numeric', 'YES'], ['ecart', 'numeric', 'YES'], ['cb_encaisse', 'numeric', 'YES'], ['commentaire', 'text', 'YES']],
  parametres: [['cle', 'text', 'NO'], ['valeur', 'text', 'YES'], ['updated_at', 'timestamptz', 'YES', 'now()']],
  mouvements_stock: [['id', 'uuid', 'NO', 'gen_random_uuid()'], ['date_mouvement', 'timestamptz', 'YES', 'now()'], ['type', 'text', 'NO'], ['produit_libelle', 'text', 'NO'],
    ['quantite', 'int4', 'NO', '1'], ['source', 'text', 'YES'], ['destination', 'text', 'YES'], ['commande_id', 'text', 'YES'], ['tournee_id', 'text', 'YES'],
    ['livreur', 'text', 'YES'], ['par_user', 'text', 'YES'], ['notes', 'text', 'YES'], ['created_at', 'timestamptz', 'YES', 'now()']],
};
const SQLTYPE = { text: 'text', int4: 'integer', numeric: 'numeric', jsonb: 'jsonb', bool: 'boolean', timestamptz: 'timestamptz', date: 'date', uuid: 'uuid' };
// clés primaires relevées (pg_constraint) : caisse_remises = key_remise (PAS de colonne id), parametres = cle, les autres = id
const CLE = { caisse_remises: 'key_remise', parametres: 'cle' };
function ddl(t) {
  return 'create table public.' + t + ' (\n  ' + RELEVE[t].map(([c, u, n, d]) => c + ' ' + SQLTYPE[u] + (c === (CLE[t] || 'id') ? ' primary key' : '')
    + (n === 'NO' && c !== (CLE[t] || 'id') ? ' not null' : '') + (d ? ' default ' + d : '')).join(',\n  ') + ');';
}

const SQL_ROLES = `
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create role l41i_postgres nologin bypassrls;
grant usage, create on schema public to l41i_postgres;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges for role l41i_postgres in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role l41i_postgres in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role l41i_postgres in schema public grant all on functions to anon, authenticated, service_role;
create schema interne authorization l41i_postgres;
create schema auth authorization l41i_postgres;
grant usage on schema auth to anon, authenticated, service_role;
create schema storage authorization l41i_postgres;
grant usage on schema storage to anon, authenticated, service_role;
`;
// politiques de session RELEVÉES (pg_policies, 27/11/2026) ; BOUCHONS : session_role() / session_livreur() lisent un paramètre
const POL_LIV = "(select public.session_role()) = 'livreur' and upper(coalesce(livreur, '')) = (select public.session_livreur())";
const DATES = (col) => ` and coalesce(${col}, '') >= to_char(current_date - 2, 'YYYY-MM-DD') and coalesce(${col}, '') <= to_char(current_date + 2, 'YYYY-MM-DD')`;
const SQL_BASE = `
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create or replace function public.session_role() returns text
language sql stable security definer set search_path = public, pg_catalog as $$ select nullif(current_setting('l41i.session_role', true), '') $$;
create or replace function public.session_livreur() returns text
language sql stable security definer set search_path = public, pg_catalog as $$
  select case when nullif(current_setting('l41i.session_role', true), '') = 'livreur' then upper(nullif(current_setting('l41i.session_livreur', true), '')) end $$;
revoke all on function public.session_role(), public.session_livreur() from public, anon, authenticated;
grant execute on function public.session_role(), public.session_livreur() to anon;
${Object.keys(RELEVE).map(ddl).join('\n')}
do $$
declare t text;
begin
  foreach t in array array['produits', 'commandes', 'tournees', 'depenses', 'caisse_remises', 'parametres', 'stock_camion', 'mouvements_stock'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy sess_admin on public.%I for all to anon using ((select public.session_role()) = ''admin'') with check ((select public.session_role()) = ''admin'')', t);
  end loop;
  foreach t in array array['produits', 'commandes', 'tournees', 'stock_camion', 'mouvements_stock'] loop
    execute format('create policy sess_collab on public.%I for all to anon using ((select public.session_role()) = ''collab'') with check ((select public.session_role()) = ''collab'')', t);
  end loop;
end $$;
create policy sess_livreur on public.commandes for all to anon using (${POL_LIV}${DATES('date_livraison')}) with check (${POL_LIV});
create policy sess_livreur on public.tournees for all to anon using (${POL_LIV}${DATES('date_tournee')}) with check (${POL_LIV});
create policy sess_livreur on public.stock_camion for all to anon using (${POL_LIV}) with check (${POL_LIV});
create policy sess_livreur on public.mouvements_stock for all to anon using (${POL_LIV}) with check (${POL_LIV});
create policy sess_livreur on public.depenses for all to anon using (${POL_LIV}) with check (${POL_LIV});   -- remplacée par la 020 (telle quelle)
create policy sess_livreur_lecture on public.produits for select to anon using ((select public.session_role()) = 'livreur');
create policy sess_livreur_stock on public.produits for update to anon using ((select public.session_role()) = 'livreur') with check ((select public.session_role()) = 'livreur');
create policy sess_parametres_lecture on public.parametres for select to anon using ((select public.session_role()) in ('collab', 'livreur')
  and (cle in ('soc_nom', 'soc_tel', 'soc_adresse', 'soc_email', 'legal_text', 'gardefou_skip_dates') or cle like 'livreur\\_%\\_domicile'));
create table storage.buckets (id text primary key, name text, public boolean default false);
create table storage.objects (id bigint generated always as identity primary key, bucket_id text references storage.buckets(id), name text, owner text, created_at timestamptz default now());
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to anon;
`;

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) {
    console.error('ÉCHEC DU BANC 041 INTÉGRATION : @electric-sql/pglite ' + pkg.version + ' installé, version exigée ' + VERSION_ATTENDUE + ' — rien n\'a été testé.');
    process.exit(2);
  }
  const db = new PGlite();
  console.log('Base jetable en mémoire : ' + (await db.query('select version() as v')).rows[0].v.split(' on ')[0] + ' (@electric-sql/pglite ' + pkg.version + ')');
  const SESS = { admin: ['admin', ''], collab: ['collab', ''], livreur: ['livreur', 'livreur-a'], livreurB: ['livreur', 'livreur-b'] };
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
  const stock = async (id) => (await un(P, 'select stock from public.produits where id = $1', [id])).stock;
  const nb = async (sql, params) => Number((await un(P, 'select count(*)::int as n from ' + sql, params)).n);

  // =========================================================================================================================
  console.log('\n1. SCHÉMA RELEVÉ DANS LA VRAIE BASE, MIGRATIONS EN SERVICE, PUIS 038b → 039 → 040 → 041 TELLES QUELLES');
  await db.exec(SQL_ROLES);
  await db.exec('set role l41i_postgres');
  let e0 = null; try { await db.exec(SQL_BASE); } catch (e) { e0 = e.message; }
  test('tables historiques recréées aux types RELEVÉS (stock_camion.id et mouvements_stock.id en uuid, caisse_remises sans colonne id)', e0 === null, e0);
  const m019 = lireMigration('019_incident_cles_2026-09-27.sql');
  const iG = m019.indexOf('create or replace function public._garde_livreur_commandes()');
  const fG = m019.indexOf('for each row execute function public._garde_livreur_commandes();', iG);
  let eG = null; try { await db.exec(m019.slice(iG, fG) + 'for each row execute function public._garde_livreur_commandes();'); } catch (e) { eG = e.message; }
  test('garde du livreur de la 019 (en service dans la vraie base) extraite TELLE QUELLE', iG > 0 && fG > iG && eG === null, eG);
  for (const m of ['004_add_composants_to_produits.sql', '020_depenses_livreur_restreint.sql', '024_stock_correspondance.sql', '025_stock_comptage_fiabilite.sql', '031_ancienne_offre.sql']) {
    let err = null; try { await db.exec(lireMigration(m)); } catch (e) { err = e.message; }
    test('migration en service ' + m + ' appliquée telle quelle', err === null, err);
  }
  // v7.5.206 (avis chatgpt-review sur efe0409, point 1) : commandes EXISTANT AVANT la mise en ligne (créées il y a 10 jours) :
  // #AV1 déjà livrée, #AV2 confiée à un livreur et pas encore livrée, #AV3 déjà livrée (sera annulée puis relivrée)
  await db.query(`insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, created_at) values
    ('#AV1', 'Client fictif', '[]'::jsonb, 100, 'Livreur-A', 'RANOU', 'livré', to_char(current_date, 'YYYY-MM-DD'), now() - interval '10 days'),
    ('#AV2', 'Client fictif', '[]'::jsonb, 100, 'Livreur-A', 'RANOU', 'en-route', to_char(current_date, 'YYYY-MM-DD'), now() - interval '10 days'),
    ('#AV3', 'Client fictif', '[]'::jsonb, 100, 'Livreur-A', 'RANOU', 'livré', to_char(current_date, 'YYYY-MM-DD'), now() - interval '10 days')`);
  let arret = false;
  for (const m of ['038b_depenses_verrou_caisse_validee.sql', '039_arrivages_prix_revient.sql', '040_deduction_stock_serveur.sql', '041_dropshipping_provenance.sql']) {
    let err = null; try { await db.exec(lireMigration(m)); } catch (e) { err = e.message; }
    test('mise en ligne : ' + m + ' appliquée TELLE QUELLE (ses contrôles et auto-contrôles passés)', err === null, err);
    if (err) { arret = true; break; }
  }
  if (arret) { await db.exec('reset role'); console.log('\nRÉSULTAT : arrêt, la chaîne 038b → 041 ne s\'applique pas. ' + ok + ' réussis, ' + (ko) + ' échec(s)'); process.exit(1); }
  let e41b = null; try { await db.exec(lireMigration('041_dropshipping_provenance.sql')); } catch (e) { e41b = e.message; }
  test('041 rejouable une 2e fois sur cette base', e41b === null, e41b);
  // v7.5.211 (défaut observé en production, GO de Borhen) : 042 appliquée après la 041 (déjà en service), telle quelle, puis rejouée
  let e42 = null; try { await db.exec(lireMigration('042_livre_garde_non_concernee.sql')); } catch (e) { e42 = e.message; }
  test('mise en ligne : 042_livre_garde_non_concernee.sql appliquée TELLE QUELLE après la 041 (contrôles et auto-contrôle passés)', e42 === null, e42);
  let e42b = null; try { await db.exec(lireMigration('042_livre_garde_non_concernee.sql')); } catch (e) { e42b = e.message; }
  test('042 rejouable une 2e fois sur cette base', e42b === null, e42b);
  await db.exec('reset role');
  // fidélité : chaque colonne relevée existe dans la base du banc, même type, même NOT NULL
  const ecarts = [];
  for (const t of Object.keys(RELEVE)) {
    const cols = await q(P, 'select column_name as c, udt_name as u, is_nullable as n from information_schema.columns where table_schema = $1 and table_name = $2', ['public', t]);
    for (const [c, u, n] of RELEVE[t]) { const x = cols.find((k) => k.c === c); if (!x || x.u !== u || x.n !== n) ecarts.push(t + '.' + c + ' ' + (x ? x.u + '/' + x.n : 'absente') + ' ≠ ' + u + '/' + n); }
  }
  test('FIDÉLITÉ : après les migrations, toutes les colonnes relevées dans la vraie base ont le même type et le même NOT NULL (' + Object.values(RELEVE).reduce((s, v) => s + v.length, 0) + ' colonnes)', ecarts.length === 0, ecarts);
  test('types ajoutés par la 041 cohérents avec la vraie base : commande_pieces.stock_camion_id = uuid comme stock_camion.id',
    (await un(P, "select udt_name from information_schema.columns where table_name = 'commande_pieces' and column_name = 'stock_camion_id'")).udt_name === 'uuid');

  // Données fictives
  await q(P, `insert into public.produits (id, nom, cat, dim, prix, stock, composants) values
    ('pm180', 'Matelas fictif 180', 'Matelas', '180×190', 400, 0, null),
    ('ps90', 'Sommier fictif 90', 'Sommier', '90×190', 120, 4, null),
    ('pe180', 'Ensemble fictif 180', 'Ensemble', '180×190', 600, 0, '[{"id":"pm180","qte":1},{"id":"ps90","qte":2}]')`);
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pm180', 150, 'CUMP'), ('ps90', 40, 'CUMP')")   // methode NOT NULL sans défaut dans la VRAIE 039 (le banc détaillé recopiait un défaut);
  const cmd = (id, lignes, prix, champs) => q(P, 'insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison) values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8)',
    [id, 'Client fictif', JSON.stringify(lignes), prix, (champs && champs.livreur !== undefined) ? champs.livreur : 'Livreur-A', (champs && champs.transporteur) || 'RANOU', 'en-route', AUJ]);
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T-I1', 'Livreur-A', $1, 'en cours', $2::jsonb)",
    [AUJ, JSON.stringify([{ cmdId: '#I1', client: 'Client fictif' }, { cmdId: '#I2', client: 'Client fictif' }])]);
  await q('admin', "insert into public.fournisseurs (nom, adresse) values ('Fournisseur fictif 1', '1 rue Fictive 75000 Paris')");
  const F1 = (await un(P, 'select id from public.fournisseurs')).id;
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $2, 160)', ['pm180', F1]);
  await q('admin', "insert into public.drop_produits (produit_id, actif, motif) values ('pm180', true, 'rupture')");

  // =========================================================================================================================
  console.log('\n2. STOCK TAMPON (entrée par la base : mouvement_stock_produit de la 040)');
  let r = await rpc('admin', 'public.drop_tampon_entree($1, $2, $3::date, $4, $5, $6::jsonb)', ['cle-integ-1', F1, AUJ, 'especes', null, JSON.stringify([{ produit_id: 'ps90', qte: 2, prix_ttc: 36 }])]);
  test('entrée de 2 sommiers en stock tampon (coût HT 30) : stock du dépôt 4 → 6 par la 040', r.ok && (await stock('ps90')) === 6 && (await nb("public.stock_operations where nature = 'mouvement'")) === 1, r);

  // =========================================================================================================================
  console.log('\n3. LIVRÉ AVEC PIÈCES (Dépôt + fournisseur payé en espèces + stock tampon), garde du livreur ACTIVE');
  await cmd('#I1', [{ produitId: 'pe180', nom: 'Ensemble fictif 180', qte: 1 }], 720);
  const [pM, pS1, pS2] = (await rpc('livreur', 'public.drop_pieces($1)', ['#I1'])).pieces;
  test('ensemble découpé en 3 pièces', pM && pS2 && pM.produit_id === 'pm180' && pS1.produit_id === 'ps90');
  await rpc('livreur', 'public.drop_declarer($1, $2, $3, null)', [pM.id, 'fournisseur', F1]);
  await rpc('livreur', 'public.drop_declarer($1, $2, null, null)', [pS1.id, 'depot']);
  r = await rpc('livreur', 'public.drop_declarer($1, $2, $3, null)', [pS2.id, 'tampon', F1]);
  test('3 provenances déclarées (fournisseur, Dépôt — stock BMS, Dépôt — stock tampon)', r.ok, r);
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4)', [pM.id, 192, 'especes', 'livreur-a/I1/ticket-1.jpg']);
  test('« Enlevé et payé » 192 € TTC en espèces : dépense de la tournée (table depenses aux types réels, 038b en place)', r.ok
    && (await nb("public.depenses where id like 'drop-%' and tournee_id = 'T-I1' and mode_paie = 'Espèces' and montant = 192")) === 1, r);
  test('caisse (038b) : ces espèces comptent dans les dépenses de la tournée', Number((await un(P, "select interne.l038b_depenses_especes('T-I1') as d")).d) >= 192);
  test('« livré » refusé tant que les pièces ne sont pas confirmées', /PIECES_NON_CONFIRMEES/.test(await echec('livreur', "update public.commandes set statut = 'livré' where id = '#I1'") || ''));
  r = await rpc('livreur', 'public.drop_confirmer_livraison($1, $2::jsonb)', ['#I1', JSON.stringify([pM, pS1, pS2].map((p) => ({ id: p.id, livree: true })))]);
  test('confirmation des 3 pièces', r.ok, r);
  test('« livré » accepté (garde du livreur de la 019 active)', (await echec('livreur', "update public.commandes set statut = 'livré' where id = '#I1'")) === null);
  r = await rpc('livreur', 'public.deduire_stock_livraison($1)', ['#I1']);
  test('déduction PAR LA BASE : 2 sommiers retirés (1 Dépôt + 1 tampon), matelas fournisseur non retiré, lot 2 → 1', r.ok && r.mode === 'pieces' && (await stock('ps90')) === 4
    && (await un(P, 'select quantite_restante from public.stock_tampon_lots')).quantite_restante === 1, r);
  r = await rpc('admin', 'public.drop_marge_commande($1)', ['#I1']);
  test('marge : vente 600 HT − (160 + 40 + 30) = 370', r.ok && r.cout_ht === 230 && r.marge_ht === 370 && r.cout_estime === false, r);

  // =========================================================================================================================
  console.log('\n4. LIVRAISON PARTIELLE → STOCK DU CAMION (uuid), ANNULATION / RECRÉDIT, RELIVRAISON « DÉJÀ DANS LE CAMION »');
  await cmd('#I2', [{ produitId: 'pm180', qte: 1 }, { produitId: 'ps90', qte: 1 }], 624);
  const [pA, pB] = (await rpc('livreur', 'public.drop_pieces($1)', ['#I2'])).pieces;
  await rpc('livreur', 'public.drop_declarer($1, $2, $3, null)', [pA.id, 'fournisseur', F1]);
  await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4)', [pA.id, 192, 'cb', null]);
  await rpc('livreur', 'public.drop_declarer($1, $2, null, null)', [pB.id, 'depot']);
  r = await rpc('livreur', 'public.drop_confirmer_livraison($1, $2::jsonb)', ['#I2', JSON.stringify([{ id: pA.id, livree: false }, { id: pB.id, livree: true }])]);
  const scA = await un(P, "select * from public.stock_camion where source_cmd_id = '#I2'");
  test('matelas acheté non livré → stock du camion : ligne avec un VRAI uuid (table aux types réels), livreur renseigné (NOT NULL)', r.ok && scA && /^[0-9a-f-]{36}$/.test(scA.id) && scA.livreur === 'Livreur-A' && scA.status === 'en_camion', { r, scA });
  await q('livreur', "update public.commandes set statut = 'livré' where id = '#I2'");
  r = await rpc('livreur', 'public.deduire_stock_livraison($1)', ['#I2']);
  test('déduction : 1 sommier (Dépôt) retiré', r.ok && (await stock('ps90')) === 3, r);
  await q('admin', "update public.commandes set statut = 'annulé' where id = '#I2'");
  r = await rpc('admin', 'public.recrediter_stock_livraison($1, false)', ['#I2']);
  test('annulation : recrédit de la 040 (sommier rendu : 3 → 4) ; la jointure stock_camion (uuid) ↔ pièces (uuid) passe ; pièce non livrée remise à zéro',
    r.ok && (await stock('ps90')) === 4 && (await un(P, 'select provenance from public.commande_pieces where id = $1', [pA.id])).provenance === null, r);
  await q('admin', "update public.commandes set statut = 'en-route' where id = '#I2'");
  r = await rpc('livreur', 'public.drop_declarer($1, $2, null, $3)', [pA.id, 'camion', scA.id]);
  test('relivraison : « Déjà dans le camion » avec l\'uuid de la ligne', r.ok && r.piece.stock_camion_id === scA.id, r);
  r = await rpc('livreur', 'public.drop_confirmer_livraison($1, $2::jsonb)', ['#I2', JSON.stringify([{ id: pA.id, livree: true }, { id: pB.id, livree: true }])]);
  await q('livreur', "update public.commandes set statut = 'livré' where id = '#I2'");
  const r2 = await rpc('livreur', 'public.deduire_stock_livraison($1)', ['#I2']);
  test('relivraison : article du camion sorti (livre), coût = achat d\'origine, sommier retiré de nouveau (4 → 3)', r.ok && r2.ok
    && (await un(P, 'select status from public.stock_camion where id = $1', [scA.id])).status === 'livre'
    && (await un(P, 'select source from public.pieces_couts where piece_id = $1 and cycle = 2', [pA.id])).source === 'achat_camion' && (await stock('ps90')) === 3, { r, r2 });

  console.log('\n5. ANNULATION D\'UNE COMMANDE AVEC STOCK TAMPON : la pièce revient dans SON lot');
  await q('admin', "update public.commandes set statut = 'annulé' where id = '#I1'");
  r = await rpc('admin', 'public.recrediter_stock_livraison($1, false)', ['#I1']);
  test('recrédit : 2 sommiers rendus au dépôt (3 → 5), lot tampon 1 → 2', r.ok && (await stock('ps90')) === 5 && (await un(P, 'select quantite_restante from public.stock_tampon_lots')).quantite_restante === 2
    && r.lots_tampon_restaures.length === 1, r);

  console.log('\n6. STOCK DU CAMION : ligne de l\'appli de plusieurs unités, identifiant uuid');
  const mTexte = await echec(P, "insert into public.stock_camion (id, livreur, produit_libelle, quantite, status) values ('sc_1700000000_abcdef', 'Livreur-A', 'Sommier fictif 90', 1, 'en_camion')");
  test('CONSTAT : un identifiant texte « sc_… » (comme l\'envoie ajouterStockCamion de l\'appli) est REFUSÉ par la table réelle (uuid)', !!mTexte && /uuid/i.test(mTexte), mTexte);
  const scW = (await un(P, "insert into public.stock_camion (livreur, produit_libelle, quantite, source_cmd_id, charge_at, status) values ('Livreur-A', 'Sommier fictif 90', 2, '#AVANT', now() - interval '1 day', 'en_camion') returning id")).id;
  await cmd('#I3', [{ produitId: 'ps90', qte: 2 }], 288);
  const [pW1, pW2] = (await rpc('livreur', 'public.drop_pieces($1)', ['#I3'])).pieces;
  const rW1 = await rpc('livreur', 'public.drop_declarer($1, $2, null, $3)', [pW1.id, 'camion', scW]);
  const rW2 = await rpc('livreur', 'public.drop_declarer($1, $2, null, $3)', [pW2.id, 'camion', scW]);
  test('ligne de 2 unités : une unité par pièce (découpage), les deux pièces servies', rW1.ok && rW2.ok && rW1.piece.stock_camion_id !== rW2.piece.stock_camion_id, { rW1, rW2 });
  r = await rpc('livreur', 'public.drop_confirmer_livraison($1, $2::jsonb)', ['#I3', JSON.stringify([{ id: pW1.id, livree: true }, { id: pW2.id, livree: true }])]);
  test('confirmation : les 2 unités sortent du camion', r.ok && (await nb("public.stock_camion where (id = $1 or scinde_de = $1) and status = 'livre'", [scW])) === 2, r);

  console.log('\n7. CAISSE (038b) : point de caisse validé → enlèvement refusé, rien enregistré');
  await cmd('#I4', [{ produitId: 'pm180', qte: 1 }], 480);
  await q(P, "update public.tournees set stops = stops || $1::jsonb where id = 'T-I1'", [JSON.stringify([{ cmdId: '#I4', client: 'Client fictif' }])]);
  const pI4 = (await rpc('livreur', 'public.drop_pieces($1)', ['#I4'])).pieces[0];
  await rpc('livreur', 'public.drop_declarer($1, $2, $3, null)', [pI4.id, 'fournisseur', F1]);
  const c38 = await un(P, "select interne.l038b_depenses_especes('T-I1') as d, interne.l038b_arrets_caisse((select t.stops::jsonb from public.tournees t where t.id = 'T-I1')) as a");
  test('validation du point de caisse dans caisse_remises (clé key_remise, aux colonnes réelles + contrôles de la 038b)', (await echec('admin',
    "insert into public.caisse_remises (key_remise, livreur, periode, validee, par, controle_depenses, controle_arrets) values ('t_T-I1', 'Livreur-A', $1, true, 'admin', $2, $3)", [AUJ, c38.d, JSON.stringify(c38.a)])) === null);
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4)', [pI4.id, 192, 'especes', null]);
  test('enlèvement refusé (point_caisse_valide) : ni achat payé ni dépense', r.ok === false && r.erreur === 'point_caisse_valide'
    && (await nb("public.depenses where comment like 'Dropshipping #I4%'")) === 0, r);

  console.log('\n8. COMMANDE CONCERNÉE JAMAIS DÉCOUPÉE (avis n° 1) avec la garde du livreur de la 019');
  await cmd('#I5', [{ produitId: 'ps90', qte: 1 }], 144);
  test('« livré » refusé (DECOUPAGE_REQUIS), y compris en vidant le livreur dans la même écriture', /DECOUPAGE_REQUIS/.test(await echec('livreur', "update public.commandes set statut = 'livré' where id = '#I5'") || '')
    && /DECOUPAGE_REQUIS/.test(await echec('livreur', "update public.commandes set statut = 'livré', livreur = '' where id = '#I5'") || ''));
  await cmd('#I6', [{ produitId: 'ps90', qte: 1 }], 144, { transporteur: 'GLS' });
  test('commande GLS jamais découpée : « livré » accepté, déduction de la 040', (await echec('livreur', "update public.commandes set statut = 'livré' where id = '#I6'")) === null
    && (await rpc('livreur', 'public.deduire_stock_livraison($1)', ['#I6'])).ok === true);

  console.log('\n9. v7.5.206 (avis sur efe0409, pt 1) : COMMANDES ANTÉRIEURES À LA MISE EN LIGNE');
  const avant = (await q(P, 'select cmd_id from public.drop_livrees_avant_activation order by cmd_id')).map((x) => x.cmd_id);
  test('relevé fait à la 1re application : les commandes DÉJÀ LIVRÉES (#AV1, #AV3), pas celle encore en route (#AV2)', JSON.stringify(avant) === '["#AV1","#AV3"]', avant);
  test('#AV2 (créée avant la mise en ligne, pas encore livrée, confiée à un livreur) : « livré » REFUSÉ sans découpage (DECOUPAGE_REQUIS)',
    /DECOUPAGE_REQUIS/.test(await echec('livreur', "update public.commandes set statut = 'livré' where id = '#AV2'") || ''));
  r = await rpc('admin', 'public.drop_livre_sans_confirmation($1, $2)', ['#AV2', 'Ancienne commande vérifiée au bureau']);
  test('… dérogation de l\'administrateur (journalisée) puis « livré » accepté', r.ok && r.cycle === 1 && (await echec('livreur', "update public.commandes set statut = 'livré' where id = '#AV2'")) === null, r);
  await q('admin', "update public.commandes set statut = 'annulé' where id = '#AV3'");
  test('#AV3 (déjà livrée à la mise en ligne) annulée puis relivrée : jamais bloquée', (await echec('livreur', "update public.commandes set statut = 'livré' where id = '#AV3'")) === null);

  console.log('\n10. v7.5.206 (avis sur cfbf0fa, pt 1) : STOCK DU CAMION ENREGISTRÉ PAR L\'APPLI (code réel de maxiconfort-v7.html) DANS LA TABLE AUX TYPES RÉELS');
  const html = fs.readFileSync(path.join(racine, 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
  const iSc = html.indexOf('function scUuid()'), jSc = html.indexOf('// corps de l\'envoi', iSc);
  const vm = require('vm'), bac = { crypto: require('crypto').webcrypto, Uint8Array, Math, Date, String, Array, parseInt };
  vm.createContext(bac); vm.runInContext(html.slice(iSc, jSc), bac);
  const ligneAppli = bac.scEntreeCamion('Livreur-A', 'Sommier fictif 90', 1, '#AVANT2', 'T-I1', 'Livreur-A');
  let eIns = null, scApp = null;
  try { scApp = await un('livreur', 'insert into public.stock_camion select * from json_populate_record(null::public.stock_camion, $1::json) returning id, status', [JSON.stringify(ligneAppli)]); } catch (e) { eIns = e.message; }
  test('enregistrement : la ligne construite par l\'appli (uuid v4) est ACCEPTÉE par la table réelle (session du livreur, politique relevée)', eIns === null && scApp && scApp.id === ligneAppli.id && scApp.status === 'en_camion', eIns || scApp);
  test('reprise : relue par l\'appli (status=eq.en_camion) avec le même uuid', (await q('livreur', "select id from public.stock_camion where status = 'en_camion' and id = $1", [ligneAppli.id])).length === 1);
  let eDbl = null; try { await q('livreur', 'insert into public.stock_camion select * from json_populate_record(null::public.stock_camion, $1::json) on conflict (id) do nothing', [JSON.stringify(ligneAppli)]); } catch (e) { eDbl = e.message; }
  test('renvoi de la même ligne (on_conflict=id, ignore-duplicates) : aucun doublon', eDbl === null && (await nb('public.stock_camion where id = $1', [ligneAppli.id])) === 1, eDbl);
  await cmd('#I7', [{ produitId: 'ps90', qte: 1 }], 144);
  const pI7 = (await rpc('livreur', 'public.drop_pieces($1)', ['#I7'])).pieces[0];
  r = await rpc('livreur', 'public.drop_declarer($1, $2, null, $3)', [pI7.id, 'camion', ligneAppli.id]);
  test('« Déjà dans le camion » avec la ligne créée par l\'appli : acceptée par la base', r.ok && r.piece.stock_camion_id === ligneAppli.id, r);
  await rpc('livreur', 'public.drop_declarer($1, $2, null, null)', [pI7.id, 'depot']);
  test('retrait par l\'appli (PATCH id=eq.<uuid>) : statut « retourne_depot » écrit', (await echec('livreur', "update public.stock_camion set status = 'retourne_depot', retour_at = now(), retour_par = 'Livreur-A' where id = $1", [ligneAppli.id])) === null
    && (await un(P, 'select status from public.stock_camion where id = $1', [ligneAppli.id])).status === 'retourne_depot');

  console.log('\n11. v7.5.206 (revue native P2) : ANNULATION AVANT LIVRAISON (achat payé → camion) ; LIVRAISON CONFIRMÉE JAMAIS DÉDUITE PUIS ANNULÉE');
  await cmd('#I8', [{ produitId: 'pm180', qte: 1 }], 480);
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T-I2', 'Livreur-A', $1, 'en cours', $2::jsonb)", [AUJ, JSON.stringify([{ cmdId: '#I8', client: 'Client fictif' }, { cmdId: '#I9', client: 'Client fictif' }])]);   // tournée dont la caisse n'est pas validée
  const pI8 = (await rpc('livreur', 'public.drop_pieces($1)', ['#I8'])).pieces[0];
  await rpc('livreur', 'public.drop_declarer($1, $2, $3, null)', [pI8.id, 'fournisseur', F1]);
  r = await rpc('livreur', 'public.drop_enlever_payer($1, $2, $3, $4)', [pI8.id, 192, 'cb', null]);
  const aI8 = (await un(P, 'select achat_id from public.commande_pieces where id = $1', [pI8.id])).achat_id;
  await q('livreur', "update public.commandes set statut = 'annulé' where id = '#I8'");
  const scI8 = await un(P, 'select id, livreur, status from public.stock_camion where achat_id = $1', [aI8]);
  test('arrêt annulé après « Enlevé et payé » : l\'achat payé passe au STOCK DU CAMION (uuid, livreur renseigné), pièce libérée', r.ok && scI8 && /^[0-9a-f-]{36}$/.test(scI8.id)
    && scI8.livreur === 'Livreur-A' && scI8.status === 'en_camion' && (await un(P, 'select achat_id from public.commande_pieces where id = $1', [pI8.id])).achat_id === null, { r, scI8 });
  await cmd('#I9', [{ produitId: 'pm180', qte: 1 }], 480);
  const pI9 = (await rpc('livreur', 'public.drop_pieces($1)', ['#I9'])).pieces[0];
  const dI9 = await rpc('livreur', 'public.drop_declarer($1, $2, null, $3)', [pI9.id, 'camion', scI8.id]);
  const cI9 = await rpc('livreur', 'public.drop_confirmer_livraison($1, $2::jsonb)', ['#I9', JSON.stringify([{ id: pI9.id, livree: true }])]);
  if (!cI9 || !cI9.ok) console.log('  (diagnostic #I9)', JSON.stringify({ dI9, cI9 }));
  await q('livreur', "update public.commandes set statut = 'livré' where id = '#I9'");
  const uI9 = (await un(P, 'select stock_camion_id as u from public.commande_pieces where id = $1', [pI9.id])).u;
  const avI9 = await un(P, 'select status from public.stock_camion where id = $1', [uI9]);
  await q('admin', "update public.commandes set statut = 'annulé' where id = '#I9'");
  r = await rpc('admin', 'public.recrediter_stock_livraison($1, false)', ['#I9']);
  test('confirmée (unité du camion « livre ») mais JAMAIS déduite, puis annulée : pièces rouvertes, unité revenue « en_camion »', avI9.status === 'livre' && r.ok && r.pieces_rouvertes_sans_deduction === true
    && (await un(P, 'select status from public.stock_camion where id = $1', [uI9])).status === 'en_camion'
    && (await un(P, 'select cycle, livraison from public.commande_pieces where id = $1', [pI9.id])).livraison === null, { avI9, r });

  console.log('\n11 bis. v7.5.206 (avis sur c22dacd, pt 1) : COMMANDE GLS SANS PIÈCES (fonction de la 040 gardée par la 041) — DÉPASSEMENT LIGNE × COMPOSANT');
  await q(P, "insert into public.produits (id, nom, cat, dim, prix, stock, composants) values ('pex', 'Ensemble fictif X', 'Ensemble', '90×190', 1, 0, '[{\"id\":\"ps90\",\"qte\":1000000}]')");
  await cmd('#I10', [{ produitId: 'pex', qte: 1000000 }], 1, { transporteur: 'GLS' });
  const sX = await stock('ps90');
  await q('livreur', "update public.commandes set statut = 'livré' where id = '#I10'");
  r = await rpc('livreur', 'public.deduire_stock_livraison($1)', ['#I10']);
  test('GLS, 1 000 000 × 1 000 000 : refus propre « quantite_hors_borne » par la 040 (plus de débordement integer), stock intact, pas marquée déduite',
    r.ok === false && r.erreur === 'quantite_hors_borne' && (await stock('ps90')) === sX && !(await un(P, "select stock_deduit from public.commandes where id = '#I10'")).stock_deduit, r);

  console.log('\n11 ter. v7.5.207 (revue native P2 sur c22dacd ; avis sur 6775bbc, pt 1) : CHARGEMENT → LIVRAISON → LENDEMAIN, et REPRISE DES ANCIENNES LIGNES « sc_… » (code réel de l\'appli)');
  const morceau = (de, a) => { const i = html.indexOf(de), j = html.indexOf(a, i + 1); if (i < 0 || j < 0) throw new Error('code introuvable : ' + de); return html.slice(i, j); };
  vm.runInContext(morceau('function scConvertirAnciennes(', 'function scReprendreAnciennes(') + '\n' + morceau('function scLignesChargement(', '// après la CONFIRMATION'), bac);
  await q(P, "insert into public.produits (id, nom, cat, dim, prix, stock) values ('pq140', 'Matelas fictif Q', 'Matelas', '140×190', 300, 5), ('pq90', 'Sommier fictif Q', 'Sommier', '90×190', 120, 5)");
  await cmd('#I11', [{ produitId: 'pq140', nom: 'Matelas fictif Q', qte: 1 }, { produitId: 'pq90', nom: 'Sommier fictif Q', qte: 2 }], 648);
  const pI11 = (await rpc('livreur', 'public.drop_pieces($1)', ['#I11'])).pieces;
  // les deux lignes cochées à l'écran de chargement : lignes du camion construites par le VRAI code de l'appli, insérées comme l'appli
  const chI11 = [bac.scEntreeCamion('Livreur-A', 'Matelas fictif Q', 1, '#I11', 'T-I1', 'Livreur-A'), bac.scEntreeCamion('Livreur-A', 'Sommier fictif Q', 2, '#I11', 'T-I1', 'Livreur-A')];
  for (const l of chI11) await q('livreur', 'insert into public.stock_camion select * from json_populate_record(null::public.stock_camion, $1::json) on conflict (id) do nothing', [JSON.stringify(l)]);
  for (const p of pI11) await rpc('livreur', 'public.drop_declarer($1, $2, null, null)', [p.id, 'depot']);
  const sI11 = pI11.filter((p) => p.produit_id === 'pq90');
  r = await rpc('livreur', 'public.drop_confirmer_livraison($1, $2::jsonb)', ['#I11', JSON.stringify(pI11.map((p) => ({ id: p.id, livree: p.id !== sI11[1].id })))]);
  const garde = await q(P, "select * from public.stock_camion where source_cmd_id = '#I11' and status = 'en_camion'");
  test('confirmation (pièces « Dépôt ») : les 2 lignes du chargement de l\'appli fermées « livre » ; 1 seule unité gardée, celle du sommier NON livré',
    r.ok && (await nb("public.stock_camion where id = any($1::uuid[]) and status = 'livre'", [chI11.map((l) => l.id)])) === 2
    && garde.length === 1 && String(garde[0].piece_id) === String(sI11[1].id) && garde[0].quantite === 1 && garde[0].produit_id === 'pq90', { r, garde });
  test('l\'appli suit la base : plus aucune ligne du chargement de #I11 « en_camion » (scLignesChargement, code réel)',
    bac.scLignesChargement(await q('livreur', "select * from public.stock_camion where status = 'en_camion'"), '#I11').length === 0);
  await q('livreur', "update public.commandes set statut = 'livré' where id = '#I11'");
  const avI11 = { m: await stock('pq140'), s: await stock('pq90') };
  r = await rpc('livreur', 'public.deduire_stock_livraison($1)', ['#I11']);
  test('déduction : matelas et 1 sommier retirés du dépôt (le sommier non livré reste au stock du dépôt)', r.ok && (await stock('pq140')) === avI11.m - 1 && (await stock('pq90')) === avI11.s - 1, { r, avI11 });
  await q(P, "update public.stock_camion set charge_at = now() - interval '1 day' where source_cmd_id = '#I11'");
  await cmd('#I12', [{ produitId: 'pq140', nom: 'Matelas fictif Q', qte: 1 }, { produitId: 'pq90', nom: 'Sommier fictif Q', qte: 1 }], 504);
  const pI12 = (await rpc('livreur', 'public.drop_pieces($1)', ['#I12'])).pieces;
  const mI12 = pI12.find((p) => p.produit_id === 'pq140'), sI12 = pI12.find((p) => p.produit_id === 'pq90');
  test('LENDEMAIN : aucune unité livrée n\'est proposée « Déjà dans le camion » (matelas : 0 choix ; sommier : la seule unité non livrée)',
    (mI12.camion || []).length === 0 && (sI12.camion || []).length === 1 && sI12.camion[0].id === garde[0].id, { m: mI12.camion, s: sI12.camion });
  r = await rpc('livreur', 'public.drop_declarer($1, $2, null, $3)', [mI12.id, 'camion', chI11[0].id]);
  test('… et la ligne du chargement livrée hier est refusée si on la force (piece_camion_indisponible)', !r.ok && r.erreur === 'piece_camion_indisponible', r);
  // reprise d'une ancienne ligne locale « sc_… » : convertie par le VRAI code de l'appli, acceptée par la table réelle, une seule fois
  const cvI = bac.scConvertirAnciennes([{ id: 'sc_1700000000_abcdef', livreur: 'Livreur-A', produit_libelle: 'Sommier fictif Q', quantite: 1, source_cmd_id: '#I12',
    source_tournee_id: 'T-I1', charge_at: new Date(Date.now() - 86400000).toISOString(), charge_par: 'Livreur-A', status: 'en_camion' }], () => 'en-route', bac.scUuid);
  const rep = cvI.stock[0], corps = Object.assign(bac.scEntreeCamion(rep.livreur, rep.produit_libelle, rep.quantite, rep.source_cmd_id, rep.source_tournee_id, rep.charge_par, rep.id, rep.charge_at), { notes: rep.notes });
  let eRep = null;
  for (let k = 0; k < 2; k++) { try { await q('livreur', 'insert into public.stock_camion select * from json_populate_record(null::public.stock_camion, $1::json) on conflict (id) do nothing', [JSON.stringify(corps)]); } catch (e) { eRep = e.message; } }
  test('ancienne ligne « sc_… » reprise : nouvel uuid ACCEPTÉ par la table réelle (note de reprise), envoyée deux fois = une seule ligne', eRep === null && cvI.converties.length === 1
    && (await nb('public.stock_camion where id = $1 and notes like $2', [rep.id, 'Reprise v7.5.207%'])) === 1, eRep);
  test('… puis proposée « Déjà dans le camion » à une commande du livreur (produit retrouvé par le libellé)',
    ((await rpc('livreur', 'public.drop_pieces($1)', ['#I12'])).pieces.find((p) => p.produit_id === 'pq90').camion || []).some((c) => c.id === rep.id));

  console.log('\n11 quater. v7.5.208 (règle des 10 retours ; revue native P2 sur bac211e) : UNE SEULE LIGNE COCHÉE — l\'unité gardée suit SA ligne (code réel de l\'appli, table réelle)');
  vm.runInContext(morceau('function scCorpsEnvoi(', '// après la lecture de la base'), bac);
  bac.dropModuleActif = () => true;   // migration 041 présente : l'appli envoie l'indice de la ligne chargée
  await cmd('#I13', [{ produitId: 'pq140', nom: 'Matelas fictif Q', qte: 1 }, { produitId: 'pq90', nom: 'Sommier fictif Q', qte: 1 }], 504);
  const pI13 = (await rpc('livreur', 'public.drop_pieces($1)', ['#I13'])).pieces;
  const lI13 = bac.scEntreeCamion('Livreur-A', 'Sommier fictif Q', 1, '#I13', 'T-I1', 'Livreur-A', null, null, 1);   // seule la ligne 1 cochée
  const cI13 = bac.scCorpsEnvoi(lI13);
  test('l\'appli envoie l\'indice de la ligne chargée (ligne_idx = 1) quand le module est actif, jamais sinon',
    cI13.ligne_idx === 1 && (() => { bac.dropModuleActif = () => false; const x = bac.scCorpsEnvoi(lI13); bac.dropModuleActif = () => true; return !('ligne_idx' in x); })(), cI13);
  let eI13 = null; try { await q('livreur', 'insert into public.stock_camion select * from json_populate_record(null::public.stock_camion, $1::json) on conflict (id) do nothing', [JSON.stringify(cI13)]); } catch (e) { eI13 = e.message; }
  test('… ligne acceptée par la table réelle (session du livreur, garde de la 041)', eI13 === null && (await nb('public.stock_camion where id = $1 and ligne_idx = 1', [lI13.id])) === 1, eI13);
  for (const p of pI13) await rpc('livreur', 'public.drop_declarer($1, $2, null, null)', [p.id, 'depot']);
  r = await rpc('livreur', 'public.drop_confirmer_livraison($1, $2::jsonb)', ['#I13', JSON.stringify(pI13.map((p) => ({ id: p.id, livree: false })))]);
  const gI13 = await q(P, "select * from public.stock_camion where source_cmd_id = '#I13' and status = 'en_camion'");
  test('deux pièces « pas livrées », une seule ligne cochée : SEULE l\'unité de la ligne chargée (sommier) reste dans le camion — aucune unité fictive pour le matelas resté au dépôt',
    r.ok && gI13.length === 1 && gI13[0].produit_id === 'pq90' && gI13[0].ligne_idx === 1, { r, gI13 });
  let eFab = null; try { await q('livreur', 'insert into public.stock_camion select * from json_populate_record(null::public.stock_camion, $1::json)', [JSON.stringify(Object.assign(bac.scEntreeCamion('Livreur-A', 'Sommier fictif Q', 1, '#I13', 'T-I1', 'Livreur-A'), { utilise_par_piece: pI13[0].id }))]); } catch (e) { eFab = e.message; }
  test('garde de la 041 sur la table réelle : une unité « réservée » fabriquée par l\'appli est refusée', /STOCK_CAMION_RESERVE/.test(eFab || ''), eFab);

  console.log('\n11 quinquies. v7.5.211 — 042 (défaut observé en production, GO de Borhen) : commande NON concernée découpée à l\'ouverture de sa fiche');
  await cmd('#N1', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120, { livreur: '' });
  const pN1 = (await rpc('admin', 'public.drop_pieces($1)', ['#N1'])).pieces || [];
  test('commande SANS livreur (RANOU) : ouverture de la fiche par l\'ancienne appli → la base la découpe (1 pièce, provenance vide) — cas observé',
    pN1.length === 1 && pN1[0].provenance == null && pN1[0].livraison == null, pN1);
  const sN1 = await stock('ps90');
  const eN1 = await echec('admin', "update public.commandes set statut = 'livré' where id = '#N1'");
  test('… « livré » ACCEPTÉ (pièce jamais déclarée, commande non concernée ; avant la 042 : PIECES_NON_CONFIRMEES)', eN1 === null, eN1);
  r = await rpc('admin', 'public.deduire_stock_livraison($1)', ['#N1']);
  test('… déduction : celle de la 040 (lignes de la commande), 1 sommier retiré, jamais « pieces_non_confirmees »', r.ok && r.mode !== 'pieces' && (await stock('ps90')) === sN1 - 1, r);
  r = await rpc('admin', 'public.deduire_stock_livraison($1)', ['#N1']);
  test('… déduction rejouée : idempotente (rien de plus retiré)', r.ok && (await stock('ps90')) === sN1 - 1, r);
  await cmd('#N2', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120, { transporteur: 'GLS' });
  const pN2 = (await rpc('admin', 'public.drop_pieces($1)', ['#N2'])).pieces || [];
  const eN2 = await echec('admin', "update public.commandes set statut = 'livré' where id = '#N2'");
  test('commande GLS découpée (pièce jamais déclarée) : « livré » accepté', pN2.length === 1 && eN2 === null, eN2 || pN2);
  await cmd('#N3', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120);
  const pN3 = (await rpc('livreur', 'public.drop_pieces($1)', ['#N3'])).pieces || [];
  test('commande CONCERNÉE (livreur attribué) découpée, pièce jamais déclarée : « livré » toujours REFUSÉ (PIECES_NON_CONFIRMEES), livreur et administrateur',
    pN3.length === 1 && /PIECES_NON_CONFIRMEES/.test(await echec('livreur', "update public.commandes set statut = 'livré' where id = '#N3'") || '')
    && /PIECES_NON_CONFIRMEES/.test(await echec('admin', "update public.commandes set statut = 'livré' where id = '#N3'") || ''));
  test('… le livreur ne contourne pas le contrôle en vidant le livreur dans la même écriture',
    /PIECES_NON_CONFIRMEES/.test(await echec('livreur', "update public.commandes set statut = 'livré', livreur = '' where id = '#N3'") || ''));
  // avis chatgpt-review sur adf71bb : l'administrateur non plus (valeurs d'AVANT et d'APRÈS lues, quel que soit le rôle)
  const eN3a = await echec('admin', "update public.commandes set statut = 'livré', livreur = '' where id = '#N3'");
  test('… l\'ADMINISTRATEUR ne le contourne pas non plus : retirer le livreur + « livré » dans la même écriture → REFUSÉ (PIECES_NON_CONFIRMEES)',
    /PIECES_NON_CONFIRMEES/.test(eN3a || ''), eN3a);
  const eN3g = await echec('admin', "update public.commandes set statut = 'livré', transporteur = 'GLS' where id = '#N3'");
  test('… ni en passant la commande en GLS dans la même écriture → REFUSÉ (PIECES_NON_CONFIRMEES)', /PIECES_NON_CONFIRMEES/.test(eN3g || ''), eN3g);
  const cN3 = await un(P, "select statut, livreur, transporteur from public.commandes where id = '#N3'");
  test('… après ces refus : commande intacte (pas livrée, livreur toujours là, transporteur inchangé) et aucune dérogation inscrite',
    cN3.statut !== 'livré' && (cN3.livreur || '') !== '' && cN3.transporteur !== 'GLS'
    && (await nb("public.drop_derogations where cmd_id = '#N3'")) === 0, cN3);
  r = await rpc('livreur', 'public.deduire_stock_livraison($1)', ['#N3']);
  test('… et sa déduction reste celle de la 041 (refusée : commande pas livrée)', !r.ok, r);
  // le cas légitime reste possible : livreur retiré dans une écriture SÉPARÉE (vente du bureau), puis « livré »
  await cmd('#N6', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120);
  const pN6 = (await rpc('livreur', 'public.drop_pieces($1)', ['#N6'])).pieces || [];
  await q('admin', "update public.commandes set livreur = '' where id = '#N6'");
  const eN6 = await echec('admin', "update public.commandes set statut = 'livré' where id = '#N6'");
  test('commande concernée découpée (pièce jamais déclarée), livreur retiré dans une écriture SÉPARÉE, puis « livré » : accepté (devenue non concernée)',
    pN6.length === 1 && eN6 === null, eN6 || pN6);
  // avis chatgpt-review sur adf71bb, point 5 : lecture SANS création (drop_pieces_lire) pour une commande déjà livrée
  await cmd('#N9', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120);
  const pN9 = (await rpc('livreur', 'public.drop_pieces($1)', ['#N9'])).pieces || [];
  const dN9 = await rpc('livreur', 'public.drop_declarer($1, $2, null, null)', [pN9[0].id, 'depot']);
  const cfN9 = await rpc('livreur', 'public.drop_confirmer_livraison($1, $2::jsonb)', ['#N9', JSON.stringify([{ id: pN9[0].id, livree: true }])]);
  const eN9 = await echec('livreur', "update public.commandes set statut = 'livré' where id = '#N9'");
  test('commande concernée livrée normalement (pièce déclarée « dépôt » puis confirmée livrée)', dN9 && dN9.ok && cfN9 && cfN9.ok && eN9 === null, [dN9, cfN9, eN9]);
  const totPieces = await nb('public.commande_pieces'), totJournal = await nb('public.drop_journal');
  const lN9a = await rpc('admin', 'public.drop_pieces_lire($1)', ['#N9']), lN9l = await rpc('livreur', 'public.drop_pieces_lire($1)', ['#N9']);
  test('drop_pieces_lire (appareil neuf) : la pièce déclarée ailleurs est lue, au même format que drop_pieces (provenance, livraison), administrateur et livreur',
    lN9a.ok && lN9a.lecture_seule && lN9a.pieces.length === 1 && lN9a.pieces[0].id === pN9[0].id && lN9a.pieces[0].provenance === 'depot' && lN9a.pieces[0].livraison === 'livree'
    && lN9l.ok && lN9l.pieces.length === 1, [lN9a, lN9l]);
  await cmd('#N8', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 2 }], 240);
  const lN8 = [await rpc('admin', 'public.drop_pieces_lire($1)', ['#N8']), await rpc('livreur', 'public.drop_pieces_lire($1)', ['#N8']), await rpc('collab', 'public.drop_pieces_lire($1)', ['#N8'])];
  test('drop_pieces_lire d\'une commande jamais découpée : aucune pièce rendue ET aucune créée (administrateur, livreur, collaboratrice)',
    lN8.every((x) => x && x.ok && x.pieces.length === 0) && (await nb("public.commande_pieces where cmd_id = '#N8'")) === 0, lN8);
  await q(P, "update public.commandes set lignes = $1::jsonb where id = '#N9'", [JSON.stringify([{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 3 }])]);
  const lN9p = await rpc('admin', 'public.drop_pieces_lire($1)', ['#N9']);
  test('… lignes changées après la livraison : signalé « périmé », jamais redécoupé (même pièce rendue)', lN9p.ok && lN9p.perime === true && lN9p.pieces.length === 1 && lN9p.pieces[0].id === pN9[0].id, lN9p);
  test('… aucune ligne créée ni supprimée, rien au journal, par toutes ces lectures', (await nb('public.commande_pieces')) === totPieces && (await nb('public.drop_journal')) === totJournal);
  const lB = await rpc('livreurB', 'public.drop_pieces_lire($1)', ['#N9']), lS = await rpc('anonyme', 'public.drop_pieces_lire($1)', ['#N9']);
  test('drop_pieces_lire : commande d\'un autre livreur → « commande_introuvable » ; sans session → « session_requise »',
    lB && lB.ok === false && lB.erreur === 'commande_introuvable' && lS && lS.ok === false && lS.erreur === 'session_requise', [lB, lS]);
  await cmd('#N4', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120);
  const pN4 = (await rpc('livreur', 'public.drop_pieces($1)', ['#N4'])).pieces || [];
  const dN4 = await rpc('livreur', 'public.drop_declarer($1, $2, null, null)', [pN4[0].id, 'depot']);
  await q('admin', "update public.commandes set livreur = '' where id = '#N4'");
  test('commande dont une pièce A été déclarée, livreur retiré ensuite : « livré » toujours contrôlé (PIECES_NON_CONFIRMEES)',
    dN4 && dN4.ok && /PIECES_NON_CONFIRMEES/.test(await echec('admin', "update public.commandes set statut = 'livré' where id = '#N4'") || ''), dN4);

  console.log('\n11 sexies. v7.5.211 — 042, DÉCISION DE BORHEN (27/11, choix B) : le chemin « livreur retiré puis livré » reste ouvert, mais TRACÉ et signalé');
  const TRACES = "('livre_sans_controle_non_concernee', 'livreur_retire_pieces_non_declarees', 'transporteur_change_pieces_non_declarees')";
  const jr = (id) => q(P, 'select id, action, acteur, details, cree_at from public.drop_journal where cmd_id = $1 and action in ' + TRACES + ' order by id', [id]);
  const al = (id) => q(P, "select id, type, cle, message, vue_at from public.drop_alertes where cmd_id = $1 and cle like 'non_concernee:%' order by id", [id]);
  const jN6 = await jr('#N6'), aN6 = await al('#N6');
  test('#N6 (livreur retiré dans une écriture séparée, puis « livré » accepté) : 2 lignes de journal, dans l\'ordre — retrait du livreur, puis livré sans contrôle',
    jN6.length === 2 && jN6[0].action === 'livreur_retire_pieces_non_declarees' && jN6[1].action === 'livre_sans_controle_non_concernee', jN6);
  test('… ligne du retrait : qui (administrateur), quand, livreur avant → après, transporteur, pièces non déclarées',
    jN6.length === 2 && jN6[0].acteur === 'admin' && jN6[0].cree_at && jN6[0].details.role === 'admin' && jN6[0].details.livreur_avant === 'Livreur-A'
    && jN6[0].details.livreur_apres === '' && jN6[0].details.transporteur_avant === 'RANOU' && jN6[0].details.pieces_non_declarees === 1 && !!jN6[0].details.heure, jN6[0]);
  test('… ligne du « livré » : commande, rôle, statut / transporteur / livreur avant et après, heure, et le n° de la ligne du retrait (les deux écritures sont reliées)',
    jN6.length === 2 && jN6[1].acteur === 'admin' && jN6[1].details.role === 'admin' && jN6[1].details.statut_avant === 'en-route' && jN6[1].details.statut_apres === 'livré'
    && jN6[1].details.livreur_avant === '' && jN6[1].details.livreur_apres === '' && jN6[1].details.transporteur_apres === 'RANOU' && !!jN6[1].details.heure
    && Number(jN6[1].details.retrait_journal_id) === Number(jN6[0].id), jN6[1]);
  test('… une alerte pour l\'administrateur (type existant « livre_sans_confirmation », clé non_concernee:#N6:1), non vue, qui dit le retrait du livreur',
    aN6.length === 1 && aN6[0].type === 'livre_sans_confirmation' && aN6[0].cle === 'non_concernee:#N6:1' && aN6[0].vue_at == null
    && /Livré SANS contrôle des pièces : #N6/.test(aN6[0].message) && /livreur avait été retiré/.test(aN6[0].message), aN6);
  const ctl = await rpc('admin', 'public.drop_controler()', []);
  test('… l\'alerte est rendue par drop_controler (liste des alertes de la page Dropshipping, sans nouveau code), avec sa commande',
    ctl.ok && (ctl.alertes || []).some((a) => a.cmd_id === '#N6' && a.type === 'livre_sans_confirmation' && /SANS contrôle/.test(a.message)), (ctl.alertes || []).length);
  const vuN6 = await rpc('admin', 'public.drop_alerte_vue($1)', [aN6.length ? aN6[0].id : 0]);
  test('… et se marque « Vu » comme les autres (drop_alerte_vue)', vuN6 && vuN6.ok && (await al('#N6'))[0].vue_at != null, vuN6);
  const jN1 = await jr('#N1'), aN1 = await al('#N1');
  test('#N1 (sans livreur depuis toujours, mais DÉCOUPÉE à l\'ouverture de sa fiche) : « livré » tracé (1 ligne + 1 alerte), sans ligne de retrait',
    jN1.length === 1 && jN1[0].action === 'livre_sans_controle_non_concernee' && jN1[0].details.retrait_journal_id == null && aN1.length === 1
    && !/livreur avait été retiré/.test(aN1[0].message), [jN1, aN1]);
  const jN2 = await jr('#N2');
  test('#N2 (GLS découpée) : « livré » tracé de la même façon (transporteur GLS noté)', jN2.length === 1 && jN2[0].details.transporteur_apres === 'GLS', jN2);
  // commande sans livreur depuis toujours, JAMAIS découpée : aucune ligne parasite
  const totJ = await nb('public.drop_journal'), totA = await nb('public.drop_alertes');
  await cmd('#N10', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120, { livreur: '' });
  const eN10 = await echec('admin', "update public.commandes set statut = 'livré' where id = '#N10'");
  await cmd('#N13', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120, { transporteur: 'GLS' });
  const eN13 = await echec('admin', "update public.commandes set statut = 'livré', livreur = '' where id = '#N13'");
  test('commande sans livreur depuis toujours, JAMAIS découpée (et commande GLS jamais découpée) : « livré » accepté, AUCUNE ligne de journal, AUCUNE alerte',
    eN10 === null && eN13 === null && (await nb('public.drop_journal')) === totJ && (await nb('public.drop_alertes')) === totA
    && (await jr('#N10')).length === 0 && (await al('#N10')).length === 0, [eN10, eN13]);
  // commande concernée : toujours refusée, et rien n'est tracé (le refus annule l'écriture)
  test('#N3 (concernée, refusée 5 fois plus haut) : toujours REFUSÉE, aucune trace, aucune alerte',
    /PIECES_NON_CONFIRMEES/.test(await echec('admin', "update public.commandes set statut = 'livré' where id = '#N3'") || '')
    && (await jr('#N3')).length === 0 && (await al('#N3')).length === 0);
  test('#N4 (pièce DÉJÀ déclarée, livreur retiré) : toujours contrôlée, donc aucune ligne de retrait ni de « livré sans contrôle »', (await jr('#N4')).length === 0 && (await al('#N4')).length === 0);
  test('#N9 (concernée livrée normalement, pièces confirmées) : aucune trace', (await jr('#N9')).length === 0 && (await al('#N9')).length === 0);
  // changement de livreur (A → B) : la commande reste concernée → aucune trace ; sortie de RANOU (GLS) : tracée
  await cmd('#N11', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120);
  await rpc('livreur', 'public.drop_pieces($1)', ['#N11']);
  await q('admin', "update public.commandes set livreur = 'Livreur-B' where id = '#N11'");
  const jN11a = await jr('#N11');
  await q('admin', "update public.commandes set transporteur = 'GLS' where id = '#N11'");
  const jN11b = await jr('#N11');
  const eN11 = await echec('admin', "update public.commandes set statut = 'livré' where id = '#N11'");
  const jN11c = await jr('#N11');
  test('#N11 : livreur changé (A → B, toujours concernée) → aucune trace ; passée en GLS dans une écriture séparée → ligne « transporteur_change_pieces_non_declarees » ; « livré » accepté, tracé et relié',
    jN11a.length === 0 && jN11b.length === 1 && jN11b[0].action === 'transporteur_change_pieces_non_declarees' && jN11b[0].details.transporteur_apres === 'GLS'
    && eN11 === null && jN11c.length === 2 && Number(jN11c[1].details.retrait_journal_id) === Number(jN11c[0].id) && (await al('#N11')).length === 1, [jN11a, jN11b, eN11, jN11c]);
  // (avis chatgpt-review PR 31 sur a2bd550) commande CONCERNÉE JAMAIS DÉCOUPÉE (aucune pièce) : retrait du livreur dans une 1re
  // écriture, puis « livré » dans une 2e. Avant : aucune ligne (le traceur s'arrêtait sur « aucune pièce ») — choix B contourné.
  await cmd('#N31', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120);
  const eN15a = await echec('admin', "update public.commandes set livreur = '' where id = '#N31'");
  const jN15a = await jr('#N31');
  const eN15b = await echec('admin', "update public.commandes set statut = 'livré' where id = '#N31'");
  const jN15b = await jr('#N31'), aN15 = await al('#N31');
  test('#N31 (concernée, JAMAIS découpée) : retrait du livreur accepté ET tracé (« livreur_retire_pieces_non_declarees », 0 pièce), aucune pièce créée',
    eN15a === null && jN15a.length === 1 && jN15a[0].action === 'livreur_retire_pieces_non_declarees' && jN15a[0].details.pieces_non_declarees === 0
    && jN15a[0].details.livreur_avant === 'Livreur-A' && (await nb("public.commande_pieces where cmd_id = '#N31'")) === 0, [eN15a, jN15a]);
  test('#N31 … puis « livré » dans une 2e écriture : accepté, tracé (« livre_sans_controle_non_concernee », relié au retrait) ET signalé (alerte « jamais découpée », livreur retiré)',
    eN15b === null && jN15b.length === 2 && jN15b[1].action === 'livre_sans_controle_non_concernee' && Number(jN15b[1].details.retrait_journal_id) === Number(jN15b[0].id)
    && aN15.length === 1 && aN15[0].cle === 'non_concernee:#N31:0' && /jamais découpée/.test(aN15[0].message) && /livreur avait été retiré/.test(aN15[0].message), [eN15b, jN15b, aN15]);
  test('#N31 : la commande jamais découpée et JAMAIS retirée (#N10, sans livreur depuis toujours) ne produit toujours aucune ligne', (await jr('#N10')).length === 0 && (await al('#N10')).length === 0);
  // TRACE OBLIGATOIRE (avis chatgpt-review sur 3aba95e, point 1 ; application stricte du choix B de Borhen : « on laisse passer,
  // mais tout est tracé, personne ne peut le faire en cachette ») : le journal est rendu INÉCRIVABLE (déclencheur d'essai) →
  // les deux écritures du chemin sont REFUSÉES (« TRACE_IMPOSSIBLE »), rien n'est enregistré ; l'alerte reste « au mieux ».
  const MSG_TRACE = 'TRACE_IMPOSSIBLE : journal indisponible, réessayez ; rien n\'a été enregistré';
  await db.exec(`set role l41i_postgres;
    create function public.essai_042_panne() returns trigger language plpgsql as $f$ begin raise exception 'PANNE D''ESSAI (%)', tg_table_name; end $f$;
    create function public.essai_042_ignore() returns trigger language plpgsql as $f$ begin return null; end $f$;
    create trigger essai_042_panne_j before insert on public.drop_journal for each row when (new.action like '%pieces_non_declarees' or new.action = 'livre_sans_controle_non_concernee') execute function public.essai_042_panne();
    reset role;`);
  await cmd('#N12', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120);
  await rpc('livreur', 'public.drop_pieces($1)', ['#N12']);
  const totJ12 = await nb('public.drop_journal'), totA12 = await nb('public.drop_alertes');
  const eN12a = await echec('admin', "update public.commandes set livreur = '' where id = '#N12'");
  const cN12a = await un(P, "select statut, livreur from public.commandes where id = '#N12'");
  test('journal en PANNE : le RETRAIT DU LIVREUR d\'une commande aux pièces jamais déclarées est REFUSÉ — « ' + MSG_TRACE + ' »',
    !!eN12a && eN12a.includes(MSG_TRACE), eN12a);
  test('… rien n\'a été enregistré : le livreur est toujours là, aucune ligne de journal, aucune alerte',
    cN12a.livreur === 'Livreur-A' && cN12a.statut !== 'livré' && (await jr('#N12')).length === 0 && (await nb('public.drop_journal')) === totJ12 && (await nb('public.drop_alertes')) === totA12, cN12a);
  const eN12g = await echec('admin', "update public.commandes set transporteur = 'GLS' where id = '#N12'");
  test('journal en PANNE : la SORTIE DE RANOU (passage en GLS) de cette commande est refusée de la même façon, rien d\'enregistré',
    !!eN12g && eN12g.includes(MSG_TRACE) && (await un(P, "select transporteur from public.commandes where id = '#N12'")).transporteur === 'RANOU', eN12g);
  // (avis sur a2bd550) journal en PANNE : retrait du livreur d'une commande concernée JAMAIS découpée → refusé aussi, rien d'enregistré
  await cmd('#N32', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120);
  const eN16 = await echec('admin', "update public.commandes set livreur = '' where id = '#N32'");
  test('#N32, journal en PANNE : retrait du livreur d\'une commande concernée JAMAIS découpée REFUSÉ — « ' + MSG_TRACE + ' » ; livreur gardé, aucune ligne',
    !!eN16 && eN16.includes(MSG_TRACE) && (await un(P, "select livreur from public.commandes where id = '#N32'")).livreur === 'Livreur-A' && (await jr('#N32')).length === 0, eN16);
  // #N14 (test demandé) : sans livreur depuis toujours, découpée à l'ouverture de sa fiche → « livré » sans contrôle des pièces
  await cmd('#N14', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120, { livreur: '' });
  await rpc('admin', 'public.drop_pieces($1)', ['#N14']);
  const sN14 = await stock('ps90');
  const eN14 = await echec('admin', "update public.commandes set statut = 'livré' where id = '#N14'");
  const cN14 = await un(P, "select statut, stock_deduit from public.commandes where id = '#N14'");
  const rN14 = await rpc('admin', 'public.deduire_stock_livraison($1)', ['#N14']);
  test('#N14, journal en PANNE : « livré » sans contrôle des pièces REFUSÉ — « ' + MSG_TRACE + ' » (avant : accepté sans aucune trace)',
    !!eN14 && eN14.includes(MSG_TRACE), eN14);
  test('#N14 … rien n\'a été enregistré : statut inchangé, aucune ligne de journal, aucune alerte, aucune déduction du stock',
    cN14.statut === 'en-route' && !cN14.stock_deduit && (await jr('#N14')).length === 0 && (await al('#N14')).length === 0
    && !(rN14 && rN14.ok) && (await stock('ps90')) === sN14, [cN14, rN14]);
  // une ligne IGNORÉE en silence (déclencheur qui rend « rien ») n'est pas une trace : refusé aussi (numéro de ligne relu)
  await db.exec(`set role l41i_postgres;
    drop trigger essai_042_panne_j on public.drop_journal;
    create trigger essai_042_ignore_j before insert on public.drop_journal for each row when (new.action like '%pieces_non_declarees' or new.action = 'livre_sans_controle_non_concernee') execute function public.essai_042_ignore();
    reset role;`);
  const eN14i = await echec('admin', "update public.commandes set statut = 'livré' where id = '#N14'");
  test('#N14, ligne de journal IGNORÉE en silence (aucune erreur, mais aucune ligne) : « livré » refusé aussi, rien d\'enregistré',
    !!eN14i && eN14i.includes(MSG_TRACE) && (await un(P, "select statut from public.commandes where id = '#N14'")).statut === 'en-route' && (await jr('#N14')).length === 0, eN14i);
  // les écritures HORS du chemin tracé ne dépendent jamais du journal : rien n'est bloqué
  await cmd('#N16', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120, { livreur: '' });
  await cmd('#N17', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120);
  await rpc('livreur', 'public.drop_pieces($1)', ['#N17']);
  await cmd('#N18', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120);
  const pN18 = (await rpc('livreur', 'public.drop_pieces($1)', ['#N18'])).pieces || [];
  const dN18 = await rpc('livreur', 'public.drop_declarer($1, $2, null, null)', [pN18[0].id, 'depot']);
  test('journal toujours indisponible, écritures HORS du chemin tracé : jamais bloquées (commande jamais découpée « livré » ; livreur changé A → B ; autre statut ; pièce DÉCLARÉE puis livreur retiré : la garde contrôle toujours ; écriture du serveur)',
    (await echec('admin', "update public.commandes set statut = 'livré' where id = '#N16'")) === null
    && (await echec('admin', "update public.commandes set livreur = 'Livreur-B' where id = '#N17'")) === null
    && (await echec('admin', "update public.commandes set statut = 'en-attente' where id = '#N14'")) === null
    && dN18 && dN18.ok && (await echec('admin', "update public.commandes set livreur = '' where id = '#N18'")) === null
    && (await echec(P, "update public.commandes set livreur = '' where id = '#N17'")) === null);
  // journal de nouveau disponible, ALERTES en panne : la ligne de journal est écrite, l'écriture passe, l'alerte manque (au mieux)
  await db.exec(`set role l41i_postgres;
    drop trigger essai_042_ignore_j on public.drop_journal;
    create trigger essai_042_panne_a before insert on public.drop_alertes for each row when (new.cle like 'non_concernee:%') execute function public.essai_042_panne();
    reset role;`);
  const eN14b = await echec('admin', "update public.commandes set statut = 'livré' where id = '#N14'");
  const jN14 = await jr('#N14');
  const rN14b = await rpc('admin', 'public.deduire_stock_livraison($1)', ['#N14']);
  test('#N14, journal DISPONIBLE et alertes en panne : « livré » accepté (chemin normal non bloquant), ligne de journal écrite dans la même transaction, déduction faite (040) ; seule l\'alerte manque (« au mieux »)',
    eN14b === null && (await un(P, "select statut from public.commandes where id = '#N14'")).statut === 'livré' && jN14.length === 1 && jN14[0].action === 'livre_sans_controle_non_concernee'
    && rN14b.ok && (await al('#N14')).length === 0, [eN14b, jN14, rN14b]);
  await db.exec(`set role l41i_postgres;
    drop trigger essai_042_panne_a on public.drop_alertes; drop function public.essai_042_panne(); drop function public.essai_042_ignore();
    reset role;`);
  // journal et alertes rétablis : le retrait du livreur de #N12, refusé plus haut, passe au nouvel essai — tracé, puis « livré » tracé et relié
  const eN12b = await echec('admin', "update public.commandes set livreur = '' where id = '#N12'");
  const eN12c = await echec('admin', "update public.commandes set statut = 'livré' where id = '#N12'");
  const jN12 = await jr('#N12');
  test('#N12, journal rétabli : NOUVEL ESSAI accepté — retrait du livreur tracé, puis « livré » tracé et relié à la ligne du retrait, alerte créée',
    eN12b === null && eN12c === null && jN12.length === 2 && jN12[0].action === 'livreur_retire_pieces_non_declarees' && jN12[1].action === 'livre_sans_controle_non_concernee'
    && Number(jN12[1].details.retrait_journal_id) === Number(jN12[0].id) && (await al('#N12')).length === 1, [eN12b, eN12c, jN12]);
  {
    const src42 = (await un(P, "select prosrc from pg_proc where oid = 'interne.l042_tracer()'::regprocedure")).prosrc;
    test('interne.l042_tracer : ligne de journal écrite avec relecture de son numéro, refus « TRACE_IMPOSSIBLE » dans le bloc du journal, alerte APRÈS et à part (avertissement seulement)',
      /returning id into v_ligne/.test(src42) && src42.indexOf('returning id into v_ligne') < src42.indexOf('TRACE_IMPOSSIBLE') && src42.indexOf('TRACE_IMPOSSIBLE') < src42.indexOf('interne.l041_alerte(')
      && /raise warning 'l042_tracer : alerte non créée/.test(src42) && (src42.match(/raise exception/g) || []).length === 2);
  }
  // livré → en-attente → livré : seconde ligne de journal, alerte de nouveau « non vue » (message daté)
  await q(P, "update public.drop_alertes set message = message || ' (ancienne)' where cmd_id = '#N1' and cle like 'non_concernee:%'");
  await q(P, "update public.drop_alertes set vue_par = 'admin', vue_at = now() where cmd_id = '#N1' and cle like 'non_concernee:%'");
  await q('admin', "update public.commandes set statut = 'en-attente' where id = '#N1'");
  const eN1b = await echec('admin', "update public.commandes set statut = 'livré' where id = '#N1'");
  test('#N1 repassée « en-attente » puis « livré » : 2e ligne de journal, une seule alerte (même clé), de nouveau NON VUE',
    eN1b === null && (await jr('#N1')).length === 2 && (await al('#N1')).length === 1 && (await al('#N1'))[0].vue_at == null, [eN1b, await al('#N1')]);
  test('une commande déjà « livré » réenregistrée « livré » (upsert de l\'appli) : aucune nouvelle ligne',
    (await echec('admin', "update public.commandes set statut = 'livré', livreur = '' where id = '#N1'")) === null && (await jr('#N1')).length === 2);
  test('écriture du serveur (sans session de l\'appli) : aucune trace, comme la garde',
    (await echec(P, "update public.commandes set statut = 'en-attente' where id = '#N2'")) === null && (await echec(P, "update public.commandes set statut = 'livré' where id = '#N2'")) === null
    && (await jr('#N2')).length === 1);

  console.log('\n11 septies. 042 — TABLEAU DE DÉCISION (en tête de la migration) joué ligne par ligne, journal disponible puis EN PANNE ; séquences à 2 et 4 écritures');
  {
    await db.exec(`set role l41i_postgres;
      create function public.essai_tab_panne() returns trigger language plpgsql as $f$ begin if current_setting('essai.panne', true) = 'oui' then raise exception 'PANNE D''ESSAI DU TABLEAU'; end if; return new; end $f$;
      create trigger essai_tab_panne_j before insert on public.drop_journal for each row when (new.action like '%pieces_non_declarees' or new.action = 'livre_sans_controle_non_concernee') execute function public.essai_tab_panne();
      reset role;`);
    const panne = async (oui) => { await db.query("select set_config('essai.panne', $1, false)", [oui ? 'oui' : 'non']); };
    let nT = 0;
    // commande d'essai : concernée au départ (Livreur-A), pièces mises dans l'état voulu par les vraies fonctions, dérogation par
    // l'administrateur, puis (sans session : ni garde ni trace) livreur retiré et / ou statut « livré » si la ligne le demande
    const prep = async (o) => {
      const id = '#TB' + (++nT);
      await cmd(id, [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120);
      if (o.pieces !== 'aucune') {
        const ps = (await rpc('livreur', 'public.drop_pieces($1)', [id])).pieces || [];
        if (o.pieces === 'decl' || o.pieces === 'conf') for (const pc of ps) await rpc('livreur', 'public.drop_declarer($1, $2, null, null)', [pc.id, 'depot']);
        if (o.pieces === 'conf') await rpc('livreur', 'public.drop_confirmer_livraison($1, $2::jsonb)', [id, JSON.stringify(ps.map((pc) => ({ id: pc.id, livree: true })))]);
      }
      if (o.derog) { const d = await rpc('admin', 'public.drop_livre_sans_confirmation($1, $2)', [id, 'Dérogation d\'essai du tableau']); if (!d || !d.ok) throw new Error('dérogation ' + id + ' : ' + JSON.stringify(d)); }
      if (o.conc === false) await q(P, "update public.commandes set livreur = '' where id = $1", [id]);
      if (o.livre) await q(P, "update public.commandes set statut = 'livré' where id = $1", [id]);
      return id;
    };
    const ECR = {
      'livre': "update public.commandes set statut = 'livré' where id = $1",
      'livre+retrait': "update public.commandes set statut = 'livré', livreur = '' where id = $1",
      'livre+attrib': "update public.commandes set statut = 'livré', livreur = 'Livreur-A' where id = $1",
      'retrait': "update public.commandes set livreur = '' where id = $1",
      'sortieRanou': "update public.commandes set transporteur = 'GLS' where id = $1",
      'changeAB': "update public.commandes set livreur = 'Livreur-B' where id = $1",
      'attrib': "update public.commandes set livreur = 'Livreur-A' where id = $1",
      'retour': "update public.commandes set statut = 'en-attente' where id = $1",
      'relivre': "update public.commandes set statut = 'livré' where id = $1",
      'enAttente': "update public.commandes set statut = 'en-attente' where id = $1",
    };
    const traces = async (id) => q(P, 'select action from public.drop_journal where cmd_id = $1 and action in ' + TRACES + ' order by id', [id]);
    const alertes = async (id) => nb("public.drop_alertes where cmd_id = $1 and cle like 'non_concernee:%'", [id]);
    const etat = async (id) => JSON.stringify(await un(P, 'select statut, livreur, transporteur from public.commandes where id = $1', [id]));
    // une écriture : rend { garde: 'passe' | message court, trace: '-' | 'R' | 'L' | 'RL'…, alertes, inchange }
    const jouer = async (id, ecr) => {
      const t0 = (await traces(id)).length, a0 = await alertes(id), e0 = await etat(id);
      const e = await echec('admin', ECR[ecr], [id]);
      const tr = (await traces(id)).slice(t0).map((x) => (x.action === 'livre_sans_controle_non_concernee' ? 'L' : 'R')).join('') || '-';
      const g = e === null ? 'passe' : /TRACE_IMPOSSIBLE/.test(e) ? 'TRACE_IMPOSSIBLE' : /DECOUPAGE_REQUIS/.test(e) ? 'DECOUPAGE_REQUIS' : /PIECES_NON_CONFIRMEES/.test(e) ? 'PIECES_NON_CONFIRMEES' : e;
      return { garde: g, trace: tr, alertes: (await alertes(id)) - a0, inchange: (await etat(id)) === e0 };
    };
    const D = 'DECOUPAGE_REQUIS', PN = 'PIECES_NON_CONFIRMEES';
    // [n°, écriture, préparation, garde attendue, trace attendue] — mêmes numéros que le tableau de la migration
    const TAB = [
      ['1', 'livre', { pieces: 'aucune' }, D, '-'], ['2', 'livre', { pieces: 'aucune', derog: true }, 'passe', '-'],
      ['3', 'livre', { pieces: 'nondecl' }, PN, '-'], ['4', 'livre', { pieces: 'nondecl', derog: true }, 'passe', '-'],
      ['5', 'livre', { pieces: 'decl' }, PN, '-'], ['6', 'livre', { pieces: 'decl', derog: true }, 'passe', '-'],
      ['7', 'livre', { pieces: 'conf' }, 'passe', '-'],
      ['8', 'livre', { pieces: 'aucune', conc: false }, 'passe', '-'], ['9', 'livre', { pieces: 'nondecl', conc: false }, 'passe', 'L'],
      ['10', 'livre', { pieces: 'decl', conc: false }, PN, '-'], ['11', 'livre', { pieces: 'decl', derog: true, conc: false }, 'passe', '-'],
      ['12', 'livre', { pieces: 'conf', conc: false }, 'passe', '-'],
      ['13 aucune', 'livre+retrait', { pieces: 'aucune' }, D, '-'], ['13 aucune dérog.', 'livre+retrait', { pieces: 'aucune', derog: true }, 'passe', 'R'],
      ['13 non décl.', 'livre+retrait', { pieces: 'nondecl' }, PN, '-'], ['13 non décl. dérog.', 'livre+retrait', { pieces: 'nondecl', derog: true }, 'passe', 'R'],
      ['13 décl.', 'livre+retrait', { pieces: 'decl' }, PN, '-'], ['13 décl. dérog.', 'livre+retrait', { pieces: 'decl', derog: true }, 'passe', '-'],
      ['13 confirmées', 'livre+retrait', { pieces: 'conf' }, 'passe', '-'],
      ['14 aucune', 'livre+attrib', { pieces: 'aucune', conc: false }, D, '-'], ['14 aucune dérog.', 'livre+attrib', { pieces: 'aucune', derog: true, conc: false }, 'passe', '-'],
      ['14 non décl.', 'livre+attrib', { pieces: 'nondecl', conc: false }, PN, '-'], ['14 confirmées', 'livre+attrib', { pieces: 'conf', conc: false }, 'passe', '-'],
      ['15 aucune', 'retrait', { pieces: 'aucune' }, 'passe', 'R'], ['15 non décl.', 'retrait', { pieces: 'nondecl' }, 'passe', 'R'],
      ['15 décl.', 'retrait', { pieces: 'decl' }, 'passe', '-'], ['15 confirmées', 'retrait', { pieces: 'conf' }, 'passe', '-'],
      ['15 sortie de RANOU', 'sortieRanou', { pieces: 'nondecl' }, 'passe', 'R'],
      ['16 aucune', 'retrait', { pieces: 'aucune', livre: true }, 'passe', 'R'], ['16 non décl.', 'retrait', { pieces: 'nondecl', livre: true }, 'passe', 'R'],
      ['16 décl.', 'retrait', { pieces: 'decl', livre: true }, 'passe', '-'], ['16 confirmées', 'retrait', { pieces: 'conf', livre: true }, 'passe', '-'],
      ['16 sortie de RANOU', 'sortieRanou', { pieces: 'aucune', livre: true }, 'passe', 'R'],
      ['17', 'changeAB', { pieces: 'nondecl' }, 'passe', '-'], ['18', 'attrib', { pieces: 'nondecl', conc: false }, 'passe', '-'],
      ['19 « livré » → « en attente »', 'retour', { pieces: 'nondecl', livre: true }, 'passe', '-'],
      ['19 « livré » réenregistré', 'relivre', { pieces: 'nondecl', livre: true, conc: false }, 'passe', '-'],
    ];
    for (const enPanne of [false, true]) {
      const ecarts = [];
      for (const [num, ecr, o, gAtt, tAtt] of TAB) {
        const id = await prep(o);
        await panne(enPanne);
        const r = await jouer(id, ecr);
        await panne(false);
        // journal en panne : une ligne qui devait tracer (garde passée) est REFUSÉE, rien d'écrit ; les autres ne changent pas
        const g2 = (enPanne && gAtt === 'passe' && tAtt !== '-') ? 'TRACE_IMPOSSIBLE' : gAtt, t2 = (enPanne && tAtt !== '-') ? '-' : tAtt;
        const al2 = t2 === 'L' ? 1 : 0;
        const okL = r.garde === g2 && r.trace === t2 && r.alertes === al2 && (g2 === 'passe' || r.inchange);
        if (!okL) ecarts.push({ ligne: num, ecr, prep: o, attendu: [g2, t2, al2], obtenu: [r.garde, r.trace, r.alertes, r.inchange] });
      }
      test('TABLEAU DE DÉCISION de la 042, ' + TAB.length + ' lignes, journal ' + (enPanne ? 'EN PANNE (trace impossible → refus, rien d\'écrit ; sans trace → inchangé)' : 'DISPONIBLE') + ' : chaque ligne donne la garde, la trace et l\'alerte du tableau',
        ecarts.length === 0, ecarts);
    }
    // SÉQUENCES
    const seq = async (o, ecrs, enPanne) => { const id = await prep(o); const res = []; await panne(enPanne); for (const e of ecrs) res.push(await jouer(id, e)); await panne(false); return res.map((x) => x.garde + '/' + x.trace + '/' + x.alertes).join(' ; '); };
    const sA1 = await seq({ pieces: 'aucune' }, ['retrait', 'livre'], false), sA2 = await seq({ pieces: 'nondecl' }, ['retrait', 'livre'], false);
    test('SÉQUENCE retrait puis « livré » (jamais découpée / découpée non déclarée) : retrait tracé (R), puis « livré » accepté, tracé et signalé (L + alerte)',
      sA1 === 'passe/R/0 ; passe/L/1' && sA2 === 'passe/R/0 ; passe/L/1', [sA1, sA2]);
    const sA3 = await seq({ pieces: 'aucune' }, ['retrait', 'livre'], true), sA4 = await seq({ pieces: 'nondecl' }, ['retrait', 'livre'], true);
    test('SÉQUENCE retrait puis « livré », journal EN PANNE : retrait REFUSÉ (TRACE_IMPOSSIBLE) ; la commande reste concernée, son « livré » repasse par la garde (refusé sans dérogation)',
      sA3 === 'TRACE_IMPOSSIBLE/-/0 ; ' + D + '/-/0' && sA4 === 'TRACE_IMPOSSIBLE/-/0 ; ' + PN + '/-/0', [sA3, sA4]);
    const sB1 = await seq({ pieces: 'aucune', derog: true }, ['livre', 'retrait', 'enAttente', 'livre'], false);
    const sB2 = await seq({ pieces: 'nondecl', derog: true }, ['livre', 'retrait', 'enAttente', 'livre'], false);
    test('SÉQUENCE (avis sur bd166dd) « livré » par dérogation, livreur retiré (commande LIVRÉE), « en attente », « livré » : retrait tracé (R), dernier « livré » tracé et signalé (L)',
      sB1 === 'passe/-/0 ; passe/R/0 ; passe/-/0 ; passe/L/1' && sB2 === 'passe/-/0 ; passe/R/0 ; passe/-/0 ; passe/L/1', [sB1, sB2]);
    const sB3 = await seq({ pieces: 'aucune', derog: true }, ['livre', 'retrait', 'enAttente', 'livre'], true);
    test('… même séquence journal EN PANNE : retrait REFUSÉ (TRACE_IMPOSSIBLE) ; « livré » suivant : commande toujours concernée, dérogation existante → accepté, contrôlé (sans trace)',
      sB3 === 'passe/-/0 ; TRACE_IMPOSSIBLE/-/0 ; passe/-/0 ; passe/-/0', sB3);
    // compatibilité : dérogation déjà posée (cycle 1) sur une commande concernée jamais découpée → « livré » toujours accepté
    const idC = await prep({ pieces: 'aucune', derog: true });
    test('COMPATIBILITÉ : dérogation déjà posée (cycle 1, commande concernée jamais découpée) → « livré » accepté, sans trace',
      (await jouer(idC, 'livre')).garde === 'passe' && (await nb("public.drop_derogations where cmd_id = $1 and cycle = 1", [idC])) === 1);
    await db.exec(`set role l41i_postgres; drop trigger essai_tab_panne_j on public.drop_journal; drop function public.essai_tab_panne(); reset role;`);
  }

  console.log('\n12. REJEU FINAL DE LA 041 : le relevé des commandes livrées à l\'activation n\'est JAMAIS complété');
  await db.exec('set role l41i_postgres');
  let eFin = null; try { await db.exec(lireMigration('041_dropshipping_provenance.sql')); } catch (e) { eFin = e.message; }
  await db.exec('reset role');
  const apres = (await q(P, 'select cmd_id from public.drop_livrees_avant_activation order by cmd_id')).map((x) => x.cmd_id);
  test('041 rejouée en fin de parcours (commandes livrées depuis : #I2, #I6, #AV2…) : relevé inchangé (#AV1, #AV3)', eFin === null && JSON.stringify(apres) === '["#AV1","#AV3"]', eFin || apres);
  // la 041 rejouée remet SA garde et SA déduction : la 042 rejouée ensuite (consigne écrite en tête de la 042) les remplace de nouveau
  await db.exec('set role l41i_postgres');
  let e42f = null; try { await db.exec(lireMigration('042_livre_garde_non_concernee.sql')); } catch (e) { e42f = e.message; }
  await db.exec('reset role');
  await cmd('#N5', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120, { livreur: '' });
  await rpc('admin', 'public.drop_pieces($1)', ['#N5']);
  const eN5 = await echec('admin', "update public.commandes set statut = 'livré' where id = '#N5'");
  const rN5 = await rpc('admin', 'public.deduire_stock_livraison($1)', ['#N5']);
  test('042 rejouée APRÈS un rejeu de la 041 : appliquée ; commande sans livreur découpée → « livré » accepté et déduite (040)', e42f === null && eN5 === null && rN5.ok && rN5.mode !== 'pieces', e42f || eN5 || rN5);
  test('… une seule déduction de la 041 mise de côté (interne.l042_deduire_041), enveloppe en place',
    (await nb("pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'interne' and p.proname = 'l042_deduire_041'")) === 1
    && /l042_enveloppe/.test((await un(P, "select prosrc from pg_proc where oid = 'public.deduire_stock_livraison(text)'::regprocedure")).prosrc));
  test('… traces du choix B après ces rejeux : UN seul déclencheur commandes_trace_042, et #N5 tracée UNE fois (1 ligne de journal, 1 alerte)',
    (await nb("pg_trigger where tgrelid = 'public.commandes'::regclass and tgname = 'commandes_trace_042' and not tgisinternal")) === 1
    && (await nb("public.drop_journal where cmd_id = '#N5' and action = 'livre_sans_controle_non_concernee'")) === 1
    && (await nb("public.drop_alertes where cmd_id = '#N5' and cle = 'non_concernee:#N5:1'")) === 1);
  // RETOUR ARRIÈRE des traces (bloc e de l'en-tête de la 042), puis 042 rejouée : les traces reviennent
  await db.exec("set role l41i_postgres; drop trigger if exists commandes_trace_042 on public.commandes; drop function if exists interne.l042_tracer(); reset role;");
  await cmd('#N15', [{ produitId: 'ps90', nom: 'Sommier fictif 90', qte: 1 }], 120, { livreur: '' });
  await rpc('admin', 'public.drop_pieces($1)', ['#N15']);
  const eN15 = await echec('admin', "update public.commandes set statut = 'livré' where id = '#N15'");
  test('retour arrière des traces (déclencheur et fonction retirés) : « livré » toujours accepté, plus aucune trace ; lignes déjà écrites conservées',
    eN15 === null && (await nb("public.drop_journal where cmd_id = '#N15'  and action = 'livre_sans_controle_non_concernee'")) === 0
    && (await nb("public.drop_journal where cmd_id = '#N5' and action = 'livre_sans_controle_non_concernee'")) === 1, eN15);
  await db.exec('set role l41i_postgres');
  let e42g = null; try { await db.exec(lireMigration('042_livre_garde_non_concernee.sql')); } catch (e) { e42g = e.message; }
  await db.exec('reset role');
  test('042 rejouée après ce retour arrière : appliquée, déclencheur des traces de retour', e42g === null
    && (await nb("pg_trigger where tgrelid = 'public.commandes'::regclass and tgname = 'commandes_trace_042' and not tgisinternal")) === 1, e42g);

  console.log('\nRÉSULTAT : ' + ok + ' tests réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ERREUR DU BANC :', e); process.exit(1); });
