// Banc de test RÉEL de la migration 046 (correctifs du bénéfice GLS : reprise livraison ET retour, coût simplement inconnu repris
// de la source actuelle, événement de secours qui garde ce qui est disponible) sur une base PostgreSQL JETABLE, EN MÉMOIRE
// (@electric-sql/pglite 0.2.17). Rejoue TOUT le banc de la 045 avec la 046 appliquée (chaîne GLS entière), puis les cas de la 046,
// puis le retour arrière de la 046. Usage : node outils/test-046-pglite.js. VALEURS FICTIVES uniquement (dépôt PUBLIC).
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 046 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 045 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 046 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

// RELEVÉ, rôles et tables historiques : repris TELS QUELS du banc d'intégration de la 041 (texte entre deux repères)
const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 046 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { RELEVE, SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 046 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
  const db = new PGlite();
  const SESS = { admin: ['admin', ''], collab: ['collab', ''], livreur: ['livreur', 'livreur-a'], livreurB: ['livreur', 'livreur-b'], aucune: ['', ''] };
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
  // jour de PARIS (comme le déclencheur GLS) : le banc ne dépend plus de l'heure à laquelle il tourne (entre minuit et 1 h)
  const AUJ = (await db.query("select to_char((now() at time zone 'Europe/Paris')::date, 'YYYY-MM-DD') as d")).rows[0].d;
  const stock = async (id) => (await un(P, 'select stock from public.produits where id = $1', [id])).stock;
  const nb = async (sql, params) => Number((await un(P, 'select count(*)::int as n from ' + sql, params)).n);
  const interrupteur = (v) => q(P, "update public.parametres set valeur = $1 where cle = 'livreur_auto_actif'", [v]);
  const livrer = (qui, id) => echec(qui, "update public.commandes set statut = 'livré' where id = $1", [id]);
  const pieces = (id) => q(P, 'select * from public.commande_pieces where cmd_id = $1 order by id', [id]);
  const cmd = (id, lignes, prix, champs) => q(P, 'insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison) values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8)',
    [id, 'Client fictif', JSON.stringify(lignes), prix, (champs && champs.livreur !== undefined) ? champs.livreur : 'Livreur-A', (champs && champs.transporteur) || 'RANOU', (champs && champs.statut) || 'en-route', AUJ]);

  // =========================================================================================================================
  console.log('\n1. SCHÉMA RELEVÉ, MIGRATIONS EN SERVICE, 038b → 044, PUIS 045 (deux fois)');
  await db.exec(SQL_ROLES);
  await db.exec('set role l41i_postgres');
  await db.exec(SQL_BASE);
  const m019 = lireMigration('019_incident_cles_2026-09-27.sql');
  const iG = m019.indexOf('create or replace function public._garde_livreur_commandes()');
  const fG = m019.indexOf('for each row execute function public._garde_livreur_commandes();', iG);
  await db.exec(m019.slice(iG, fG) + 'for each row execute function public._garde_livreur_commandes();');
  // colonnes du suivi GLS et des litiges (migration 021 et antérieures, en service dans la vraie base)
  await db.exec('alter table public.commandes add column if not exists gls_livraison_etat text; alter table public.commandes add column if not exists gls_livraison_detail text; alter table public.commandes add column if not exists litige_statut text;');
  // commande GLS DÉJÀ livrée (suivi confirmé) AVANT la mise en ligne de la 045 : jamais comptée
  await db.exec(`insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, gls_livraison_etat) values
    ('#OLDGLS', 'Client fictif', '[{"produit":"Article fictif ancien","qte":1}]'::jsonb, 100, null, 'GLS', 'livré', to_char(current_date, 'YYYY-MM-DD'), 'livre')`);
  let arret = false;
  for (const m of ['004_add_composants_to_produits.sql', '020_depenses_livreur_restreint.sql', '024_stock_correspondance.sql', '025_stock_comptage_fiabilite.sql',
                   '031_ancienne_offre.sql', '038b_depenses_verrou_caisse_validee.sql', '039_arrivages_prix_revient.sql', '040_deduction_stock_serveur.sql',
                   '041_dropshipping_provenance.sql', '042_livre_garde_non_concernee.sql', '043_tournees_ordre_ecritures.sql', '044_livreur_automatique.sql',
                   '045_encaissements_gls.sql', '046_gls_correctifs.sql', '046_gls_correctifs.sql']) {
    let err = null; try { await db.exec(lireMigration(m)); } catch (e) { err = e.message; }
    if (m.startsWith('045') || m.startsWith('046') || err) test('migration ' + m + ' appliquée telle quelle', err === null, err);
    if (err) { arret = true; break; }
  }
  await db.exec('reset role');
  if (arret) { console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }
  test('réglages GLS (coût par colis, taux de charges GLS) présents et VIDES (aucune valeur dans le code)',
    (await un(P, "select string_agg(valeur, '|' order by cle) as v from public.parametres where cle in ('gls_cout_colis_ht', 'benefice_taux_charges_gls_pct')")).v === '|');

  // Données FICTIVES
  await q(P, `insert into public.produits (id, nom, cat, prix, stock, composants) values
    ('pm2', 'Matelas test 160', 'Matelas', 400, 2, null), ('ps2', 'Sommier test 160', 'Sommier', 150, 2, null),
    ('pe2', 'Ensemble test 160', 'Ensemble', 550, 0, '[{"id":"pm2","qte":1},{"id":"ps2","qte":1}]'),
    ('pd5', 'Article double', 'Accessoire', 30, 1, null), ('pd6', 'Article double', 'Accessoire', 30, 1, null)`);
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pm2', 100, 'CUMP'), ('ps2', 30, 'CUMP'), ('pd5', 5, 'CUMP')");
  await q('admin', "insert into public.fournisseurs (nom, adresse) values ('Fournisseur fictif', '1 rue Fictive')");
  const F = (await un(P, 'select id from public.fournisseurs')).id;
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $3, 160), ($2, $3, 10)', ['pm2', 'pd5', F]);
  await q(P, "update public.parametres set valeur = '10' where cle = 'benefice_taux_charges_pct'");

  // =========================================================================================================================
  console.log('\n2. COMMANDES DU SITE SANS IDENTIFIANT : plus de rapprochement approximatif quand l\'automatisme est allumé');
  test('interrupteur ÉTEINT : découpage de la 041 inchangé (nom approché « Matelas test » → la 1re fiche qui commence ainsi)',
    (await un(P, `select produit_id from interne.l041_decomposer('[{"produit":"Matelas test","qte":1}]'::jsonb, null, '1'::jsonb)`)).produit_id === 'pm2');
  await interrupteur('1');
  test('interrupteur ALLUMÉ : nom approché → AUCUNE fiche ; nom exact d\'une seule fiche → reliée ; identifiant → relié',
    (await un(P, `select produit_id from interne.l041_decomposer('[{"produit":"Matelas test","qte":1}]'::jsonb, null, '1'::jsonb)`)).produit_id === null
    && (await un(P, `select produit_id from interne.l041_decomposer('[{"produit":"Matelas test 160","qte":1}]'::jsonb, null, '1'::jsonb)`)).produit_id === 'pm2'
    && (await un(P, `select produit_id from interne.l041_decomposer('[{"produitId":"pm2","produit":"autre libellé","qte":1}]'::jsonb, null, '1'::jsonb)`)).produit_id === 'pm2');
  test('nom exact porté par DEUX fiches : pas de correspondance sûre', (await un(P, `select produit_id from interne.l041_decomposer('[{"produit":"Article double","qte":1}]'::jsonb, null, '1'::jsonb)`)).produit_id === null);
  await cmd('#S1', [{ produit: 'Matelas test', qte: 1 }], 480);
  await q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ('T1', 'Livreur-A', $1, 'en cours', $2::jsonb)", [AUJ, JSON.stringify([{ cmdId: '#S1', client: 'Client fictif' }])]);
  let L = await rpc('livreur', 'public.liv_liste_matin($1)', ['T1']);
  test('liste du matin : commande du site sans correspondance sûre → « À voir avec le bureau », ni dépôt ni achat',
    (L.a_regulariser || []).some((x) => x.cmd_id === '#S1') && !(L.depot || []).length && !(L.acheter || []).length, L);
  let e = await livrer('livreur', '#S1');
  const pS1 = await q(P, "select * from public.commande_pieces where cmd_id = '#S1'");
  test('« livré » : jamais bloquant, pièce « à régulariser », AUCUN achat, AUCUNE sortie de stock', e === null && pS1.length === 1 && pS1[0].produit_id === null
    && pS1[0].livraison === 'livree' && (await nb("public.achats_fournisseur where cmd_id = '#S1'")) === 0 && (await stock('pm2')) === 2
    && (await nb("public.drop_alertes where type = 'a_regulariser' and cmd_id = '#S1'")) === 1, { e, pS1 });

  // =========================================================================================================================
  console.log('\n2 bis. LIBELLÉS DE VENTE → FICHE (public.produits_alias) : reconnus avec certitude dès le premier coup');
  test('normalisation : casse, accents, espaces, tirets, « × »', (await un(P, "select interne.l045_norm('  MATELAS  Mémoire-de-forme 160×200 ') as n")).n === 'matelas memoire de forme 160x200');
  let rA = await rpc('livreur', 'public.liv_alias_enregistrer($1, $2, $3)', ['Matelas fictif LBC 160x200', 'pm2', 'lbc']);
  test('enregistrement d\'un libellé refusé au livreur ; table illisible et non modifiable hors administrateur', rA.erreur === 'admin_requis'
    && (await q('livreur', 'select * from public.produits_alias')).length === 0
    && /row-level security|violates/.test((await echec('collab', "insert into public.produits_alias (libelle, libelle_norm, produit_id) values ('x', 'x', 'pm2')")) || ''));
  rA = await rpc('admin', 'public.liv_alias_enregistrer($1, $2, $3)', ['Matelas fictif LBC 160x200', 'pm2', 'lbc']);
  test('administrateur : libellé enregistré (sans SQL, par la fonction de l\'écran), journalisé', rA.ok && (await nb("public.drop_journal where action = 'alias_insert'")) === 1);
  // (PR 34, h) écriture et suppression DIRECTES par l'administrateur : journalisées aussi
  const idAl = (await un(P, "select id from public.produits_alias where libelle = 'Matelas fictif LBC 160x200'")).id;
  await q('admin', "update public.produits_alias set source = 'site' where id = $1", [idAl]);
  await q('admin', "insert into public.produits_alias (libelle, libelle_norm, produit_id) values ('Libellé fictif à retirer', 'x', 'pm2')");
  await q('admin', "delete from public.produits_alias where libelle = 'Libellé fictif à retirer'");
  test('écriture et suppression DIRECTES d\'un libellé : journalisées (qui, avant, après)', (await nb("public.drop_journal where action = 'alias_update'")) === 1
    && (await nb("public.drop_journal where action = 'alias_delete' and details -> 'ancien' ->> 'libelle' = 'Libellé fictif à retirer'")) === 1);
  test('rapprochement : libellé connu (autre casse, tirets, ×) → la fiche, dès le premier coup', (await un(P,
    `select produit_id from interne.l041_decomposer('[{"produit":"MATELAS fictif - lbc 160×200","qte":1}]'::jsonb, null, '1'::jsonb)`)).produit_id === 'pm2');
  await cmd('#S3', [{ produit: 'Matelas fictif TikTok', qte: 1 }], 480);
  let LR = await rpc('admin', 'public.liv_libelles_a_relier()');
  test('écran : libellés sans correspondance sûre listés (dont « Matelas fictif TikTok »), refusé hors administrateur',
    LR.ok && LR.libelles.some((x) => x.libelle === 'Matelas fictif TikTok') && (await rpc('livreur', 'public.liv_libelles_a_relier()')).erreur === 'admin_requis', LR);
  await rpc('admin', 'public.liv_alias_enregistrer($1, $2, $3)', ['Matelas fictif TikTok', 'pm2', 'tiktok']);
  LR = await rpc('admin', 'public.liv_libelles_a_relier()');
  test('régularisation mémorisée : le libellé n\'est plus « à relier », et la commande se découpe sur la fiche',
    !LR.libelles.some((x) => x.libelle === 'Matelas fictif TikTok')
    && (await un(P, "select produit_id from interne.l041_decomposer((select lignes from public.commandes where id = '#S3'), null, '1'::jsonb)")).produit_id === 'pm2', LR);
  await interrupteur('0');
  test('interrupteur éteint : le libellé connu est aussi consulté en premier', (await un(P,
    `select produit_id from interne.l041_decomposer('[{"produit":"matelas fictif tiktok","qte":1}]'::jsonb, null, '1'::jsonb)`)).produit_id === 'pm2');
  await interrupteur('1');

  // =========================================================================================================================
  console.log('\n3. UNITÉ DU CAMION AU LIBELLÉ AMBIGU : jamais reprise, et décomptée (jamais servie deux fois)');
  await q(P, "insert into public.stock_camion (livreur, produit_libelle, quantite, source_cmd_id, charge_at, status) values ('Livreur-A', 'Article double', 1, '#X0', now() - interval '1 day', 'en_camion')");
  await cmd('#D5', [{ produitId: 'pd5', qte: 1 }], 36);
  e = await livrer('livreur', '#D5');
  const pD5 = (await q(P, "select * from public.commande_pieces where cmd_id = '#D5'"))[0];
  test('stock 1 + 1 unité au libellé ambigu dans le camion : pas « Déjà dans le camion », pas le dépôt (l\'unité est peut-être celle-là) → achat ; alerte « à rattacher »',
    e === null && pD5.provenance === 'fournisseur' && (await stock('pd5')) === 1 && (await nb("public.drop_alertes where cle like 'camion_ambigu:%'")) === 1, { e, pD5 });

  // =========================================================================================================================
  // (PR 34, 6e avis, 3) la lecture n'écrit rien : régularisation EXPLICITE (administrateur) puis lecture
  const lireRegul = async () => { await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]); return rpc('admin', 'public.liv_benefice_jour($1)', [AUJ]); };
  console.log('\n4. BÉNÉFICE GLS : jour de la livraison confirmée par le suivi, taux de charges GLS distinct, coût par colis');
  await cmd('#G1', [{ produitId: 'pe2', qte: 1 }], 600, { transporteur: 'GLS', livreur: '' });
  await cmd('#G2', [{ produitId: 'pm2', qte: 1 }], 480, { transporteur: 'GLS', livreur: '' });
  let B = await lireRegul();
  test('colis pas encore livrés : « En route GLS », hors bénéfice', B.ok && B.gls_en_route.nombre === 2 && Number(B.gls_en_route.vente_ttc) === 1080 && (B.gls || []).length === 0, B.gls_en_route);
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#G1'");   // relevé du suivi (gls-sync, serveur)
  test('livraison confirmée par le suivi : événement « livre » du jour (une seule fois, même relevé plusieurs fois)',
    (await nb("public.gls_benefice_evenements where cmd_id = '#G1' and nature = 'livre'")) === 1
    && (await q(P, "update public.commandes set gls_livraison_detail = 'x' where id = '#G1' returning id")).length === 1
    && (await nb("public.gls_benefice_evenements where cmd_id = '#G1'")) === 1);
  B = await lireRegul();
  let g1 = (B.gls || []).find((x) => x.cmd_id === '#G1');
  test('taux de charges GLS NON renseigné : bénéfice GLS « réglage manquant » (jamais le taux de nos livreurs), non compté',
    g1 && g1.benefice === null && g1.etat === 'reglage_manquant' && B.reglage_gls_manquant === true, g1);
  await q(P, "update public.parametres set valeur = '5' where cle = 'benefice_taux_charges_gls_pct'");
  B = await lireRegul();
  g1 = (B.gls || []).find((x) => x.cmd_id === '#G1');
  test('coût par colis NON renseigné : « non calculé » (reglage_gls_manquant)', g1 && g1.benefice === null && g1.etat === 'reglage_gls_manquant', g1);
  await q(P, "update public.parametres set valeur = '12' where cle = 'gls_cout_colis_ht'");
  B = await lireRegul();
  g1 = (B.gls || []).find((x) => x.cmd_id === '#G1');
  test('#G1 (ensemble = 2 colis) : 600 TTC ÷ 1,2 × 0,95 − (100 + 30) − 2 × 12 = 321', g1 && g1.colis === 2 && g1.gls_ht === 24 && g1.benefice === 321, g1);
  test('page Encaissements : charges déduites (taux GLS) et nombre de livraisons renvoyés', B.livraisons >= 2 && B.charges_ht !== null && B.charges_ht >= 25, { c: B.charges_ht, l: B.livraisons });
  const total1 = B.benefice;
  await q(P, "update public.commandes set litige_statut = 'ouvert' where id = '#G1'");
  B = await lireRegul();
  test('litige ouvert APRÈS la livraison : retiré le jour où on l\'apprend (ligne −321)', (B.gls || []).some((x) => x.cmd_id === '#G1' && x.gls === 'retour' && x.benefice === -321)
    && Math.abs(B.benefice - (total1 - 321)) < 0.005, B.gls);
  test('bénéfice refusé hors administrateur', (await rpc('livreur', 'public.liv_benefice_jour($1)', [AUJ])).erreur === 'admin_requis');
  await q(P, "update public.commandes set gls_livraison_detail = 'relu après la 045' where id = '#OLDGLS'");
  B = await lireRegul();
  test('commande GLS déjà livrée AVANT la 045 (créée avant, relue après) : aucun événement, jamais comptée',
    (await nb("public.commandes where id = '#OLDGLS'")) === 1 && (await nb("public.gls_benefice_evenements where cmd_id = '#OLDGLS'")) === 0 && !(B.gls || []).some((x) => x.cmd_id === '#OLDGLS'));

  console.log('\n5. PR 34 : valeurs FIGÉES à la livraison GLS, litige ROUVERT après clôture');
  await cmd('#G3', [{ produitId: 'pm2', qte: 1 }], 480, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#G3'");
  B = await lireRegul();
  const g3a = (B.gls || []).find((x) => x.cmd_id === '#G3' && x.gls === 'livre');
  test('#G3 : 480 ÷ 1,2 × 0,95 − 100 − 12 = 268 (figé à la livraison)', g3a && g3a.benefice === 268 && g3a.fige === true, g3a);
  await q(P, "update public.parametres set valeur = '50' where cle = 'gls_cout_colis_ht'");
  await q(P, "update public.produits_revient set prix_revient_ht = 300 where produit_id = 'pm2'");
  await q(P, "update public.commandes set prix = 1 where id = '#G3'");
  B = await lireRegul();
  const g3b = (B.gls || []).find((x) => x.cmd_id === '#G3' && x.gls === 'livre');
  test('prix, coût et coût par colis changés APRÈS la livraison : bénéfice du jour INCHANGÉ (268)', g3b && g3b.benefice === 268, g3b);
  await q(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#G3'");
  B = await lireRegul();
  test('retour : retiré avec les valeurs FIGÉES de sa livraison (−268), pas les valeurs actuelles', (B.gls || []).some((x) => x.cmd_id === '#G3' && x.gls === 'retour' && x.benefice === -268), B.gls);
  await cmd('#G5', [{ produitId: 'pm2', qte: 1 }], 480, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set litige_statut = 'ouvert' where id = '#G5'");
  await q(P, "update public.commandes set litige_statut = 'clos' where id = '#G5'");
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#G5'");
  await q(P, "update public.commandes set litige_statut = 'ouvert' where id = '#G5'");
  test('litige ROUVERT après clôture, après la livraison : retiré du bénéfice (événement « retour »)',
    (await nb("public.gls_benefice_evenements where cmd_id = '#G5' and nature = 'retour'")) === 1, await q(P, "select nature from public.gls_benefice_evenements where cmd_id = '#G5'"));

  console.log('\n6. PR 34 (2e avis) : taux de nos livreurs vide ; livraison GLS à coût inconnu complétée UNE fois ; retour arrière');
  await q(P, "update public.parametres set valeur = '' where cle = 'benefice_taux_charges_pct'");
  B = await lireRegul();
  const sommeGls = (B.gls || []).filter((x) => x.benefice !== null).reduce((s2, x) => s2 + x.benefice, 0);
  test('taux de NOS livreurs vide : la part GLS calculée s\'affiche quand même (bénéfice partiel, avertissement)',
    B.benefice !== null && Math.abs(B.benefice - sommeGls) < 0.005 && B.benefice_partiel === true && B.reglage_manquant === true, { b: B.benefice, sommeGls });
  await q(P, "update public.parametres set valeur = '10' where cle = 'benefice_taux_charges_pct'");
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pz6', 'Article fictif sans coût', 'Accessoire', 60, 0)");
  await q(P, "update public.parametres set valeur = '12' where cle = 'gls_cout_colis_ht'");
  await cmd('#G6', [{ produitId: 'pz6', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#G6'");
  await q(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#G6'");
  B = await lireRegul();
  const g6 = (B.gls || []).filter((x) => x.cmd_id === '#G6');
  test('livraison puis retour à coût INCONNU : « incomplet » des deux côtés, rien compté, vente et colis figés',
    g6.length === 2 && g6.every((x) => x.benefice === null && x.etat === 'incomplet' && x.vente_ht === 100 && x.colis === 1), g6);
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pz6', 20, 'CUMP')");
  B = await lireRegul();
  let g6b = (B.gls || []).filter((x) => x.cmd_id === '#G6');
  test('coût connu ensuite : complété UNE fois — livraison +63 (100 × 0,95 − 20 − 12), retour −63, mêmes valeurs',
    g6b.length === 2 && g6b.some((x) => x.gls === 'livre' && x.benefice === 63) && g6b.some((x) => x.gls === 'retour' && x.benefice === -63), g6b);
  await q(P, "update public.produits_revient set prix_revient_ht = 90 where produit_id = 'pz6'");
  await q(P, "update public.parametres set valeur = '40' where cle = 'gls_cout_colis_ht'");
  B = await lireRegul();
  g6b = (B.gls || []).filter((x) => x.cmd_id === '#G6');
  test('valeurs complétées FIGÉES : coût et coût par colis changés ensuite → inchangé (+63 / −63)',
    g6b.some((x) => x.gls === 'livre' && x.benefice === 63) && g6b.some((x) => x.gls === 'retour' && x.benefice === -63), g6b);

  console.log('\n7. PR 34 (3e avis) : réglages conservés avant régularisation, coût inconnu chez nos livreurs, livraison + litige ensemble');
  await q(P, "update public.parametres set valeur = '12' where cle = 'gls_cout_colis_ht'");
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pz7', 'Article fictif sans coût 7', 'Accessoire', 60, 0)");
  await cmd('#G7', [{ produitId: 'pz7', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#G7'");
  B = await lireRegul();   // lecture pendant que le coût est inconnu
  await q(P, "update public.parametres set valeur = '40' where cle = 'gls_cout_colis_ht'");   // réglage modifié AVANT la régularisation
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pz7', 20, 'CUMP')");
  B = await lireRegul();
  const g7 = (B.gls || []).find((x) => x.cmd_id === '#G7');
  test('coût par colis connu à la livraison CONSERVÉ jusqu\'à la régularisation (12, pas 40) : 100 × 0,95 − 20 − 12 = 63', g7 && g7.benefice === 63 && g7.gls_ht === 12, g7);
  test('commande de nos livreurs au coût inconnu : bénéfice signalé PARTIEL (taux renseigné)', B.reglage_manquant === false && B.benefice_partiel === true
    && (B.commandes || []).some((x) => x.etat === 'incomplet'), { p: B.benefice_partiel });
  await q(P, "update public.parametres set valeur = '12' where cle = 'gls_cout_colis_ht'");

  await cmd('#G8', [{ produitId: 'pm2', qte: 1 }], 480, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré', litige_statut = 'ouvert' where id = '#G8'");
  test('livraison ET litige dans la même écriture : DEUX événements (livre puis retour, mêmes valeurs)',
    (await q(P, "select string_agg(nature, ',' order by id) as n from public.gls_benefice_evenements where cmd_id = '#G8'"))[0].n === 'livre,retour'
    && (await nb("public.gls_benefice_evenements where cmd_id = '#G8' and nature = 'retour' and vente_ht = 400")) === 1);

  console.log('\n8. PR 34 (4e avis) : colis d\'un article non reconnu, litige ouvert avant la livraison, colis en route, compléments journalisés');
  await cmd('#G9', [{ produit: 'Ensemble fictif inconnu', qte: 1 }], 600, { transporteur: 'GLS', livreur: '' });
  B = await lireRegul();
  test('« En route GLS » : colis comptés, commande à l\'article non reconnu à part', B.gls_en_route.colis >= 1 && B.gls_en_route.colis_inconnus === 1, B.gls_en_route);
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#G9'");
  const e9 = await un(P, "select colis, etat from public.gls_benefice_evenements where cmd_id = '#G9'");
  test('article non reconnu à la livraison : nombre de colis INCONNU (jamais un repli figé à 1), « incomplet »', e9.colis === null && e9.etat === 'incomplet', e9);
  await rpc('admin', 'public.liv_alias_enregistrer($1, $2, $3)', ['Ensemble fictif inconnu', 'pe2', 'site']);
  const j0 = await nb("public.drop_journal where action = 'gls_benefice_complete'");
  B = await lireRegul();
  const g9 = (B.gls || []).find((x) => x.cmd_id === '#G9');
  test('article reconnu ensuite (libellé relié) : colis complétés (ensemble = 2), bénéfice calculé et figé', g9 && g9.colis === 2 && g9.benefice !== null, g9);
  test('la lecture du bénéfice n\'écrit jamais sans trace : complément JOURNALISÉ (avant / après)', (await nb("public.drop_journal where action = 'gls_benefice_complete'")) > j0
    && (await nb("public.drop_journal where action = 'gls_benefice_complete' and cmd_id = '#G9' and details -> 'apres' ->> 'colis' = '2'")) >= 1);
  await cmd('#G10', [{ produitId: 'pm2', qte: 1 }], 480, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set litige_statut = 'ouvert' where id = '#G10'");
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#G10'");
  test('litige DÉJÀ ouvert quand la livraison est confirmée : livraison puis retour (vente retirée)',
    (await q(P, "select string_agg(nature, ',' order by id) as n from public.gls_benefice_evenements where cmd_id = '#G10'"))[0].n === 'livre,retour');
  // (PR 34, 5e avis, 1) plusieurs lectures AVANT la saisie du coût : toujours « incomplet », puis régularisation possible
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pz11', 'Article fictif sans coût 11', 'Accessoire', 60, 0)");
  await cmd('#G11', [{ produitId: 'pz11', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#G11'");
  let etats11 = [];
  for (let k = 0; k < 3; k++) { await rpc('admin', 'public.liv_benefice_jour($1)', [AUJ]); etats11.push((await un(P, "select etat, benefice, cout_inconnu from public.gls_benefice_evenements where cmd_id = '#G11'"))); }
  test('trois lectures avant la saisie du coût : toujours « incomplet », bénéfice vide, coût inconnu gardé', etats11.every((x) => x.etat === 'incomplet' && x.benefice === null && x.cout_inconnu > 0), etats11);
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pz11', 20, 'CUMP')");
  B = await lireRegul();
  const g11 = (B.gls || []).find((x) => x.cmd_id === '#G11');
  test('coût saisi ensuite : régularisation faite (bénéfice calculé)', g11 && g11.benefice !== null && g11.etat !== 'incomplet', g11);

  console.log('\n9. PR 34 (6e avis) : la lecture n\'écrit rien ; régularisation explicite ; coûts gardés pièce par pièce');
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pz12', 'Article fictif sans coût 12', 'Accessoire', 60, 0)");
  await q(P, "update public.produits_revient set prix_revient_ht = 300 where produit_id = 'pm2'");
  await cmd('#G12', [{ produitId: 'pm2', qte: 1 }, { produitId: 'pz12', qte: 1 }], 720, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#G12'");
  await q(P, "update public.produits_revient set prix_revient_ht = 999 where produit_id = 'pm2'");   // coût CONNU qui change ensuite
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pz12', 10, 'CUMP')");
  const avantLecture = JSON.stringify(await q(P, 'select * from public.gls_benefice_evenements order by id'));
  const jAvant = await nb('public.drop_journal');
  await rpc('admin', 'public.liv_benefice_jour($1)', [AUJ]);
  test('une LECTURE du bénéfice ne modifie rien (événements et journal identiques)',
    JSON.stringify(await q(P, 'select * from public.gls_benefice_evenements order by id')) === avantLecture && (await nb('public.drop_journal')) === jAvant);
  test('régularisation réservée à l\'administrateur', (await rpc('livreur', 'public.liv_gls_regulariser($1)', [AUJ])).erreur === 'admin_requis');
  const rg = await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const e12 = await un(P, "select cout_ht, cout_inconnu from public.gls_benefice_evenements where cmd_id = '#G12' and nature = 'livre'");
  test('régularisation EXPLICITE, journalisée ; coût de la pièce déjà connue GARDÉ (300, pas 999) + pièce complétée (10) = 310', rg.ok
    && Number(e12.cout_ht) === 310 && e12.cout_inconnu === 0 && (await nb("public.drop_journal where action = 'gls_regularisation'")) >= 1, { rg, e12 });

  console.log('\n10. PR 34 (7e avis) : régularisation depuis les lignes FIGÉES ; réglage manquant chez nos livreurs compté');
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pz13', 'Article fictif sans coût 13', 'Accessoire', 60, 0)");
  await cmd('#G13', [{ produitId: 'pm2', qte: 1 }, { produitId: 'pz13', qte: 1 }], 720, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#G13'");   // pm2 figé à 999
  await q('admin', "update public.commandes set lignes = $1::jsonb where id = '#G13'", [JSON.stringify([{ produitId: 'ps2', qte: 1 }])]);   // commande MODIFIÉE ensuite
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pz13', 10, 'CUMP')");
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const e13 = await un(P, "select cout_ht, cout_inconnu, colis from public.gls_benefice_evenements where cmd_id = '#G13' and nature = 'livre'");
  test('commande modifiée AVANT la régularisation : coût repris des lignes FIGÉES (999 + 10 = 1 009), jamais de la commande actuelle (30)',
    Number(e13.cout_ht) === 1009 && e13.cout_inconnu === 0 && e13.colis === 2, e13);
  await q(P, "update public.parametres set valeur = '' where cle = 'benefice_taux_charges_pct'");
  B = await rpc('admin', 'public.liv_benefice_jour($1)', [AUJ]);
  const nonComptees = (B.commandes || []).filter((x) => x.benefice === null).length;
  test('taux de nos livreurs vide : chaque commande non calculée est COMPTÉE et annoncée (jamais « 0 incomplète »)',
    nonComptees > 0 && B.commandes_incompletes >= nonComptees && (B.commandes || []).some((x) => x.etat === 'reglage_manquant'), { inc: B.commandes_incompletes, nonComptees });
  await q(P, "update public.parametres set valeur = '10' where cle = 'benefice_taux_charges_pct'");

  console.log('\n11. PR 34 (9e avis) : le suivi GLS ne bloque JAMAIS une livraison ; coûts figés = coûts utilisés (fournisseur connu + inconnu)');
  await cmd('#G15', [{ produitId: 'pm2', qte: 60 }], 9000, { transporteur: 'GLS', livreur: '' });
  e = await echec(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#G15'");
  const e15 = await un(P, "select etat, cout_inconnu from public.gls_benefice_evenements where cmd_id = '#G15'");
  test('quantité hors bornes : livraison ENREGISTRÉE, événement « incomplet » (coût inconnu), aucune erreur', e === null
    && (await un(P, "select statut from public.commandes where id = '#G15'")).statut === 'livré' && e15 && e15.etat === 'incomplet' && e15.cout_inconnu > 0, { e, e15 });
  await contexte(P); await db.exec(`create function public.test_panne_gls() returns trigger language plpgsql as $$ begin if new.cmd_id = '#G16' then raise exception 'panne simulée'; end if; return new; end $$;
    create trigger test_panne_gls before insert on public.gls_benefice_evenements for each row execute function public.test_panne_gls();`); await db.exec('reset role');
  await cmd('#G16', [{ produitId: 'pm2', qte: 1 }], 480, { transporteur: 'GLS', livreur: '' });
  e = await echec(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#G16'");
  test('erreur imprévue dans le suivi GLS : la mise à jour de livraison PASSE quand même, anomalie journalisée et alertée', e === null
    && (await un(P, "select statut from public.commandes where id = '#G16'")).statut === 'livré'
    && (await nb("public.drop_alertes where type = 'a_regulariser' and cle = 'gls_suivi:#G16'")) === 1 && (await nb("public.drop_journal where action = 'gls_suivi_erreur' and cmd_id = '#G16'")) === 1, e);
  await q(P, 'drop trigger test_panne_gls on public.gls_benefice_evenements');
  // coût FOURNISSEUR connu (achat payé, pièce découpée) + coût inconnu : figés tels qu'utilisés, seul l'inconnu est complété
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pf1', 'Article fictif fournisseur', 'Accessoire', 60, 0), ('pz14', 'Article fictif sans coût 14', 'Accessoire', 60, 0)");
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pf1', 5, 'CUMP')");
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $2, 20)', ['pf1', F]);
  await q('admin', "insert into public.drop_produits (produit_id, actif, motif) values ('pf1', true, 'essai fictif')");
  await interrupteur('0');
  await cmd('#G14', [{ produitId: 'pf1', qte: 1 }, { produitId: 'pz14', qte: 1 }], 240, { transporteur: 'GLS', livreur: '' });
  const pc14 = (await rpc('admin', 'public.drop_pieces($1)', ['#G14'])).pieces;
  await rpc('admin', 'public.drop_declarer($1, $2, $3, null)', [pc14[0].id, 'fournisseur', F]);
  const ep = await rpc('admin', 'public.drop_enlever_payer($1, $2, $3, $4)', [pc14[0].id, 24, 'especes', null]);
  await rpc('admin', 'public.drop_declarer($1, $2, null, null)', [pc14[1].id, 'depot']);
  await interrupteur('1');
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#G14'");
  const e14a = await un(P, "select cout_ht, cout_inconnu from public.gls_benefice_evenements where cmd_id = '#G14' and nature = 'livre'");
  test('livraison : coût fournisseur EFFECTIVEMENT payé figé (20 HT, pas le revient 5), coût inconnu noté', ep.ok && Number(e14a.cout_ht) === 20 && e14a.cout_inconnu === 1, { ep, e14a });
  await q(P, "update public.produits_revient set prix_revient_ht = 999 where produit_id = 'pf1'");
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pz14', 7, 'CUMP')");
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const e14b = await un(P, "select cout_ht, cout_inconnu from public.gls_benefice_evenements where cmd_id = '#G14' and nature = 'livre'");
  test('régularisation : seul l\'inconnu est complété (20 + 7 = 27), le coût fournisseur figé ne change pas', Number(e14b.cout_ht) === 27 && e14b.cout_inconnu === 0, e14b);

  console.log('\n12. PR 34 (10e avis) : achats corrigés / annulés = même coût que le bénéfice ; reprise après panne ; quantités conservées');
  // achat CORRIGÉ (puis annulé) APRÈS le « livré » et AVANT la confirmation GLS : le coût figé est celui du bénéfice (une seule source)
  const achatPaye = async (id) => {
    await interrupteur('0');
    await cmd(id, [{ produitId: 'pf1', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
    const pcs = (await rpc('admin', 'public.drop_pieces($1)', [id])).pieces;
    await rpc('admin', 'public.drop_declarer($1, $2, $3, null)', [pcs[0].id, 'fournisseur', F]);
    await rpc('admin', 'public.drop_enlever_payer($1, $2, $3, $4)', [pcs[0].id, 24, 'especes', null]);
    const cf = await rpc('admin', 'public.drop_confirmer_livraison($1, $2::jsonb)', [id, JSON.stringify([{ id: pcs[0].id, livree: true }])]);   // coût FIGÉ (pieces_couts)
    await interrupteur('1');
    await q(P, "update public.commandes set statut = 'livré' where id = $1", [id]);
    if (!cf.ok || (await nb('public.pieces_couts where piece_id = $1', [pcs[0].id])) !== 1) console.log('  (coût non figé : ' + JSON.stringify(cf) + ')');
    const a = (await un(P, 'select achat_id from public.commande_pieces where id = $1', [pcs[0].id])).achat_id;
    await q(P, "update public.achats_fournisseur set paye_par = 'auto:essai' where id = $1", [a]);
    return a;
  };
  const a17 = await achatPaye('#G17');
  const r17 = await rpc('admin', 'public.liv_achat_auto_corriger($1, $2, $3)', [a17, 30, 'essai fictif corrigé']);
  await q(P, "update public.commandes set gls_livraison_etat = 'livre' where id = '#G17'");
  const e17 = await un(P, "select cout_ht, cout_inconnu, etat from public.gls_benefice_evenements where cmd_id = '#G17' and nature = 'livre'");
  const b17 = await un(P, "select interne.l045_benefice_cmd('#G17', 0, 0) as b");
  test('achat CORRIGÉ (30 TTC = 25 HT) : coût figé 25, identique au bénéfice (une seule source)', r17.ok && e17 && Number(e17.cout_ht) === 25 && e17.cout_inconnu === 0
    && Number(b17.b.cout_ht) === 25, { r17, e17, b: b17.b.cout_ht });
  const a18 = await achatPaye('#G18');
  const r18 = await rpc('admin', 'public.liv_achat_auto_annuler($1, $2)', [a18, 'essai fictif annulé']);
  await q(P, "update public.commandes set gls_livraison_etat = 'livre' where id = '#G18'");
  const e18 = await un(P, "select cout_ht, cout_inconnu, etat, benefice from public.gls_benefice_evenements where cmd_id = '#G18' and nature = 'livre'");
  const b18 = await un(P, "select interne.l045_benefice_cmd('#G18', 0, 0) as b");
  test('achat ANNULÉ : coût INCONNU, livraison « incomplet », rien compté, comme le bénéfice', r18.ok && e18 && e18.cout_inconnu === 1 && Number(e18.cout_ht) === 0
    && e18.etat === 'incomplet' && e18.benefice === null && b18.b.cout_inconnu === 1 && Number(b18.b.cout_ht) === 0, { r18, e18, b: b18.b });
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  test('achat annulé : la régularisation ne le remplace PAS par un autre coût (reste inconnu)',
    (await un(P, "select cout_inconnu from public.gls_benefice_evenements where cmd_id = '#G18' and nature = 'livre'")).cout_inconnu === 1);
  // panne : événement GLS NON écrit (#G16, section 11) → reprise EXPLICITE depuis l'alerte, journalisée
  test('panne : aucun événement écrit pour #G16, alerte ouverte', (await nb("public.gls_benefice_evenements where cmd_id = '#G16'")) === 0
    && (await nb("public.drop_alertes where cle = 'gls_suivi:#G16' and vue_at is null")) === 1);
  const rL = await rpc('livreur', 'public.liv_gls_reprendre($1)', ['#G16']);
  const r16 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#G16']);
  const e16 = await un(P, "select jour, etat, colis from public.gls_benefice_evenements where cmd_id = '#G16' and nature = 'livre'");
  test('reprise : refusée au livreur ; administrateur → livraison inscrite (même calcul), journalisée, alerte close', rL.ok === false && rL.erreur === 'admin_requis'
    && r16.ok && e16 && e16.colis === 1 && (await nb("public.drop_journal where action = 'gls_suivi_repris' and cmd_id = '#G16'")) === 1
    && (await nb("public.drop_alertes where cle = 'gls_suivi:#G16' and vue_at is null")) === 0, { rL, r16, e16 });
  const r16b = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#G16']);
  test('reprise répétée : rien de plus (une seule livraison)', r16b.ok && r16b.deja === true && (await nb("public.gls_benefice_evenements where cmd_id = '#G16'")) === 1, r16b);
  // ligne inconnue à PLUSIEURS unités, et ligne impossible à découper (hors bornes) : quantités conservées à la reprise
  await cmd('#G20', [{ produit: 'Libellé fictif inconnu vingt', qte: 3 }], 300, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#G20'");
  const e20a = await un(P, "select cout_inconnu, colis, etat from public.gls_benefice_evenements where cmd_id = '#G20' and nature = 'livre'");
  await rpc('admin', 'public.liv_alias_enregistrer($1, $2, $3)', ['Libellé fictif inconnu vingt', 'pz14', 'essai']);
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const e20b = await un(P, "select cout_ht, cout_inconnu, colis from public.gls_benefice_evenements where cmd_id = '#G20' and nature = 'livre'");
  test('ligne inconnue × 3 : 3 coûts inconnus, puis libellé relié → 3 × 7 = 21, 3 colis', e20a.etat === 'incomplet' && e20a.cout_inconnu === 3
    && Number(e20b.cout_ht) === 21 && e20b.cout_inconnu === 0 && e20b.colis === 3, { e20a, e20b });
  const rev2 = Number((await un(P, "select prix_revient_ht from public.produits_revient where produit_id = 'pm2'")).prix_revient_ht);
  const e15b = await un(P, "select cout_ht, cout_inconnu, colis, couts_pieces from public.gls_benefice_evenements where cmd_id = '#G15' and nature = 'livre'");
  test('ligne hors bornes (× 60) : quantité CONSERVÉE, complétée à 60 × le coût unitaire, 60 colis', rev2 > 0 && Number(e15b.cout_ht) === 60 * rev2
    && e15b.cout_inconnu === 0 && e15b.colis === 60 && e15b.couts_pieces[0].qte === 60, { rev2, e15b });

  console.log('\n13. MIGRATION 046 : reprise livraison ET retour ; coût simplement inconnu ; événement de secours');
  await q(P, "update public.parametres set valeur = '5' where cle = 'benefice_taux_charges_gls_pct'");
  await q(P, "update public.parametres set valeur = '12' where cle = 'gls_cout_colis_ht'");
  const panne = async (cond) => { await contexte(P); await db.exec(`create or replace function public.test_panne_046() returns trigger language plpgsql as $$ begin if ${cond} then raise exception 'panne simulée 046'; end if; return new; end $$;
    drop trigger if exists test_panne_046 on public.gls_benefice_evenements;
    create trigger test_panne_046 before insert on public.gls_benefice_evenements for each row execute function public.test_panne_046();`); await db.exec('reset role'); };
  const sansPanne = () => q(P, 'drop trigger if exists test_panne_046 on public.gls_benefice_evenements');
  // 1) RETOUR non écrit (livraison déjà inscrite) : la reprise le répare avant de fermer l'alerte
  await cmd('#H1', [{ produitId: 'ps2', qte: 1 }], 240, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#H1'");
  await panne("new.cmd_id = '#H1' and new.nature = 'retour'");
  e = await echec(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#H1'");
  await sansPanne();
  test('retour non écrit (panne) : commande mise à jour, alerte ouverte, aucun retour', e === null
    && (await nb("public.gls_benefice_evenements where cmd_id = '#H1' and nature = 'retour'")) === 0
    && (await nb("public.drop_alertes where cle = 'gls_suivi:#H1' and vue_at is null")) === 1, e);
  const rh1 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#H1']);
  const h1 = await q(P, "select nature, vente_ht, cout_ht, benefice from public.gls_benefice_evenements where cmd_id = '#H1' order by id");
  test('reprise : RETOUR réparé (mêmes valeurs que la livraison), journalisé, puis alerte fermée', rh1.ok && rh1.retour_cree === true && rh1.livraison_creee === false
    && h1.length === 2 && h1[1].nature === 'retour' && h1[1].vente_ht === h1[0].vente_ht && h1[1].benefice === h1[0].benefice
    && (await nb("public.drop_journal where action = 'gls_suivi_repris' and cmd_id = '#H1'")) === 1
    && (await nb("public.drop_alertes where cle = 'gls_suivi:#H1' and vue_at is null")) === 0, { rh1, h1 });
  const rh1b = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#H1']);
  test('reprise répétée : rien de plus', rh1b.ok && rh1b.deja === true && (await nb("public.gls_benefice_evenements where cmd_id = '#H1'")) === 2, rh1b);
  const g16 = await un(P, "select etat, secours from public.gls_benefice_evenements where cmd_id = '#G16' and nature = 'livre'");
  test('livraison inscrite à la reprise : marquée « reconstitue » (valeurs lues à la reprise), jamais en silence',
    g16 && g16.secours && g16.secours.reprise === true && ['reconstitue', 'incomplet', 'reglage_manquant', 'reglage_gls_manquant'].includes(g16.etat), g16);
  // 2) pièce du DÉPÔT au coût figé INCONNU (pas de prix de revient ce jour-là) : la régularisation lit la source ACTUELLE ;
  //    le coût connu de l'autre pièce ne bouge pas
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('ph2', 'Article fictif sans revient', 'Accessoire', 60, 5), ('ph3', 'Article fictif avec revient', 'Accessoire', 60, 5)");
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('ph3', 5, 'CUMP')");
  await interrupteur('0');
  await cmd('#H2', [{ produitId: 'ph2', qte: 1 }, { produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  const ph = (await rpc('admin', 'public.drop_pieces($1)', ['#H2'])).pieces;
  for (const p of ph) await rpc('admin', 'public.drop_declarer($1, $2, null, null)', [p.id, 'depot']);
  const cfh = await rpc('admin', 'public.drop_confirmer_livraison($1, $2::jsonb)', ['#H2', JSON.stringify(ph.map((p) => ({ id: p.id, livree: true })))]);
  await interrupteur('1');
  const figes = await q(P, "select pc.cout_ht, pc.source from public.pieces_couts pc join public.commande_pieces q on q.id = pc.piece_id where q.cmd_id = '#H2' order by q.id");
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#H2'");
  const h2a = await un(P, "select cout_ht, cout_inconnu, etat from public.gls_benefice_evenements where cmd_id = '#H2' and nature = 'livre'");
  test('pièce du dépôt sans revient : coût figé INCONNU, livraison « incomplet »', cfh.ok && figes.length === 2 && figes.some((x) => x.cout_ht === null)
    && h2a.cout_inconnu === 1 && Number(h2a.cout_ht) === 5 && h2a.etat === 'incomplet', { cfh, figes, h2a });
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('ph2', 11, 'CUMP')");
  await q(P, "update public.produits_revient set prix_revient_ht = 50 where produit_id = 'ph3'");
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const h2b = await un(P, "select cout_ht, cout_inconnu, etat, benefice, secours from public.gls_benefice_evenements where cmd_id = '#H2' and nature = 'livre'");
  test('régularisation : inconnu repris de la source actuelle (11), connu gardé (5, pas 50) : 100 × 0,95 − 16 − 2 × 12 = 55, coût complété SIGNALÉ « reconstitue » (9e avis)', Number(h2b.cout_ht) === 16
    && h2b.cout_inconnu === 0 && Number(h2b.benefice) === 55 && h2b.etat === 'reconstitue' && (h2b.secours.reconstitue_avec || []).includes('couts'), h2b);
  test('achat ANNULÉ toujours inconnu après la régularisation (046)',
    (await un(P, "select cout_inconnu from public.gls_benefice_evenements where cmd_id = '#G18' and nature = 'livre'")).cout_inconnu === 1);
  // 3) calcul en échec à la livraison : le SECOURS garde ce qui est disponible (prix, coûts, colis, réglages)
  await cmd('#H3', [{ produitId: 'ph3', qte: 2 }], 240, { transporteur: 'GLS', livreur: '' });
  await panne("new.cmd_id = '#H3' and new.secours is null");
  e = await echec(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#H3'");
  await sansPanne();
  const h3a = await un(P, "select vente_ttc, vente_ht, cout_ht, cout_inconnu, colis, taux_pct, colis_ht, etat, secours from public.gls_benefice_evenements where cmd_id = '#H3'");
  test('secours : livraison enregistrée ; prix, coûts, colis et réglages DU JOUR conservés ; rien de manquant ; erreur notée', e === null && h3a
    && Number(h3a.vente_ttc) === 240 && Number(h3a.cout_ht) === 100 && h3a.colis === 2 && Number(h3a.taux_pct) === 5 && Number(h3a.colis_ht) === 12
    && h3a.etat === 'incomplet' && h3a.secours.manquant.length === 0 && /panne simulée 046/.test(h3a.secours.erreur), { e, h3a });
  await q(P, "update public.commandes set prix = 1 where id = '#H3'");
  await q(P, "update public.produits_revient set prix_revient_ht = 70 where produit_id = 'ph3'");
  await q(P, "update public.parametres set valeur = '40' where cle = 'gls_cout_colis_ht'");
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const h3b = await un(P, "select vente_ttc, cout_ht, benefice, etat from public.gls_benefice_evenements where cmd_id = '#H3'");
  test('secours régularisé avec les valeurs CONSERVÉES (240, 100, 12 par colis), pas les actuelles : 200 × 0,95 − 100 − 24 = 66', Number(h3b.vente_ttc) === 240
    && Number(h3b.cout_ht) === 100 && Number(h3b.benefice) === 66 && ['complet', 'estime'].includes(h3b.etat), h3b);
  await q(P, "update public.parametres set valeur = '12' where cle = 'gls_cout_colis_ht'");
  // événement de secours ANCIEN (045 : ni vente ni coûts) : reconstitué avec les valeurs actuelles, SIGNALÉ
  await cmd('#H4', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#H4'");
  await q(P, "delete from public.gls_benefice_evenements where cmd_id = '#H4'");
  await q(P, `insert into public.gls_benefice_evenements (cmd_id, nature, jour, etat, lignes_figees) values ('#H4', 'livre', $1::date, 'incomplet', '[{"produitId":"ph3","qte":1}]'::jsonb)`, [AUJ]);
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const h4 = await un(P, "select vente_ht, cout_ht, benefice, etat, secours from public.gls_benefice_evenements where cmd_id = '#H4'");
  B = await rpc('admin', 'public.liv_benefice_jour($1)', [AUJ]);
  const h4j = (B.gls || []).find((x) => x.cmd_id === '#H4');
  test('secours sans vente ni coûts : reconstitué avec les valeurs ACTUELLES mais SIGNALÉ (état « reconstitue », éléments listés, journal)',
    h4 && h4.etat === 'reconstitue' && h4.benefice !== null && h4.secours && h4.secours.reconstitue_avec.includes('vente') && h4.secours.reconstitue_avec.includes('couts')
    && h4j && h4j.etat === 'reconstitue'
    && (await nb("public.drop_journal where action = 'gls_benefice_complete' and cmd_id = '#H4' and details ? 'reconstitue_avec'")) === 1, { h4, h4j });

  console.log('\n14. PR 35 (1er avis) : marqueur « reconstitué » persistant, date propre au retour repris, TTC figé si le HT échoue');
  // recule d'un nombre de jours les traces RÉCENTES (dernière heure) d'une commande, écrites par le vrai déclencheur : simule
  // « la panne a eu lieu tel jour » (le journal est en ajout seul : son verrou est levé le temps du recul, puis remis)
  const reculer = async (id, jours) => { await contexte(P); try {
    await db.exec('alter table public.drop_journal disable trigger drop_journal_fige');
    await db.query("update public.drop_journal set cree_at = cree_at - make_interval(days => $2) where cmd_id = $1 and cree_at > now() - interval '1 hour'", [id, jours]);
    await db.query("update public.gls_benefice_evenements set cree_at = cree_at - make_interval(days => $2), jour = jour - $2::int where cmd_id = $1 and cree_at > now() - interval '1 hour'", [id, jours]);
  } finally { await db.exec('alter table public.drop_journal enable trigger drop_journal_fige'); await db.exec('reset role'); } };
  const jourMoins = async (n) => (await un(P, "select to_char($1::date - $2::int, 'YYYY-MM-DD') as d", [AUJ, n])).d;
  const jours = (id) => q(P, "select nature, to_char(jour, 'YYYY-MM-DD') as jour, etat from public.gls_benefice_evenements where cmd_id = $1 order by id", [id]);
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('ph5', 'Article fictif cinq', 'Accessoire', 60, 5), ('ph6', 'Article fictif six', 'Accessoire', 60, 5)");
  // 1a) reprise (livraison perdue, coût inconnu ce jour-là) PUIS régularisation : le marqueur « reconstitué » persiste
  await cmd('#H5', [{ produitId: 'ph5', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await panne("new.cmd_id = '#H5'");
  e = await echec(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#H5'");
  await sansPanne();
  const r5 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#H5']);
  const h5a = await un(P, "select etat, secours from public.gls_benefice_evenements where cmd_id = '#H5'");
  test('1a étape 1 : livraison perdue (jamais bloquée) reprise, coût encore inconnu → « incomplet », éléments reconstitués notés', e === null && r5.ok
    && r5.livraison_creee && h5a.etat === 'incomplet' && h5a.secours.reconstitue_avec.includes('vente'), { e, r5, h5a });
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('ph5', 8, 'CUMP')");
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const h5b = await un(P, "select etat, benefice, secours from public.gls_benefice_evenements where cmd_id = '#H5'");
  B = await rpc('admin', 'public.liv_benefice_jour($1)', [AUJ]);
  const h5j = (B.gls || []).find((x) => x.cmd_id === '#H5');
  test('1a étape 2 : régularisation qui termine le calcul → TOUJOURS « reconstitue » (jamais « complet »), affiché ainsi', h5b.etat === 'reconstitue'
    && h5b.benefice !== null && h5b.secours.reconstitue_avec.includes('vente') && h5j && h5j.etat === 'reconstitue', { h5b, h5j });
  // 1b) régularisation qui reconstitue mais ne peut pas finir, PUIS une seconde régularisation
  await cmd('#H11', [{ produitId: 'ph6', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#H11'");
  await q(P, "delete from public.gls_benefice_evenements where cmd_id = '#H11'");
  await q(P, `insert into public.gls_benefice_evenements (cmd_id, nature, jour, etat, lignes_figees) values ('#H11', 'livre', $1::date, 'incomplet', '[{"produitId":"ph6","qte":1}]'::jsonb)`, [AUJ]);
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const h11a = await un(P, "select etat, secours from public.gls_benefice_evenements where cmd_id = '#H11'");
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('ph6', 9, 'CUMP')");
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const h11b = await un(P, "select etat, benefice, secours from public.gls_benefice_evenements where cmd_id = '#H11'");
  test('1b : 1re régularisation reconstitue la vente sans finir (« incomplet ») ; la 2e garde « reconstitue » et la liste des éléments',
    h11a.etat === 'incomplet' && h11a.secours.reconstitue_avec.includes('vente') && h11b.etat === 'reconstitue' && h11b.benefice !== null
    && h11b.secours.reconstitue_avec.includes('vente') && h11b.secours.reconstitue_avec.includes('couts'), { h11a, h11b });
  // 2a) livraison en échec (secours écrit) à J-3, retour en échec à J-1, reprise aujourd'hui → retour daté J-1
  await cmd('#H6', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await panne("new.cmd_id = '#H6' and new.secours is null");
  e = await echec(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#H6'");
  await sansPanne();
  await reculer('#H6', 3);
  await panne("new.cmd_id = '#H6' and new.nature = 'retour'");
  const e6 = await echec(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#H6'");
  await sansPanne();
  await reculer('#H6', 1);
  const r6 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#H6']);
  const j6 = await jours('#H6');
  test('2a : retour repris daté du jour de SON erreur (J-1), ni celui de la livraison (J-3), ni aujourd\'hui', e === null && e6 === null && r6.ok && r6.retour_cree
    && j6.length === 2 && j6[0].jour === await jourMoins(3) && j6[1].nature === 'retour' && j6[1].jour === await jourMoins(1) && !r6.jour_retour_inconnu, { r6, j6 });
  // 2b) livraison ET secours perdus à J-3, retour appris à J-1 pendant l'attente, reprise aujourd'hui → livraison J-3, retour J-1
  await cmd('#H7', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await panne("new.cmd_id = '#H7'");
  e = await echec(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#H7'");
  await reculer('#H7', 3);
  const e7 = await echec(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#H7'");
  await sansPanne();
  await reculer('#H7', 1);
  const r7 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#H7']);
  const j7 = await jours('#H7');
  test('2b : reprise qui crée livraison ET retour : livraison J-3 (son erreur), retour J-1 (noté pendant l\'attente), pas aujourd\'hui',
    e === null && e7 === null && r7.ok && r7.livraison_creee && r7.retour_cree && j7.length === 2 && j7[0].jour === await jourMoins(3)
    && j7[1].jour === await jourMoins(1) && (await nb("public.drop_journal where action = 'gls_suivi_differe' and cmd_id = '#H7'")) === 1, { r7, j7 });
  // 2c) journal d'AVANT la 046 (sans « attendu ») et aucune trace du retour : retour au jour de la reprise, SIGNALÉ
  await cmd('#H8', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set gls_livraison_etat = 'retour', statut = 'livré' where id = '#H8'");
  await q(P, "insert into public.drop_journal (action, cmd_id, details, cree_at) values ('gls_suivi_erreur', '#H8', '{\"erreur\":\"ancienne\"}'::jsonb, now() - interval '2 days')");
  const r8 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#H8']);
  const j8 = await jours('#H8');
  test('2c (7e avis) : journal ancien sans « attendu » : cycle INCERTAIN → rien écrit, réponse explicite, journalisée (correction manuelle)',
    r8.ok === false && r8.erreur === 'cycle_incertain' && r8.motif === 'journal_ancien' && j8.length === 0
    && (await nb("public.drop_journal where action = 'gls_suivi_reprise_incertaine' and cmd_id = '#H8'")) === 1, { r8, j8 });
  // 2d) plusieurs cycles : livraison + retour inscrits, puis NOUVELLE livraison perdue → la reprise l'inscrit (pas « déjà fait »)
  await cmd('#H9', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#H9'");
  await q(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#H9'");
  await reculer('#H9', 2);
  await panne("new.cmd_id = '#H9'");
  e = await echec(P, "update public.commandes set gls_livraison_etat = 'livre' where id = '#H9'");
  await sansPanne();
  const r9 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#H9']);
  const j9 = await jours('#H9');
  test('2d : nouvelle livraison perdue après un cycle livraison + retour : reprise l\'inscrit (3 événements, la dernière livraison aujourd\'hui)',
    e === null && r9.ok && r9.livraison_creee && j9.length === 3 && j9[2].nature === 'livre' && j9[2].jour === AUJ, { r9, j9 });
  const r9b = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#H9']);
  test('2d : reprise répétée : rien de plus', r9b.ok && r9b.deja === true && (await nb("public.gls_benefice_evenements where cmd_id = '#H9'")) === 3, r9b);
  // 3) conversion HT en échec à la livraison : TTC FIGÉ ; le prix change ensuite ; la régularisation part du TTC figé
  const srcHt = (await un(P, "select pg_get_functiondef('interne.l041_ht(numeric, numeric)'::regprocedure) as d")).d;
  await contexte(P); await db.exec("create or replace function interne.l041_ht(p_ttc numeric, p_tva numeric) returns numeric language plpgsql immutable as $$ begin raise exception 'panne HT simulée'; end $$"); await db.exec('reset role');
  await cmd('#H10', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await panne("new.cmd_id = '#H10' and new.secours is null");
  e = await echec(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#H10'");
  await sansPanne();
  await contexte(P); await db.exec(srcHt); await db.exec('reset role');
  const h10a = await un(P, "select vente_ttc, vente_ht, secours from public.gls_benefice_evenements where cmd_id = '#H10'");
  await q(P, "update public.commandes set prix = 1 where id = '#H10'");
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const h10b = await un(P, "select vente_ttc, vente_ht, etat, secours from public.gls_benefice_evenements where cmd_id = '#H10'");
  test('3 : HT en échec → TTC 120 FIGÉ quand même (manquant « vente_ht ») ; prix changé à 1 ; régularisation : TTC 120, HT 100 (pas le prix actuel), signalé',
    e === null && Number(h10a.vente_ttc) === 120 && h10a.vente_ht === null && h10a.secours.manquant.includes('vente_ht')
    && Number(h10b.vente_ttc) === 120 && Number(h10b.vente_ht) === 100 && h10b.etat === 'reconstitue' && h10b.secours.reconstitue_avec.includes('vente_ht'), { h10a, h10b });
  test('fonction de conversion HT rétablie à l\'identique', (await un(P, "select pg_get_functiondef('interne.l041_ht(numeric, numeric)'::regprocedure) as d")).d === srcHt);

  console.log('\n15. PR 35 (2e avis) : ordre et cycle explicites (identifiants, jamais horodatage), trace du retour du secours, alerte déjà vue');
  // 1) cycle livraison + retour PUIS nouvelle livraison perdue, le tout dans UNE transaction (now() identique partout)
  await cmd('#H12', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await panne("new.cmd_id = '#H12' and exists (select 1 from public.gls_benefice_evenements where cmd_id = '#H12' and nature = 'retour')");
  let eT12 = null; await contexte(P);
  try { await db.exec(`begin;
    update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#H12';
    update public.commandes set gls_livraison_etat = 'retour' where id = '#H12';
    update public.commandes set gls_livraison_etat = 'livre' where id = '#H12';
    commit;`); } catch (err) { eT12 = err.message; await db.exec('rollback'); } finally { await db.exec('reset role'); }
  await sansPanne();
  const tn12 = await nb("public.gls_benefice_evenements where cmd_id = '#H12'");
  const tr12 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#H12']);
  const tj12 = await jours('#H12');
  test('1 : même transaction (horodatages identiques) : la nouvelle livraison perdue est INSCRITE (pas « déjà »), 3 événements',
    eT12 === null && tn12 === 2 && tr12.ok && tr12.livraison_creee === true && tj12.length === 3 && tj12[2].nature === 'livre', { eT12, tn12, tr12, tj12 });
  const tr12b = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#H12']);
  test('1 : reprise répétée : rien de plus', tr12b.ok && tr12b.deja === true && (await nb("public.gls_benefice_evenements where cmd_id = '#H12'")) === 3, tr12b);
  // 2) livraison en échec avec litige DÉJÀ ouvert, secours écrit (livraison seule) à J-2 : la trace du retrait est dans le cycle
  await cmd('#H13', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await panne("new.cmd_id = '#H13' and new.secours is null");
  e = await echec(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré', litige_statut = 'ouvert' where id = '#H13'");
  await sansPanne();
  await reculer('#H13', 2);
  const ts13 = await un(P, "select secours from public.gls_benefice_evenements where cmd_id = '#H13'");
  const tr13 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#H13']);
  const tj13 = await jours('#H13');
  test('2 : secours avec litige déjà ouvert : trace du cycle gardée (journal, retrait attendu) ; retour repris daté J-2, pas aujourd\'hui',
    e === null && (await nb("public.drop_journal where action = 'gls_suivi_erreur' and cmd_id = '#H13' and details -> 'applique' ? 'livre' and details -> 'attendu' ? 'retour'")) === 1 && tr13.ok && tr13.retour_cree
    && tj13.length === 2 && tj13[0].jour === await jourMoins(2) && tj13[1].jour === await jourMoins(2) && !tr13.jour_retour_inconnu, { ts13, tr13, tj13 });
  // 3) 1er cycle réparé (alerte VUE), 2e livraison perdue avec le MÊME message : l'alerte est ROUVERTE (3e avis) et visible ;
  //    même si elle est ensuite marquée vue sans reprise, le retour appris à J-1 est noté et daté
  await cmd('#H14', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await panne("new.cmd_id = '#H14'");
  e = await echec(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#H14'");
  await sansPanne();
  const tr14a = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#H14']);
  const vueApresReprise = (await un(P, "select vue_at from public.drop_alertes where cle = 'gls_suivi:#H14'")).vue_at;
  await q(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#H14'");
  await panne("new.cmd_id = '#H14'");
  const te14 = await echec(P, "update public.commandes set gls_livraison_etat = 'livre' where id = '#H14'");
  const tal14 = await un(P, "select vue_at, message from public.drop_alertes where cle = 'gls_suivi:#H14'");
  const ecran14 = await rpc('admin', 'public.liv_achats_auto($1)', [AUJ]);
  test('3 (3e avis) : nouvelle panne au MÊME message après une reprise : alerte ROUVERTE et VISIBLE à l\'écran des alertes (une seule)',
    te14 === null && vueApresReprise !== null && tal14.vue_at === null && /panne simulée 046/.test(tal14.message)
    && (ecran14.alertes || []).filter((x) => x.cle === 'gls_suivi:#H14').length === 1
    && (await nb("public.drop_alertes where cle = 'gls_suivi:#H14'")) === 1, { vueApresReprise, tal14 });
  // l'administrateur la marque vue SANS reprendre : la trace du retour ne dépend pas de cet état
  await q(P, "update public.drop_alertes set vue_at = now(), vue_par = 'test' where cle = 'gls_suivi:#H14'");
  const tvue14 = (await un(P, "select vue_at from public.drop_alertes where cle = 'gls_suivi:#H14'")).vue_at;
  await reculer('#H14', 3);
  const te14b = await echec(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#H14'");
  await sansPanne();
  await reculer('#H14', 1);
  const tr14 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#H14']);
  const tj14 = await jours('#H14');
  test('3 : alerte déjà vue (même message) : retour appris pendant l\'attente quand même noté ; reprise : livraison J-3, retour J-1',
    e === null && te14 === null && te14b === null && tr14a.ok && tvue14 !== null && tr14.ok && tr14.livraison_creee && tr14.retour_cree
    && tj14.length === 4 && tj14[2].nature === 'livre' && tj14[2].jour === await jourMoins(3) && tj14[3].nature === 'retour' && tj14[3].jour === await jourMoins(1)
    && (await nb("public.drop_journal where action = 'gls_suivi_differe' and cmd_id = '#H14'")) === 1, { tr14a, tvue14, tr14, tj14 });
  test('3 : après la reprise réussie, l\'alerte GLS est refermée', (await un(P, "select vue_at from public.drop_alertes where cle = 'gls_suivi:#H14'")).vue_at !== null);
  // les AUTRES alertes (041) gardent leur règle : même message → pas rouverte
  await q(P, "select interne.l041_alerte('a_regulariser', 'test046:autre', null, null, null, 'Message fictif', null)");
  await q(P, "update public.drop_alertes set vue_at = now(), vue_par = 'test' where cle = 'test046:autre'");
  await q(P, "select interne.l041_alerte('a_regulariser', 'test046:autre', null, null, null, 'Message fictif', null)");
  test('autres alertes (041) inchangées : même message → reste vue', (await un(P, "select vue_at from public.drop_alertes where cle = 'test046:autre'")).vue_at !== null);

  console.log('\n16. PR 35 (4e avis) : TOUTES les séquences (livré, retour, relivré, litige ouvert / clos), panne à chaque étape, reprise à tout moment');
  // Étapes : L = suivi « livre », R = suivi « retour », K = litige ouvert, C = litige clos (seules les étapes qui changent l'état).
  // Pannes : ok ; « totale » (aucun événement ne s'écrit, secours compris) ; « principale » (L seulement : le secours s'écrit) ;
  // « double » (registre, journal ET alerte en panne : aucune trace écrite ; seul le compteur de la commande la voit).
  // Reprise : soit CERTAINE (registre identique à la référence, alerte fermée), soit « cycle_incertain » (permis seulement après
  // une panne « journal » : rien écrit par la reprise, alerte gardée ouverte) ; jamais une alerte fermée sur un registre faux.
  // Reprise : aucune, ou après l'étape k ; TOUJOURS une reprise finale. Étape i datée J-(20-i) (traces de l'étape reculées).
  // Référence : le registre SANS AUCUNE panne (règle de la 045), calculé ici en JavaScript, comparé nature par nature, jour par jour.
  const MODES = { L: ['ok', 'totale', 'principale', 'double'], R: ['ok', 'totale', 'double'], K: ['ok', 'totale', 'double'], C: ['ok'] };
  const SQL_ETAPE = { L: "gls_livraison_etat = 'livre', statut = 'livré'", R: "gls_livraison_etat = 'retour'", K: "litige_statut = 'ouvert'", C: "litige_statut = 'clos'" };
  const sequences = (n, alphabet) => { const out = []; (function rec(seq, gls, lit) {
    if (seq.length === n) { out.push(seq); return; }
    for (const t of alphabet) {
      if ((t === 'L' && gls === 'livre') || (t === 'R' && gls === 'retour') || (t === 'K' && lit) || (t === 'C' && !lit)) continue;
      rec(seq.concat(t), t === 'L' ? 'livre' : t === 'R' ? 'retour' : gls, t === 'K' ? true : t === 'C' ? false : lit);
    } })([], '', false); return out; };
  const modele = (seq) => { const ev = []; let lit = false;
    seq.forEach((t, i) => {
      if (t === 'K') lit = true; if (t === 'C') lit = false;
      const att = []; if (t === 'L') att.push('livre');
      if (t === 'R' || t === 'K') att.push('retour'); else if (t === 'L' && lit) att.push('retour_avec_livre');
      let livIci = false;
      for (const n of att) { const der = ev.length ? ev[ev.length - 1].n : null;
        if (n === 'livre') { if (der !== 'livre') { ev.push({ n: 'livre', i }); livIci = true; } }
        else if ((n === 'retour' || livIci) && der === 'livre') ev.push({ n: 'retour', i });
      } });
    return ev; };
  const combinaisons = (seq) => seq.reduce((acc, t) => acc.flatMap((c) => MODES[t].map((m) => c.concat(m))), [[]]);
  const jourEtape = {}; for (let i = 0; i < 6; i++) jourEtape[i] = await jourMoins(20 - i);
  await contexte(P); await db.exec(`create table public.test_panne_q (cmd_id text primary key, mode text);
    create function public.test_panne_q() returns trigger language plpgsql as $$ begin
      if exists (select 1 from public.test_panne_q p where p.cmd_id = new.cmd_id and (p.mode in ('totale', 'double') or (p.mode = 'principale' and new.secours is null))) then
        raise exception 'panne simulée (matrice)'; end if; return new; end $$;
    create trigger test_panne_q before insert on public.gls_benefice_evenements for each row execute function public.test_panne_q();
    create function public.test_panne_qj() returns trigger language plpgsql as $$ begin
      if new.action like 'gls_suivi_%' and exists (select 1 from public.test_panne_q p where p.cmd_id = new.cmd_id and p.mode = 'double') then
        raise exception 'journal en panne (matrice)'; end if; return new; end $$;
    create trigger test_panne_qj before insert on public.drop_journal for each row execute function public.test_panne_qj();
    create function public.test_panne_qa() returns trigger language plpgsql as $$ begin
      if exists (select 1 from public.test_panne_q p where 'gls_suivi:' || p.cmd_id = new.cle and p.mode = 'double') then
        raise exception 'alerte en panne (matrice)'; end if; return new; end $$;
    create trigger test_panne_qa before insert or update on public.drop_alertes for each row execute function public.test_panne_qa();
    alter table public.drop_journal disable trigger drop_journal_fige;`); await db.exec('reset role');
  // commande jamais confirmée livrée (aucune étape L) : la reprise répond « livraison_non_confirmee » (rien à réparer, alerte gardée)
  const repriseOk = (r, prefixe) => (r.ok && !r.jour_inconnu && !r.jour_retour_inconnu) || (r.erreur === 'livraison_non_confirmee' && !prefixe.includes('L'));
  const cas = [];
  for (let n = 1; n <= 3; n++) for (const s of sequences(n, ['L', 'R', 'K', 'C'])) cas.push(s);
  for (const s of sequences(4, ['L', 'R'])) cas.push(s);
  let nCas = 0, nKo = 0, nIncertains = 0, nJournalCertains = 0; const echecs = [];
  for (const seq of cas) for (const modes of combinaisons(seq)) for (let rep = -1; rep < seq.length - 1; rep++) {
    nCas++; const id = '#Q' + nCas; const pb = [];
    await cmd(id, [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
    const registre = async () => (await jours(id)).map((x) => x.nature + '@' + x.jour).join(',');
    const reference = (k) => modele(seq.slice(0, k + 1)).map((x) => x.n + '@' + jourEtape[x.i]).join(',');
    let incertain = false;
    // une reprise : CERTAINE (registre = référence, file vide, alerte fermée) ou INCERTAINE (seulement après une double panne,
    // rien écrit, alerte gardée ouverte). Jamais une alerte fermée sur un registre différent de la référence.
    const reprendre = async (k, quoi) => {
      const avant = await registre(); const pointAvant = (await un(P, 'select interne.l046_point_repris($1) as p', [id])).p;
      const r = await rpc('admin', 'public.liv_gls_reprendre($1)', [id]);
      const apres = await registre();
      const alerte = await un(P, "select count(*) filter (where vue_at is null)::int as ouvertes from public.drop_alertes where cle = 'gls_suivi:' || $1", [id]);
      const journalAvant = modes.slice(0, k + 1).includes('double');
      if (r.ok) {
        if (apres !== reference(k)) pb.push(quoi + ' : alerte fermée sur un registre FAUX ' + apres + ' ≠ ' + reference(k));
        if (alerte.ouvertes !== 0) pb.push(quoi + ' : réussie mais alerte encore ouverte');
        if ((await un(P, 'select interne.l046_attente($1) as a', [id])).a) pb.push(quoi + ' : réussie mais file encore en attente');
        if (journalAvant) nJournalCertains++;
      } else if (r.erreur === 'cycle_incertain') {
        incertain = true; nIncertains++;
        if (!journalAvant) pb.push(quoi + ' : incertaine SANS double panne : ' + JSON.stringify(r));
        if (apres !== avant || (await un(P, 'select interne.l046_point_repris($1) as p', [id])).p !== pointAvant) pb.push(quoi + ' : incertaine mais a ÉCRIT');
        if (alerte.ouvertes !== 1) pb.push(quoi + ' : incertaine mais alerte NON ouverte');
      } else if (!(r.erreur === 'livraison_non_confirmee' && !seq.slice(0, k + 1).includes('L'))) pb.push(quoi + ' : ' + JSON.stringify(r));
      return r;
    };
    for (let i = 0; i < seq.length; i++) {
      const mj = Number((await un(P, 'select coalesce(max(id), 0) as m from public.drop_journal')).m);
      const me = Number((await un(P, 'select coalesce(max(id), 0) as m from public.gls_benefice_evenements')).m);
      if (modes[i] !== 'ok') await q(P, 'insert into public.test_panne_q values ($1, $2)', [id, modes[i]]);
      const err = await echec(P, 'update public.commandes set ' + SQL_ETAPE[seq[i]] + ' where id = $1', [id]);
      await q(P, 'delete from public.test_panne_q where cmd_id = $1', [id]);
      if (err !== null) pb.push('étape ' + i + ' BLOQUÉE : ' + err);
      await q(P, 'update public.drop_journal set cree_at = cree_at - make_interval(days => $3) where cmd_id = $1 and id > $2', [id, mj, 20 - i]);
      await q(P, 'update public.gls_benefice_evenements set cree_at = cree_at - make_interval(days => $3), jour = jour - $3::int where cmd_id = $1 and id > $2', [id, me, 20 - i]);
      const st = await un(P, "select interne.l046_attente($1) as att, (select vue_at from public.drop_alertes where cle = 'gls_suivi:' || $1) as vue, (select count(*)::int from public.drop_alertes where cle = 'gls_suivi:' || $1) as nb", [id]);
      if (st.att && (st.nb !== 1 || st.vue !== null)) pb.push('étape ' + i + ' : entrée en attente SANS alerte visible');
      if (i === rep) await reprendre(i, 'reprise après étape ' + i);
    }
    await reprendre(seq.length - 1, 'reprise finale');
    const r2 = await reprendre(seq.length - 1, 'reprise répétée');
    if (r2.ok && !r2.deja) pb.push('reprise répétée : a encore écrit ' + JSON.stringify(r2));
    if (pb.length) { nKo++; if (echecs.length < 8) echecs.push(seq.join('') + ' [' + modes.join(',') + '] reprise=' + rep + ' → ' + pb.join(' | ')); }
  }
  await contexte(P); await db.exec('alter table public.drop_journal enable trigger drop_journal_fige; drop trigger test_panne_q on public.gls_benefice_evenements; drop trigger test_panne_qj on public.drop_journal; drop trigger test_panne_qa on public.drop_alertes;'); await db.exec('reset role');
  test('matrice : ' + nCas + ' cas (séquences de 1 à 3 étapes L/R/K/C et de 4 étapes L/R, pannes « totale », « principale », « double » (registre + journal + alerte) à chaque étape, '
    + 'reprise à chaque moment) — reprise certaine = registre identique à la référence sans panne (nature ET jour), file vide, alerte fermée ; sinon « cycle_incertain » '
    + '(seulement après une perte de trace) sans aucune écriture, alerte gardée ; « livré » jamais bloqué ; aucune attente sans alerte visible ; reprise répétée sans effet',
    nKo === 0 && nCas > 700 && nIncertains > 0, { nCas, nKo, nIncertains, nJournalCertains, echecs });
  console.log('       (dont ' + nIncertains + ' reprises « cycle_incertain » après une double panne, ' + nJournalCertains + ' reprises certaines malgré une double panne sans effet)');
  // le cas exact du 4e avis : retour en panne, suivi repassé à « livre » AVANT la reprise
  await cmd('#H15', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await q(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = '#H15'");
  await panne("new.cmd_id = '#H15'");
  const e15r = await echec(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#H15'");
  await sansPanne();
  const e15l = await echec(P, "update public.commandes set gls_livraison_etat = 'livre' where id = '#H15'");
  const al15 = (await un(P, "select vue_at from public.drop_alertes where cle = 'gls_suivi:#H15'")).vue_at;
  const r15 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#H15']);
  const j15 = (await jours('#H15')).map((x) => x.nature).join(',');
  test('4e avis : retour en panne puis suivi repassé à « livre » avant la reprise : relivraison mise en file, alerte ouverte ; reprise → livre, retour, livre',
    e15r === null && e15l === null && al15 === null && r15.ok && r15.retours_crees === 1 && r15.livraisons_creees === 1 && j15 === 'livre,retour,livre'
    && (await nb("public.drop_journal where action = 'gls_suivi_differe' and cmd_id = '#H15'")) === 1, { r15, j15 });

  console.log('\n17. PR 35 (5e avis) : CHAQUE valeur figée d\'une livraison GLS, CHAQUE façon de la perdre');
  // Inventaire : vente TTC, vente HT, coûts, colis, taux de charges GLS, coût par colis, lignes, jour. Une valeur du jour PERDUE
  // (erreur de lecture, prix absent, calcul en panne) est déclarée manquante et, si la régularisation la complète avec une valeur
  // actuelle, l'événement est « reconstitue » avec l'élément listé. Un réglage simplement ABSENT ce jour-là suit la règle de la 045
  // (complété quand il est saisi, sans « reconstitué »). Le jour : section 16 (file) et 2c (filet signalé).
  const casser = async (sig, corps) => { const d = (await un(P, 'select pg_get_functiondef($1::regprocedure) as d', [sig])).d;
    await contexte(P); try { await db.exec(corps); } finally { await db.exec('reset role'); }
    return async () => { await contexte(P); try { await db.exec(d); } finally { await db.exec('reset role'); } }; };
  const reglageEnPanne = (cle) => casser('interne.l041_reglage(text)', `create or replace function interne.l041_reglage(p_cle text) returns numeric
    language plpgsql stable security definer set search_path = public, pg_catalog as $$ declare v text; begin
      if p_cle = '${cle}' then raise exception 'lecture du réglage impossible (simulée)'; end if;
      select valeur into v from public.parametres where cle = p_cle; v := replace(btrim(coalesce(v, '')), ',', '.');
      if v !~ '^-?[0-9]+(\\.[0-9]+)?$' then return null; end if; return v::numeric; end $$`);
  const evl = (id) => un(P, "select vente_ttc, vente_ht, cout_ht, colis, taux_pct, colis_ht, etat, benefice, secours from public.gls_benefice_evenements where cmd_id = $1 and nature = 'livre'", [id]);
  const livrerGls = (id) => echec(P, "update public.commandes set gls_livraison_etat = 'livre', statut = 'livré' where id = $1", [id]);
  const regler = (cle, v) => q(P, 'update public.parametres set valeur = $2 where cle = $1', [cle, v]);
  const recon = (x, el) => x && x.etat === 'reconstitue' && x.benefice !== null && x.secours && (x.secours.reconstitue_avec || []).includes(el);
  const manque = (x, el) => x && x.secours && (x.secours.manquant || []).includes(el);
  const srcReglage = (await un(P, "select pg_get_functiondef('interne.l041_reglage(text)'::regprocedure) as d")).d;
  // taux de charges GLS : erreur de LECTURE au secours
  await cmd('#V1', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  let retablir = await reglageEnPanne('benefice_taux_charges_gls_pct');
  e = await livrerGls('#V1'); await retablir();
  const v1a = await evl('#V1');
  await regler('benefice_taux_charges_gls_pct', '7'); await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const v1b = await evl('#V1'); B = await rpc('admin', 'public.liv_benefice_jour($1)', [AUJ]);
  test('taux : erreur de lecture → livré quand même, taux déclaré manquant ; régularisé avec le taux actuel (7) → « reconstitue », listé, affiché ainsi',
    e === null && v1a.taux_pct === null && manque(v1a, 'taux') && Number(v1b.taux_pct) === 7 && recon(v1b, 'taux')
    && ((B.gls || []).find((x) => x.cmd_id === '#V1') || {}).etat === 'reconstitue', { v1a, v1b });
  await regler('benefice_taux_charges_gls_pct', '5');
  // coût par colis GLS : erreur de LECTURE au secours
  await cmd('#V2', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  retablir = await reglageEnPanne('gls_cout_colis_ht');
  e = await livrerGls('#V2'); await retablir();
  const v2a = await evl('#V2');
  await regler('gls_cout_colis_ht', '20'); await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const v2b = await evl('#V2');
  test('coût par colis : erreur de lecture → manquant ; régularisé avec le coût actuel (20) → « reconstitue », listé',
    e === null && v2a.colis_ht === null && manque(v2a, 'colis_ht') && Number(v2b.colis_ht) === 20 && recon(v2b, 'colis_ht'), { v2a, v2b });
  await regler('gls_cout_colis_ht', '12');
  // réglage simplement ABSENT ce jour-là (vide) : règle de la 045, complété quand il est saisi, SANS « reconstitué »
  await cmd('#V3', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await regler('benefice_taux_charges_gls_pct', '');
  e = await livrerGls('#V3');
  const v3a = await evl('#V3');
  await regler('benefice_taux_charges_gls_pct', '5'); await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const v3b = await evl('#V3');
  test('taux ABSENT (vide) ce jour-là : « réglage manquant », pas de secours ; complété à la saisie (5), sans « reconstitué » (règle 045)',
    e === null && v3a.etat === 'reglage_manquant' && v3a.secours === null && Number(v3b.taux_pct) === 5 && ['complet', 'estime'].includes(v3b.etat), { v3a, v3b });
  // lecture ACTUELLE en erreur pendant la régularisation : rien d'inventé, aucune interruption
  await cmd('#V4', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await regler('benefice_taux_charges_gls_pct', '');
  await livrerGls('#V4');
  await regler('benefice_taux_charges_gls_pct', '5');
  retablir = await reglageEnPanne('benefice_taux_charges_gls_pct');
  const rg4 = await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const v4a = await evl('#V4'); await retablir();
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const v4b = await evl('#V4');
  test('régularisation pendant une erreur de lecture du réglage : terminée sans erreur, rien d\'inventé (« réglage manquant ») ; complétée ensuite',
    rg4.ok && v4a.etat === 'reglage_manquant' && v4a.benefice === null && v4b.benefice !== null, { rg4, v4a, v4b });
  test('fonction de lecture des réglages rétablie à l\'identique', (await un(P, "select pg_get_functiondef('interne.l041_reglage(text)'::regprocedure) as d")).d === srcReglage);
  // vente : commande SANS prix au moment de la livraison (la 045 figeait 0)
  await cmd('#V5', [{ produitId: 'ph3', qte: 1 }], null, { transporteur: 'GLS', livreur: '' });
  e = await livrerGls('#V5');
  const v5a = await evl('#V5');
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const v5b = await evl('#V5');
  await q(P, "update public.commandes set prix = 120 where id = '#V5'"); await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const v5c = await evl('#V5');
  test('vente : prix absent à la livraison → vente manquante (jamais 0), « incomplet » ; toujours sans prix → rien d\'inventé ; prix saisi → 120 « reconstitue »',
    e === null && v5a.vente_ttc === null && v5a.vente_ht === null && v5a.etat === 'incomplet' && manque(v5a, 'vente')
    && v5b.vente_ht === null && v5b.benefice === null && Number(v5c.vente_ttc) === 120 && recon(v5c, 'vente'), { v5a, v5b, v5c });
  // coûts : calcul des coûts en panne au secours
  await cmd('#V6', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  retablir = await casser('interne.l045_pieces_figer(text, jsonb)', "create or replace function interne.l045_pieces_figer(p_cmd text, p_lignes jsonb default null) returns jsonb language plpgsql as $$ begin raise exception 'coûts impossibles (simulé)'; end $$");
  e = await livrerGls('#V6'); await retablir();
  const v6a = await evl('#V6');
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const v6b = await evl('#V6');
  test('coûts : calcul en panne → livré, coûts manquants ; régularisés avec les coûts actuels → « reconstitue », listé',
    e === null && v6a.cout_ht === null && manque(v6a, 'couts') && v6b.cout_ht !== null && recon(v6b, 'couts'), { v6a, v6b });
  // colis : calcul des colis en panne au secours
  await cmd('#V7', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  retablir = await casser('interne.l045_colis(jsonb, text, integer)', "create or replace function interne.l045_colis(p_lignes jsonb, p_produit text, p_qte integer) returns integer language plpgsql as $$ begin raise exception 'colis impossibles (simulé)'; end $$");
  e = await livrerGls('#V7'); await retablir();
  const v7a = await evl('#V7');
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const v7b = await evl('#V7');
  test('colis : calcul en panne → livré, colis manquants ; régularisés → 1 colis, « reconstitue », listé',
    e === null && v7a.colis === null && manque(v7a, 'colis') && v7b.colis === 1 && recon(v7b, 'colis'), { v7a, v7b });
  // lignes : événement sans lignes figées (ancien) → lignes de la commande actuelle, signalé
  await cmd('#V8', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await livrerGls('#V8');
  await q(P, "update public.gls_benefice_evenements set lignes_figees = null, couts_pieces = null, cout_ht = null, benefice = null, etat = 'incomplet' where cmd_id = '#V8'");
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const v8 = await evl('#V8');
  test('lignes : non figées → lignes actuelles, « reconstitue » (lignes et coûts listés)', recon(v8, 'lignes') && recon(v8, 'couts'), v8);
  // vente HT (conversion en panne) : section 14, test 3 ; jour : sections 16 (file) et 14 (2c, filet signalé)

  console.log('\n18. PR 35 (6e avis) : filet sur le DERNIER événement du cycle ; vente reconnue au prorata identique (normal, secours, reconstruction)');
  // 1) livraison + retour (colis revenu) inscrits, relivraison en panne totale ET trace perdue (journal en panne) : alerte ouverte
  const perteJournal = async (id, oui) => { await contexte(P); try {
    if (oui) await db.exec(`create or replace function public.test_perte_journal() returns trigger language plpgsql as $$ begin
        if new.cmd_id = '${id}' and new.action = 'gls_suivi_erreur' then raise exception 'journal perdu (simulé)'; end if; return new; end $$;
      create trigger test_perte_journal before insert on public.drop_journal for each row execute function public.test_perte_journal();`);
    else await db.exec('drop trigger if exists test_perte_journal on public.drop_journal');
  } finally { await db.exec('reset role'); } };
  await cmd('#X1', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await livrerGls('#X1');
  await q(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#X1'");
  await panne("new.cmd_id = '#X1'"); await perteJournal('#X1', true);
  e = await livrerGls('#X1');
  await sansPanne(); await perteJournal('#X1', false);
  const x1a = { trace: await nb("public.drop_journal where cmd_id = '#X1' and action = 'gls_suivi_erreur'"),
                alerte: (await un(P, "select vue_at from public.drop_alertes where cle = 'gls_suivi:#X1'")) };
  const rx1 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#X1']);
  const jx1 = await jours('#X1');
  test('(7e avis) livraison + retour inscrits, relivraison SANS trace (journal perdu) : alerte ouverte et marquée ; reprise → cycle INCERTAIN, rien écrit, alerte GARDÉE',
    e === null && x1a.trace === 0 && x1a.alerte && x1a.alerte.vue_at === null && rx1.ok === false && rx1.erreur === 'cycle_incertain' && rx1.motif === 'trace_perdue'
    && jx1.map((x) => x.nature).join(',') === 'livre,retour'
    && (await un(P, "select vue_at from public.drop_alertes where cle = 'gls_suivi:#X1'")).vue_at === null, { x1a, rx1, jx1 });
  // 2) retrait par LITIGE (colis resté chez le client), suivi toujours « livre » : le filet n'invente pas de relivraison
  await cmd('#X2', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await livrerGls('#X2');
  await q(P, "update public.commandes set litige_statut = 'ouvert' where id = '#X2'");
  await q(P, "update public.commandes set litige_statut = 'clos' where id = '#X2'");
  const rx2 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#X2']);
  test('filet : retrait par litige puis litige clos (suivi « livre ») : aucune relivraison inventée', rx2.ok && rx2.deja === true
    && (await jours('#X2')).map((x) => x.nature).join(',') === 'livre,retour', rx2);
  // 3) retrait d'origine INCONNUE (événement d'avant ce correctif) + relivraison sans trace : indéterminé, alerte GARDÉE
  await cmd('#X3', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await livrerGls('#X3');
  await q(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#X3'");
  await q(P, "update public.gls_benefice_evenements set suivi_etat = null where cmd_id = '#X3'");
  await panne("new.cmd_id = '#X3'"); await perteJournal('#X3', true);
  await livrerGls('#X3');
  await sansPanne(); await perteJournal('#X3', false);
  const rx3 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#X3']);
  test('retrait d\'origine inconnue et trace perdue : « cycle_incertain », rien d\'inventé, alerte GARDÉE ouverte', rx3.ok === false && rx3.erreur === 'cycle_incertain'
    && (await jours('#X3')).length === 2 && (await un(P, "select vue_at from public.drop_alertes where cle = 'gls_suivi:#X3'")).vue_at === null, rx3);
  // 4) LIVRAISON PARTIELLE (2 pièces de même prix, 1 livrée) : même vente reconnue (50 % du HT) par le chemin normal, le secours
  //    et la reconstruction du HT depuis le TTC figé (prix inchangé, puis prix changé)
  const partielle = async (id) => {
    await interrupteur('0');
    await cmd(id, [{ produitId: 'ph3', qte: 1 }, { produitId: 'ph5', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
    const pp = (await rpc('admin', 'public.drop_pieces($1)', [id])).pieces;
    for (const x of pp) await rpc('admin', 'public.drop_declarer($1, $2, null, null)', [x.id, 'depot']);
    const cf = await rpc('admin', 'public.drop_confirmer_livraison($1, $2::jsonb)', [id, JSON.stringify(pp.map((x, k) => ({ id: x.id, livree: k === 0 })))]);
    await interrupteur('1');
    return cf && cf.ok && pp.length === 2;
  };
  const okW = [await partielle('#W1'), await partielle('#W2'), await partielle('#W3'), await partielle('#W4')];
  await livrerGls('#W1');
  await panne("new.cmd_id = '#W2' and new.secours is null"); e = await livrerGls('#W2'); await sansPanne();
  const retablirHt = await casser('interne.l041_ht(numeric, numeric)', "create or replace function interne.l041_ht(p_ttc numeric, p_tva numeric) returns numeric language plpgsql immutable as $$ begin raise exception 'panne HT simulée'; end $$");
  await livrerGls('#W3'); await livrerGls('#W4');
  await retablirHt();
  const w3a = await evl('#W3');
  await q(P, "update public.commandes set prix = 240 where id = '#W4'");
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const w = {}; for (const id of ['#W1', '#W2', '#W3', '#W4']) w[id] = await evl(id);
  test('livraison partielle : vente reconnue identique (50 % de 100 = 50) — chemin normal, secours, HT reconstruit (prix inchangé), HT reconstruit (prix changé ensuite)',
    okW.every(Boolean) && e === null && Number(w['#W1'].vente_ht) === 50 && Number(w['#W2'].vente_ht) === 50 && w['#W2'].secours !== null
    && manque(w3a, 'vente_ht') && Number(w['#W3'].vente_ht) === 50 && recon(w['#W3'], 'vente_ht')
    && Number(w['#W4'].vente_ttc) === 120 && Number(w['#W4'].vente_ht) === 50 && recon(w['#W4'], 'vente_ht'), { okW, w, w3a });
  test('règles uniques : ni le déclencheur, ni la reprise, ni la régularisation ne recopient le calcul de vente, l\'état ou le bénéfice',
    !/l041_ht|l045_gls_livre_inserer|round\(v_vht \* \(1 - v_tx/.test((await un(P, "select string_agg(prosrc, ' ') as s from pg_proc where proname in ('l045_gls_suivi', 'liv_gls_reprendre', 'l045_gls_completer', 'l046_appliquer', 'l046_livre_inscrire')")).s));

  console.log('\n19. PR 35 (7e et 8e avis) : jamais de conclusion sur un cycle incertain ; marque « trace perdue » ; prorata depuis les poids ou les nombres');
  // 1) cas exact de l'avis : retour dont l'écriture ET la trace échouent, puis suivi repassé à « livré » avant la reprise
  await cmd('#Z1', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await livrerGls('#Z1');
  await panne("new.cmd_id = '#Z1'"); await perteJournal('#Z1', true);
  e = await echec(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#Z1'");
  await sansPanne(); await perteJournal('#Z1', false);
  const ez1 = await livrerGls('#Z1');
  const az1 = await un(P, "select vue_at from public.drop_alertes where cle = 'gls_suivi:#Z1'");
  const rz1 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#Z1']);
  const jz1 = (await jours('#Z1')).map((x) => x.nature).join(',');
  const cz1 = await un(P, "select c.gls_suivi_n as compteur, (select n from interne.gls_suivi_temoins where cmd_id = '#Z1') as temoins from public.commandes c where c.id = '#Z1'");
  test('7e avis : retour en panne (registre ET journal) puis suivi repassé à « livré » : transition comptée sans témoin, alerte ouverte ; reprise → « cycle_incertain », rien écrit',
    e === null && ez1 === null && az1.vue_at === null && Number(cz1.compteur) > Number(cz1.temoins) && rz1.ok === false && rz1.erreur === 'cycle_incertain'
    && rz1.motif === 'trace_perdue' && jz1 === 'livre' && (await un(P, "select vue_at from public.drop_alertes where cle = 'gls_suivi:#Z1'")).vue_at === null, { az1, cz1, rz1, jz1 });
  const rz1b = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#Z1']);
  test('reprise répétée sur un cycle incertain : même refus, toujours rien écrit', rz1b.erreur === 'cycle_incertain' && (await jours('#Z1')).length === 1, rz1b);
  // marquer l'alerte vue NE suffit PAS : le doute reste (il faut la correction manuelle explicite)
  await rpc('admin', 'public.drop_alerte_vue($1)', [(await un(P, "select id from public.drop_alertes where cle = 'gls_suivi:#Z1'")).id]);
  const rz1v = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#Z1']);
  test('alerte simplement marquée vue : la reprise reste « cycle_incertain » (rien n\'est conclu sans correction explicite)', rz1v.erreur === 'cycle_incertain', rz1v);
  // CORRECTION MANUELLE explicite (administrateur, journalisée) ; une NOUVELLE panne, tracée, est ensuite reprise avec certitude
  const rcl = await rpc('livreur', 'public.liv_gls_cycle_corrige($1)', ['#Z1']);
  const rco = await rpc('admin', 'public.liv_gls_cycle_corrige($1)', ['#Z1']);
  await panne("new.cmd_id = '#Z1'");
  await q(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#Z1'");
  await sansPanne();
  const az1c = await un(P, "select vue_at from public.drop_alertes where cle = 'gls_suivi:#Z1'");
  const rz1c = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#Z1']);
  test('correction manuelle : refusée au livreur ; administrateur → journalisée ; nouvelle panne TRACÉE : alerte rouverte, reprise certaine',
    rcl.erreur === 'admin_requis' && rco.ok && (await nb("public.drop_journal where action = 'gls_suivi_corrige' and cmd_id = '#Z1'")) === 1
    && az1c.vue_at === null && rz1c.ok && rz1c.retours_crees === 1 && (await jours('#Z1')).map((x) => x.nature).join(',') === 'livre,retour', { rco, az1c, rz1c });
  // DOUBLE PANNE (avis sur 2c6b0d1) : registre, journal ET alerte en panne → aucune trace écrite ; la transition SUIVANTE (réussie
  // en elle-même) détecte l'écart : rien au registre, journal + alerte ; reprise « cycle_incertain »
  const perteAlerte = async (id, oui) => { await contexte(P); try {
    if (oui) await db.exec(`create or replace function public.test_perte_alerte() returns trigger language plpgsql as $$ begin
        if new.cle = 'gls_suivi:${id}' then raise exception 'alerte perdue (simulé)'; end if; return new; end $$;
      create trigger test_perte_alerte before insert or update on public.drop_alertes for each row execute function public.test_perte_alerte();`);
    else await db.exec('drop trigger if exists test_perte_alerte on public.drop_alertes');
  } finally { await db.exec('reset role'); } };
  await cmd('#Z2', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await livrerGls('#Z2');
  await panne("new.cmd_id = '#Z2'"); await perteJournal('#Z2', true); await perteAlerte('#Z2', true);
  e = await echec(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#Z2'");
  await sansPanne(); await perteJournal('#Z2', false); await perteAlerte('#Z2', false);
  const az2a = { alertes: await nb("public.drop_alertes where cle = 'gls_suivi:#Z2'"), journal: await nb("public.drop_journal where cmd_id = '#Z2' and action like 'gls_suivi_%'") };
  const rz2a = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#Z2']);
  const ez2 = await livrerGls('#Z2');   // relivraison, sans panne
  const az2b = await un(P, "select vue_at from public.drop_alertes where cle = 'gls_suivi:#Z2'");
  const rz2b = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#Z2']);
  test('double panne (registre + journal + alerte) : « livré » passe, AUCUNE trace ; reprise immédiate → « cycle_incertain » (écart du compteur)',
    e === null && az2a.alertes === 0 && az2a.journal === 0 && rz2a.erreur === 'cycle_incertain' && rz2a.motif === 'trace_perdue', { az2a, rz2a });
  test('double panne : la transition suivante détecte l\'écart → rien au registre (livraison seule), journal + alerte visible ; reprise « cycle_incertain »',
    ez2 === null && (await jours('#Z2')).map((x) => x.nature).join(',') === 'livre' && az2b && az2b.vue_at === null
    && (await nb("public.drop_journal where cmd_id = '#Z2' and action = 'gls_suivi_erreur' and details ->> 'erreur' like '%sans aucune trace%'")) === 1
    && rz2b.erreur === 'cycle_incertain', { az2b, rz2b });
  // le compteur n'est jamais fixé par l'appli
  await q(P, "update public.commandes set gls_suivi_n = 999 where id = '#Z2'");
  test('compteur de transitions : une écriture de l\'appli ne peut pas le modifier', Number((await un(P, "select gls_suivi_n from public.commandes where id = '#Z2'")).gls_suivi_n) < 999);
  // entrée d'avant la 046 DÉJÀ reprise par la 045 (gls_suivi_repris plus récent) : n'empêche plus de conclure
  await cmd('#Z4', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await livrerGls('#Z4');
  await q(P, "insert into public.drop_journal (action, cmd_id, details) values ('gls_suivi_erreur', '#Z4', '{\"erreur\":\"ancienne\"}'::jsonb), ('gls_suivi_repris', '#Z4', '{\"evenement\":1}'::jsonb)");
  const rz4 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#Z4']);
  test('entrée d\'avant la 046 déjà reprise par la 045 : ni en attente, ni « incertaine » ; reprise certaine', rz4.ok === true
    && (await un(P, "select interne.l046_attente('#Z4') as a")).a === false, rz4);

  // 2) PRORATA : parité exacte avec interne.l041_marge (poids inégaux, poids nuls → nombres, tout livré, rien livré, non découpée)
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('py1', 'Article fictif y1', 'Accessoire', 37, 50), ('py2', 'Article fictif y2', 'Accessoire', 113, 50), ('py3', 'Article fictif y3', 'Accessoire', 10, 50), ('py4', 'Article fictif y4', 'Accessoire', 10, 50), ('py5', 'Article fictif y5', 'Accessoire', 10, 50), ('py6', 'Article fictif y6', 'Accessoire', 60, 50)");
  const decoupe = async (id, produits, livrees, prix) => {
    await interrupteur('0');
    await cmd(id, produits.map((x) => ({ produitId: x, qte: 1 })), prix, { transporteur: 'GLS', livreur: '' });
    const pp = (await rpc('admin', 'public.drop_pieces($1)', [id])).pieces;
    for (const x of pp) await rpc('admin', 'public.drop_declarer($1, $2, null, null)', [x.id, 'depot']);
    const cf = await rpc('admin', 'public.drop_confirmer_livraison($1, $2::jsonb)', [id, JSON.stringify(pp.map((x, k) => ({ id: x.id, livree: livrees[k] })))]);
    await interrupteur('1');
    return cf && cf.ok && pp.length === produits.length;
  };
  const configs = [['#Y1', ['py1', 'py2'], [true, false], 999.99], ['#Y2', ['py1', 'py2', 'py6'], [false, true, true], 1234.57],
                   ['#Y3', ['py3', 'py4', 'py5'], [true, false, false], 1000], ['#Y4', ['py1', 'py2'], [true, true], 777.77],
                   ['#Y5', ['py1', 'py3'], [false, true], 450.5]];
  const parite = []; const okcs = [];
  for (const [id, pr, lv, prix] of configs) okcs.push(await decoupe(id, pr, lv, prix));
  // prix catalogue devenu nul (fiches à reprendre) APRÈS la vente : plus de poids → parts au NOMBRE de pièces
  await q(P, "update public.produits set prix = 0 where id in ('py3', 'py4', 'py5')");
  for (const [k, [id, pr, lv, prix]] of configs.entries()) {
    const okc = okcs[k];
    const v = await un(P, "select interne.l046_vente_ht($1, $2) as nous, (interne.l041_marge($1) ->> 'vente_ht')::numeric as marge", [id, prix]);
    parite.push({ id, okc, nous: v.nous, marge: v.marge });
  }
  test('prorata : vente reconnue IDENTIQUE à interne.l041_marge au centime (poids inégaux, poids nuls → nombres de pièces, tout livré, rien de livré au poids)',
    parite.every((x) => x.okc && x.nous === x.marge), parite);
  // exemple de l'avis : 3 pièces de même poids, 1 livrée, TTC figé 1 200, prix courant ensuite 240 → 1 000 × 1/3 = 333,33 (pas 333,35)
  const okZ = await decoupe('#Y6', ['py6', 'ph3', 'ph5'], [true, false, false], 1200);
  const casse = await casser('interne.l041_ht(numeric, numeric)', "create or replace function interne.l041_ht(p_ttc numeric, p_tva numeric) returns numeric language plpgsql immutable as $$ begin raise exception 'panne HT simulée'; end $$");
  await livrerGls('#Y6'); await casse();
  await q(P, "update public.commandes set prix = 240 where id = '#Y6'");
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const y6 = await evl('#Y6');
  test('avis : TTC figé 1 200 puis prix 240, 1 pièce livrée sur 3 de même poids → vente reconnue 333,33 (calculée depuis les poids, arrondie une fois)',
    okZ && Number(y6.vente_ttc) === 1200 && Number(y6.vente_ht) === 333.33 && (y6.secours.reconstitue_avec || []).includes('vente_ht'), y6);

  console.log('\n20. PR 35 (9e avis) : entrée de secours gardée en attente ; coût complété signalé ; coûts irrécupérables laissés NULL');
  // 1) panne (le SECOURS inscrit la livraison), puis retour, puis relivraison, puis reprise
  await cmd('#R1', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await panne("new.cmd_id = '#R1' and new.secours is null");
  e = await livrerGls('#R1');
  await sansPanne();
  const att1 = (await un(P, "select interne.l046_attente('#R1') as a")).a;
  await q(P, "update public.commandes set gls_livraison_etat = 'retour' where id = '#R1'");
  await livrerGls('#R1');
  const avantR1 = (await jours('#R1')).map((x) => x.nature).join(',');
  const rr1 = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#R1']);
  const apresR1 = (await jours('#R1')).map((x) => x.nature).join(',');
  test('panne (secours) → retour → relivraison → reprise : l\'entrée de secours reste EN ATTENTE, retour et relivraison mis en file ; reprise : livre, retour, livre ; alerte fermée',
    e === null && att1 === true && avantR1 === 'livre' && (await nb("public.drop_journal where cmd_id = '#R1' and action = 'gls_suivi_differe'")) === 2
    && rr1.ok && apresR1 === 'livre,retour,livre' && (await un(P, "select vue_at from public.drop_alertes where cle = 'gls_suivi:#R1'")).vue_at !== null, { att1, avantR1, rr1, apresR1 });
  // 2) coût d'une pièce complété depuis la source actuelle : « reconstitue », affiché ainsi
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pr7', 'Article fictif sans revient r7', 'Accessoire', 60, 5)");
  await cmd('#R2', [{ produitId: 'pr7', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  await livrerGls('#R2');
  const r2a = await evl('#R2');
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pr7', 9, 'CUMP')");
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const r2b = await evl('#R2'); B = await rpc('admin', 'public.liv_benefice_jour($1)', [AUJ]);
  test('coût inconnu complété depuis la source actuelle : « reconstitue » (coûts listés), affiché ainsi à l\'écran du bénéfice',
    r2a.etat === 'incomplet' && recon(r2b, 'couts') && ((B.gls || []).find((x) => x.cmd_id === '#R2') || {}).etat === 'reconstitue', { r2a, r2b });
  // 3) coûts non figés et reconstruction en panne à la régularisation : NULL gardé (jamais [] ni coût nul), nouvel essai réussi ensuite
  await cmd('#R3', [{ produitId: 'ph3', qte: 1 }], 120, { transporteur: 'GLS', livreur: '' });
  let retablirPf = await casser('interne.l045_pieces_figer(text, jsonb)', "create or replace function interne.l045_pieces_figer(p_cmd text, p_lignes jsonb default null) returns jsonb language plpgsql as $$ begin raise exception 'coûts impossibles (simulé)'; end $$");
  await livrerGls('#R3');
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);   // reconstruction encore en panne
  const r3a = await evl('#R3');
  const r3aPieces = (await un(P, "select couts_pieces from public.gls_benefice_evenements where cmd_id = '#R3'")).couts_pieces;
  await retablirPf();
  await rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const r3b = await evl('#R3');
  test('coûts irrécupérables à la régularisation : couts_pieces et coût laissés NULL, bénéfice NON calculé ; régularisation suivante : coûts reconstruits, « reconstitue »',
    r3aPieces === null && r3a.cout_ht === null && r3a.benefice === null && r3a.etat === 'incomplet'
    && r3b.cout_ht !== null && r3b.benefice !== null && recon(r3b, 'couts'), { r3a, r3aPieces, r3b });

  // RETOUR ARRIÈRE de la 046 (texte de son en-tête ; blocs de la 045 rejoués tels quels), puis réapplication
  const src46 = lireMigration('046_gls_correctifs.sql').split('\r').join('');
  const bloc = (src, debut) => { const i = src.indexOf(debut); const j = src.indexOf('\nrevoke all on function', i); const k = src.indexOf('\n', j + 1);
    let fin = k; if (src.slice(k + 1).startsWith('grant execute')) fin = src.indexOf('\n', k + 1); return src.slice(i, fin + 1); };
  const m45 = lireMigration('045_encaissements_gls.sql').split('\r').join('');
  const rejeu = bloc(m45, 'create or replace function interne.l045_gls_suivi') + bloc(m45, 'create or replace function interne.l045_gls_completer')
    + bloc(m45, 'create or replace function public.liv_gls_reprendre');
  const ra = src46.indexOf('--   begin;'), rb = src46.indexOf('--   commit;', ra);
  const retour = src46.slice(ra, rb + '--   commit;'.length).split('\n').map((l) => l.replace(/^--   /, ''))
    .map((l) => (/^-- ensuite seulement/.test(l) ? rejeu + l : l)).join('\n');
  let eRa = null; await contexte(P); try { await db.exec(retour); } catch (err) { eRa = err.message; } finally { await db.exec('reset role'); }
  const restes = Number((await un(P, "select count(*)::int as n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'interne' and p.proname like 'l046\\_%'")).n);
  const srcSuivi = (await un(P, "select prosrc from pg_proc where proname = 'l045_gls_suivi'")).prosrc;
  test('retour arrière de la 046 joué sans erreur : fonctions de la 045 rétablies, plus aucune fonction l046',
    eRa === null && restes === 0 && !/l046/.test(srcSuivi) && (await nb("pg_trigger where tgname = 'commandes_gls_045'")) === 1, { eRa, restes, l046: /l046/.test(srcSuivi), trig: await nb("pg_trigger where tgname = 'commandes_gls_045'") });
  let eRe = null; try { await db.exec(lireMigration('046_gls_correctifs.sql')); } catch (err) { eRe = err.message; }
  test('046 RÉAPPLIQUÉE après le retour arrière (auto-contrôle passé)', eRe === null, eRe);

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ÉCHEC DU BANC 046 :', e && e.stack || e); process.exit(1); });
