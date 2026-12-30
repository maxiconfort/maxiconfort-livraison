// Banc RÉEL de la migration 060 (article acheté AVANT la livraison, même sans commande) sur base PostgreSQL JETABLE EN MÉMOIRE
// (@electric-sql/pglite 0.2.17). VALEURS FICTIVES (dépôt PUBLIC). Usage : node outils/test-060-pglite.js
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
const VERSION_ATTENDUE = '0.2.17';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 060 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la migration 060 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 060 : dépendance @electric-sql/pglite absente — rien n\'a été testé.');
  process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
const lire = (f) => fs.readFileSync(path.join(racine, 'supabase', f), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };

const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 060 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { RELEVE, SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  let pkg = { version: '?' };
  try { let d = path.dirname(require.resolve('@electric-sql/pglite'));
        while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
        pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch (e) { /* version inconnue */ }
  if (pkg.version !== VERSION_ATTENDUE) { console.error('ÉCHEC DU BANC 060 : pglite ' + pkg.version + ' ≠ ' + VERSION_ATTENDUE); process.exit(2); }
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

  console.log('\n1. SCHÉMA RELEVÉ, migrations 038b → 059 puis 060');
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
                   '054_lignes_reliees_a_l_entree.sql', '055_correction_cout_connu.sql',
                   '057_resync_commande_livree.sql', '058_resync_piece_cout_inconnu.sql', '059_camion_sans_lignes_fantomes.sql']) {
    const err = await appliquer(lireMigration(m));
    if (err) { test('migration ' + m + ' appliquée telle quelle', false, err); console.log('\nRÉSULTAT : arrêt. ' + ok + ' réussis, ' + ko + ' échec(s)'); process.exit(1); }
  }
  test('038b → 059 appliquées telles quelles', true);

  // Données FICTIVES (session livreur : « livreur-a », tournées et commandes : « Livreur-A »)
  await q(P, "update public.parametres set valeur = '1' where cle = 'livreur_auto_actif'");
  await q(P, `insert into public.produits (id, nom, cat, prix, stock, composants) values
    ('pn', 'Lit fictif', 'Lit', 300, 0, null), ('ps', 'Sommier fictif', 'Sommier', 100, 5, null), ('px', 'Sans fournisseur', 'Lit', 90, 0, null),
    ('pack', 'Pack fictif', 'Ensemble', 400, 0, '[{"id":"pn","qte":1},{"id":"ps","qte":1}]'::jsonb)`);
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('ps', 40, 'CUMP')");
  await q('admin', "insert into public.fournisseurs (nom, adresse) values ('Fournisseur fictif', '1 rue Fictive'), ('Autre fictif', '2 rue Fictive')");
  const [F1, F2] = (await q(P, 'select id from public.fournisseurs order by id')).map((x) => x.id);
  await q('admin', 'insert into public.fournisseur_prix (produit_id, fournisseur_id, prix_achat_ht) values ($1, $2, 90), ($3, $2, 50)', ['pn', F1, 'ps']);
  const jour = async (n) => (await un(P, "select to_char((now() at time zone 'Europe/Paris')::date + $1::integer, 'YYYY-MM-DD') as d", [n])).d;
  const J0 = await jour(0), J1 = await jour(-1), J2 = await jour(-2), J5 = await jour(-5), JP = await jour(1);
  const tournee = (id, liv, d, cmds) => q(P, "insert into public.tournees (id, livreur, date_tournee, statut, stops) values ($1, $2, $3, 'en cours', $4::jsonb)", [id, liv, d, JSON.stringify((cmds || []).map((c) => ({ cmdId: c })))]);
  await tournee('T-HIER', 'Livreur-A', J1); await tournee('T-AUJ', 'Livreur-A', J0, ['#A1', '#A2', '#A3', '#A4', '#A5', '#A6', '#A7', '#A8']); await tournee('T-B', 'Livreur-B', J0, ['#B1']); await tournee('T-VIEUX', 'Livreur-A', J5);
  const cmd = (id, prod, n, liv) => q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, paie, stpaie) values ($1, 'Client fictif', $2::jsonb, 300, $3, 'RANOU', 'en-route', $4, 'CB', 'Payé')", [id, JSON.stringify([{ produitId: prod, qte: n || 1 }]), liv || 'Livreur-A', J0]);
  const livrer = (id) => echec('admin', "update public.commandes set statut = 'livré' where id = $1", [id]);
  const statut = (id, s) => q('admin', 'update public.commandes set statut = $2 where id = $1', [id, s]);
  const pieces = (id) => q(P, 'select q.*, k.cout_ht, k.source from public.commande_pieces q left join public.pieces_couts k on k.piece_id = q.id and k.cycle = q.cycle where q.cmd_id = $1 order by q.id', [id]);
  const acheter = (qui, cle, prod, montant, o) => { o = o || {}; return rpc(qui, 'public.liv_achat_avance($1, $2, $3, $4, $5, $6, $7, $8, $9)', [cle, prod, o.f || F1, montant, o.n === undefined ? 1 : o.n, o.mode || 'especes', o.date || null, o.liv || null, o.tour || null]); };
  const deps = (w) => q(P, 'select * from public.depenses ' + (w || '') + ' order by id');
  const nAchats = () => nb("public.achats_fournisseur where statut = 'paye'");
  const camion = () => nb("public.stock_camion where status = 'en_camion' and utilise_par_piece is null");

  console.log('\n2. SANS LA 060 : LE DÉFAUT');
  await cmd('#A8', 'pn'); let e = await livrer('#A8');
  test('témoin : article acheté la veille et noté à la main → le « Livré » achète une seconde fois', e === null && (await nAchats()) === 1 && (await deps()).length === 1, e);

  console.log('\n3. INSTALLATION (deux fois), ACHATS EXISTANTS INCHANGÉS');
  const avant = JSON.stringify(await q(P, 'select id, piece_id, cmd_id, statut, montant_paye_ht, depense_id from public.achats_fournisseur order by id'));
  let err = await appliquer(lireMigration('060_achat_avant_livraison.sql')); test('060 appliquée telle quelle', err === null, err);
  err = await appliquer(lireMigration('060_achat_avant_livraison.sql')); test('… et une seconde fois', err === null, err);
  test('achats existants inchangés', avant === JSON.stringify(await q(P, 'select id, piece_id, cmd_id, statut, montant_paye_ht, depense_id from public.achats_fournisseur order by id')));
  test('un achat sans pièce ni commande reste interdit hors achat en avance', /achats_piece_ou_avance_060/.test(await echec(P, 'insert into public.achats_fournisseur (fournisseur_id, prix_prevu_ht) values ($1, 10)', [F1]) || ''));

  console.log('\n4. ACHAT LA VEILLE, COMMANDE CRÉÉE ET LIVRÉE LE LENDEMAIN');
  let r = await acheter('livreur', 'cle-achat-0001', 'pn', 85, { date: J1 });
  test('achat enregistré par le livreur, sur la tournée d’hier', r.ok === true && r.deja === false && r.tournee_id === 'T-HIER' && r.achats.length === 1, r);
  const A1 = r.achats[0].achat; let d = (await deps("where id = 'auto-" + A1 + "'"))[0];
  test('une dépense, au montant payé, datée du jour d’achat', d && Number(d.montant) === 85 && d.date_depense === J1 && d.tournee_id === 'T-HIER' && d.livreur === 'Livreur-A' && d.mode_paie === 'Espèces', d);
  const a1 = await un(P, 'select * from public.achats_fournisseur where id = $1', [A1]);
  test('prix payé gardé (85), prix proposé gardé à part (90)', Number(a1.montant_paye_ht) === 85 && Number(a1.prix_prevu_ht) === 90 && a1.statut === 'paye', a1);
  r = await acheter('livreur', 'cle-achat-0001', 'pn', 85, { date: J1 });
  test('même envoi rejoué : rien de plus', r.ok && r.deja === true && r.achats[0].achat === A1 && (await deps()).length === 2 && (await camion()) === 1, r);
  test('même clé pour un autre produit : refusée', (await acheter('livreur', 'cle-achat-0001', 'ps', 85, { date: J1 })).erreur === 'cle_deja_utilisee');
  await cmd('#A1', 'pn');
  const matin = JSON.stringify(await rpc('admin', "public.liv_liste_matin('T-AUJ')"));
  test('liste du matin : article déjà dans le camion', /"source"\s*:\s*"camion"/.test(matin) || /"camion"\s*:\s*\[\s*\{/.test(matin), matin.slice(0, 400));
  e = await livrer('#A1'); let p = (await pieces('#A1'))[0];
  test('« Livré » accepté : article pris dans le camion, coût = 85', e === null && p.provenance === 'camion' && p.origine === 'fournisseur' && Number(p.cout_ht) === 85 && p.source === 'achat_camion' && p.livraison === 'livree', { e, p });
  test('UNE SEULE dépense et un seul achat pour cet article', (await deps()).length === 2 && (await nAchats()) === 2);
  test('unité sortie du camion', (await camion()) === 0);

  test('abandon d’un achat enregistré : la base le dit, rien ne change', (await rpc('livreur', "public.liv_achat_avance_abandonner('cle-achat-0001')")).enregistre === true);
  test('abandon d’une demande jamais arrivée, puis arrivée tardive : refusée', (await rpc('livreur', "public.liv_achat_avance_abandonner('cle-tardive-01')")).enregistre === false && (await acheter('livreur', 'cle-tardive-01', 'pn', 85)).erreur === 'demande_abandonnee');
  test('abandon par la collaboratrice : refusé', (await rpc('collab', "public.liv_achat_avance_abandonner('cle-tardive-02')")).ok === false);

  console.log('\n5. PRODUIT AUSSI EN STOCK');
  r = await acheter('livreur', 'cle-achat-0002', 'ps', 50); await cmd('#A2', 'ps'); e = await livrer('#A2'); p = (await pieces('#A2'))[0];
  test('l’article acheté part avant le stock : coût 50, stock du dépôt inchangé (5)', e === null && p.provenance === 'camion' && Number(p.cout_ht) === 50 && (await stock('ps')) === 5, { e, p });
  const ded = await rpc('admin', "public.deduire_stock_livraison('#A2')");
  test('déduction du stock après livraison : dépôt toujours à 5', (await stock('ps')) === 5, ded);

  console.log('\n6. DEUX UNITÉS');
  r = await acheter('livreur', 'cle-achat-0003', 'pn', 80, { n: 2, mode: 'cb' });
  test('deux achats, deux dépenses CB, deux unités, total 160', r.ok && r.achats.length === 2 && Number(r.total) === 160 && (await camion()) === 2 && (await deps("where mode_paie = 'CB'")).length === 2, r);
  await cmd('#A3', 'pn', 3); const n0 = await nAchats(); e = await livrer('#A3'); p = await pieces('#A3');
  test('commande de 3 : 2 du camion à 80, 1 seule achetée au « Livré »', e === null && p.filter((x) => x.provenance === 'camion' && Number(x.cout_ht) === 80).length === 2 && p.filter((x) => x.provenance === 'fournisseur').length === 1 && (await nAchats()) === n0 + 1, { e, p });

  console.log('\n7. LIVRAISON REPORTÉE');
  r = await acheter('admin', 'cle-achat-0004', 'pn', 88, { date: J5, liv: 'livreur-a' });
  test('achat d’il y a 5 jours saisi par le bureau, tournée de ce jour-là', r.ok && r.tournee_id === 'T-VIEUX', r);
  const A4 = r.achats[0].achat; await cmd('#A4', 'pn'); await statut('#A4', 'reporté'); const n1 = await nAchats(); await statut('#A4', 'en-route'); e = await livrer('#A4'); p = (await pieces('#A4'))[0];
  test('livrée 5 jours après : même article, aucun second achat', e === null && p.provenance === 'camion' && Number(p.cout_ht) === 88 && (await nAchats()) === n1, { e, p });
  await statut('#A4', 'en-attente'); r = await rpc('admin', "public.recrediter_stock_livraison('#A4')");
  test('livraison annulée : l’article revient dans le camion', r.ok && (await un(P, 'select status from public.stock_camion where achat_id = $1', [A4])).status === 'en_camion', r);
  e = await livrer('#A4'); p = (await pieces('#A4'))[0];
  test('relivrée : toujours le même achat, une seule dépense', e === null && p.provenance === 'camion' && Number(p.cout_ht) === 88 && (await nAchats()) === n1, { e, p });

  console.log('\n8. AUTRE LIVREUR');
  r = await acheter('livreur', 'cle-achat-0005', 'pn', 70); const A5 = r.achats[0].achat;
  await cmd('#B1', 'pn', 1, 'Livreur-B'); const n2 = await nAchats(); e = await livrer('#B1'); p = (await pieces('#B1'))[0];
  test('l’article d’un livreur ne sert pas la commande d’un autre', e === null && p.provenance === 'fournisseur' && (await nAchats()) === n2 + 1 && (await camion()) === 1, { e, p });
  r = await acheter('livreur', 'cle-achat-0006', 'pn', 70, { liv: 'Livreur-B' });
  test('un livreur n’achète que pour lui-même', r.ok && (await un(P, 'select livreur from public.achats_fournisseur where id = $1', [r.achats[0].achat])).livreur === 'Livreur-A', r); const A6 = r.achats[0].achat;

  console.log('\n9. ANNULATION ET CORRECTION');
  const annuler = (qui, a, m) => rpc(qui, 'public.liv_achat_avance_annuler($1, $2)', [a, m === undefined ? 'erreur de saisie' : m]);
  test('motif obligatoire', (await annuler('admin', A5, 'x')).erreur === 'motif_requis');
  test('sans session ou collaboratrice : refus', (await annuler('aucune', A5)).erreur === 'session_requise' && (await annuler('collab', A5)).erreur === 'session_requise');
  r = await annuler('livreur', A5);
  test('livreur, jour même, article non utilisé : dépense retirée, unité retirée, achat annulé', r.ok && (await deps("where id = 'auto-" + A5 + "'")).length === 0 && (await un(P, 'select statut from public.achats_fournisseur where id = $1', [A5])).statut === 'annule' && (await un(P, 'select status from public.stock_camion where achat_id = $1', [A5])).status === 'annule', r);
  test('annulé deux fois : sans effet', (await annuler('livreur', A5)).deja === true);
  test('article déjà livré : annulation refusée', (await annuler('admin', A1)).erreur === 'article_deja_utilise');
  await q(P, "update public.achats_fournisseur set cree_at = now() - interval '2 days' where id = $1", [A6]);
  test('livreur, deux jours après : refusé (le bureau s’en charge)', (await annuler('livreur', A6)).erreur === 'delai_depasse');
  test('un achat automatique ordinaire n’est pas annulable par cette voie', (await annuler('admin', (await un(P, 'select id from public.achats_fournisseur where avance_cle is null order by id limit 1')).id)).erreur === 'achat_introuvable');
  const corriger = (qui, a, m) => rpc(qui, 'public.liv_achat_avance_corriger($1, $2, $3)', [a, m, 'ticket mal lu']);
  test('correction réservée au bureau', (await corriger('livreur', A1, 95)).erreur === 'admin_requis');
  r = await corriger('admin', A1, 95);
  test('correction après livraison : achat, dépense et coût de la commande à 95', r.ok && Number((await deps("where id = 'auto-" + A1 + "'"))[0].montant) === 95 && Number((await pieces('#A1'))[0].cout_ht) === 95, r);
  test('la dépense ne se modifie pas directement', /DEPENSE_AUTOMATIQUE/.test(await echec('admin', "update public.depenses set montant = 1 where id = 'auto-" + A1 + "'") || ''));

  console.log('\n10. POINT DE CAISSE VALIDÉ');
  const valider = async (id, d) => { const k = await un(P, 'select interne.l038b_depenses_especes($1) as d, interne.l038b_arrets_caisse((select t.stops::jsonb from public.tournees t where t.id = $1)) as a', [id]);
    await q('admin', "insert into public.caisse_remises (key_remise, livreur, periode, validee, par, controle_depenses, controle_arrets) values ($1, 'Livreur-A', $2, true, 'admin', $3, $4)", ['t_' + id, d, k.d, JSON.stringify(k.a)]); };
  await valider('T-HIER', J1);
  const avantC = [(await deps()).length, await camion(), await nb('public.achats_fournisseur')];
  r = await acheter('livreur', 'cle-achat-0007', 'pn', 85, { date: J1 });
  test('achat refusé, rien d’écrit', r.erreur === 'point_caisse_valide' && JSON.stringify(avantC) === JSON.stringify([(await deps()).length, await camion(), await nb('public.achats_fournisseur')]), r);
  test('correction refusée', (await corriger('admin', A1, 99)).erreur === 'point_caisse_valide');
  await valider('T-AUJ', J0);
  test('annulation refusée', (await annuler('admin', A6)).erreur === 'point_caisse_valide' && (await camion()) === 1);
  await q(P, 'delete from public.caisse_remises');
  r = await acheter('livreur', 'cle-achat-0010', 'pn', 82, { date: J1 }); const A10 = r.achats[0].achat;
  await valider('T-HIER', J1); await cmd('#A5', 'pn'); const n3 = await nAchats(); e = await livrer('#A5'); p = (await pieces('#A5'))[0];
  test('caisse de la veille validée le soir, livraison le lendemain : article pris au camion, aucune nouvelle dépense', e === null && p.stock_camion_id === (await un(P, 'select id from public.stock_camion where achat_id = $1', [A10])).id && Number(p.cout_ht) === 82 && (await nAchats()) === n3, { e, p, A10 });
  await q(P, 'delete from public.caisse_remises');

  console.log('\n11. SAISIES REFUSÉES');
  const refus = async (nom, attendu, prod, m, o, qui, cle) => { const n = await nb('public.achats_fournisseur'); const x = await acheter(qui || 'admin', cle || 'cle-refus-0001', prod, m, Object.assign({ liv: 'Livreur-A' }, o)); test(nom, x.ok === false && x.erreur === attendu && (await nb('public.achats_fournisseur')) === n, x); };
  await refus('montant nul', 'montant_invalide', 'pn', 0); await refus('montant négatif', 'montant_invalide', 'pn', -5); await refus('montant absent', 'montant_invalide', 'pn', null); await refus('montant NaN', 'montant_invalide', 'pn', 'NaN'); await refus('montant trop grand', 'montant_invalide', 'pn', 5001);
  await refus('quantité 0', 'quantite_invalide', 'pn', 50, { n: 0 }); await refus('quantité 11', 'quantite_invalide', 'pn', 50, { n: 11 }); await refus('quantité absente', 'quantite_invalide', 'pn', 50, { n: null });
  await refus('produit inconnu', 'produit_introuvable', 'zz', 50); await q(P, "insert into public.produits (id, nom, cat, prix, stock, actif) values ('pi', 'Retiré fictif', 'Lit', 10, 0, false)"); await refus('produit retiré du catalogue', 'produit_introuvable', 'pi', 50); await refus('pack : acheter les composants', 'produit_compose', 'pack', 50); await refus('fournisseur inconnu', 'fournisseur_introuvable', 'pn', 50, { f: 99999 });
  await refus('date future', 'date_invalide', 'pn', 50, { date: JP }); await refus('date impossible', 'date_invalide', 'pn', 50, { date: '2026-02-31' }); await refus('livreur : avant-hier', 'date_invalide', 'pn', 50, { date: J2 }, 'livreur');
  await refus('livreur inconnu', 'livreur_inconnu', 'pn', 50, { liv: 'Personne' }); await refus('livreur absent', 'livreur_requis', 'pn', 50, { liv: ' ' }); await refus('mode inconnu', 'mode_invalide', 'pn', 50, { mode: 'cheque' }); await refus('clé trop courte', 'cle_invalide', 'pn', 50, {}, 'admin', 'x');
  await refus('tournée d’un autre livreur', 'tournee_invalide', 'pn', 50, { tour: 'T-B' }); await refus('collaboratrice', 'session_requise', 'pn', 50, {}, 'collab'); await refus('sans session', 'session_requise', 'pn', 50, {}, 'aucune');
  r = await acheter('livreur', 'cle-achat-0008', 'px', 33.336, { f: F2, date: J0, tour: 'T-AUJ' });
  test('fournisseur sans prix enregistré : montant saisi accepté, arrondi au centime', r.ok && Number(r.total) === 33.34 && r.tournee_id === 'T-AUJ', r);
  r = await acheter('admin', 'cle-achat-0009', 'px', 40, { f: F2, date: J2, liv: 'LIVREUR-A' });
  test('jour sans tournée : dépense enregistrée sans tournée', r.ok && r.tournee_id === null && (await deps("where id = 'auto-" + r.achats[0].achat + "'"))[0].tournee_id === null, r);

  console.log('\n12. ÉCRAN');
  const ec = await rpc('livreur', 'public.liv_achat_avance_ecran()'), ea = await rpc('admin', 'public.liv_achat_avance_ecran()');
  test('fournisseurs et articles en attente du livreur', ec.ok && ec.fournisseurs.length === 2 && ec.camion.length === 3 && ec.camion.every((x) => x.livreur === 'Livreur-A'), ec);
  test('prix proposés : bureau tous, livreur seulement les références activées', ea.prix.length === 2 && ec.prix.length === 0, [ea.prix, ec.prix]);
  await q('admin', "insert into public.drop_produits (produit_id, actif, motif) values ('pn', true, 'rupture')");
  test('référence activée : prix proposé au livreur', (await rpc('livreur', 'public.liv_achat_avance_ecran()')).prix.length === 1);
  test('collaboratrice et sans session : refus', (await rpc('collab', 'public.liv_achat_avance_ecran()')).ok === false && (await rpc('aucune', 'public.liv_achat_avance_ecran()')).ok === false);
  const ctl = await rpc('admin', 'public.drop_controler()'); test('contrôle du bureau : fonctionne avec des achats sans commande', ctl.ok === true, ctl);
  const dj = await rpc('admin', 'public.liv_achats_auto($1)', [J0]); test('liste des achats automatiques : inchangée (achats en avance à part)', dj.ok && dj.achats.every((x) => x.cmd_id), dj);
  const ben = await rpc('admin', 'public.liv_benefice_jour($1)', [J0]); test('bénéfice du jour : calculé', ben && ben.ok !== false, ben);
  const rt = await un(P, 'select id from public.stock_camion where status = $1 and utilise_par_piece is null order by charge_at limit 1', ['en_camion']);
  const s0 = await stock('px'); e = await echec('admin', "update public.stock_camion set status = 'retourne_depot' where id = $1", [rt.id]);
  test('retour au dépôt d’un article acheté en avance : stock + 1 au prix payé', e === null && (await nb('public.stock_tampon_lots')) === 1, { e, s0 });
  // la caisse de ces jours est validée plus haut : point de caisse retiré pour éprouver la correction d'un article revenu au dépôt
  await q(P, 'delete from public.caisse_remises'); const RD = (await un(P, 'select achat_id from public.stock_camion where id = $1', [rt.id])).achat_id;
  const lot = () => un(P, "select l.prix_achat_ht::float8 as prix, e.total_ht::float8 as ht, e.total_ttc::float8 as ttc from public.stock_tampon_lots l join public.stock_tampon_entrees e on e.id = l.entree_id");
  r = await corriger('admin', RD, 77); let lt = await lot(); const at = await un(P, 'select montant_paye_ttc::float8 as ttc from public.achats_fournisseur where id = $1', [RD]);
  test('montant corrigé après retour au dépôt : le coût du lot suit', r.ok && lt.prix === 77 && lt.ht === 77 && lt.ttc === at.ttc, { r, lt, at });
  { const src = lireMigration('060_achat_avant_livraison.sql'), c = src.slice(src.indexOf('function public.liv_achat_avance_corriger('));
    const v = c.indexOf('from public.stock_camion where achat_id = p_achat for update'); test('correction : article du camion verrouillé AVANT l’achat (retour au dépôt simultané)', v > 0 && v < c.indexOf('from public.achats_fournisseur where id = p_achat for update')); }
  await q(P, 'update public.stock_tampon_lots set quantite_restante = 0'); r = await corriger('admin', RD, 88); lt = await lot();
  test('… déjà ressorti du dépôt : correction refusée, rien ne change', r.erreur === 'article_sorti_du_depot' && lt.prix === 77 && Number((await deps("where id = 'auto-" + RD + "'"))[0].montant) === 77, { r, lt });

  console.log('\n13. PIÈCE DÉJÀ DÉCLARÉE « FOURNISSEUR », ACHAT ENCORE PRÉVU');
  await q(P, "update public.stock_camion set status = 'vendu' where status = 'en_camion' and utilise_par_piece is null").catch(() => q(P, "delete from public.stock_camion where status = 'en_camion' and utilise_par_piece is null"));
  await q(P, "update public.produits set stock = 0 where id = 'pn'");
  for (const x of ['#P1', '#P2', '#P3']) await cmd(x, 'pn');
  await q(P, "update public.tournees set stops = $1::jsonb where id = 'T-AUJ'", [JSON.stringify(['#P1', '#P2', '#P3'].map((x) => ({ cmdId: x })))]);
  const prevoir = async (x) => { await rpc('admin', 'public.drop_pieces($1)', [x]); const pc = (await pieces(x))[0]; const z = await rpc('admin', "public.drop_declarer($1, 'fournisseur', $2, null)", [pc.id, F1]); return [z, (await pieces(x))[0]]; };
  const matinP = async () => { const z = await rpc('admin', "public.liv_liste_matin('T-AUJ')"); return [(z.camion || []).reduce((n, g) => n + Number(g.qte), 0), (z.acheter || []).reduce((n, g) => n + g.articles.reduce((m, y) => m + Number(y.qte), 0), 0)].join('/'); };
  const [z1, pp1] = await prevoir('#P1'), [z2, pp2] = await prevoir('#P2');
  const prevuAvant = await un(P, 'select statut from public.achats_fournisseur where id = $1', [pp1.achat_id]);
  test('situation : deux pièces « fournisseur », achats prévus', z1.ok && z2.ok && prevuAvant && prevuAvant.statut === 'prevu' && pp2.achat_id !== null, { z1, z2, prevuAvant });
  const mAvant = await matinP(); r = await acheter('livreur', 'cle-prevu-0001', 'pn', 81); const AV = r.achats && r.achats[0].achat, mApres = await matinP();
  test('liste du matin : un article déjà acheté sort de la liste « à acheter », un seul', r.ok && mAvant === '0/3' && mApres === '1/2', { r, mAvant, mApres });
  const np0 = [(await deps()).length, await nAchats()]; e = await livrer('#P1'); p = (await pieces('#P1'))[0];
  test('« Livré » : article acheté en avance utilisé, aucune dépense ni achat de plus', e === null && p.provenance === 'camion' && Number(p.cout_ht) === 81 && (await deps()).length === np0[0] && (await nAchats()) === np0[1], { e, p });
  test('… une seule unité consommée, celle de cet achat', (await camion()) === 0 && String((await un(P, 'select utilise_par_piece as u from public.stock_camion where achat_id = $1', [AV])).u) === String(p.id));
  test('… achat prévu annulé, avec trace, sans dépense', (await un(P, 'select statut from public.achats_fournisseur where id = $1', [pp1.achat_id])).statut === 'annule' && (await nb("public.drop_journal where action = 'achat_prevu_remplace_avance' and cmd_id = '#P1'")) === 1 && (await deps("where id = 'auto-" + pp1.achat_id + "'")).length === 0);
  await livrer('#P1'); test('rejeu : sans effet', (await deps()).length === np0[0] && (await nAchats()) === np0[1] && (await camion()) === 0 && (await nb("public.drop_journal where action = 'achat_prevu_remplace_avance'")) === 1);
  e = await livrer('#P2'); p = (await pieces('#P2'))[0];
  test('sans achat en avance : achat prévu payé comme avant, une dépense', e === null && p.provenance === 'fournisseur' && p.achat_id === pp2.achat_id && (await un(P, 'select statut from public.achats_fournisseur where id = $1', [pp2.achat_id])).statut === 'paye' && (await deps()).length === np0[0] + 1 && (await nAchats()) === np0[1] + 1, { e, p });
  await cmd('#P4', 'pn', 1, 'Livreur-B'); await prevoir('#P4'); await prevoir('#P3'); await acheter('livreur', 'cle-prevu-0002', 'pn', 81); const np1 = await deps(); await livrer('#P4');
  test('achat en avance d’un AUTRE livreur : jamais utilisé', (await camion()) === 1 && (await pieces('#P4'))[0].provenance === 'fournisseur' && (await deps()).length === np1.length + 1);
  console.log('\n14. DANS LE CAMION : UN ARTICLE ORDINAIRE PLUS ANCIEN ET LE MÊME ACHETÉ EN AVANCE');
  // chaque scénario : arrêts dans l'ordre, « prevu » (déclaré fournisseur, achat prévu) ou « libre » (pas déclaré) ; la liste du matin est lue
  // AVANT, puis tout est livré : pour chaque arrêt, « camion » ou « acheter » doit être le même des deux côtés
  let ns = 0;
  const scenario = async (nom, avances, ordinaires, arrets, attendu) => {
    ns++; const S = '#S' + ns, ids = arrets.map((_, i) => S + 'x' + i);
    await q(P, "update public.stock_camion set status = 'retourne_depot' where status = 'en_camion' and utilise_par_piece is null and achat_id is null"); await q(P, "delete from public.stock_camion where status = 'en_camion' and utilise_par_piece is null");
    await q(P, "update public.produits set stock = 0 where id = 'pn'");
    // ordinaire « paye » : acheté pour une autre commande, non livré, gardé dans le camion ; « simple » : article du dépôt gardé d'hier
    for (let i = 0; i < ordinaires.length; i++) {
      let ach = null;
      if (ordinaires[i] === 'paye') { const o = S + 'o' + i; await cmd(o, 'pn'); await rpc('admin', 'public.drop_pieces($1)', [o]); const pc = (await pieces(o))[0];
        ach = (await un(P, "insert into public.achats_fournisseur (piece_id, cmd_id, fournisseur_id, livreur, prix_prevu_ht, montant_paye_ht, montant_paye_ttc, tva_pct, mode, statut, paye_at) values ($1, $2, $3, 'Livreur-A', 78, 78, 93.6, 20, 'especes', 'paye', now() - interval '1 day') returning id", [pc.id, o, F1])).id; }
      await q(P, "insert into public.stock_camion (livreur, produit_libelle, produit_id, quantite, charge_at, charge_par, status, achat_id) values ('Livreur-A', 'x', 'pn', 1, now() - interval '1 day' - interval '1 hour', 'test', 'en_camion', $1)", [ach]);
    }
    const av = []; for (let i = 0; i < avances; i++) av.push(Number((await acheter('livreur', 'cle-scen-' + ns + '-' + i + '-abc', 'pn', 81)).achats[0].achat));
    for (const x of ids) await cmd(x, 'pn');
    await q(P, "update public.tournees set stops = $1::jsonb where id = 'T-AUJ'", [JSON.stringify(ids.map((x) => ({ cmdId: x })))]);
    const prev = {}; for (let i = 0; i < ids.length; i++) if (arrets[i] === 'prevu') prev[ids[i]] = (await prevoir(ids[i]))[1].achat_id;
    const z = await rpc('admin', "public.liv_liste_matin('T-AUJ')"), dans = (g, x) => (g || []).some((y) => (y.commandes || (y.articles || []).flatMap((w) => w.commandes)).includes(x));
    const matinL = ids.map((x) => dans(z.camion, x) ? 'camion' : dans(z.acheter, x) ? 'acheter' : '?');
    const dn = (await deps()).length, errs = [], reel = [], unites = [], annules = [];
    for (const x of ids) { errs.push(await livrer(x)); const pc = (await pieces(x))[0]; reel.push(pc.provenance === 'camion' ? 'camion' : 'acheter');
      const u = pc.stock_camion_id ? await un(P, 'select achat_id from public.stock_camion where id = $1', [pc.stock_camion_id]) : null; unites.push(!u ? 'achat' : av.includes(Number(u.achat_id)) ? 'avance' : 'ordinaire');
      if (prev[x]) annules.push((await un(P, 'select statut from public.achats_fournisseur where id = $1', [prev[x]])).statut); }
    const achats = reel.filter((y) => y === 'acheter').length;
    test(nom, errs.every((y) => y === null) && matinL.join() === reel.join() && unites.join() === attendu && (await deps()).length === dn + achats && annules.join() === arrets.map((y, i) => y === 'prevu' ? (unites[i] === 'avance' ? 'annule' : 'paye') : '').filter(Boolean).join(), { errs, matinL, reel, unites, annules });
  };
  await scenario('achat prévu : l’article acheté en avance est pris, pas l’ordinaire plus ancien', 1, ['paye'], ['prevu'], 'avance');
  await scenario('… même chose si l’ordinaire vient du dépôt', 1, ['simple'], ['prevu'], 'avance');
  await scenario('ordinaire puis avance sur deux arrêts : rien à acheter, le matin comme au « Livré »', 1, ['paye'], ['libre', 'prevu'], 'ordinaire,avance');
  await scenario('… dans l’autre ordre aussi', 1, ['paye'], ['prevu', 'libre'], 'avance,ordinaire');
  await scenario('trois arrêts, un seul article en avance : le second achat prévu reste à acheter et est payé', 1, ['paye'], ['prevu', 'prevu', 'libre'], 'avance,achat,ordinaire');
  await scenario('article en avance pris par un arrêt précédent : l’achat prévu n’est pas annulé, il est payé', 1, [], ['libre', 'prevu'], 'avance,achat');
  await scenario('deux en avance, un ordinaire, trois arrêts', 2, ['paye'], ['prevu', 'libre', 'prevu'], 'avance,ordinaire,avance');
  await scenario('seulement un article ordinaire : achat prévu payé comme avant', 0, ['paye'], ['prevu'], 'achat');
  await scenario('ordinaire du dépôt, arrêts mélangés : mêmes réponses des deux côtés', 1, ['simple'], ['libre', 'prevu', 'libre'], 'avance,achat,ordinaire');

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ERREUR DU BANC 060 : ' + (e && e.stack || e)); process.exit(1); });
