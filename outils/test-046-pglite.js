// Banc de test RÉEL de la migration 046 courte (bénéfice GLS) sur une base PostgreSQL JETABLE, EN MÉMOIRE (@electric-sql/pglite
// 0.2.17 : rien n'est écrit sur le disque, aucune connexion à la vraie base).
// Partie A : 045 SEULE — chaque cas de fonctionnement normal relevé en relecture est joué ; le chiffre faux est montré (ou le
// défaut dit « non reproduit ») ; les deux défauts de panne visés sont montrés. Partie B : 046 appliquée (deux fois), mêmes cas.
// Usage : node outils/test-046-pglite.js   (SAUTER_PGLITE=1 : « SAUTÉ », ne vaut jamais preuve)
// VALEURS FICTIVES uniquement (dépôt PUBLIC) : aucun client, aucun fournisseur, aucun prix ni taux réel.
const fs = require('fs'), path = require('path');
const racine = path.join(__dirname, '..');
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) {
  if (process.env.SAUTER_PGLITE === '1') { console.log('BANC 046 SAUTÉ VOLONTAIREMENT (SAUTER_PGLITE=1) : la 046 n\'a PAS été testée.'); process.exit(0); }
  console.error('ÉCHEC DU BANC 046 : dépendance @electric-sql/pglite absente — rien n\'a été testé.'); process.exit(2);
}
const lireMigration = (n) => fs.readFileSync(path.join(racine, 'supabase', 'migrations', n), 'utf8');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' — ' + JSON.stringify(det) : '')); } };
const src = fs.readFileSync(path.join(__dirname, 'test-041-integration-pglite.js'), 'utf8');
const i0 = src.indexOf('// RELEVÉ de la vraie base'), i1 = src.indexOf('(async () => {');
if (i0 < 0 || i1 < i0) { console.error('ÉCHEC DU BANC 046 : relevé du banc d\'intégration introuvable.'); process.exit(2); }
const { SQL_ROLES, SQL_BASE } = new Function(src.slice(i0, i1) + '\nreturn { RELEVE, SQL_ROLES, SQL_BASE };')();

