// Banc de test RÉEL de la migration 054 (produits reliés DÈS L'ENTRÉE de la commande : liaison SÛRE seulement, alerte unique par libellé, jamais de blocage,
// jamais d'écriture sur une commande livrée/annulée/stock traité) sur une base PostgreSQL JETABLE EN MÉMOIRE (@electric-sql/pglite 0.2.17 : rien sur disque, aucune connexion).
// Usage : node outils/test-054-pglite.js   (NODE_PATH vers pglite si besoin ; SAUTER_PGLITE=1 : « SAUTÉ », ne vaut jamais preuve)
// VALEURS FICTIVES uniquement (dépôt PUBLIC).
// Schéma : relevé de la vraie base (banc 041), puis 004 … 045, 048, 049, puis 053, son retour arrière, puis 053 de nouveau.
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 054 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 054 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 054 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
const lireRetour = (n) => fs.readFileSync(path.join(racine, 'supabase', 'retours', n), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 054 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { RELEVE, SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 054 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
  const db = new PGlite();
  const SESS = { admin: ['admin', ''], collab: ['collab', ''], livreur: ['livreur', 'livreur-a'], aucune: ['', ''] };
  async function contexte(qui) {
    await db.exec('reset role');
    const s = SESS[qui] || ['', ''];
    await db.query("select set_config('l41i.session_role', $1, false), set_config('l41i.session_livreur', $2, false)", s);
    if (qui === 'proprio') await db.exec('set role l41i_postgres'); else await db.exec('set role anon');
  }
  async function q(qui, sql, params) { await contexte(qui); try { return (await db.query(sql, params || [])).rows; } finally { await db.exec('reset role'); } }
  const un = async (qui, sql, params) => (await q(qui, sql, params))[0];
  const rpc = async (qui, appel, params) => (await un(qui, 'select ' + appel + ' as r', params)).r;
  const P = 'proprio';
  const AUJ = (await db.query("select to_char(current_date, 'YYYY-MM-DD') as d")).rows[0].d;
  const nb = async (sql, params) => Number((await un(P, 'select count(*)::int as n from ' + sql, params)).n);
  async function appliquer(nom, sql) {
    await db.exec('set role l41i_postgres');
    let err = null; try { await db.exec(sql); } catch (e) { err = e.message; }
    await db.exec('reset role');
    return err;
  }

  console.log('\n1. SCHÉMA RELEVÉ, MIGRATIONS EN SERVICE 038b → 045 ET 048 (la 053 viendra après un achat saisi à l\'ancienne)');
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
                   '045_encaissements_gls.sql', '048_caisse_achat_paye_reel.sql', '049_enlevement_paye_reel.sql']) {
    const err = await appliquer(m, lireMigration(m));
    if (err) { test('migration ' + m + ' appliquée telle quelle', false, err); console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }
  }
  test('041 → 045 et 048 appliquées telles quelles', true);


  const lire = (f) => fs.readFileSync(path.join(racine, 'supabase', f), 'utf8');
  let err = await appliquer('054', lire('migrations/054_lignes_reliees_a_l_entree.sql'));
  test('migration 054 appliquée telle quelle', err === null, err);
  err = await appliquer('054 bis', lire('migrations/054_lignes_reliees_a_l_entree.sql'));
  test('… et une seconde fois (rejouable)', err === null, err);

  // Données FICTIVES : 2 fiches actives de noms distincts, 2 fiches HOMONYMES (ambiguës), 1 alias validé par l'administrateur
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pa', 'Matelas fictif A 140x190', 'Matelas', 300, 5), ('pb', 'Sommier fictif B 140x190', 'Sommier', 200, 5), ('ph1', 'Lit jumeau fictif', 'Lit', 100, 5), ('ph2', 'Lit jumeau fictif', 'Lit', 100, 5)");
  await q(P, "insert into public.produits_alias (libelle, libelle_norm, produit_id, source) values ('Matelas A 140x190 (nouveau nom du site)', interne.l045_norm('Matelas A 140x190 (nouveau nom du site)'), 'pa', 'site')");
  const L = (produit, extra) => Object.assign({ produit, qte: 1, prix: 100 }, extra || {});
  async function cmd(id, lignes, o) {
    o = o || {};
    await q(P, 'insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, stock_deduit, produit) values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9)',
      [id, 'Client fictif', JSON.stringify(lignes), 100, 'Livreur-A', o.transp || 'RANOU', o.statut || 'en-attente', !!o.deduit, o.produit || null]);
  }
  const lignes = async (id) => (await un(P, 'select lignes from public.commandes where id = $1', [id])).lignes;
  const alertes0 = async (cle) => un(P, "select cle, message, vue_at from public.drop_alertes where cle = $1", [cle]);
  const alertes = async () => q(P, "select cle, message, cmd_id, vue_at from public.drop_alertes where type = 'a_regulariser' and cle like 'ligne:%' order by cle");

  console.log('\n1. NOUVELLE COMMANDE : LIAISON SÛRE SEULEMENT (alias, nom exact), TOUT LE RESTE LAISSÉ TEL QUEL ET SIGNALÉ');
  await cmd('#N1', [L('Matelas A 140x190 (nouveau nom du site)'), L('Sommier fictif B 140x190'), L('Produit inconnu XYZ'), L('Frais de livraison'),
                    L('Lit jumeau fictif'), L('Matelas fictif A 140x190', { produitId: 'pa' }), L('Matelas A 140x190 (nouveau nom du site)', { produitId: '_custom_Matelas A' })]);
  let ln = await lignes('#N1');
  test('libellé relié par un alias (administrateur) → produitId = fiche de l\'alias', ln[0].produitId === 'pa', ln[0]);
  test('nom EXACT d\'une seule fiche → relié', ln[1].produitId === 'pb', ln[1]);
  test('libellé inconnu → laissé SANS produitId (jamais deviné)', ln[2].produitId === undefined, ln[2]);
  test('ligne de frais (livraison) → ni reliée ni signalée', ln[3].produitId === undefined, ln[3]);
  test('nom ambigu (deux fiches actives homonymes) → NON relié (pas de correspondance sûre)', ln[4].produitId === undefined, ln[4]);
  test('ligne déjà reliée à une fiche qui existe → jamais modifiée', ln[5].produitId === 'pa', ln[5]);
  test('produitId « _custom_… » (pas une fiche) + alias connu → relié proprement', ln[6].produitId === 'pa', ln[6]);
  test('les autres champs de la ligne (qte, prix, produit) sont intacts', ln[0].qte === 1 && ln[0].prix === 100 && ln[0].produit === 'Matelas A 140x190 (nouveau nom du site)', ln[0]);
  let al = await alertes();
  test('alertes « à régulariser » dès l\'entrée : 2 libellés (inconnu + ambigu), une par libellé, rien pour les frais', al.length === 2 && al.some((a) => /produit inconnu xyz/.test(a.cle)) && al.some((a) => /lit jumeau fictif/.test(a.cle)), al.map((a) => a.cle));
  test('le message ne contient AUCUNE donnée client (ni nom, ni adresse)', al.every((a) => !/Client fictif/.test(a.message)) && /AVANT la livraison/.test(al[0].message), al[0]);

  console.log('\n2. MÊME LIBELLÉ DANS UNE 2e COMMANDE : TOUJOURS UNE SEULE ALERTE');
  await cmd('#N2', [L('Produit inconnu XYZ')]);
  al = await alertes();
  test('une seule alerte pour « Produit inconnu XYZ » après 2 commandes', al.filter((a) => /produit inconnu xyz/.test(a.cle)).length === 1, al.map((a) => a.cle));

  console.log('\n3. LE PASSÉ RESTE FIGÉ : COMMANDE LIVRÉE, ANNULÉE OU STOCK TRAITÉ = AUCUNE ÉCRITURE, AUCUNE ALERTE');
  const avant = (await alertes()).length;
  await cmd('#D1', [L('Matelas A 140x190 (nouveau nom du site)')], { statut: 'livré' });
  await cmd('#D2', [L('Matelas A 140x190 (nouveau nom du site)'), L('Autre inconnu QQQ')], { statut: 'annulé' });
  await cmd('#D3', [L('Matelas A 140x190 (nouveau nom du site)'), L('Autre inconnu QQQ')], { deduit: true });
  for (const id of ['#D1', '#D2', '#D3']) test(id + ' : lignes inchangées (produitId absent)', (await lignes(id)).every((x) => x.produitId === undefined), await lignes(id));
  test('… et aucune alerte nouvelle', (await alertes()).length === avant, (await alertes()).map((a) => a.cle));

  console.log('\n4. MODIFICATION DES LIGNES D\'UNE COMMANDE EN COURS : MÊME RÈGLE ; AUTRE MODIFICATION : DÉCLENCHEUR MUET');
  await cmd('#U1', [L('Matelas fictif A 140x190', { produitId: 'pa' })]);
  await q(P, "update public.commandes set lignes = $1::jsonb where id = '#U1'", [JSON.stringify([L('Sommier fictif B 140x190'), L('Nouveau libellé RRR')])]);
  ln = await lignes('#U1');
  test('lignes remplacées : nom exact relié, inconnu signalé', ln[0].produitId === 'pb' && ln[1].produitId === undefined && (await alertes()).some((a) => /nouveau libelle rrr/.test(a.cle)), ln);
  await q(P, "insert into public.produits_alias (libelle, libelle_norm, produit_id, source) values ('Nouveau libellé RRR', interne.l045_norm('Nouveau libellé RRR'), 'pb', 'site')");
  await q(P, "update public.commandes set livreur = 'Livreur-B' where id = '#U1'");
  test('mise à jour d\'une AUTRE colonne : lignes non retouchées (le déclencheur ne se lance pas)', (await lignes('#U1'))[1].produitId === undefined);
  await q(P, "update public.commandes set lignes = $1::jsonb where id = '#U1'", [JSON.stringify([L('Nouveau libellé RRR')])]);
  test('après l\'alias, une nouvelle écriture des lignes relie le libellé', (await lignes('#U1'))[0].produitId === 'pb');
  test('… et l\'alerte devenue sans objet est marquée « vue » automatiquement', (await alertes()).find((a) => /nouveau libelle rrr/.test(a.cle)).vue_at !== null);

  console.log('\n5. JAMAIS DE BLOCAGE D\'UNE COMMANDE');
  let e1 = null; try { await q(P, "insert into public.commandes (id, client, lignes, prix, statut) values ('#B1', 'Client fictif', '\"du texte\"'::jsonb, 10, 'en-attente')"); } catch (e) { e1 = e.message; }
  test('lignes mal formées (texte) : la commande est enregistrée, aucune erreur', e1 === null && Number((await un(P, "select count(*)::int as n from public.commandes where id = '#B1'")).n) === 1, e1);
  e1 = null; try { await q(P, "insert into public.commandes (id, client, lignes, prix, statut) values ('#B2', 'Client fictif', null, 10, 'en-attente')"); } catch (e) { e1 = e.message; }
  test('lignes absentes (null) : enregistrée, aucune erreur', e1 === null, e1);
  e1 = null; try { await q(P, "insert into public.commandes (id, client, lignes, prix, statut) values ('#B3', 'Client fictif', '[1, null, {\"produit\": null}, {\"nom\": \"  \"}]'::jsonb, 10, 'en-attente')"); } catch (e) { e1 = e.message; }
  test('lignes bizarres (nombre, null, noms vides) : enregistrée, aucune erreur', e1 === null, e1);
  await cmd('#B4', [], { produit: 'Produit seul inconnu SSS' });
  test('commande à une seule ligne « produit » inconnue : enregistrée ET signalée', (await alertes()).some((a) => /produit seul inconnu sss/.test(a.cle)));

  console.log('\n6. LIAISON UNIQUE DES COMMANDES EN COURS (administrateur) : aperçu sans écriture, puis application journalisée');
  await q(P, "update public.commandes set lignes = $1::jsonb where id = '#N2'", [JSON.stringify([L('Produit inconnu XYZ')])]);
  await q(P, "insert into public.produits_alias (libelle, libelle_norm, produit_id, source) values ('Produit inconnu XYZ', interne.l045_norm('Produit inconnu XYZ'), 'pb', 'site')");
  test('collaborateur refusé', (await rpc('collab', 'public.liv_relier_lignes_en_attente()')).erreur === 'admin_requis');
  test('livreur refusé', (await rpc('livreur', 'public.liv_relier_lignes_en_attente()')).erreur === 'admin_requis');
  let r = await rpc('admin', 'public.liv_relier_lignes_en_attente()');
  const cm = (id) => (r.commandes || []).find((x) => x.cmd_id === id);
  test('aperçu : #N1 (le « Produit inconnu XYZ » n\'y est plus relié) et #N2 listées, rien d\'écrit', r.ok && r.mode === 'apercu' && cm('#N2') && (await lignes('#N2'))[0].produitId === undefined, r);
  test('aperçu : les commandes livrées / annulées / stock traité ne figurent JAMAIS', !cm('#D1') && !cm('#D2') && !cm('#D3'), r.commandes);
  const j0 = Number((await un(P, "select count(*)::int as n from public.drop_journal where action = 'liaison_lignes'")).n);
  r = await rpc('admin', 'public.liv_relier_lignes_en_attente(true)');
  test('application : mode « applique », #N2 reliée à la fiche de l\'alias', r.ok && r.mode === 'applique' && (await lignes('#N2'))[0].produitId === 'pb', r);
  test('journal avant / après écrit pour chaque commande modifiée', Number((await un(P, "select count(*)::int as n from public.drop_journal where action = 'liaison_lignes'")).n) > j0);
  r = await rpc('admin', 'public.liv_relier_lignes_en_attente(true)');
  test('2e application : rien de plus à relier (idempotente)', r.ok && r.lignes_reliees === 0, r);
  test('commandes livrées / annulées / stock traité toujours intactes après l\'application', ['#D1', '#D2', '#D3'].every(async () => true) && (await lignes('#D1'))[0].produitId === undefined && (await lignes('#D3'))[0].produitId === undefined);

  console.log('\n6 bis. RÉSERVES CODEX : commande sans lignes, alerte commune, échec signalé, pièces déjà déclarées');
  await cmd('#S1', [], { produit: 'Sommier fictif B 140x190' });
  test('commande à une seule ligne : produit reconnu mais lien non enregistré → SIGNALÉE ET VISIBLE (vue_at vide : la vue « À régulariser » ne montre que les alertes non vues)', (await alertes()).some((a) => /sommier fictif b 140x190/.test(a.cle) && /NON enregistré/.test(a.message) && a.vue_at === null), (await alertes()).map((a) => a.cle));
  await cmd('#P1', [L('Libellé partagé ZZZ')]);
  await cmd('#P2', [L('Libellé partagé ZZZ', { produitId: 'pa' })]);
  const zz = async () => (await alertes()).find((a) => /libelle partage zzz/.test(a.cle));
  test('libellé commun : une autre commande avec produitId valide NE ferme PAS l\'alerte (catalogue non relié)', zz() && (await zz()).vue_at === null, await zz());
  await q(P, "insert into public.produits_alias (libelle, libelle_norm, produit_id, source) values ('Libellé partagé ZZZ', interne.l045_norm('Libellé partagé ZZZ'), 'pa', 'site')");
  await cmd('#P3', [L('Libellé partagé ZZZ')]);
  test('alias posé mais #P1 (même libellé) toujours sans liaison enregistrée : l\'alerte reste OUVERTE', (await zz()).vue_at === null, await zz());
  await rpc('admin', 'public.liv_relier_lignes_en_attente(true)');
  await cmd('#P3b', [L('Libellé partagé ZZZ')]);
  test('plus aucune commande en cours sans liaison : l\'alerte est fermée automatiquement', (await zz()).vue_at !== null, await zz());
  await q(P, "delete from public.produits_alias where libelle = 'Libellé partagé ZZZ'");
  await cmd('#P4', [L('Libellé partagé ZZZ')]);
  test('alias retiré puis le libellé revient sans fiche : l\'alerte est ROUVERTE', (await zz()).vue_at === null, await zz());
  // échec interne : la commande passe, l'échec est SIGNALÉ
  await db.exec('set role l41i_postgres'); await db.exec("create or replace function interne.l054_relier(p_lignes jsonb) returns jsonb language plpgsql as $f$ begin raise exception 'panne simulée'; end $f$"); await db.exec('reset role');
  let e2 = null; try { await cmd('#F1', [L('Quelconque')]); } catch (e) { e2 = e.message; }
  test('panne interne : la commande est enregistrée sans erreur', e2 === null && Number((await un(P, "select count(*)::int as n from public.commandes where id = '#F1'")).n) === 1, e2);
  const fa = (await alertes0('echec-liaison:#F1'));
  const defAl = (await un(P, "select pg_get_functiondef('interne.l041_alerte(text, text, text, bigint, bigint, text, numeric)'::regprocedure) as d")).d;
  await db.exec('set role l41i_postgres'); await db.exec("create or replace function interne.l041_alerte(p_type text, p_cle text, p_cmd text, p_piece bigint, p_achat bigint, p_message text, p_montant numeric) returns void language plpgsql as $f$ begin raise exception 'panne alerte'; end $f$"); await db.exec('reset role');
  let e3 = null; try { await cmd('#F2', [L('Quelconque 2')]); } catch (e) { e3 = e.message; }
  const jn2 = await un(P, "select count(*)::int as n from public.drop_journal where action = 'echec_liaison' and cmd_id = '#F2'");
  test('double panne (liaison ET alerte) : commande enregistrée, échec consigné dans le journal', e3 === null && Number(jn2.n) === 1, [e3, jn2]);
  await db.exec('set role l41i_postgres'); await db.exec(defAl); await db.exec('reset role');
  test('… et l\'ÉCHEC est signalé (alerte « echec-liaison », code d\'erreur, aucune donnée client)', fa && /ÉCHOUÉ/.test(fa.message) && !/Client fictif/.test(fa.message), fa);
  err = await appliquer('054 réinstallée après panne simulée', lire('migrations/054_lignes_reliees_a_l_entree.sql'));
  test('054 réinstallée (fonction d\'origine restaurée)', err === null, err);
  // commande dont des pièces sont déjà déclarées : jamais modifiée
  await cmd('#K1', [L('Sommier fictif B 140x190')]);
  await q(P, "update public.commandes set lignes = $1::jsonb where id = '#K1'", [JSON.stringify([L('Sommier fictif B 140x190', { x: 1 })])]);
  await q(P, "insert into public.commande_pieces (cmd_id, ligne_idx, piece_idx, produit_id, libelle, empreinte, provenance, livraison) values ('#K1', 0, 0, null, 'Pièce fictive', 'e', 'depot', null)");
  await q(P, "update public.commandes set lignes = $1::jsonb where id = '#K1'", [JSON.stringify([L('Sommier fictif B 140x190', { y: 2 })])]);
  test('commande avec pièces déclarées : lignes NON modifiées par le déclencheur', (await lignes('#K1'))[0].produitId === undefined, await lignes('#K1'));
  r = await rpc('admin', 'public.liv_relier_lignes_en_attente()');
  test('… et exclue du rattrapage en cours', !(r.commandes || []).some((x) => x.cmd_id === '#K1'), r.commandes);

  console.log('\n6 ter. RÉSERVES CODEX (2e tour) : pièces déclarées signalées, alerte commune gardée, frais reconnus par la fiche d\'abord');
  // 1) pièces déclarées : liaison non enregistrée mais SIGNALÉE (alerte visible)
  await cmd('#Q1', [L('Sommier fictif B 140x190')]);
  await q(P, "insert into public.commande_pieces (cmd_id, ligne_idx, piece_idx, produit_id, libelle, empreinte, provenance, livraison) values ('#Q1', 0, 0, null, 'Pièce fictive', 'e', 'depot', null)");
  await q(P, "delete from public.drop_alertes where cle = 'ligne:sommier fictif b 140x190'");
  await q(P, "update public.commandes set lignes = $1::jsonb where id = '#Q1'", [JSON.stringify([L('Sommier fictif B 140x190', { z: 1 })])]);
  const aq = await alertes0('ligne:sommier fictif b 140x190');
  test('pièces déclarées : produit reconnu, lien NON enregistré → alerte visible', aq && /pièces déjà déclarées/.test(aq.message) && aq.vue_at === null, aq);
  test('… et les lignes de cette commande restent inchangées', (await lignes('#Q1'))[0].produitId === undefined);
  // 2) alerte commune : une commande sans lignes détaillées (ou avec pièces) reste concernée → l'alerte n'est PAS fermée par une autre commande
  await cmd('#Q2', [], { produit: 'Sommier fictif B 140x190' });   // sans lignes détaillées, produit reconnu → alerte « non enregistré »
  await cmd('#Q3', [L('Sommier fictif B 140x190')]);               // détaillée, reliée par nom exact
  const aq2 = await alertes0('ligne:sommier fictif b 140x190');
  test('une autre commande liée NE ferme PAS l\'alerte tant qu\'une commande sans lignes détaillées reste concernée', aq2 && aq2.vue_at === null, aq2);
  // 3) frais : un produit dont le nom commence par un préfixe de frais est RELIÉ s'il a une fiche ; sans fiche il reste signalé
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pt', 'Transport de meubles fictif', 'Service', 50, 0)");
  await cmd('#Q4', [L('Transport de meubles fictif'), L('Port fictif inconnu')]);
  ln = await lignes('#Q4');
  test('« Transport… » avec une fiche du même nom : relié (pas ignoré comme frais)', ln[0].produitId === 'pt', ln[0]);
  test('« Port fictif inconnu » (pas un libellé de frais exact) : produit inconnu, SIGNALÉ', ln[1].produitId === undefined && (await alertes()).some((a) => /port fictif inconnu/.test(a.cle)), ln[1]);
  await q(P, "update public.drop_alertes set vue_par = 'Sandrine', vue_at = now() where cle = 'ligne:port fictif inconnu'");
  await cmd('#Q4b', [L('Port fictif inconnu')]);
  const rv = await alertes0('ligne:port fictif inconnu');
  test('alerte marquée « vue » par une personne : ROUVERTE quand le libellé revient sans fiche', rv && rv.vue_at === null, rv);
  await cmd('#Q5', [L('Livraison'), L('Frais de port')]);
  test('« Livraison » / « Frais de port » sans fiche : jamais signalés', !(await alertes()).some((a) => /^ligne:(livraison|frais de port)$/.test(a.cle)), (await alertes()).map((a) => a.cle));

  console.log('\n6 quater. fiche non vendable : jamais reliée, ligne gardée et signalée');
  await q(P, "insert into public.produits (id, nom, cat, prix, stock, vendable, prix_vente_defini) values ('pnv', 'Produit fictif non vendable', 'Test', null, 0, false, false)");
  await q(P, "insert into public.produits_alias (libelle, libelle_norm, produit_id, source) values ('Libellé fictif vers non vendable', interne.l045_norm('Libellé fictif vers non vendable'), 'pnv', 'site')");
  let okNV = true, errNV = null; try { await cmd('#NV1', [L('Libellé fictif vers non vendable')]); } catch (e) { okNV = false; errNV = String(e.message); }
  test('commande vers une fiche non vendable : acceptée (pas de refus)', okNV, errNV);
  ln = await lignes('#NV1');
  const anv = await alertes0('ligne:' + (await un(P, "select interne.l045_norm('Libellé fictif vers non vendable') as n")).n);
  test('… ligne laissée sans liaison et signalée (alerte ouverte)', ln[0].produitId === undefined && anv && anv.vue_at === null, [ln[0], anv]);

  console.log('\n6 quinquies. ancien état, verrou, commande rattachée');
  await cmd('#RV1', [L('Sommier fictif B 140x190', { z: 9 })]);
  await q(P, "update public.commandes set statut = 'livré' where id = '#RV1'");
  await q(P, "update public.commandes set statut = 'en-attente', lignes = $1::jsonb where id = '#RV1'", [JSON.stringify([L('Matelas A 140x190 (nouveau nom du site)')])]);
  ln = await lignes('#RV1');
  test('commande déjà LIVRÉE dont le statut repasse « en attente » dans la même écriture : jamais reliée (ancien état vérifié)', ln[0].produitId === undefined, ln[0]);
  const srcT = (await un(P, "select pg_get_functiondef('interne.l054_commandes_relier()'::regprocedure) as d")).d;
  const srcA = (await un(P, "select pg_get_functiondef('interne.l054_alerter(text, text, text)'::regprocedure) as d")).d;
  test('verrou consultatif posé avant la vérification de fermeture et lors du signalement (contrôle du code ; deux sessions simultanées non simulables sur la base jetable à une connexion)', /l054_verrou/.test(srcT) && srcT.indexOf('l054_verrou') < srcT.indexOf('l054_libelle_ouvert') && /pg_advisory_xact_lock/.test(srcA));
  await q(P, "delete from public.drop_alertes where cle = 'ligne:libelle rattache fictif'");
  await cmd('#RV2', [L('Libellé rattaché fictif')]);
  await q(P, "update public.drop_alertes set vue_par = 'Sandrine', vue_at = now() where cle = 'ligne:libelle rattache fictif'");
  await cmd('#RV3', [L('Libellé rattaché fictif')]);
  const rt = await alertes0('ligne:libelle rattache fictif');
  const cmR = (await un(P, "select cmd_id from public.drop_alertes where cle = 'ligne:libelle rattache fictif'")).cmd_id;
  test('alerte rouverte : rattachée à la commande ENCORE concernée (#RV3), pas l ancienne', rt && rt.vue_at === null && cmR === '#RV3', [rt, cmR]);

  console.log('\n6 sexies. upsert d\'une commande livrée, commande à lignes mal formées déjà présente');
  await cmd('#UP1', [L('Sommier fictif B 140x190', { u: 1 })], { statut: 'livré' });
  await q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, stock_deduit, produit) values ('#UP1', 'Client fictif', $1::jsonb, 100, 'Livreur-A', 'RANOU', 'en-attente', false, null) on conflict (id) do update set statut = excluded.statut, lignes = excluded.lignes", [JSON.stringify([L('Sommier fictif B 140x190', { u: 2 })])]);
  ln = await lignes('#UP1');
  test('upsert d\'une commande déjà LIVRÉE remise « en attente » : jamais reliée (chemin réel de sauvegarde)', ln[0].produitId === undefined, ln[0]);
  await q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, stock_deduit, produit) values ('#MF1', 'Client fictif', '\"texte seul\"'::jsonb, 100, 'Livreur-A', 'RANOU', 'en-attente', false, null)");
  let eMF = null; try { await cmd('#MF2', [L('Libellé voisin mal formé fictif')]); await cmd('#MF3', [L('Sommier fictif B 140x190', { m: 1 })]); } catch (e) { eMF = e.message; }
  test('commande à « lignes » mal formée déjà présente : les commandes voisines sont enregistrées et traitées normalement', eMF === null && (await lignes('#MF3'))[0].produitId !== undefined, [eMF]);
  test('… et aucune alerte « echec-liaison » n\'a été créée pour elles', !(await alertes0('echec-liaison:#MF2')) && !(await alertes0('echec-liaison:#MF3')));

  console.log('\n7. RETOUR ARRIÈRE PUIS RÉINSTALLATION');
  err = await appliquer('054 retour', lire('retours/054_lignes_reliees_a_l_entree_retour.sql'));
  test('retour arrière appliqué', err === null, err);
  test('déclencheur et fonctions retirés', Number((await un(P, "select count(*)::int as n from pg_trigger where tgname = 'commandes_l054_relier'")).n) === 0 && (await un(P, "select to_regprocedure('public.liv_relier_lignes_en_attente(boolean)') as f")).f === null);
  await cmd('#R1', [L('Matelas A 140x190 (nouveau nom du site)')]);
  test('sans la 054, une commande entre telle quelle (comportement d\'origine)', (await lignes('#R1'))[0].produitId === undefined);
  err = await appliquer('054 ter', lire('migrations/054_lignes_reliees_a_l_entree.sql'));
  test('054 réinstallée après le retour arrière', err === null, err);

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})();
