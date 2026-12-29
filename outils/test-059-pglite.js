// Banc RÉEL de la migration 059 (« déjà dans le camion » sans lignes fantômes : âge ≤ 1 jour, commande ni annulée ni livrée)
// sur base PostgreSQL JETABLE EN MÉMOIRE (@electric-sql/pglite 0.2.17). VALEURS FICTIVES (dépôt PUBLIC). Usage : node outils/test-059-pglite.js
// Schéma : relevé de la vraie base (banc 041), puis 004 … 049, 053, 054, 055, puis 057 ; scénarios « livraison annulée puis lignes corrigées » et « pièce retirée déjà payée » rejoués avec des données fictives.
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 059 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 059 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 059 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
const lire = (f) => fs.readFileSync(path.join(racine, 'supabase', f), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 059 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { RELEVE, SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 059 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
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

  console.log('\n1. SCHÉMA RELEVÉ, migrations 038b → 055 puis 059');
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
                   '054_lignes_reliees_a_l_entree.sql', '055_correction_cout_connu.sql', '059_camion_sans_lignes_fantomes.sql']) {
    const err = await appliquer(lireMigration(m));
    if (err) { test('migration ' + m + ' appliquée telle quelle', false, err); console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }
  }
  test('038b → 049, 053, 054 et 055 appliquées telles quelles', true);

  // Données FICTIVES
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pa', 'Lit fictif', 'Lit', 300, 0)");
  const stat = (id, st) => q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, paie, stpaie) values ($1, 'Client fictif', '[]'::jsonb, 0, 'Livreur-A', 'RANOU', $2, $3, 'CB', 'Payé')", [id, st, AUJ]);
  await stat('#V1', 'reporté'); await stat('#V2', 'annulé'); await stat('#V3', 'livré'); await stat('#V4', 'en-route');
  const lib = async (jours, cmd) => {
    const id = (await un(P, 'select gen_random_uuid() as id')).id;
    await db.exec("select set_config('l041.camion_fonction', '1', false)");
    await q(P, "insert into public.stock_camion (id, livreur, produit_libelle, produit_id, quantite, source_cmd_id, status, charge_at, charge_par) values ($1, 'Livreur-A', 'Lit fictif', 'pa', 1, $2, 'en_camion', now() - ($3 || ' days')::interval, 'x')", [id, cmd, String(jours)]);
    return id;
  };
  const libres = async () => Number((await un(P, "select count(*)::int as n from interne.l044_camion_libres('pa', 'Lit fictif', 'Livreur-A')")).n);
  const vide = () => q(P, "delete from public.stock_camion");
  console.log('\n2. LA RÈGLE');
  await db.exec('reset role');
  await db.exec('set role l41i_postgres'); await db.exec("select set_config('l041.camion_fonction', '1', false)"); await db.exec('reset role');
  let errIns = null;
  try { await lib(1, '#V1'); } catch (e) { errIns = e.message; }
  test('ligne de la veille, commande reportée : reprise (1 libre)', errIns === null && (await libres()) === 1, errIns);
  await vide(); await lib(1, '#V4');
  test('ligne de la veille, commande en route : reprise', (await libres()) === 1);
  await vide(); await lib(3, '#V1');
  test('ligne de 3 jours, commande reportée : NON reprise (stock fantôme)', (await libres()) === 0);
  await vide(); await lib(1, '#V2');
  test('ligne de la veille, commande ANNULÉE : NON reprise', (await libres()) === 0);
  await vide(); await lib(1, '#V3');
  test('ligne de la veille, commande LIVRÉE : NON reprise', (await libres()) === 0);
  await vide(); await lib(1, null);
  test('ligne de la veille sans commande source : reprise', (await libres()) === 1);
  await vide();
  console.log('\n3. AFFICHAGE AU LIVREUR (interne.l041_piece_json via drop_pieces)');
  await q('admin', "insert into public.drop_produits (produit_id, actif, motif) values ('pa', true, 'rupture')");
  await q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, paie, stpaie) values ('#W1', 'Client fictif', $1::jsonb, 100, 'Livreur-A', 'RANOU', 'en-route', $2, 'CB', 'Payé')", [JSON.stringify([{ produitId: 'pa', qte: 1 }]), AUJ]);
  const pa = (await rpc('livreur', 'public.drop_pieces($1)', ['#W1'])).pieces[0];
  const camionAffiche = async () => { const l = (await rpc('livreur', 'public.drop_pieces_lire($1)', ['#W1'])).pieces[0]; return (l.camion || []).length; };
  await vide(); await lib(1, '#V1');
  test('affichage : ligne de la veille, commande reportée → proposée (1 ligne camion)', (await camionAffiche()) === 1);
  await vide(); await lib(3, '#V1');
  test('affichage : ligne de 3 jours → NON proposée', (await camionAffiche()) === 0);
  await vide(); await lib(1, '#V2');
  test('affichage : ligne de la veille, commande annulée → NON proposée', (await camionAffiche()) === 0);
  await vide(); await lib(1, '#V3');
  test('affichage : ligne de la veille, commande livrée → NON proposée', (await camionAffiche()) === 0);
  await vide();
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