(async () => {
  const db = new PGlite();
  const SESS = { admin: ['admin', ''], livreur: ['livreur', 'livreur-a'] };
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
  const AUJ = (await db.query("select to_char((now() at time zone 'Europe/Paris')::date, 'YYYY-MM-DD') as d")).rows[0].d;
  const nb = async (sql, params) => Number((await un(P, 'select count(*)::int as n from ' + sql, params)).n);
  const interrupteur = (v) => q(P, "update public.parametres set valeur = $1 where cle = 'livreur_auto_actif'", [v]);
  const cmd = (id, lignes, prix) => q(P, 'insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison) values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8)',
    [id, 'Client fictif', JSON.stringify(lignes), prix, '', 'GLS', 'en-route', AUJ]);
  const maj = (id, set) => q(P, 'update public.commandes set ' + set + ' where id = $1', [id]);
  const livreGls = (id) => maj(id, "gls_livraison_etat = 'livre', statut = 'livré'");
  const ev = (id) => q(P, 'select nature, jour, vente_ht, cout_ht, cout_inconnu, colis, benefice, etat from public.gls_benefice_evenements where cmd_id = $1 order by id', [id]);
  const regul = () => rpc('admin', 'public.liv_gls_regulariser($1)', [AUJ]);
  const jour = () => rpc('admin', 'public.liv_benefice_jour($1)', [AUJ]);
  const somme = (B, id) => (B.gls || []).filter((x) => x.cmd_id === id && x.benefice !== null).reduce((s, x) => s + Number(x.benefice), 0);
  const alerteOuverte = async (id) => (await nb("public.drop_alertes where type = 'a_regulariser' and cle = $1 and vue_at is null", ['gls_suivi:' + id])) === 1;
  const voir = (id) => q(P, "update public.drop_alertes set vue_at = now(), vue_par = 'essai' where cle = $1", ['gls_suivi:' + id]);
  // pièces déclarées « Dépôt » puis confirmées livrées (écran Dropshipping) : la 041 fige le coût de chaque pièce
  const confirmerDepot = async (id, livrees) => {
    await interrupteur('0');
    const pcs = (await rpc('admin', 'public.drop_pieces($1)', [id])).pieces;
    for (const p of pcs) await rpc('admin', 'public.drop_declarer($1, $2, null, null)', [p.id, 'depot']);
    const r = await rpc('admin', 'public.drop_confirmer_livraison($1, $2::jsonb)', [id, JSON.stringify(pcs.map((p, k) => ({ id: p.id, livree: livrees ? livrees[k] : true })))]);
    await interrupteur('1');
    return r;
  };

  console.log('\n0. SCHÉMA RELEVÉ, MIGRATIONS 004 → 045 TELLES QUELLES');
  await db.exec(SQL_ROLES);
  await db.exec('set role l41i_postgres');
  await db.exec(SQL_BASE);
  const m019 = lireMigration('019_incident_cles_2026-09-27.sql');
  const iG = m019.indexOf('create or replace function public._garde_livreur_commandes()');
  const fG = m019.indexOf('for each row execute function public._garde_livreur_commandes();', iG);
  await db.exec(m019.slice(iG, fG) + 'for each row execute function public._garde_livreur_commandes();');
  await db.exec('alter table public.commandes add column if not exists gls_livraison_etat text; alter table public.commandes add column if not exists gls_livraison_detail text; alter table public.commandes add column if not exists litige_statut text;');
  for (const m of ['004_add_composants_to_produits.sql', '020_depenses_livreur_restreint.sql', '024_stock_correspondance.sql', '025_stock_comptage_fiabilite.sql',
                   '031_ancienne_offre.sql', '038b_depenses_verrou_caisse_validee.sql', '039_arrivages_prix_revient.sql', '040_deduction_stock_serveur.sql',
                   '041_dropshipping_provenance.sql', '042_livre_garde_non_concernee.sql', '043_tournees_ordre_ecritures.sql', '044_livreur_automatique.sql',
                   '045_encaissements_gls.sql']) {
    try { await db.exec(lireMigration(m)); } catch (e) { console.log('ÉCHEC migration ' + m + ' : ' + e.message); process.exit(1); }
  }
  // panne SIMULÉE de l'écriture d'un événement GLS : (commande, nature) listées dans test_pannes (nature vide = toutes)
  await db.exec(`create table public.test_pannes (cmd_id text, nature text);
    create function public.test_panne_gls() returns trigger language plpgsql as $$ begin
      if exists (select 1 from public.test_pannes t where t.cmd_id = new.cmd_id and (t.nature is null or t.nature = new.nature)) then raise exception 'panne simulée'; end if;
      return new; end $$;
    create trigger test_panne_gls before insert on public.gls_benefice_evenements for each row execute function public.test_panne_gls();`);
  await db.exec('reset role');
  const panne = (id, nature) => q(P, 'insert into public.test_pannes values ($1, $2)', [id, nature || null]);
  const finPanne = (id) => q(P, 'delete from public.test_pannes where cmd_id = $1', [id]);

  // Données FICTIVES : TVA 20 % (défaut), taux de charges GLS 5 %, coût par colis 12
  await q(P, `insert into public.produits (id, nom, cat, prix, stock, composants) values
    ('pa', 'Article fictif A', 'Accessoire', 100, 20, null), ('pb', 'Article fictif B', 'Accessoire', 100, 20, null),
    ('pz1', 'Article fictif sans coût 1', 'Accessoire', 100, 20, null), ('pz2', 'Article fictif sans coût 2', 'Accessoire', 100, 20, null)`);
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pa', 10, 'CUMP'), ('pb', 20, 'CUMP')");
  await q(P, "update public.parametres set valeur = '5' where cle = 'benefice_taux_charges_gls_pct'");
  await q(P, "update public.parametres set valeur = '12' where cle = 'gls_cout_colis_ht'");
  await q(P, "update public.parametres set valeur = '10' where cle = 'benefice_taux_charges_pct'");
  await interrupteur('1');

  // =========================================================================================================================
  console.log('\nA. 045 SEULE — FONCTIONNEMENT NORMAL (aucune erreur SQL, aucune panne)');
  // N1. coût d'article inconnu à la confirmation « Dépôt » : coût FIGÉ VIDE, puis prix de revient saisi, puis « Régulariser »
  await cmd('#N1', [{ produitId: 'pz1', qte: 1 }], 120);
  let r = await confirmerDepot('#N1');
  const fige1 = await un(P, "select pc.cout_ht, pc.source from public.pieces_couts pc join public.commande_pieces q on q.id = pc.piece_id where q.cmd_id = '#N1'");
  await livreGls('#N1');
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pz1', 7, 'CUMP')");
  await regul(); await regul();
  let B = await jour();
  let n1 = (await ev('#N1'))[0];
  test('N1 REPRODUIT (045) : coût figé vide à la confirmation, revient saisi ensuite, « Régulariser » deux fois → toujours « incomplet », vente jamais comptée',
    r && r.ok && fige1 && fige1.cout_ht === null && fige1.source === 'inconnu' && n1.etat === 'incomplet' && n1.benefice === null && somme(B, '#N1') === 0, { r, fige1, n1 });
  // N2. prix modifié après la livraison, puis retour : retrait = valeurs figées
  await cmd('#N2', [{ produitId: 'pa', qte: 1 }], 120); await livreGls('#N2');
  await maj('#N2', 'prix = 600'); await maj('#N2', "gls_livraison_etat = 'retour'");
  let e2 = await ev('#N2');
  test('N2 non reproduit : prix modifié après livraison puis retour → +73 puis −73 (100 × 0,95 − 10 − 12)', e2.length === 2 && Number(e2[0].benefice) === 73 && Number(e2[1].benefice) === 73 && e2[1].nature === 'retour', e2);
  // N3. lignes modifiées après une livraison au coût inconnu, puis régularisation : lignes FIGÉES
  await cmd('#N3', [{ produitId: 'pz2', qte: 1 }], 120); await livreGls('#N3');
  await maj('#N3', `lignes = '[{"produitId":"pb","qte":3}]'::jsonb`);
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pz2', 9, 'CUMP')");
  await regul();
  let e3 = (await ev('#N3'))[0];
  test('N3 non reproduit : lignes changées après livraison → régularisation sur les lignes figées (100 × 0,95 − 9 − 12 = 74, 1 colis)', Number(e3.benefice) === 74 && e3.colis === 1, e3);
  // N4. livraison partielle (une pièce sur deux) : vente au prorata, coût de la seule pièce livrée
  await cmd('#N4', [{ produitId: 'pa', qte: 1 }, { produitId: 'pb', qte: 1 }], 240);
  r = await confirmerDepot('#N4', [true, false]); await livreGls('#N4');
  let e4 = (await ev('#N4'))[0];
  test('N4 non reproduit (vente et coût) : partielle → vente HT 100 sur 200, coût 10 (pièce livrée) ; colis : les 2 lignes (2 × 12)',
    r.ok && Number(e4.vente_ht) === 100 && Number(e4.cout_ht) === 10 && e4.colis === 2 && Number(e4.benefice) === 61, { r, e4 });
  // N5. nouvelle livraison après retour ; N6. annulation après livraison ; N7. litige clos puis rouvert
  await cmd('#N5', [{ produitId: 'pa', qte: 1 }], 120); await livreGls('#N5'); await maj('#N5', "gls_livraison_etat = 'retour'");
  await maj('#N5', "gls_livraison_etat = 'en_transit', statut = 'en-route'"); await livreGls('#N5');
  test('N5 non reproduit : livraison, retour, relivraison → +73 −73 +73', (await ev('#N5')).map((x) => x.nature + Number(x.benefice)).join(',') === 'livre73,retour73,livre73');
  await cmd('#N6', [{ produitId: 'pa', qte: 1 }], 120); await livreGls('#N6'); await maj('#N6', "statut = 'annulé'");
  test('N6 non reproduit : annulation après livraison → retrait', (await ev('#N6')).map((x) => x.nature).join(',') === 'livre,retour');
  await cmd('#N7', [{ produitId: 'pa', qte: 1 }], 120); await livreGls('#N7');
  await maj('#N7', "litige_statut = 'ouvert'"); await maj('#N7', "litige_statut = 'clos'"); await maj('#N7', "litige_statut = 'ouvert'");
  test('N7 non reproduit : litige ouvert, clos, rouvert → un seul retrait', (await ev('#N7')).map((x) => x.nature).join(',') === 'livre,retour');
  // N8. réglage absent le jour de la livraison, renseigné ensuite
  await q(P, "update public.parametres set valeur = '' where cle = 'gls_cout_colis_ht'");
  await cmd('#N8', [{ produitId: 'pa', qte: 1 }], 120); await livreGls('#N8');
  const e8a = (await ev('#N8'))[0];
  await q(P, "update public.parametres set valeur = '12' where cle = 'gls_cout_colis_ht'"); await regul();
  const e8b = (await ev('#N8'))[0];
  test('N8 non reproduit : réglage absent → « non calculé », puis renseigné et régularisé → 73', e8a.etat === 'reglage_gls_manquant' && e8a.benefice === null && Number(e8b.benefice) === 73, { e8a, e8b });
  // N9 (hors relectures) : commande GLS passée « livré » À LA MAIN avant que le suivi ne la confirme : gls-sync ne la relit plus
  await cmd('#N9', [{ produitId: 'pa', qte: 1 }], 120); await maj('#N9', "statut = 'livré'");
  B = await jour();
  test('N9 constaté (hors relectures, non corrigé) : « livré » à la main sans suivi → aucun événement, rien signalé', (await ev('#N9')).length === 0 && !(B.gls || []).some((x) => x.cmd_id === '#N9'));

  console.log('\nA bis. 045 SEULE — PANNES DU SUIVI');
  // P1. le RETRAIT ne s'écrit pas (panne) : alerte ; « Reprendre » la ferme sans retirer la vente
  await cmd('#P1', [{ produitId: 'pa', qte: 1 }], 120); await livreGls('#P1');
  await panne('#P1', 'retour'); await maj('#P1', "gls_livraison_etat = 'retour'"); await finPanne('#P1');
  const ouv1 = await alerteOuverte('#P1');
  let rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#P1']);
  test('P1 REPRODUIT (045) : retrait perdu, « Reprendre » répond « déjà » et FERME l\'alerte ; la vente retournée reste comptée (+73)',
    ouv1 && rp.ok && rp.deja === true && !(await alerteOuverte('#P1')) && (await ev('#P1')).length === 1, rp);
  // P2. alerte vue, nouvelle panne au message identique : pas rouverte
  await cmd('#P2', [{ produitId: 'pa', qte: 1 }], 120); await livreGls('#P2');
  await panne('#P2', 'retour'); await maj('#P2', "litige_statut = 'ouvert'"); await voir('#P2');
  await maj('#P2', "litige_statut = 'clos'"); await maj('#P2', "litige_statut = 'ouvert'"); await finPanne('#P2');
  test('P2 REPRODUIT (045) : alerte vue puis nouvelle panne au même message → alerte NON rouverte',
    (await nb("public.drop_journal where action = 'gls_suivi_erreur' and cmd_id = '#P2'")) === 2 && !(await alerteOuverte('#P2')));
  // P3 : un jour où #P1 est la seule vente (jour déplacé pour l'essai) : +73 affiché comme sûr alors qu'elle est revenue
  await q(P, "update public.gls_benefice_evenements set jour = '2001-01-01' where cmd_id = '#P1'");
  let B1 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2001-01-01']);
  test('P3 REPRODUIT (045) : jour de #P1 → +73 sans aucun avertissement (benefice_partiel faux) alors que la vente est revenue',
    Number(B1.benefice) === 73 && B1.benefice_partiel === false, { b: B1.benefice, p: B1.benefice_partiel });
  const B045 = await jour();

  // =========================================================================================================================
  console.log('\nB. 046 APPLIQUÉE (deux fois)');
  let err = null;
  await contexte(P); try { await db.exec(lireMigration('046_gls_court.sql')); await db.exec(lireMigration('046_gls_court.sql')); } catch (e) { err = e.message; } finally { await db.exec('reset role'); }
  test('046 appliquée deux fois telle quelle (auto-contrôle passé)', err === null, err);
  const lignes046 = lireMigration('046_gls_court.sql').split('\n').filter((l) => l.trim() && !/^\s*--/.test(l)).length;
  // plafond relevé de 200 à 240 (avis Codex sur 65bcab4 : triple panne refusée, jours de livraison signalés, marque « secours »),
  // puis à 260 (avis Codex sur da9317e : cycle incertain durable, retrait sans livraison inscrite tracé), puis à 270 (avis Codex
  // sur eeb4e92 : déclencheur posant la marque « secours » à la création, gardé après le retour arrière)
  test('046 courte : ' + lignes046 + ' lignes de SQL hors commentaires (< 270)', lignes046 < 270);
  B = await jour();
  const memes = ['benefice', 'charges_ht', 'livraisons', 'commandes_comptees', 'commandes_incompletes', 'ventes_ht_comptees', 'couts_ht_comptes'].every((k) => JSON.stringify(B[k]) === JSON.stringify(B045[k]));
  test('bénéfice du jour : mêmes montants que la 045 (rien recalculé), alertes ouvertes : #N9 (livrée à la main) et #N2 (livrée puis retour), repérées à l’application', memes && B.gls_alertes_ouvertes === 2 && (await alerteOuverte('#N9')) && (await alerteOuverte('#N2')) && B.benefice_partiel === true, { b: B.benefice, n: B.gls_alertes_ouvertes });
  test('bénéfice du jour : toujours réservé à l\'administrateur ; fonction 045 déplacée inaccessible directement',
    (await rpc('livreur', 'public.liv_benefice_jour($1)', [AUJ])).erreur === 'admin_requis' && (await echec('admin', 'select interne.l045_benefice_jour($1)', [AUJ])) !== null);
  await voir('#N9');
  await voir('#N2');
  // N1 corrigé : la livraison inscrite sous la 045 se régularise maintenant
  await regul();
  n1 = (await ev('#N1'))[0];
  test('N1 CORRIGÉ : même livraison, « Régulariser » relit le coût figé vide à sa source actuelle → 100 × 0,95 − 7 − 12 = 76', n1.etat !== 'incomplet' && Number(n1.benefice) === 76 && n1.cout_inconnu === 0, n1);
  // coût figé CONNU : inchangé même si le revient change ; nouvelle livraison au coût figé vide puis revient saisi AVANT le suivi
  await cmd('#N10', [{ produitId: 'pa', qte: 1 }], 120); await confirmerDepot('#N10');
  await q(P, "update public.produits_revient set prix_revient_ht = 55 where produit_id = 'pa'"); await livreGls('#N10');
  test('coût figé CONNU (10) jamais remplacé par le revient actuel (55) → 73', Number((await ev('#N10'))[0].benefice) === 73);
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pz3', 'Article fictif sans coût 3', 'Accessoire', 100, 20)");
  await cmd('#N11', [{ produitId: 'pz3', qte: 1 }], 120); await confirmerDepot('#N11');
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pz3', 8, 'CUMP')"); await livreGls('#N11');
  test('coût figé vide, revient saisi avant la confirmation GLS → compté dès la livraison (100 × 0,95 − 8 − 12 = 75)', Number((await ev('#N11'))[0].benefice) === 75);
  const nosLivreurs = await un(P, "select (interne.l041_marge('#N1') ->> 'cout_inconnu')::int as n");
  test('bénéfice de nos livreurs (041) non touché : le coût figé vide y reste inconnu', nosLivreurs.n === 1, nosLivreurs);

  // COLIS DES LITS COFFRES : seul = 2, avec matelas (deux lignes ou ensemble) = 3 ; les autres articles inchangés
  await q(P, `insert into public.produits (id, nom, cat, prix, stock, composants) values
    ('cof', 'Coffre fictif', 'Lit coffre', 300, 5, null), ('mat', 'Matelas fictif', 'Matelas', 100, 5, null),
    ('pcof', 'Pack coffre fictif', 'Ensemble', 400, 5, '[{"id":"cof","qte":1},{"id":"mat","qte":1}]'::jsonb),
    ('ens', 'Ensemble fictif', 'Ensemble', 200, 5, '[{"id":"pa","qte":1},{"id":"mat","qte":1}]'::jsonb)`);
  const colis = async (lignes) => (await un(P, 'select interne.l045_colis($1::jsonb, null, null) as n', [JSON.stringify(lignes)])).n;
  const c1 = await colis([{ produitId: 'cof', qte: 1 }]), c2 = await colis([{ produitId: 'cof', qte: 1 }, { produitId: 'mat', qte: 1 }]),
    c3 = await colis([{ produitId: 'pcof', qte: 1 }]), c4 = await colis([{ produitId: 'cof', qte: 2 }]),
    c5 = await colis([{ produitId: 'ens', qte: 1 }]), c6 = await colis([{ produitId: 'mat', qte: 2 }]), c7 = await colis([{ produitId: 'inconnu', qte: 1 }]);
  test('colis : coffre seul 2, coffre + matelas 3, pack coffre 3, deux coffres 4', c1 === 2 && c2 === 3 && c3 === 3 && c4 === 4, { c1, c2, c3, c4 });
  test('colis : ensemble sans coffre 2, deux matelas 2, article non reconnu inconnu (inchangés)', c5 === 2 && c6 === 2 && c7 === null, { c5, c6, c7 });
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('cof', 30, 'CUMP')");
  await cmd('#C1', [{ produitId: 'cof', qte: 1 }], 120); await livreGls('#C1');
  test('livraison d\'un coffre : 2 colis comptés (100 × 0,95 − 30 − 24 = 41)', (await ev('#C1'))[0].colis === 2 && Number((await ev('#C1'))[0].benefice) === 41, await ev('#C1'));

  console.log('\nB bis. 046 — PANNES : jamais d\'alerte fermée ni de chiffre faux présenté comme sûr');
  // P1 rejoué : retrait perdu
  await cmd('#P4', [{ produitId: 'pb', qte: 1 }], 120); await livreGls('#P4');
  await panne('#P4', 'retour'); await maj('#P4', "gls_livraison_etat = 'retour'"); await finPanne('#P4');
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#P4']);
  B = await jour();
  test('P1 CORRIGÉ : retrait perdu → « Reprendre » refuse (cycle_a_verifier), n\'écrit rien, alerte GARDÉE, bénéfice signalé PARTIEL',
    rp.ok === false && rp.erreur === 'cycle_a_verifier' && (await alerteOuverte('#P4')) && (await ev('#P4')).length === 1 && B.benefice_partiel === true
    && (await nb("public.drop_journal where action = 'gls_suivi_reprise_refusee' and cmd_id = '#P4'")) === 1, { rp, p: B.benefice_partiel });
  // P2 rejoué : alerte vue puis nouvelle panne au même message → rouverte
  await voir('#P4'); await panne('#P4', 'retour');
  await maj('#P4', "gls_livraison_etat = 'en_transit'"); await maj('#P4', "gls_livraison_etat = 'retour'"); await finPanne('#P4');
  test('P2 CORRIGÉ : alerte vue, nouvelle panne au même message → alerte ROUVERTE', await alerteOuverte('#P4'));
  await q(P, "update public.gls_benefice_evenements set jour = '2002-01-01' where cmd_id = '#P4'");
  B1 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2002-01-01']);
  test('P3 CORRIGÉ : jour de #P4 (seule vente, retrait perdu) → même montant mais signalé PARTIEL tant que l\'alerte est ouverte',
    Number(B1.benefice) === 63 && B1.benefice_partiel === true && B1.gls_alertes_ouvertes >= 1, { b: B1.benefice, p: B1.benefice_partiel });
  // secours : l'événement « incomplet » est écrit, la reprise ne ferme pas l'alerte
  await cmd('#P5', [{ produitId: 'pa', qte: 1 }], 120);
  await q(P, "create or replace function interne.test_casse() returns void language plpgsql as $$ begin raise exception 'calcul cassé'; end $$");
  const srcIns = (await un(P, "select pg_get_functiondef('interne.l045_gls_livre_inserer(text, date)'::regprocedure) as d")).d;
  await contexte(P); await db.exec(srcIns.replace(/\nbegin\r?\n/, '\nbegin\n  if p_cmd = \'#P5\' then perform interne.test_casse(); end if;\n')); await db.exec('reset role');
  await livreGls('#P5');
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#P5']);
  test('secours (livraison notée « incomplet » sans valeurs du jour) : « Reprendre » refuse, alerte GARDÉE', (await ev('#P5')).length === 1 && (await ev('#P5'))[0].etat === 'incomplet'
    && rp.erreur === 'cycle_a_verifier' && (await alerteOuverte('#P5')), { rp, e: await ev('#P5') });
  await contexte(P); await db.exec(srcIns); await db.exec('reset role');
  // panne totale (ni événement ni secours) : la reprise inscrit (règle 045) mais ne ferme jamais l'alerte
  await cmd('#P6', [{ produitId: 'pb', qte: 1 }], 120); await panne('#P6'); await livreGls('#P6'); await finPanne('#P6');
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#P6']);
  test('panne totale, une seule panne, ni retour ni litige : livraison inscrite (100 × 0,95 − 20 − 12 = 63), alerte GARDÉE', rp.ok && rp.alerte_gardee === true
    && (await ev('#P6')).map((x) => x.nature + Number(x.benefice)).join(',') === 'livre63' && (await alerteOuverte('#P6')), rp);
  await cmd('#P7', [{ produitId: 'pa', qte: 1 }], 120); await panne('#P7'); await livreGls('#P7'); await maj('#P7', "gls_livraison_etat = 'retour'"); await finPanne('#P7');
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#P7']);
  test('panne totale puis retour : livraison et retrait inscrits (net 0) mais jour du retrait deviné → alerte GARDÉE', rp.ok && rp.retour === true && rp.alerte_gardee === true
    && (await ev('#P7')).map((x) => x.nature).join(',') === 'livre,retour' && (await alerteOuverte('#P7')), rp);
  // livraison perdue, retour, relivraison RÉUSSIE, puis « Reprendre » : le cycle n'est pas établi, l'alerte doit rester
  await cmd('#P8', [{ produitId: 'pa', qte: 1 }], 120); await panne('#P8'); await livreGls('#P8'); await finPanne('#P8');
  await maj('#P8', "gls_livraison_etat = 'retour'"); await maj('#P8', "gls_livraison_etat = 'en_transit', statut = 'en-route'"); await livreGls('#P8');
  const e8p = await ev('#P8');
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#P8']);
  test('livraison perdue, retour, relivraison réussie : « Reprendre » refuse, alerte GARDÉE, bénéfice PARTIEL', rp.ok === false && rp.erreur === 'cycle_a_verifier'
    && (await alerteOuverte('#P8')) && (await jour()).benefice_partiel === true, { rp, e8p });
  await voir('#P8');
  // livraison perdue, retour, relivraison perdue AVEC son secours ET son journal en panne : seule l'alerte pourrait s'écrire, or
  // elle n'est pas durable (avis Codex sur 2824a9e) → mise à jour REFUSÉE, à refaire
  const gls = async (id) => (await un(P, 'select gls_livraison_etat as g from public.commandes where id = $1', [id])).g;
  await cmd('#P9', [{ produitId: 'pa', qte: 1 }], 120); await panne('#P9'); await livreGls('#P9'); await finPanne('#P9');
  await maj('#P9', "gls_livraison_etat = 'retour'");
  await contexte(P); await db.exec(`create function public.test_panne_journal() returns trigger language plpgsql as $$ begin
    if new.cmd_id in ('#P9', '#P10') and new.action = 'gls_suivi_erreur' then raise exception 'journal en panne'; end if; return new; end $$;
    create trigger test_panne_journal before insert on public.drop_journal for each row execute function public.test_panne_journal();`); await db.exec('reset role');
  await panne('#P9'); await maj('#P9', "gls_livraison_etat = 'en_transit', statut = 'en-route'");
  let errP9 = null; try { await livreGls('#P9'); } catch (e) { errP9 = e.message; } await finPanne('#P9');
  const n9 = await nb("public.drop_journal where action = 'gls_suivi_erreur' and cmd_id = '#P9'");
  test('panne de la livraison, du secours ET du journal (alerte seule, non durable) : mise à jour REFUSÉE, commande inchangée',
    errP9 !== null && n9 === 1 && (await gls('#P9')) === 'en_transit' && (await ev('#P9')).length === 0, { n9, errP9 });
  await livreGls('#P9');   // refaite par gls-sync, l'écriture des événements rétablie
  test('… refaite ensuite : livraison inscrite normalement', (await ev('#P9')).map((x) => x.nature).join(',') === 'livre', await ev('#P9'));
  await voir('#P9');
  // alerte VUE, puis panne simultanée du retrait et du journal : seule l'alerte pourrait s'écrire → REFUSÉE, vente non retirée en silence
  const n9b = await nb("public.drop_journal where action = 'gls_suivi_erreur' and cmd_id = '#P9'");
  await panne('#P9', 'retour'); errP9 = null; try { await maj('#P9', "gls_livraison_etat = 'retour'"); } catch (e) { errP9 = e.message; } await finPanne('#P9');
  test('alerte VUE puis panne du retrait ET du journal (alerte seule) : mise à jour REFUSÉE, toujours « livre », rien de validé en silence',
    errP9 !== null && (await gls('#P9')) === 'livre' && !(await alerteOuverte('#P9')) && (await nb("public.drop_journal where action = 'gls_suivi_erreur' and cmd_id = '#P9'")) === n9b
    && (await ev('#P9')).length === 1, { errP9, n9b });
  // jamais d'alerte auparavant, livraison, secours ET journal en panne : refusée, et l'alerte est annulée avec elle
  await cmd('#P10', [{ produitId: 'pa', qte: 1 }], 120); await panne('#P10');
  let errP10 = null; try { await livreGls('#P10'); } catch (e) { errP10 = e.message; } await finPanne('#P10');
  test('première panne avec secours ET journal en panne : mise à jour REFUSÉE, aucune alerte seule laissée, aucune ligne au journal',
    errP10 !== null && (await gls('#P10')) === null && !(await nb("public.drop_alertes where cle = 'gls_suivi:#P10'"))
    && (await nb("public.drop_journal where action = 'gls_suivi_erreur' and cmd_id = '#P10'")) === 0, errP10);
  // panne de l'événement ET de l'alerte (journal sain) : le jour de la panne reste PARTIEL
  for (const id of ['#P2', '#P4', '#P5', '#P6', '#P7', '#P8', '#P9', '#P10']) await voir(id);
  const sain = await jour();
  await contexte(P); await db.exec(`create function public.test_panne_alerte() returns trigger language plpgsql as $$ begin
    if new.cle = 'gls_suivi:#P11' then raise exception 'alerte en panne'; end if; return new; end $$;
    create trigger test_panne_alerte before insert on public.drop_alertes for each row execute function public.test_panne_alerte();`); await db.exec('reset role');
  await cmd('#P11', [{ produitId: 'pa', qte: 1 }], 120); await panne('#P11'); await livreGls('#P11'); await finPanne('#P11');
  B = await jour();
  test('panne de l\'événement ET de l\'alerte : aucune alerte, mais bénéfice du jour PARTIEL grâce au journal',
    sain.gls_alertes_ouvertes === 0 && !(await alerteOuverte('#P11')) && B.gls_pannes_sans_alerte === sain.gls_pannes_sans_alerte + 1 && B.benefice_partiel === true,
    { sain: sain.gls_pannes_sans_alerte, p: B.gls_pannes_sans_alerte });
  await contexte(P); await db.exec('drop trigger test_panne_alerte on public.drop_alertes'); await db.exec('reset role');
  // « livré » à la main sans suivi : signalé ; livraison confirmée par le suivi : aucune alerte
  await cmd('#P12', [{ produitId: 'pa', qte: 1 }], 120); await maj('#P12', "statut = 'livré'");
  test('N9 CORRIGÉ : « livré » à la main sans suivi → alerte et bénéfice PARTIEL, aucun événement inventé',
    (await alerteOuverte('#P12')) && (await jour()).benefice_partiel === true && (await ev('#P12')).length === 0);
  await voir('#P12');
  await cmd('#P13', [{ produitId: 'pa', qte: 1 }], 120); await maj('#P13', "gls_livraison_etat = 'livre', statut = 'livré'");
  test('livraison confirmée par le suivi (les deux écrits ensemble) : comptée, aucune alerte', !(await alerteOuverte('#P13')) && (await ev('#P13')).length === 1);
  // ancienne alerte, nouvelle panne dont l'alerte échoue, puis ancienne alerte marquée vue APRÈS : la panne reste signalée
  await q(P, "insert into public.drop_alertes (type, cle, message, cree_at) values ('a_regulariser', 'gls_suivi:#P14', 'ancienne', now() - interval '1 minute')");
  await contexte(P); await db.exec(`create function public.test_panne_alerte2() returns trigger language plpgsql as $$ begin
    if new.cle in ('gls_suivi:#P14', 'gls_suivi:#P15') then raise exception 'alerte en panne'; end if; return new; end $$;
    create trigger test_panne_alerte2 before insert or update of message on public.drop_alertes for each row execute function public.test_panne_alerte2();`); await db.exec('reset role');
  const p0 = (await jour()).gls_pannes_sans_alerte;
  await cmd('#P14', [{ produitId: 'pa', qte: 1 }], 120); await panne('#P14'); await livreGls('#P14'); await finPanne('#P14');
  await voir('#P14');
  B = await jour();
  test('ancienne alerte vue APRÈS une panne qu\'elle ne signalait pas : jour toujours PARTIEL', B.gls_pannes_sans_alerte === p0 + 1 && B.benefice_partiel === true, { p0, p: B.gls_pannes_sans_alerte });
  await cmd('#P15', [{ produitId: 'pa', qte: 1 }], 120); await maj('#P15', "statut = 'livré'");
  B = await jour();
  test('« livré » à la main dont l\'alerte échoue : tracé au journal, jour PARTIEL, mise à jour non bloquée', !(await alerteOuverte('#P15')) && B.gls_pannes_sans_alerte === p0 + 2 && B.benefice_partiel === true, { p: B.gls_pannes_sans_alerte });
  await contexte(P); await db.exec('drop trigger test_panne_alerte2 on public.drop_alertes'); await db.exec('reset role');
  // coût figé vide d'une AUTRE source que « inconnu » : jamais relu
  const vide = await un(P, "select q.id from public.commande_pieces q join public.pieces_couts pc on pc.piece_id = q.id and pc.cycle = q.cycle where q.cmd_id = '#N10' limit 1");
  const avantSrc = await un(P, 'select cout_ht, source from public.pieces_couts where piece_id = $1', [vide.id]);
  const lu = async () => un(P, 'select * from interne.l045_cout_piece($1)', [vide.id]);
  await contexte(P); await db.exec('alter table public.pieces_couts disable trigger user'); await db.exec('reset role');
  await q(P, "update public.pieces_couts set cout_ht = null, source = 'achat' where piece_id = $1", [vide.id]);
  const lA = await lu();
  await q(P, "update public.pieces_couts set source = 'inconnu' where piece_id = $1", [vide.id]);
  const lI = await lu();
  await q(P, 'update public.pieces_couts set cout_ht = $2, source = $3 where piece_id = $1', [vide.id, avantSrc.cout_ht, avantSrc.source]);
  await contexte(P); await db.exec('alter table public.pieces_couts enable trigger user'); await db.exec('reset role');
  test('coût vide d\'un achat : reste inconnu (non relu) ; de source « inconnu » : relu à la source actuelle', lA.cout === null && lA.source === 'achat' && lI.cout !== null, { lA, lI });
  // livraison, retour, puis « livré » posé à la main : le dernier événement est un retour, la vente doit être signalée
  await cmd('#P16', [{ produitId: 'pa', qte: 1 }], 120); await livreGls('#P16'); await maj('#P16', "gls_livraison_etat = 'retour', statut = 'en-route'");
  await maj('#P16', "gls_livraison_etat = 'en_transit'"); await maj('#P16', "statut = 'livré'");
  test('livraison, retour, puis « livré » à la main : alerte, aucun événement inventé',
    (await alerteOuverte('#P16')) && (await ev('#P16')).map((x) => x.nature).join(',') === 'livre,retour', await ev('#P16'));
  await voir('#P16');
  // même panne deux fois avant que l'alerte soit vue (deux transactions) : l'alerte est redatée, rien « sans alerte »
  const s0 = (await jour()).gls_pannes_sans_alerte;
  await cmd('#P17', [{ produitId: 'pa', qte: 1 }], 120); await panne('#P17'); await livreGls('#P17');
  await maj('#P17', "gls_livraison_etat = 'en_transit', statut = 'en-route'"); await livreGls('#P17'); await finPanne('#P17');
  B = await jour();
  test('deux pannes identiques alerte encore ouverte : redatée, aucune panne comptée « sans alerte »',
    (await alerteOuverte('#P17')) && B.gls_pannes_sans_alerte === s0, { s0, p: B.gls_pannes_sans_alerte });
  await voir('#P17');
  // aucune exception par préfixe : une alerte ouverte sur une commande « #TEST… » rend aussi le bénéfice partiel
  await q(P, "insert into public.drop_alertes (type, cle, message) values ('a_regulariser', 'gls_suivi:#TEST-REEL', 'essai')");
  test('alerte sur un identifiant commençant par #TEST : comptée, bénéfice PARTIEL', (await jour()).benefice_partiel === true && (await jour()).gls_alertes_ouvertes >= 1);
  await voir('#TEST-REEL');
  await contexte(P); await db.exec('drop trigger test_panne_journal on public.drop_journal'); await db.exec('reset role');
  const rL = await rpc('livreur', 'public.liv_gls_reprendre($1)', ['#P7']);
  test('reprise toujours refusée au livreur', rL.erreur === 'admin_requis');
  // l'administrateur a vérifié et marque les alertes vues : plus de signal PARTIEL dû au suivi
  for (const id of ['#P2', '#P4', '#P5', '#P6', '#P7']) await voir(id);
  B = await jour();
  test('alertes vues par l\'administrateur : gls_alertes_ouvertes = 0', B.gls_alertes_ouvertes === 0, B.gls_alertes_ouvertes);

  console.log('\nB ter. 046 — avis Codex sur 65bcab4 (triple panne, jour de livraison, valeurs de régularisation)');
  // 1. TRIPLE PANNE : événement (et secours), alerte ET journal refusés → la mise à jour doit échouer, jamais de « livré » silencieux
  await contexte(P); await db.exec(`create function public.test_panne_tout() returns trigger language plpgsql as $$ begin
    if coalesce(new.cmd_id, '') in ('#T1', '#T2', '#T3') then raise exception 'base en panne'; end if; return new; end $$;
    create trigger test_panne_tout_a before insert or update on public.drop_alertes for each row execute function public.test_panne_tout();
    create trigger test_panne_tout_j before insert on public.drop_journal for each row execute function public.test_panne_tout();`); await db.exec('reset role');
  const etatCmd = (id) => un(P, 'select statut, gls_livraison_etat from public.commandes where id = $1', [id]);
  await cmd('#T1', [{ produitId: 'pa', qte: 1 }], 120); await panne('#T1');
  let errT = null; try { await livreGls('#T1'); } catch (e) { errT = e.message; } await finPanne('#T1');
  let t = await etatCmd('#T1');
  test('TRIPLE PANNE à la livraison (événement, secours, alerte, journal refusés) : mise à jour REFUSÉE, commande inchangée',
    errT !== null && t.statut === 'en-route' && t.gls_livraison_etat === null && (await ev('#T1')).length === 0, { errT, t });
  await cmd('#T2', [{ produitId: 'pa', qte: 1 }], 120); await livreGls('#T2'); await panne('#T2', 'retour');
  errT = null; try { await maj('#T2', "gls_livraison_etat = 'retour'"); } catch (e) { errT = e.message; } await finPanne('#T2');
  t = await etatCmd('#T2');
  test('TRIPLE PANNE au retour (retrait, alerte, journal refusés) : mise à jour REFUSÉE, la vente n\'est pas gardée en silence',
    errT !== null && t.gls_livraison_etat === 'livre' && (await ev('#T2')).map((x) => x.nature).join(',') === 'livre', { errT, t });
  await cmd('#T3', [{ produitId: 'pa', qte: 1 }], 120);
  errT = null; try { await maj('#T3', "statut = 'livré'"); } catch (e) { errT = e.message; }
  t = await etatCmd('#T3');
  test('« livré » à la main dont l\'alerte ET le journal échouent : mise à jour REFUSÉE', errT !== null && t.statut === 'en-route', { errT, t });
  await contexte(P); await db.exec('drop trigger test_panne_tout_a on public.drop_alertes; drop trigger test_panne_tout_j on public.drop_journal'); await db.exec('reset role');
  // 1 ter (avis Codex sur a1b11b5) : commande DÉJÀ annulée quand GLS confirme la livraison → vente ET retrait aussitôt (net 0)
  await cmd('#T10', [{ produitId: 'pa', qte: 1 }], 120); await maj('#T10', "statut = 'annulé'");
  await maj('#T10', "gls_livraison_etat = 'livre'");
  const e10 = await ev('#T10');
  await q(P, "update public.gls_benefice_evenements set jour = '2007-01-01' where cmd_id = '#T10'");
  const B10 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2007-01-01']);
  test('commande DÉJÀ annulée puis livraison confirmée par GLS : vente et retrait inscrits aussitôt, bénéfice du jour net 0',
    e10.map((x) => x.nature).join(',') === 'livre,retour' && Number(e10[0].benefice) === Number(e10[1].benefice) && e10[0].benefice !== null
    && Number(B10.benefice) === 0 && somme(B10, '#T10') === 0, { e10, b: B10.benefice });
  // 1 bis (avis Codex sur 8b15ad3) : litige DÉJÀ ouvert, calcul de la livraison en échec, alerte ET journal en échec : le secours
  // seul ne couvre pas le RETRAIT dû au litige → mise à jour REFUSÉE
  await cmd('#T9', [{ produitId: 'pa', qte: 1 }], 120); await maj('#T9', "litige_statut = 'ouvert'");
  await contexte(P); await db.exec(`create function public.test_panne_t9() returns trigger language plpgsql as $$ begin
    if new.cmd_id = '#T9' then raise exception 'base en panne'; end if; return new; end $$;
    create trigger test_panne_t9_a before insert or update on public.drop_alertes for each row execute function public.test_panne_t9();
    create trigger test_panne_t9_j before insert on public.drop_journal for each row execute function public.test_panne_t9();`);
  await db.exec(srcIns.replace(/\nbegin\r?\n/, '\nbegin\n  if p_cmd = \'#T9\' then perform interne.test_casse(); end if;\n')); await db.exec('reset role');
  errT = null; try { await livreGls('#T9'); } catch (e) { errT = e.message; }
  await contexte(P); await db.exec(srcIns); await db.exec('drop trigger test_panne_t9_a on public.drop_alertes; drop trigger test_panne_t9_j on public.drop_journal'); await db.exec('reset role');
  t = await etatCmd('#T9');
  test('litige ouvert + calcul en échec + alerte ET journal en échec : mise à jour REFUSÉE (le secours ne couvre pas le retrait)',
    errT !== null && t.statut === 'en-route' && t.gls_livraison_etat === null && (await ev('#T9')).length === 0, { errT, t, e: await ev('#T9') });
  // 2. RETOUR perdu un AUTRE jour que la livraison, panne journalisée sans alerte : le jour de LIVRAISON devient partiel aussi
  await cmd('#T4', [{ produitId: 'pa', qte: 1 }], 120); await livreGls('#T4');
  await q(P, "update public.gls_benefice_evenements set jour = '2003-01-01' where cmd_id = '#T4'");
  const avT4 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2003-01-01']);
  await contexte(P); await db.exec(`create function public.test_panne_alerte3() returns trigger language plpgsql as $$ begin
    if new.cle = 'gls_suivi:#T4' then raise exception 'alerte en panne'; end if; return new; end $$;
    create trigger test_panne_alerte3 before insert or update on public.drop_alertes for each row execute function public.test_panne_alerte3();`); await db.exec('reset role');
  await panne('#T4', 'retour'); await maj('#T4', "gls_livraison_etat = 'retour'"); await finPanne('#T4');
  await contexte(P); await db.exec('drop trigger test_panne_alerte3 on public.drop_alertes'); await db.exec('reset role');
  const apT4 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2003-01-01']);
  test('retour perdu (panne journalisée SANS alerte) un autre jour : le jour de la LIVRAISON passe PARTIEL, le jour de la panne aussi',
    avT4.benefice_partiel === false && apT4.benefice_partiel === true && apT4.gls_pannes_sans_alerte === 1 && (await jour()).benefice_partiel === true,
    { av: avT4.benefice_partiel, ap: apT4.benefice_partiel, p: apT4.gls_pannes_sans_alerte });
  // 3. SECOURS puis « Régulariser » : valeurs ACTUELLES, pas celles de la livraison → montant gardé PARTIEL et marqué
  await cmd('#T5', [{ produitId: 'pa', qte: 1 }], 120);
  await contexte(P); await db.exec(srcIns.replace(/\nbegin\r?\n/, '\nbegin\n  if p_cmd = \'#T5\' then perform interne.test_casse(); end if;\n')); await db.exec('reset role');
  await livreGls('#T5');
  await contexte(P); await db.exec(srcIns); await db.exec('reset role');
  await voir('#T5');
  await q(P, "update public.gls_benefice_evenements set jour = '2004-01-01' where cmd_id = '#T5'");
  await rpc('admin', 'public.liv_gls_regulariser($1)', ['2004-01-01']);
  const e5 = (await ev('#T5'))[0];
  const B5 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2004-01-01']);
  const l5 = (B5.gls || []).find((x) => x.cmd_id === '#T5') || {};
  test('secours puis « Régulariser » : montant calculé aux valeurs ACTUELLES mais jour PARTIEL et ligne marquée « valeurs de régularisation »',
    e5.benefice !== null && B5.gls_alertes_ouvertes === 0 && B5.benefice_partiel === true && B5.gls_valeurs_regularisation === 1 && l5.valeurs_regularisation === true,
    { e5, p: B5.benefice_partiel, n: B5.gls_valeurs_regularisation, l5 });
  await maj('#T5', "gls_livraison_etat = 'retour'");
  await q(P, "update public.gls_benefice_evenements set jour = '2004-01-02' where cmd_id = '#T5' and nature = 'retour'");
  const B5r = await rpc('admin', 'public.liv_benefice_jour($1)', ['2004-01-02']);
  test('retrait d\'une livraison de secours régularisée : son jour aussi PARTIEL et marqué', B5r.benefice_partiel === true && B5r.gls_valeurs_regularisation === 1, B5r.gls_valeurs_regularisation);
  // avis Codex sur 3d217f7, 1 : aucun préfixe d'identifiant ne dispense du marquage (secours régularisé d'une commande « #TEST… »)
  await cmd('#TEST-T7', [{ produitId: 'pa', qte: 1 }], 120);
  await contexte(P); await db.exec(srcIns.replace(/\nbegin\r?\n/, '\nbegin\n  if p_cmd = \'#TEST-T7\' then perform interne.test_casse(); end if;\n')); await db.exec('reset role');
  await livreGls('#TEST-T7');
  await contexte(P); await db.exec(srcIns); await db.exec('reset role');
  await voir('#TEST-T7');
  await q(P, "update public.gls_benefice_evenements set jour = '2005-01-01' where cmd_id = '#TEST-T7'");
  await rpc('admin', 'public.liv_gls_regulariser($1)', ['2005-01-01']);
  const B7 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2005-01-01']);
  test('secours régularisé d\'une commande « #TEST… » : jour PARTIEL quand même (aucune exclusion par préfixe)',
    (await ev('#TEST-T7'))[0].benefice !== null && B7.gls_alertes_ouvertes === 0 && B7.benefice_partiel === true && B7.gls_valeurs_regularisation === 1,
    { p: B7.benefice_partiel, n: B7.gls_valeurs_regularisation });
  // avis Codex sur 3d217f7, 2 : « Reprendre » après une panne totale inscrit aux valeurs ACTUELLES → marqué, jours PARTIELS, même alerte vue
  await cmd('#T8', [{ produitId: 'pa', qte: 1 }], 120); await panne('#T8'); await livreGls('#T8'); await maj('#T8', "gls_livraison_etat = 'retour'"); await finPanne('#T8');
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#T8']);
  await voir('#T8');
  await q(P, "update public.gls_benefice_evenements set jour = '2006-01-01' where cmd_id = '#T8' and nature = 'livre'");
  await q(P, "update public.gls_benefice_evenements set jour = '2006-01-02' where cmd_id = '#T8' and nature = 'retour'");
  const B8 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2006-01-01']), B8r = await rpc('admin', 'public.liv_benefice_jour($1)', ['2006-01-02']);
  const l8 = (B8.gls || []).find((x) => x.cmd_id === '#T8') || {};
  test('« Reprendre » après panne totale, alerte VUE ensuite : livraison marquée « secours », jours de livraison et de retrait PARTIELS',
    rp.ok && rp.retour === true && B8.gls_alertes_ouvertes === 0 && B8.benefice_partiel === true && l8.valeurs_regularisation === true
    && B8r.benefice_partiel === true && B8r.gls_valeurs_regularisation === 1
    && (await nb("public.gls_benefice_evenements where secours and cmd_id = '#T8' and nature = 'livre'").catch((e) => e.message)) === 1,
    { rp, p: B8.benefice_partiel, l8, pr: B8r.benefice_partiel });
  const marques = (await q(P, "select string_agg(distinct cmd_id, ',' order by cmd_id) as l from public.gls_benefice_evenements where secours"))[0].l;
  test('seules les livraisons de secours et les reprises sont marquées « secours »', marques === '#P5,#P6,#P7,#T5,#T8,#TEST-T7', marques);   // #P6 #P7 #T8 : reprises ; #P5 #T5 #TEST-T7 : secours (#P9 : relivraison refusée puis refaite, avis Codex sur 2824a9e)

  console.log('\nB quater. 046 — avis Codex sur da9317e : une relivraison de secours ne masque pas une livraison et un retour perdus');
  // jour J1 : livraison perdue (événement en panne ; alerte et journal écrits) ; J2 : retour (aucune livraison inscrite) ;
  // J3 : relivraison dont le calcul, l'alerte ET le journal échouent, secours écrit (acceptée) ; « Reprendre » refuse ;
  // « Régulariser » ; alerte vue. J1 et J2 ne doivent jamais redevenir « sûrs ».
  const dater = async (id, action, d) => { await contexte(P); await db.exec('alter table public.drop_journal disable trigger drop_journal_fige'); await db.exec('reset role');
    await q(P, 'update public.drop_journal set cree_at = $3::timestamptz where cmd_id = $1 and action = $2', [id, action, d]);
    await contexte(P); await db.exec('alter table public.drop_journal enable trigger drop_journal_fige'); await db.exec('reset role'); };
  await cmd('#T11', [{ produitId: 'pa', qte: 1 }], 120); await panne('#T11'); await livreGls('#T11'); await finPanne('#T11');
  const j11 = await nb("public.drop_journal where action = 'gls_suivi_erreur' and cmd_id = '#T11'");
  await dater('#T11', 'gls_suivi_erreur', '2008-01-01 12:00 Europe/Paris');
  await maj('#T11', "gls_livraison_etat = 'retour', statut = 'en-route'");
  await dater('#T11', 'gls_suivi_retrait_incertain', '2008-01-02 12:00 Europe/Paris');
  await maj('#T11', "gls_livraison_etat = 'en_transit'");
  await contexte(P); await db.exec(`create function public.test_panne_t11() returns trigger language plpgsql as $$ begin
    if new.cmd_id = '#T11' then raise exception 'base en panne'; end if; return new; end $$;
    create trigger test_panne_t11_a before insert or update on public.drop_alertes for each row execute function public.test_panne_t11();
    create trigger test_panne_t11_j before insert on public.drop_journal for each row execute function public.test_panne_t11();`);
  await db.exec(srcIns.replace(/\nbegin\r?\n/, '\nbegin\n  if p_cmd = \'#T11\' then perform interne.test_casse(); end if;\n')); await db.exec('reset role');
  errT = null; try { await livreGls('#T11'); } catch (e) { errT = e.message; }
  await contexte(P); await db.exec(srcIns); await db.exec('drop trigger test_panne_t11_a on public.drop_alertes; drop trigger test_panne_t11_j on public.drop_journal'); await db.exec('reset role');
  const e11 = await ev('#T11');
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#T11']);
  await q(P, "update public.gls_benefice_evenements set jour = '2008-01-03' where cmd_id = '#T11'");
  await rpc('admin', 'public.liv_gls_regulariser($1)', ['2008-01-03']);
  await voir('#T11');
  const [J1, J2, J3] = [await rpc('admin', 'public.liv_benefice_jour($1)', ['2008-01-01']), await rpc('admin', 'public.liv_benefice_jour($1)', ['2008-01-02']),
    await rpc('admin', 'public.liv_benefice_jour($1)', ['2008-01-03'])];
  test('succession de pannes : livraison perdue (journalisée), retour, relivraison de secours acceptée, « Reprendre » refuse',
    j11 === 1 && errT === null && e11.map((x) => x.nature + ':' + x.etat).join(',') === 'livre:incomplet' && rp.erreur === 'cycle_a_verifier', { j11, errT, e11, rp });
  test('après « Régulariser » et alerte VUE : jour de la relivraison de secours PARTIEL, ligne marquée « cycle incertain »',
    J3.gls_alertes_ouvertes === 0 && J3.benefice_partiel === true && ((J3.gls || []).find((x) => x.cmd_id === '#T11') || {}).cycle_incertain === true,
    { p: J3.benefice_partiel, l: (J3.gls || []).find((x) => x.cmd_id === '#T11') });
  test('après « Régulariser » et alerte VUE : jour de la livraison PERDUE (panne journalisée) toujours PARTIEL (cycle incertain)',
    J1.gls_alertes_ouvertes === 0 && J1.benefice_partiel === true && J1.gls_cycles_incertains === 1, { p: J1.benefice_partiel, n: J1.gls_cycles_incertains });
  test('après « Régulariser » et alerte VUE : jour du RETOUR perdu (tracé « retrait incertain ») toujours PARTIEL',
    J2.benefice_partiel === true && J2.gls_cycles_incertains === 1, { p: J2.benefice_partiel, n: J2.gls_cycles_incertains });
  // témoin : un cycle SANS secours ni retrait incertain n'est pas marqué (aucun jour rendu partiel à tort)
  await cmd('#T12', [{ produitId: 'pa', qte: 1 }], 120); await livreGls('#T12'); await maj('#T12', "gls_livraison_etat = 'retour', statut = 'en-route'");
  await q(P, "update public.gls_benefice_evenements set jour = '2008-02-01' where cmd_id = '#T12'");
  const J12 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2008-02-01']);
  test('témoin : livraison puis retour normaux → jour NON partiel, aucun cycle incertain, aucune trace « retrait incertain »',
    J12.benefice_partiel === false && J12.gls_cycles_incertains === 0 && (await nb("public.drop_journal where action = 'gls_suivi_retrait_incertain' and cmd_id = '#T12'")) === 0,
    { p: J12.benefice_partiel, n: J12.gls_cycles_incertains });

  console.log('\nB quinquies. 046 — avis Codex sur 2824a9e : une alerte SEULE n\'est pas durable (vue, elle ne dit plus rien)');
  // J1 : écriture de la livraison (et du secours) en échec, journal en échec, alerte écrite ; J2 : retour sans livraison inscrite,
  // trace en échec ; alerte vue. Exigé : une trace DURABLE (journal ou secours) de ce cycle, sinon la mise à jour est REFUSÉE.
  await contexte(P); await db.exec(`create function public.test_panne_j14() returns trigger language plpgsql as $$ begin
    if new.cmd_id = '#T14' then raise exception 'journal en panne'; end if; return new; end $$;
    create trigger test_panne_j14 before insert on public.drop_journal for each row execute function public.test_panne_j14();`); await db.exec('reset role');
  await cmd('#T14', [{ produitId: 'pa', qte: 1 }], 120); await panne('#T14');
  let errA = null; try { await livreGls('#T14'); } catch (e) { errA = e.message; }
  const t14 = await etatCmd('#T14');   // juste après J1
  errT = null; try { await maj('#T14', "gls_livraison_etat = 'retour', statut = 'en-route'"); } catch (e) { errT = e.message; }
  await finPanne('#T14'); await voir('#T14');
  await contexte(P); await db.exec('drop trigger test_panne_j14 on public.drop_journal'); await db.exec('reset role');
  const durable14 = (await nb("public.drop_journal where cmd_id = '#T14'")) + (await nb("public.gls_benefice_evenements where cmd_id = '#T14'"));
  test('livraison perdue avec journal en panne (alerte SEULE), retour sans trace, alerte vue : jamais validé sans trace durable — mise à jour REFUSÉE',
    (errA !== null && t14.gls_livraison_etat === null && t14.statut === 'en-route') || durable14 > 0, { errA, errB: errT, durable14, t14 });
  test('… la mise à jour refusée n\'a laissé aucune alerte seule (tout est annulé avec elle)',
    errA !== null && (await nb("public.drop_alertes where cle = 'gls_suivi:#T14'")) === 0, errA);
  // trace « retrait incertain » SEULE en échec (journal des pannes sain) : la mise à jour du retour est REFUSÉE (à refaire)
  await cmd('#T13', [{ produitId: 'pa', qte: 1 }], 120); await panne('#T13'); await livreGls('#T13'); await finPanne('#T13');
  await contexte(P); await db.exec(`create function public.test_panne_t13() returns trigger language plpgsql as $$ begin
    if new.cmd_id = '#T13' and new.action = 'gls_suivi_retrait_incertain' then raise exception 'trace en panne'; end if; return new; end $$;
    create trigger test_panne_t13 before insert on public.drop_journal for each row execute function public.test_panne_t13();`); await db.exec('reset role');
  errT = null; try { await maj('#T13', "gls_livraison_etat = 'retour', statut = 'en-route'"); } catch (e) { errT = e.message; }
  await contexte(P); await db.exec('drop trigger test_panne_t13 on public.drop_journal'); await db.exec('reset role');
  const t13 = await etatCmd('#T13');
  test('retour sans livraison inscrite dont la trace « retrait incertain » échoue : mise à jour REFUSÉE, commande toujours « livre »',
    errT !== null && t13.gls_livraison_etat === 'livre' && (await nb("public.drop_journal where cmd_id = '#T13' and action = 'gls_suivi_retrait_incertain'")) === 0, { errT, t13 });
  await maj('#T13', "gls_livraison_etat = 'retour', statut = 'en-route'");   // refaite par gls-sync une fois la trace possible
  test('… refaite ensuite : trace « retrait incertain » écrite', (await nb("public.drop_journal where cmd_id = '#T13' and action = 'gls_suivi_retrait_incertain'")) === 1);
  await voir('#T13');

  console.log('\nB sexies. 046 — avis Codex sur 2469ff8 : chaque panne a sa propre preuve d\'alerte ; reprise sans date fiable');
  // 1. panne 1 journalisée, son ALERTE en échec ; panne 2 plus tard qui rouvre l'alerte (date postérieure) ; alerte vue :
  //    le jour de la panne 1 reste PARTIEL (l'alerte redatée ne prouve pas qu'elle signalait la panne 1)
  await contexte(P); await db.exec(`create function public.test_panne_a15() returns trigger language plpgsql as $$ begin
    if new.cle = 'gls_suivi:#T15' then raise exception 'alerte en panne'; end if; return new; end $$;
    create trigger test_panne_a15 before insert or update on public.drop_alertes for each row execute function public.test_panne_a15();`); await db.exec('reset role');
  await cmd('#T15', [{ produitId: 'pa', qte: 1 }], 120); await panne('#T15');
  errT = null; try { await livreGls('#T15'); } catch (e) { errT = e.message; }
  await contexte(P); await db.exec('drop trigger test_panne_a15 on public.drop_alertes'); await db.exec('reset role');
  const a15 = await nb("public.drop_alertes where cle = 'gls_suivi:#T15'");
  await dater('#T15', 'gls_suivi_erreur', '2009-01-01 12:00 Europe/Paris');
  const avant15 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2009-01-01']);
  await maj('#T15', "gls_livraison_etat = 'en_transit', statut = 'en-route'"); await livreGls('#T15');   // panne 2 : alerte rouverte, datée maintenant
  await finPanne('#T15');
  const a15b = await alerteOuverte('#T15');
  await voir('#T15');
  const J15 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2009-01-01']);
  test('panne 1 journalisée SANS alerte, panne 2 rouvre l\'alerte plus tard, alerte vue : jour de la panne 1 toujours PARTIEL',
    errT === null && a15 === 0 && avant15.benefice_partiel === true && a15b && J15.benefice_partiel === true && J15.gls_pannes_sans_alerte === 1,
    { errT, a15, av: avant15.benefice_partiel, a15b, p: J15.benefice_partiel, n: J15.gls_pannes_sans_alerte });
  // 2. « Reprendre » SANS aucune panne journalisée (date de livraison inconnue, ex. alerte posée à l'application) : un autre jour
  //    pourrait être le vrai jour de livraison → reprise REFUSÉE (date_inconnue), rien d'inscrit, alerte gardée
  await q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, gls_livraison_etat) values ('#T16', 'Client fictif', $1::jsonb, 120, '', 'GLS', 'livré', $2, 'livre')",
    [JSON.stringify([{ produitId: 'pa', qte: 1 }]), AUJ]);
  await q(P, "insert into public.drop_alertes (type, cle, cmd_id, message) values ('a_regulariser', 'gls_suivi:#T16', '#T16', 'essai')");
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#T16']);
  test('« Reprendre » sans panne journalisée (jour réel de livraison inconnu) : REFUSÉE (date_inconnue), rien inscrit, alerte gardée',
    rp.ok === false && rp.erreur === 'date_inconnue' && (await ev('#T16')).length === 0 && (await alerteOuverte('#T16')), { rp, e: await ev('#T16') });
  await voir('#T16');

  console.log('\nB septies. 046 — avis Codex sur 6853f01 : le RETOUR repris est daté au jour réel tracé, sinon reprise refusée');
  // J1 livraison perdue (journalisée), J2 retour (trace « retrait incertain » datée), J3 « Reprendre » ; alerte vue ensuite
  await cmd('#T17', [{ produitId: 'pa', qte: 1 }], 120); await panne('#T17'); await livreGls('#T17'); await finPanne('#T17');
  await dater('#T17', 'gls_suivi_erreur', '2010-01-01 12:00 Europe/Paris');
  await maj('#T17', "gls_livraison_etat = 'retour', statut = 'en-route'");
  await dater('#T17', 'gls_suivi_retrait_incertain', '2010-01-02 12:00 Europe/Paris');
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#T17']);
  await dater('#T17', 'gls_suivi_repris', '2010-01-03 12:00 Europe/Paris');
  await voir('#T17');
  const e17 = (await ev('#T17')).map((x) => x.nature + ':' + new Date(x.jour).toISOString().slice(0, 10)).join(',');
  const K = []; for (const d of ['2010-01-01', '2010-01-02', '2010-01-03']) K.push(await rpc('admin', 'public.liv_benefice_jour($1)', [d]));
  test('livraison J1, retour J2, reprise J3 : retour inscrit au jour RÉEL tracé (J2), pas au jour de la reprise',
    rp.ok === true && rp.retour === true && e17 === 'livre:2010-01-01,retour:2010-01-02', { rp, e17 });
  test('… alerte vue : J1, J2 et J3 jamais affichés complets', K.every((B) => B.gls_alertes_ouvertes === 0 && B.benefice_partiel === true),
    K.map((B) => B.benefice_partiel));
  // retour SANS trace datée (écrit avant la 046 ou sans trace) : jour réel du retour inconnu → reprise REFUSÉE
  await cmd('#T18', [{ produitId: 'pa', qte: 1 }], 120); await panne('#T18'); await livreGls('#T18'); await finPanne('#T18');
  await contexte(P); await db.exec('alter table public.commandes disable trigger commandes_gls_045'); await db.exec('reset role');
  await maj('#T18', "gls_livraison_etat = 'retour', statut = 'en-route'");
  await contexte(P); await db.exec('alter table public.commandes enable trigger commandes_gls_045'); await db.exec('reset role');
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#T18']);
  test('retour sans trace datée : « Reprendre » REFUSÉE (date_inconnue), rien inscrit, alerte gardée',
    rp.ok === false && rp.erreur === 'date_inconnue' && (await ev('#T18')).length === 0 && (await alerteOuverte('#T18')), { rp, e: await ev('#T18') });
  await voir('#T18');

  console.log('\nB octies. 046 — avis Codex sur c234086 : la reprise est datée par l\'erreur de la LIVRAISON, pas par la première erreur');
  const daterDernier = async (id, action, d) => { await contexte(P); await db.exec('alter table public.drop_journal disable trigger drop_journal_fige'); await db.exec('reset role');
    await q(P, 'update public.drop_journal set cree_at = $3::timestamptz where id = (select max(id) from public.drop_journal where cmd_id = $1 and action = $2)', [id, action, d]);
    await contexte(P); await db.exec('alter table public.drop_journal enable trigger drop_journal_fige'); await db.exec('reset role'); };
  const sansSuivi = async (id, set) => { await contexte(P); await db.exec('alter table public.commandes disable trigger commandes_gls_045'); await db.exec('reset role');
    await maj(id, set); await contexte(P); await db.exec('alter table public.commandes enable trigger commandes_gls_045'); await db.exec('reset role'); };
  // J0 : « livré » à la main dont l'alerte échoue (erreur journalisée d'un AUTRE type) ; J1 livraison perdue ; J2 retour ; J3 reprise
  await contexte(P); await db.exec(`create function public.test_panne_a19() returns trigger language plpgsql as $$ begin
    if new.cle in ('gls_suivi:#T19', 'gls_suivi:#T20') then raise exception 'alerte en panne'; end if; return new; end $$;
    create trigger test_panne_a19 before insert or update on public.drop_alertes for each row execute function public.test_panne_a19();`); await db.exec('reset role');
  await cmd('#T19', [{ produitId: 'pa', qte: 1 }], 120); await maj('#T19', "statut = 'livré'");
  await cmd('#T20', [{ produitId: 'pa', qte: 1 }], 120); await maj('#T20', "statut = 'livré'");
  await contexte(P); await db.exec('drop trigger test_panne_a19 on public.drop_alertes'); await db.exec('reset role');
  await daterDernier('#T19', 'gls_suivi_erreur', '2011-01-01 12:00 Europe/Paris');
  await panne('#T19'); await livreGls('#T19'); await finPanne('#T19');
  await daterDernier('#T19', 'gls_suivi_erreur', '2011-01-02 12:00 Europe/Paris');
  await maj('#T19', "gls_livraison_etat = 'retour', statut = 'en-route'");
  await daterDernier('#T19', 'gls_suivi_retrait_incertain', '2011-01-03 12:00 Europe/Paris');
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#T19']);
  const e19 = (await ev('#T19')).map((x) => x.nature + ':' + new Date(x.jour).toISOString().slice(0, 10)).join(',');
  test('erreur ANTÉRIEURE (« livré » à la main, J0), livraison perdue J1, retour J2, reprise : livraison inscrite à J1, pas à J0',
    rp.ok === true && e19 === 'livre:2011-01-02,retour:2011-01-03', { rp, e19 });
  await voir('#T19');
  // seule une erreur d'un autre type (« livré » à la main) : aucune erreur de LIVRAISON identifiable → reprise REFUSÉE
  await sansSuivi('#T20', "gls_livraison_etat = 'livre'");
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#T20']);
  test('aucune erreur de livraison identifiable (seulement « livré » à la main) : « Reprendre » REFUSÉE (date_inconnue), rien inscrit',
    rp.ok === false && rp.erreur === 'date_inconnue' && (await ev('#T20')).length === 0, { rp, e: await ev('#T20') });
  // erreur journalisée SANS type (écrite avant ce correctif) : date non identifiable → reprise REFUSÉE
  await cmd('#T21', [{ produitId: 'pa', qte: 1 }], 120);
  await q(P, "select interne.l041_journal('gls_suivi_erreur', '#T21', null, null, null, '{\"erreur\": \"ancienne\"}'::jsonb)");
  await sansSuivi('#T21', "gls_livraison_etat = 'livre', statut = 'livré'");
  await q(P, "insert into public.drop_alertes (type, cle, cmd_id, message) values ('a_regulariser', 'gls_suivi:#T21', '#T21', 'ancienne')");
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#T21']);
  test('erreur journalisée SANS type (avant ce correctif) : « Reprendre » REFUSÉE (date_inconnue), rien inscrit, alerte gardée',
    rp.ok === false && rp.erreur === 'date_inconnue' && (await ev('#T21')).length === 0 && (await alerteOuverte('#T21')), { rp, e: await ev('#T21') });
  await voir('#T20'); await voir('#T21');

  console.log('\nB nonies. 046 — avis Codex sur 509a01f : retrait en échec non corrigé ; marque de régularisation par ÉVÉNEMENT');
  // 1. livraison inscrite, RETOUR en échec (journal + alerte), alerte VUE avant toute correction : le bénéfice ne redevient jamais complet
  await cmd('#T25', [{ produitId: 'pa', qte: 1 }], 120); await livreGls('#T25');
  await panne('#T25', 'retour'); errT = null; try { await maj('#T25', "gls_livraison_etat = 'retour'"); } catch (e) { errT = e.message; } await finPanne('#T25');
  await q(P, "update public.gls_benefice_evenements set jour = '2013-02-01' where cmd_id = '#T25'");
  // (avis Codex sur ae64256) CHANGEMENT : seul le jour de la PANNE du retrait est incertain (le retrait y manque) ; l'ancien test
  // plaçait la panne à un autre jour que la livraison et tenait la livraison pour incertaine. Panne datée ici le même jour (J1).
  await daterDernier('#T25', 'gls_suivi_erreur', '2013-02-01 12:00 Europe/Paris');
  await voir('#T25');
  const J25 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2013-02-01']);
  test('retour en échec après une livraison inscrite, alerte VUE sans correction : jour de la panne toujours PARTIEL (cycle incertain)',
    errT === null && (await ev('#T25')).length === 1 && J25.gls_alertes_ouvertes === 0 && J25.benefice_partiel === true && J25.gls_cycles_incertains === 1,
    { errT, p: J25.benefice_partiel, n: J25.gls_cycles_incertains });
  await maj('#T25', "gls_livraison_etat = 'en_transit'"); await maj('#T25', "gls_livraison_etat = 'retour'");   // retour corrigé (refait par gls-sync)
  await q(P, "update public.gls_benefice_evenements set jour = '2013-02-01' where cmd_id = '#T25' and nature = 'retour'");   // inscrit au jour de la panne
  const J25b = await rpc('admin', 'public.liv_benefice_jour($1)', ['2013-02-01']);
  test('… retour corrigé ensuite (retrait inscrit) : comportement normal, jour de la livraison plus marqué incertain',
    (await ev('#T25')).map((x) => x.nature).join(',') === 'livre,retour' && J25b.benefice_partiel === false && J25b.gls_cycles_incertains === 0,
    { p: J25b.benefice_partiel, n: J25b.gls_cycles_incertains });
  // 2. secours régularisé, retourné, puis relivré NORMALEMENT le même jour : seuls le secours et SON retrait sont marqués
  await cmd('#T24', [{ produitId: 'pa', qte: 1 }], 120);
  await contexte(P); await db.exec(srcIns.replace(/\nbegin\r?\n/, '\nbegin\n  if p_cmd = \'#T24\' then perform interne.test_casse(); end if;\n')); await db.exec('reset role');
  await livreGls('#T24');
  await contexte(P); await db.exec(srcIns); await db.exec('reset role');
  await q(P, "update public.gls_benefice_evenements set jour = '2013-01-01' where cmd_id = '#T24'");
  await rpc('admin', 'public.liv_gls_regulariser($1)', ['2013-01-01']);
  await maj('#T24', "gls_livraison_etat = 'retour', statut = 'en-route'"); await maj('#T24', "gls_livraison_etat = 'en_transit'"); await livreGls('#T24');
  await q(P, "update public.gls_benefice_evenements set jour = '2013-01-01' where cmd_id = '#T24'");
  await voir('#T24');
  const J24 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2013-01-01']);
  const l24 = (J24.gls || []).filter((x) => x.cmd_id === '#T24').map((x) => x.gls + ':' + (x.valeurs_regularisation === true));
  test('secours régularisé, retour, relivraison NORMALE le même jour : secours et son retrait marqués, nouvelle livraison NON marquée',
    l24.join(',') === 'livre:true,retour:true,livre:false' && J24.gls_valeurs_regularisation === 1 && J24.benefice_partiel === true, { l24, n: J24.gls_valeurs_regularisation });

  console.log('\nB nonies bis. 046 — avis Codex sur 6e01320 : livraison perdue (livraison ET secours en échec, alerte et journal écrits), alerte VUE');
  // la livraison et son secours ne s'écrivent pas ; l'alerte et le journal oui : mise à jour acceptée. Une fois l'alerte vue, le jour
  // ne doit JAMAIS redevenir complet tant qu'aucune livraison n'est inscrite après la panne (critère sur l'état réel, pas l'alerte)
  const livraisonPerdue = async (id, d) => { await cmd(id, [{ produitId: 'pa', qte: 1 }], 120); await panne(id);
    let e = null; try { await livreGls(id); } catch (x) { e = x.message; } await finPanne(id);
    await daterDernier(id, 'gls_suivi_erreur', d); return e; };
  const errL = await livraisonPerdue('#T29', '2015-01-01 12:00 Europe/Paris');
  const jL = ((await q(P, "select details from public.drop_journal where cmd_id = '#T29' and action = 'gls_suivi_erreur'"))[0] || {}).details || {};
  const ouvL = await alerteOuverte('#T29'); await voir('#T29');
  const J29 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2015-01-01']);
  test('livraison ET secours en échec, alerte et journal écrits, alerte VUE : jour de la panne toujours PARTIEL (livraison perdue non corrigée)',
    errL === null && (await ev('#T29')).length === 0 && ouvL && jL.alerte === true && jL.transition === 'livre'
    && J29.gls_alertes_ouvertes === 0 && J29.gls_pannes_sans_alerte === 0 && J29.benefice_partiel === true && J29.gls_cycles_incertains === 1,
    { errL, jL, a: J29.gls_alertes_ouvertes, s: J29.gls_pannes_sans_alerte, p: J29.benefice_partiel, n: J29.gls_cycles_incertains });
  // (avis Codex sur c5747d1, 1) CHANGEMENT : la livraison refaite ensuite par gls-sync est inscrite AUJOURD'HUI (autre jour que la
  // panne du 2015-01-01) ; l'ancien test la tenait pour une correction du jour de la panne, à tort : la vente manque toujours au
  // 2015-01-01 → ce jour reste PARTIEL tant que la date réelle n'est pas régularisée (livraison inscrite au jour de la panne)
  await maj('#T29', "gls_livraison_etat = 'en_transit'"); await maj('#T29', "gls_livraison_etat = 'livre'");
  const J29b = await rpc('admin', 'public.liv_benefice_jour($1)', ['2015-01-01']);
  test('… livraison inscrite ensuite à un AUTRE jour (sans secours) : jour de la panne toujours PARTIEL (date réelle non régularisée)',
    (await ev('#T29')).map((x) => x.nature).join(',') === 'livre' && (await nb("public.gls_benefice_evenements where cmd_id = '#T29' and secours")) === 0
    && J29b.benefice_partiel === true && J29b.gls_cycles_incertains === 1, { p: J29b.benefice_partiel, n: J29b.gls_cycles_incertains });
  // deux jours DISTINCTS explicites : panne J1 (2015-04-01), livraison réussie J2 (2015-04-02), puis date réelle régularisée (J1)
  const errM = await livraisonPerdue('#T32', '2015-04-01 12:00 Europe/Paris'); await voir('#T32');
  await maj('#T32', "gls_livraison_etat = 'en_transit'"); await maj('#T32', "gls_livraison_etat = 'livre'");
  await q(P, "update public.gls_benefice_evenements set jour = '2015-04-02' where cmd_id = '#T32'");   // nouvelle transition réussie à J2
  const M1 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2015-04-01']), M2 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2015-04-02']);
  const l32 = (M2.gls || []).filter((x) => x.cmd_id === '#T32');
  test('panne J1, livraison réussie J2 : J1 PARTIEL (vente absente de J1), J2 NON partiel pour cette raison (ligne sans cycle incertain)',
    errM === null && M1.benefice_partiel === true && M1.gls_cycles_incertains === 1
    && M2.benefice_partiel === false && M2.gls_cycles_incertains === 0 && l32.length === 1 && l32[0].cycle_incertain !== true,
    { M1: [M1.benefice_partiel, M1.gls_cycles_incertains], M2: [M2.benefice_partiel, M2.gls_cycles_incertains], l32 });
  await q(P, "update public.gls_benefice_evenements set jour = '2015-04-01' where cmd_id = '#T32'");   // régularisation : jour réel (J1)
  const M1b = await rpc('admin', 'public.liv_benefice_jour($1)', ['2015-04-01']);
  test('… date réelle régularisée (livraison inscrite au jour de la panne) : J1 plus incertain pour cette raison',
    M1b.benefice_partiel === false && M1b.gls_cycles_incertains === 0 && (M1b.gls || []).some((x) => x.cmd_id === '#T32' && x.cycle_incertain !== true),
    { p: M1b.benefice_partiel, n: M1b.gls_cycles_incertains });
  // (avis Codex sur ae64256) MÊME règle pour un RETRAIT en échec (retour, annulation) : panne J1, retrait inscrit plus tard à J2 →
  // J1 reste PARTIEL (le retrait y manque), J2 non partiel pour cette raison ; date corrigée à J1 → J1 plus incertain
  for (const [id, j, set, refaire] of [['#T33', '2016-01-0', "gls_livraison_etat = 'retour'", ["gls_livraison_etat = 'en_transit'", "gls_livraison_etat = 'retour'"]],
                                       ['#T34', '2016-02-0', "statut = 'annulé'", ["statut = 'en-route'", "statut = 'annulé'"]]]) {
    await cmd(id, [{ produitId: 'pa', qte: 1 }], 120); await livreGls(id);
    await q(P, 'update public.gls_benefice_evenements set jour = $2 where cmd_id = $1', [id, j + '1']);   // livraison J0, inscrite
    await panne(id, 'retour'); errT = null; try { await maj(id, set); } catch (e) { errT = e.message; } await finPanne(id);
    await daterDernier(id, 'gls_suivi_erreur', j + '2 12:00 Europe/Paris'); await voir(id);   // panne du retrait J1, alerte vue
    const R1a = await rpc('admin', 'public.liv_benefice_jour($1)', [j + '2']);
    for (const s of refaire) await maj(id, s);   // retrait refait par gls-sync plus tard
    await q(P, "update public.gls_benefice_evenements set jour = $2 where cmd_id = $1 and nature = 'retour'", [id, j + '3']);   // inscrit à J2
    const R1 = await rpc('admin', 'public.liv_benefice_jour($1)', [j + '2']), R2 = await rpc('admin', 'public.liv_benefice_jour($1)', [j + '3']);
    const R0 = await rpc('admin', 'public.liv_benefice_jour($1)', [j + '1']);
    const lr = (R2.gls || []).filter((x) => x.cmd_id === id);
    test(id + ' retrait (' + set + ') en échec J1, alerte vue, retrait inscrit à J2 : J1 PARTIEL (1 cycle incertain), J2 NON partiel pour cette raison',
      errT === null && R1a.benefice_partiel === true && R1a.gls_cycles_incertains === 1 && R1.benefice_partiel === true && R1.gls_cycles_incertains === 1
      && R2.benefice_partiel === false && R2.gls_cycles_incertains === 0 && lr.length === 1 && lr[0].gls === 'retour' && lr[0].cycle_incertain !== true,
      { errT, R1a: [R1a.benefice_partiel, R1a.gls_cycles_incertains], R1: [R1.benefice_partiel, R1.gls_cycles_incertains], R2: [R2.benefice_partiel, R2.gls_cycles_incertains], lr });
    test('… ' + id + ' jour de la livraison (J0, vente bien inscrite) non partiel', R0.benefice_partiel === false && R0.gls_cycles_incertains === 0, [R0.benefice_partiel, R0.gls_cycles_incertains]);
    await q(P, "update public.gls_benefice_evenements set jour = $2 where cmd_id = $1 and nature = 'retour'", [id, j + '2']);   // date réelle régularisée
    const R1b = await rpc('admin', 'public.liv_benefice_jour($1)', [j + '2']);
    test('… ' + id + ' date corrigée (retrait inscrit à J1) : J1 plus incertain', R1b.benefice_partiel === false && R1b.gls_cycles_incertains === 0, [R1b.benefice_partiel, R1b.gls_cycles_incertains]);
  }
  // (avis Codex sur 506493a) LIVRAISON et RETRAIT DÛ écrits dans la MÊME mise à jour (livré + annulé / litige) : l'échec du retrait
  // dû est classé et suivi comme panne de RETRAIT (details.retrait) ; seul un retrait inscrit après elle À J1 la règle, jamais une
  // livraison (de secours ou refaite) ; mêmes règles si c'est la livraison qui échoue, ou les deux, et pour des pannes en double
  const jourR = async (d) => { const x = await rpc('admin', 'public.liv_benefice_jour($1)', [d]); return [x.benefice_partiel, x.gls_cycles_incertains]; };
  const memeMaj = async (id, nature, set, j1) => { await cmd(id, [{ produitId: 'pa', qte: 1 }], 120); await panne(id, nature);
    let e = null; try { await maj(id, set); } catch (x) { e = x.message; } await daterDernier(id, 'gls_suivi_erreur', j1 + ' 12:00 Europe/Paris');
    await q(P, 'update public.gls_benefice_evenements set jour = $2 where cmd_id = $1', [id, j1]); await voir(id); return e; };
  const detailsDe = async (id) => (await q(P, "select details from public.drop_journal where cmd_id = $1 and action = 'gls_suivi_erreur' order by id", [id])).map((x) => x.details);
  // 1. livraison écrite, RETRAIT en échec dans la même mise à jour (tout est annulé ensemble) : secours de livraison créé
  errT = await memeMaj('#T35', 'retour', "gls_livraison_etat = 'livre', statut = 'annulé'", '2017-01-01'); await finPanne('#T35');
  const d35 = await detailsDe('#T35');
  test('livré + annulé, retrait en échec : panne classée livraison ET retrait dû (details.retrait), secours seul inscrit, J1 PARTIEL',
    errT === null && d35.length === 1 && d35[0].transition === 'livre' && d35[0].retrait === true && (await ev('#T35')).map((x) => x.nature).join(',') === 'livre'
    && (await jourR('2017-01-01')).join() === 'true,1', { errT, d35, j: await jourR('2017-01-01') });
  // 2. les DEUX en échec (livraison, retrait, secours) ; livraison refaite ensuite et datée J1, retrait inscrit à J2 : J1 PARTIEL
  errT = await memeMaj('#T36', null, "gls_livraison_etat = 'livre', statut = 'annulé'", '2017-02-01'); await finPanne('#T36');
  await maj('#T36', "gls_livraison_etat = 'en_transit'"); await maj('#T36', "gls_livraison_etat = 'livre'");
  await q(P, "update public.gls_benefice_evenements set jour = case nature when 'livre' then date '2017-02-01' else date '2017-02-02' end where cmd_id = '#T36'");
  const A36 = await jourR('2017-02-01'), B36 = await jourR('2017-02-02');
  test('livré + annulé, tout en échec ; livraison inscrite à J1 mais retrait à J2 : J1 PARTIEL (le retrait dû y manque), J2 non partiel pour cette raison',
    errT === null && (await detailsDe('#T36'))[0].retrait === true && A36.join() === 'true,1' && B36.join() === 'false,0', { errT, A36, B36 });
  await q(P, "update public.gls_benefice_evenements set jour = '2017-02-01' where cmd_id = '#T36'");
  test('… retrait inscrit à J1 aussi : J1 plus incertain', (await jourR('2017-02-01')).join() === 'false,0', await jourR('2017-02-01'));
  // 3. l'INVERSE : la livraison échoue (le retrait n'est jamais écrit), annulation ET litige ensemble ; correction en deux temps
  errT = await memeMaj('#T37', 'livre', "gls_livraison_etat = 'livre', statut = 'annulé', litige_statut = 'ouvert'", '2017-03-01'); await finPanne('#T37');
  await maj('#T37', "gls_livraison_etat = 'en_transit'"); await maj('#T37', "gls_livraison_etat = 'livre'");
  await q(P, "update public.gls_benefice_evenements set jour = case nature when 'livre' then date '2017-03-01' else date '2017-03-02' end where cmd_id = '#T37'");
  const A37 = await jourR('2017-03-01');
  await q(P, "update public.gls_benefice_evenements set jour = '2017-03-01' where cmd_id = '#T37'");
  test('livré + annulé + litige, LIVRAISON en échec : retrait dû classé ; un seul retrait inscrit ; J1 PARTIEL tant que le retrait est à J2, normal une fois à J1',
    errT === null && (await detailsDe('#T37'))[0].retrait === true && (await ev('#T37')).map((x) => x.nature).join(',') === 'livre,retour'
    && A37.join() === 'true,1' && (await jourR('2017-03-01')).join() === 'false,0', { errT, A37, e: await ev('#T37') });
  // 4. pannes en DOUBLE le même jour (deux mises à jour en échec) : chacune doit être réglée par un retrait inscrit après elle
  errT = await memeMaj('#T38', null, "gls_livraison_etat = 'livre', statut = 'annulé'", '2017-04-01');
  await maj('#T38', "gls_livraison_etat = 'en_transit'"); await maj('#T38', "gls_livraison_etat = 'livre'"); await finPanne('#T38');
  await daterDernier('#T38', 'gls_suivi_erreur', '2017-04-01 13:00 Europe/Paris'); await voir('#T38');
  const A38 = await jourR('2017-04-01');
  await maj('#T38', "gls_livraison_etat = 'en_transit'"); await maj('#T38', "gls_livraison_etat = 'livre'");
  await q(P, "update public.gls_benefice_evenements set jour = '2017-04-01' where cmd_id = '#T38'");
  test('deux pannes (livré + annulé) le même jour : PARTIEL, puis normal une fois livraison ET retrait inscrits à J1 après elles',
    errT === null && (await detailsDe('#T38')).filter((x) => x.retrait === true).length === 2 && A38.join() === 'true,1' && (await jourR('2017-04-01')).join() === 'false,0',
    { errT, d: await detailsDe('#T38'), A38, B: await jourR('2017-04-01') });
  // témoin : livraison seule en échec (aucun retrait dû) → retrait non classé
  errT = await memeMaj('#T39', null, "gls_livraison_etat = 'livre', statut = 'livré'", '2017-05-01'); await finPanne('#T39');
  test('témoin : livraison seule en échec (rien d\'annulé) → details.retrait faux', errT === null && (await detailsDe('#T39'))[0].retrait === false, await detailsDe('#T39'));
  // correction par « Reprendre » : livraison inscrite (plus « perdue ») mais aux valeurs du jour de la reprise → règle e : PARTIEL (secours)
  await livraisonPerdue('#T30', '2015-02-01 12:00 Europe/Paris'); await voir('#T30');
  const J30 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2015-02-01']);
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#T30']);
  const J30b = await rpc('admin', 'public.liv_benefice_jour($1)', ['2015-02-01']);
  test('… même panne, alerte vue : PARTIEL ; « Reprendre » inscrit la livraison au jour de la panne, jour PARTIEL au titre de la reprise (valeurs de régularisation)',
    J30.benefice_partiel === true && J30.gls_cycles_incertains === 1 && J30.gls_valeurs_regularisation === 0
    && rp.ok === true && J30b.benefice_partiel === true && J30b.gls_valeurs_regularisation === 1, { J30p: J30.benefice_partiel, rp, J30b: J30b.benefice_partiel });
  // témoin sans panne : livraison ordinaire, jour complet (inchangé)
  await cmd('#T31', [{ produitId: 'pa', qte: 1 }], 120); await livreGls('#T31');
  await q(P, "update public.gls_benefice_evenements set jour = '2015-03-01' where cmd_id = '#T31'");
  const J31 = await rpc('admin', 'public.liv_benefice_jour($1)', ['2015-03-01']);
  test('témoin sans panne : jour complet, aucun cycle incertain', J31.benefice_partiel === false && J31.gls_cycles_incertains === 0 && (J31.gls || []).some((x) => x.cmd_id === '#T31' && x.benefice !== null && x.cycle_incertain !== true),
    { p: J31.benefice_partiel, n: J31.gls_cycles_incertains, l: (J31.gls || []).filter((x) => x.cmd_id === '#T31') });

  console.log('\nB decies. 046 — avis Codex sur 8b16235 : « Reprendre » seulement sur UN cycle établi ; « livrées » avant le 01/12 signalées');
  // 1. DEUX cycles perdus (livraison J1, retour J2, relivraison J3, retour J4 ; tout en panne) : la reprise inscrirait une seule
  //    livraison (J1) et un seul retour (J4), mauvaises dates → REFUSÉE (cycle_a_verifier), rien inscrit, alerte gardée
  const cyclePerdu = async (id, j1, j2) => { await livreGls(id); await daterDernier(id, 'gls_suivi_erreur', j1);
    await maj(id, "gls_livraison_etat = 'retour', statut = 'en-route'"); await daterDernier(id, 'gls_suivi_retrait_incertain', j2); };
  await cmd('#T26', [{ produitId: 'pa', qte: 1 }], 120); await panne('#T26');
  await cyclePerdu('#T26', '2014-01-01 12:00 Europe/Paris', '2014-01-02 12:00 Europe/Paris'); await maj('#T26', "gls_livraison_etat = 'en_transit'");
  await cyclePerdu('#T26', '2014-01-03 12:00 Europe/Paris', '2014-01-04 12:00 Europe/Paris'); await finPanne('#T26');
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#T26']);
  test('deux cycles perdus (livraison, retour, relivraison, retour) : « Reprendre » REFUSÉE (cycle_a_verifier), rien inscrit, alerte gardée',
    rp.ok === false && rp.erreur === 'cycle_a_verifier' && (await ev('#T26')).length === 0 && (await alerteOuverte('#T26')), { rp, e: await ev('#T26') });
  // 2. cycle perdu (livraison J1, retour J2) puis relivraison perdue J3, commande « livrée » : la reprise daterait la livraison J1
  await cmd('#T27', [{ produitId: 'pa', qte: 1 }], 120); await panne('#T27');
  await cyclePerdu('#T27', '2014-02-01 12:00 Europe/Paris', '2014-02-02 12:00 Europe/Paris'); await maj('#T27', "gls_livraison_etat = 'en_transit'");
  await livreGls('#T27'); await daterDernier('#T27', 'gls_suivi_erreur', '2014-02-03 12:00 Europe/Paris'); await finPanne('#T27');
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#T27']);
  test('cycle perdu puis relivraison perdue : « Reprendre » REFUSÉE (cycle_a_verifier), aucune livraison datée du 1er cycle',
    rp.ok === false && rp.erreur === 'cycle_a_verifier' && (await ev('#T27')).length === 0 && (await alerteOuverte('#T27')), { rp, e: await ev('#T27') });
  // témoin : UN cycle perdu (livraison J1, retour J2) : reprise acceptée, dates réelles (comportement inchangé)
  await cmd('#T28', [{ produitId: 'pa', qte: 1 }], 120); await panne('#T28');
  await cyclePerdu('#T28', '2014-03-01 12:00 Europe/Paris', '2014-03-02 12:00 Europe/Paris'); await finPanne('#T28');
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#T28']);
  const e28 = (await ev('#T28')).map((x) => x.nature + ':' + new Date(x.jour).toISOString().slice(0, 10)).join(',');
  test('témoin : un seul cycle perdu → reprise acceptée aux jours réels (livraison J1, retour J2)', rp.ok === true && e28 === 'livre:2014-03-01,retour:2014-03-02', { rp, e28 });
  for (const id of ['#T26', '#T27', '#T28']) await voir(id);

  // repérage à l'application : « livrée » sans suivi depuis le 01/12 signalée, avant le 01/12 laissée, une alerte vue non rouverte
  await cmd('#R1', [{ produitId: 'pa', qte: 1 }], 120); await maj('#R1', "statut = 'livré'");
  await cmd('#R2', [{ produitId: 'pa', qte: 1 }], 120); await maj('#R2', "statut = 'livré'");
  await q(P, "delete from public.drop_alertes where cle in ('gls_suivi:#R1', 'gls_suivi:#R2')");
  await q(P, "update public.commandes set updated_at = '2026-12-02' where id = '#R1'");
  await q(P, "update public.commandes set updated_at = '2026-11-15', created_at = '2026-11-15' where id = '#R2'");
  // livraison, retour, puis « livré » à la main AVANT la migration : l'état GLS reste « retour »
  await cmd('#R3', [{ produitId: 'pa', qte: 1 }], 120); await livreGls('#R3'); await maj('#R3', "gls_livraison_etat = 'retour', statut = 'en-route'"); await maj('#R3', "statut = 'livré'");
  await q(P, "delete from public.drop_alertes where cle = 'gls_suivi:#R3'");
  await q(P, "update public.commandes set updated_at = '2026-12-02' where id = '#R3'");
  err = null; await contexte(P); try { await db.exec(lireMigration('046_gls_court.sql')); } catch (e) { err = e.message; } finally { await db.exec('reset role'); }
  test('application : « livrée » à la main après un retour (état GLS « retour ») repérée, aucun événement inventé',
    err === null && (await alerteOuverte('#R3')) && (await ev('#R3')).map((x) => x.nature).join(',') === 'livre,retour', err);
  await voir('#R3');
  test('application : « livrée » sans suivi depuis le 01/12 repérée', err === null && (await alerteOuverte('#R1')), err);
  // (avis Codex sur 8b16235) dernière modification AVANT le 01/12 : la date ne prouve pas que la livraison est ancienne → signalée
  // aussi (vente peut-être absente du bénéfice), message distinct ; jamais ignorée sans alerte
  const msgR2 = ((await q(P, "select message from public.drop_alertes where cle = 'gls_suivi:#R2'"))[0] || {}).message || '';
  test('application : « livrée » sans suivi, dernière modification AVANT le 01/12 → signalée aussi (date incertaine), aucun événement inventé',
    err === null && (await alerteOuverte('#R2')) && /avant le 01\/12/.test(msgR2) && (await ev('#R2')).length === 0, { err, msgR2 });
  await voir('#R1'); await voir('#R2');
  await contexte(P); await db.exec(lireMigration('046_gls_court.sql')); await db.exec('reset role');
  test('réapplication : une alerte déjà vue n\'est pas rouverte', !(await alerteOuverte('#R1')));

  console.log('\nB undecies. 046 — avis Codex sur 82ea965 : coût figé vide relu au prix actuel marqué ; commandes « #TEST… » dites sur leur ligne');
  const jourDe = (d) => rpc('admin', 'public.liv_benefice_jour($1)', [d]);
  const ligneDe = (B, id, nature) => (B.gls || []).find((x) => x.cmd_id === id && (!nature || x.gls === nature)) || {};
  const relu = async (id) => (await nb("public.gls_benefice_evenements where cmd_id = $1 and nature = 'livre' and cout_relu", [id]).catch((e) => e.message));
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pz4', 'Article fictif sans coût 4', 'Accessoire', 100, 20), ('pz5', 'Article fictif sans coût 5', 'Accessoire', 100, 20)");
  // 1. coût figé VIDE à la confirmation « Dépôt », revient saisi AVANT le suivi : relu au prix actuel dès la livraison → montant complet
  await cmd('#N12', [{ produitId: 'pz4', qte: 1 }], 120); await confirmerDepot('#N12');
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pz4', 6, 'CUMP')"); await livreGls('#N12');
  await q(P, "update public.gls_benefice_evenements set jour = '2020-01-01' where cmd_id = '#N12'");
  let J = await jourDe('2020-01-01');
  // (avis Codex sur 000d05d) le coût relu dès la livraison n'est NI un secours NI une reprise : marque PROPRE (cout_relu sur la
  // ligne, compteur gls_couts_relus), jamais « valeurs de régularisation » ; le jour reste PARTIEL
  test('coût figé vide relu au prix actuel à la livraison (100 × 0,95 − 6 − 12 = 77) : jour PARTIEL, ligne marquée « coût relu » (PAS secours/reprise), marque durable',
    Number((await ev('#N12'))[0].benefice) === 77 && J.benefice_partiel === true && J.gls_couts_relus === 1 && J.gls_valeurs_regularisation === 0
    && ligneDe(J, '#N12').cout_relu === true && ligneDe(J, '#N12').valeurs_regularisation !== true && (await relu('#N12')) === 1,
    { p: J.benefice_partiel, n: J.gls_valeurs_regularisation, r: J.gls_couts_relus, l: ligneDe(J, '#N12'), m: await relu('#N12') });
  // relecture ultérieure (revient changé, « Régulariser » rejoué) puis retour : marque gardée, jour du retrait PARTIEL et marqué aussi
  await q(P, "update public.produits_revient set prix_revient_ht = 50 where produit_id = 'pz4'");
  await rpc('admin', 'public.liv_gls_regulariser($1)', ['2020-01-01']); J = await jourDe('2020-01-01');
  await maj('#N12', "gls_livraison_etat = 'retour'"); await q(P, "update public.gls_benefice_evenements set jour = '2020-01-02' where cmd_id = '#N12' and nature = 'retour'");
  const Jr = await jourDe('2020-01-02');
  test('coût relu : après une relecture ultérieure, toujours PARTIEL et marqué ; retrait de cette livraison PARTIEL et marqué',
    Number((await ev('#N12'))[0].benefice) === 77 && J.benefice_partiel === true && ligneDe(J, '#N12').cout_relu === true && ligneDe(J, '#N12').valeurs_regularisation !== true && (await relu('#N12')) === 1
    && Jr.benefice_partiel === true && Jr.gls_couts_relus === 1 && Jr.gls_valeurs_regularisation === 0
    && ligneDe(Jr, '#N12', 'retour').cout_relu === true && ligneDe(Jr, '#N12', 'retour').valeurs_regularisation !== true,
    { p: J.benefice_partiel, l: ligneDe(J, '#N12'), pr: Jr.benefice_partiel, lr: ligneDe(Jr, '#N12', 'retour') });
  // 2. coût figé vide, livraison inscrite « incomplète », revient saisi ENSUITE puis « Régulariser » : complétée au prix actuel → marquée
  await cmd('#N13', [{ produitId: 'pz5', qte: 1 }], 120); await confirmerDepot('#N13'); await livreGls('#N13');
  await q(P, "update public.gls_benefice_evenements set jour = '2020-02-01' where cmd_id = '#N13'");
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pz5', 5, 'CUMP')");
  await rpc('admin', 'public.liv_gls_regulariser($1)', ['2020-02-01']); await rpc('admin', 'public.liv_gls_regulariser($1)', ['2020-02-01']);
  J = await jourDe('2020-02-01');
  test('coût figé vide complété par « Régulariser » au prix actuel (100 × 0,95 − 5 − 12 = 78) : jour PARTIEL, ligne marquée « coût relu », marque durable',
    Number((await ev('#N13'))[0].benefice) === 78 && J.benefice_partiel === true && J.gls_couts_relus === 1 && ligneDe(J, '#N13').cout_relu === true && (await relu('#N13')) === 1,
    { p: J.benefice_partiel, l: ligneDe(J, '#N13'), m: await relu('#N13') });
  test('livraison inscrite sous la 045 (N1) puis complétée au prix actuel sous la 046 : ligne marquée « coût relu » aussi',
    ligneDe(await jour(), '#N1').cout_relu === true && (await relu('#N1')) === 1, ligneDe(await jour(), '#N1'));
  // (avis Codex sur 000d05d) UN jour avec les DEUX types : un secours régularisé (#N14) et un coût relu dès la livraison (#N15) ;
  // chacun porte SA mention (et seulement la sienne), compteurs séparés, jour PARTIEL
  await q(P, "insert into public.produits (id, nom, cat, prix, stock) values ('pz6', 'Article fictif sans coût 6', 'Accessoire', 100, 20)");
  await cmd('#N14', [{ produitId: 'pa', qte: 1 }], 120);
  await contexte(P); await db.exec(srcIns.replace(/\nbegin\r?\n/, '\nbegin\n  if p_cmd = \'#N14\' then perform interne.test_casse(); end if;\n')); await db.exec('reset role');
  await livreGls('#N14'); await contexte(P); await db.exec(srcIns); await db.exec('reset role'); await voir('#N14');
  await cmd('#N15', [{ produitId: 'pz6', qte: 1 }], 120); await confirmerDepot('#N15');
  await q(P, "insert into public.produits_revient (produit_id, prix_revient_ht, methode) values ('pz6', 6, 'CUMP')"); await livreGls('#N15');
  await q(P, "update public.gls_benefice_evenements set jour = '2020-04-01' where cmd_id in ('#N14', '#N15')");
  await rpc('admin', 'public.liv_gls_regulariser($1)', ['2020-04-01']);
  J = await jourDe('2020-04-01');
  const l14 = ligneDe(J, '#N14'), l15 = ligneDe(J, '#N15');
  test('jour avec un secours ET un coût relu : secours → « valeurs de régularisation » seule, coût relu → « coût relu » seul, compteurs 1 et 1, jour PARTIEL',
    J.benefice_partiel === true && J.gls_valeurs_regularisation === 1 && J.gls_couts_relus === 1
    && l14.valeurs_regularisation === true && l14.cout_relu !== true && l15.cout_relu === true && l15.valeurs_regularisation !== true,
    { p: J.benefice_partiel, n: J.gls_valeurs_regularisation, r: J.gls_couts_relus, l14, l15 });
  // jour ORDINAIRE (aucun secours, aucun coût relu) : ni l'une ni l'autre mention, compteur à 0
  test('jour ordinaire : gls_couts_relus = 0, aucune ligne « coût relu »', (await jour()).gls_couts_relus !== undefined && ((await jourDe('2005-01-01')).gls || []).every((x) => x.cout_relu !== true));
  test('coût figé CONNU (#N10) ou coût connu sans figé (#P13) : jamais marqués « relu »', (await relu('#N10')) === 0 && (await relu('#P13')) === 0);
  // 3. (avis Codex sur 82ea965, 2) commande « #TEST… » marquée : comptée ET dite sur SA ligne (hors bilan : montant non compté)
  await cmd('#TEST-T30', [{ produitId: 'pa', qte: 1 }], 120);
  await contexte(P); await db.exec(srcIns.replace(/\nbegin\r?\n/, '\nbegin\n  if p_cmd = \'#TEST-T30\' then perform interne.test_casse(); end if;\n')); await db.exec('reset role');
  await livreGls('#TEST-T30');
  await contexte(P); await db.exec(srcIns); await db.exec('reset role');
  await voir('#TEST-T30');
  await q(P, "update public.gls_benefice_evenements set jour = '2020-03-01' where cmd_id = '#TEST-T30'");
  await rpc('admin', 'public.liv_gls_regulariser($1)', ['2020-03-01']);
  J = await jourDe('2020-03-01');
  const lT = ligneDe(J, '#TEST-T30');
  test('secours régularisé d\'une commande « #TEST… » : compté ET mention sur SA ligne (valeurs de régularisation, cycle incertain), montant hors bilan',
    J.benefice_partiel === true && J.gls_valeurs_regularisation === 1 && J.gls_cycles_incertains === 1 && lT.valeurs_regularisation === true && lT.cycle_incertain === true
    && lT.benefice == null && Number(J.benefice) === 0 && J.commandes_comptees === 0,
    { p: J.benefice_partiel, n: J.gls_valeurs_regularisation, lT, b: J.benefice });
  B = await jourDe('2005-01-01');
  test('« #TEST… » du jour déjà marqué (#TEST-T7) : sa ligne porte la mention', ligneDe(B, '#TEST-T7').valeurs_regularisation === true, ligneDe(B, '#TEST-T7'));

  console.log('\nC. RETOUR ARRIÈRE : fichier supabase/retours/046_gls_court_retour.sql exécuté TEL QUEL, puis réapplication');
  const lf = (t) => t.split('\r').join('');
  const m45 = lf(lireMigration('045_encaissements_gls.sql'));
  const retour = lf(fs.readFileSync(path.join(racine, 'supabase', 'retours', '046_gls_court_retour.sql'), 'utf8'));
  const blocs = retour.split(/\n(?=create or replace function )/).slice(1).map((t) => t.split('\ncommit;')[0].trim());
  test('retour arrière : ses 4 fonctions sont la copie exacte de la 045', blocs.length === 4 && blocs.every((t) => m45.includes(t)), blocs.length);
  // (avis Codex sur eeb4e92) livraison de SECOURS créée sous la 046, AVANT le retour arrière
  const secoursDe = async (id) => { await contexte(P); await db.exec(srcIns.replace(/\nbegin\r?\n/, '\nbegin\n  if p_cmd = \'' + id + '\' then perform interne.test_casse(); end if;\n')); await db.exec('reset role');
    await livreGls(id); await contexte(P); await db.exec(srcIns); await db.exec('reset role'); };
  await cmd('#T22', [{ produitId: 'pa', qte: 1 }], 120); await secoursDe('#T22');
  err = null; await contexte(P); try { await db.exec(retour); } catch (e) { err = e.message; } finally { await db.exec('reset role'); }
  B = await jour();
  rp = await rpc('admin', 'public.liv_gls_reprendre($1)', ['#P4']);
  test('retour arrière joué : bénéfice, reprise et suivi GLS de la 045 rétablis', err === null && B.ok && B.gls_alertes_ouvertes === undefined && rp.deja === true
    && (await nb("pg_proc where proname = 'l045_gls_suivi' and position('046' in prosrc) > 0")) === 0, { err, rp });
  // livraison de secours écrite par la 045 (avant la 046) : marquée « secours » à l'application
  await cmd('#T6', [{ produitId: 'pa', qte: 1 }], 120);
  await contexte(P); await db.exec(srcIns.replace(/\nbegin\r?\n/, '\nbegin\n  if p_cmd = \'#T6\' then perform interne.test_casse(); end if;\n')); await db.exec('reset role');
  await livreGls('#T6');
  await contexte(P); await db.exec(srcIns); await db.exec('reset role');
  // (avis Codex sur eeb4e92) sous la 045 : secours #T23 créé ; #T22 et #T23 RÉGULARISÉS (valeurs actuelles) avant la réapplication ;
  // le journal de la régularisation de #T23 est introuvable (ligne écartée à l'écriture : simulation)
  await cmd('#T23', [{ produitId: 'pa', qte: 1 }], 120); await secoursDe('#T23');
  await contexte(P); await db.exec(`create function public.test_journal_perdu() returns trigger language plpgsql as $$ begin
    if new.cmd_id = '#T23' and new.action = 'gls_benefice_complete' then return null; end if; return new; end $$;
    create trigger test_journal_perdu before insert on public.drop_journal for each row execute function public.test_journal_perdu();`); await db.exec('reset role');
  await q(P, "update public.gls_benefice_evenements set jour = '2012-01-01' where cmd_id = '#T22'");
  await q(P, "update public.gls_benefice_evenements set jour = '2012-01-02' where cmd_id = '#T23'");
  await rpc('admin', 'public.liv_gls_regulariser($1)', ['2012-01-01']); await rpc('admin', 'public.liv_gls_regulariser($1)', ['2012-01-02']);
  await contexte(P); await db.exec('drop trigger test_journal_perdu on public.drop_journal'); await db.exec('reset role');
  const reg2223 = (await ev('#T22'))[0].benefice !== null && (await ev('#T23'))[0].benefice !== null
    && (await nb("public.drop_journal where cmd_id = '#T23' and action = 'gls_benefice_complete'")) === 0;
  err = null; await contexte(P); try { await db.exec(lireMigration('046_gls_court.sql')); } catch (e) { err = e.message; } finally { await db.exec('reset role'); }
  test('046 réappliquée après le retour arrière', err === null && (await jour()).gls_alertes_ouvertes !== undefined, err);
  test('livraison de secours écrite AVANT la 046 : marquée « secours » à l\'application', (await nb("public.gls_benefice_evenements where secours and cmd_id = '#T6'").catch((e) => e.message)) === 1);
  for (const [id, d] of [['#T22', '2012-01-01'], ['#T23', '2012-01-02']]) {
    for (const id2 of ['#T22', '#T23', '#T6']) await voir(id2);
    const Bx = await rpc('admin', 'public.liv_benefice_jour($1)', [d]);
    const lx = (Bx.gls || []).find((x) => x.cmd_id === id) || {};
    test('secours ' + (id === '#T22' ? 'créé sous la 046' : 'créé sous la 045, journal de régularisation introuvable') + ', retour à la 045, régularisé sous la 045, 046 réappliquée : toujours « secours », jour PARTIEL, jamais complet',
      reg2223 && (await nb("public.gls_benefice_evenements where secours and cmd_id = $1", [id])) === 1 && Bx.benefice_partiel === true && lx.valeurs_regularisation === true,
      { reg2223, p: Bx.benefice_partiel, lx });
  }

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ÉCHEC DU BANC 046 :', e && e.stack || e); process.exit(1); });
