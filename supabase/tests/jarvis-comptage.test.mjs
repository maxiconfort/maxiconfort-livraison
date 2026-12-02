// Tests de compter_commandes v2.24 et de la marque de liste (audit JARVIS, lots R1 partie liste et R2, 02/12/2026).
// Jeu de données ENTIÈREMENT FABRIQUÉ (aucune base, aucun réseau) : une commande de chaque statut réel, plus les cas limites.
// Lancer : node --test supabase/tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { comptageCommandes, controlerDemande, triListe, marqueListe, STATUTS_COMPTES, STATUTS_COMPTES_OUVERTS, SANS_STATUT, ECART_LECTURE } from '../functions/_shared/jarvis-action-logique.ts';

const T = Date.parse('2026-12-02T16:21:00Z');
const c = (id, statut, prix, plus = {}) => ({ id, statut, prix, origine: 'LeBonCoin', stpaie: 'Non payé', produit: 'Matelas 140x190', ...plus });
// Une commande de chaque statut réel + sans statut (null et vide) + statut inconnu + SAV + #TEST (exclu de tout)
const JEU = [
  c('#3001', 'en-attente', 300), c('#3002', 'en-route', 450.5), c('#3003', 'arrivé', 200), c('#3004', 'absent', 150),
  c('#3005', 'reporté', 99.9), c('#3006', 'en-cours', 120), c('#3007', 'livré', 500, { stpaie: 'Payé' }), c('#3008', 'annulé', 800),
  c('#3009', null, 40), c('#3010', '', null, { produit: 'Sommier 140x190' }), c('#3011', 'litige-transport', 60, { stpaie: 'Partiel' }),
  c('#SAV0001', 'en-attente', 0, { origine: 'SAV - Échange', stpaie: 'Payé' }), c('#TEST01', 'en-attente', 9999),
];

/** Faux lecteur : applique les mêmes règles que les requêtes de index.ts, sur un tableau en mémoire. */
function lecteur(lignes, { refuser = null, pagesMax = Infinity, pageCoupee = false } = {}) {
  const reelles = lignes.filter((r) => !String(r.id).startsWith('#TEST'));
  const triees = [...reelles].sort((a, b) => (a.id < b.id ? -1 : 1));
  let pages = 0; const appels = { compter: 0, horsListe: 0, page: 0 };
  return { appels, l: {
    compter: async (f) => { appels.compter++; if (refuser === 'compter') return null;
      if (f.test) return lignes.filter((r) => String(r.id).startsWith('#TEST')).length;
      return reelles.filter((r) => (f.statut ? r.statut === f.statut : true) && (f.sansStatut ? (r.statut === null || r.statut === '') : true)).length; },
    statutsHorsListe: async (liste) => { appels.horsListe++; if (refuser === 'horsListe') return null;
      return reelles.filter((r) => r.statut !== null && r.statut !== '' && !liste.includes(r.statut)).map((r) => r.statut); },
    page: async (de, a) => { appels.page++; if (refuser === 'page') return null; if (++pages > pagesMax) return null;
      const p = triees.slice(de, a + 1); return pageCoupee && p.length > 1 ? p.slice(0, p.length - 1) : p; },
  } };
}

test('v2.24 : chaque statut RÉEL compté sous son nom, plus de case « statut vide ou ancien » (A-04)', async () => {
  const { l } = lecteur(JEU);
  const r = await comptageCommandes(l, { pageTaille: 4 });
  assert.equal(r.total, 12, '#TEST exclu');
  for (const st of ['en-attente', 'en-route', 'arrivé', 'absent', 'reporté', 'en-cours', 'livré', 'annulé']) assert.ok(st in r.par_statut, st);
  assert.equal(r.par_statut['en-attente'], 2, 'SAV compté dans le nombre'); assert.equal(r.par_statut.absent, 1); assert.equal(r.par_statut['en-route'], 1);
  assert.equal(r.par_statut[SANS_STATUT], 2, 'null et vide : leur propre case');
  assert.equal(r.par_statut['litige-transport'], 1, 'statut inconnu : compté sous SON nom');
  assert.ok(!Object.keys(r.par_statut).some((k) => /vide ou ancien/.test(k)));
  assert.equal(Object.values(r.par_statut).reduce((a, b) => a + b, 0), r.total, 'la somme des cases = total');
  assert.equal(r.ouvertes, 10, 'ouvertes = total − livré − annulé (12 − 1 − 1)');
  assert.equal(r.commandes_test_exclues, 1);
  assert.equal(r.ecart_lecture, undefined);
});

test('v2.24 : montant par statut, ouvertes, paiement, produit ; SAV exclus des sommes, prix absent signalé (A-10)', async () => {
  const { l, appels } = lecteur(JEU);
  const r = await comptageCommandes(l, { pageTaille: 4 });
  assert.equal(r.montants_complets, false, '#3010 n’a pas de prix : aucun regroupement qui la contient n’est un total');
  assert.deepEqual(r.montant_par_statut['en-attente'], { montant_eur: 300, commandes_dans_la_somme: 1, sans_prix: 0, sav_exclus: 1 });
  assert.equal(r.montant_par_statut['en-route'].montant_eur, 450.5);
  assert.deepEqual(r.montant_par_statut[SANS_STATUT], { incomplet: true, montant_partiel_eur_pas_un_total: 40, commandes_dans_la_somme: 1, sans_prix: 1, sav_exclus: 0 });
  assert.equal(r.montant_par_statut['litige-transport'].montant_eur, 60);
  assert.equal(r.montant_ouvertes_eur, undefined); assert.equal(r.montant_ouvertes_incomplet, true); assert.equal(r.montant_ouvertes_partiel_eur_pas_un_total, 300 + 450.5 + 200 + 150 + 99.9 + 120 + 40 + 60); assert.equal(r.montant_ouvertes_sans_prix, 1);
  assert.equal(r.montant_hors_annulees, 300 + 450.5 + 200 + 150 + 99.9 + 120 + 500 + 40 + 60 + 0); assert.equal(r.montant_partiel, true, 'un prix manque : montant hors annulées partiel');
  assert.deepEqual({ ...r.par_paiement }, { 'Non payé': { nombre: 8, incomplet: true, montant_partiel_eur_pas_un_total: 1360.4, sans_prix: 1 }, 'Payé': { nombre: 1, montant_eur: 500 }, 'Partiel': { nombre: 1, montant_eur: 60 } });
  assert.deepEqual(r.par_produit, [{ produit: 'Matelas 140x190', nombre: 9, montant_eur: 1920.4 }, { produit: 'Sommier 140x190', nombre: 1, incomplet: true, montant_partiel_eur_pas_un_total: 0, sans_prix: 1 }]);
  assert.match(r.limite_instantane, /sans instantané commun/);
  assert.equal(r.produits_non_affiches, 0);
  // charge : 11 nombres en parallèle + 1 relecture des statuts inconnus + 4 pages (12 lignes / 4, la dernière vide) — jamais une requête par commande
  assert.equal(appels.compter, STATUTS_COMPTES.length + 3); assert.equal(appels.horsListe, 1); assert.equal(appels.page, 4);
});

test('v2.24 : chiffres du 02/12 17h21 rejoués (154 ouvertes, pas 121 ; aucun « statut vide »)', async () => {
  const lignes = []; let n = 1000;
  for (const [st, k] of Object.entries({ 'en-attente': 110, 'en-route': 27, 'reporté': 10, 'absent': 5, 'arrivé': 1, 'en-cours': 1, 'livré': 1022, 'annulé': 143 }))
    for (let i = 0; i < k; i++) lignes.push(c('#' + (n++), st, 100));
  const { l, appels } = lecteur(lignes);
  const r = await comptageCommandes(l);
  assert.equal(r.total, 1319); assert.equal(r.ouvertes, 154); assert.equal(r.par_statut.absent, 5);
  assert.equal(SANS_STATUT in r.par_statut, false); assert.equal(appels.horsListe, 0, 'aucun statut inconnu : pas de relecture');
  assert.equal(r.montant_par_statut['en-attente'].montant_eur, 11000); assert.equal(r.montant_ouvertes_eur, 15400);
  assert.equal(appels.page, 2, '1 319 lignes = 2 pages de 1 000');
});

test('v2.24 : lecture coupée, page refusée ou écart de nombre = jamais un total', async () => {
  const coupee = await comptageCommandes(lecteur(JEU, { pagesMax: 1 }).l, { pageTaille: 4 });
  assert.equal(coupee.montants_complets, false); assert.equal(coupee.montant_partiel, true); assert.equal(coupee.par_paiement, undefined); assert.equal(coupee.par_produit, undefined);
  assert.equal(coupee.montant_ouvertes_eur, undefined); assert.equal(coupee.montant_ouvertes_incomplet, true);
  for (const g of Object.values(coupee.montant_par_statut)) { assert.equal(g.montant_eur, undefined); assert.equal(g.incomplet, true); }
  assert.equal(coupee.total, 12, 'les NOMBRES restent exacts');
  const limite = await comptageCommandes(lecteur(JEU).l, { pageTaille: 4, lignesMax: 8 });
  assert.equal(limite.montants_complets, false, 'plafond atteint sans fin vue');
  // service qui rend moins de lignes que demandé : le contrôle « lignes lues = nombre compté » l'attrape
  const courte = await comptageCommandes(lecteur(JEU, { pageCoupee: true }).l, { pageTaille: 4 });
  assert.equal(courte.montants_complets, false);
  const refus = await comptageCommandes(lecteur(JEU, { refuser: 'page' }).l);
  assert.equal(refus.montants_complets, false); assert.equal(refus.total, 12);
  assert.deepEqual(await comptageCommandes(lecteur(JEU, { refuser: 'compter' }).l), { erreur: 'comptage refusé par la base' });
  // statut inconnu non relu : écart nommé et signalé, jamais un « statut vide »
  const ecart = await comptageCommandes(lecteur(JEU, { refuser: 'horsListe' }).l, { pageTaille: 4 });
  assert.equal(ecart.par_statut[ECART_LECTURE], 1); assert.equal(ecart.ecart_lecture, true); assert.equal(ecart.montants_complets, false);
});

test('v2.24 : réponse sans donnée client (ni nom, téléphone, e-mail, adresse)', async () => {
  const r = await comptageCommandes(lecteur(JEU.map((x) => ({ ...x, client: 'Client Fictif', tel: '0600000000', email: 'f@exemple.test', adresse: '1 rue Fictive 75001 Paris' }))).l);
  const t = JSON.stringify(r); for (const x of ['Client Fictif', '0600000000', 'f@exemple.test', 'rue Fictive']) assert.ok(!t.includes(x), x);
  const src = fs.readFileSync(new URL('../functions/jarvis-action/index.ts', import.meta.url), 'utf8');
  const bloc = src.slice(src.indexOf("d.action === 'compter_commandes'"), src.indexOf("d.action === 'lire_stock'"));
  assert.match(bloc, /select\('id', \{ count: 'exact', head: true \}\)/, 'nombres : requêtes head');
  assert.match(bloc, /select\('statut'\)\.not\('id', 'like', '#TEST%'\)\.not\('statut', 'in'/, 'statuts inconnus : colonne statut seule');
  assert.match(bloc, /select\('id, statut, prix, origine, stpaie, produit'\)\.not\('id', 'like', '#TEST%'\)\)\.order\('id', \{ ascending: true \}\)\.range\(de, a\)/);
  assert.match(bloc, /f\.sansStatut\) q = q\.or\('statut\.is\.null,statut\.eq\.'\)/);
  assert.doesNotMatch(bloc.replace(/\/\/.*/g, ''), /'(client|tel|email|adresse)'|select\('\*'/);
});

test('v2.24 : absent fait partie des statuts comptés ouverts ; liste filtrable sur absent', () => {
  assert.ok(STATUTS_COMPTES_OUVERTS.includes('absent'));
  assert.equal(controlerDemande({ action: 'lister_commandes', statut: 'absent' }, T), null);
  assert.match(controlerDemande({ action: 'changer_statut', cmdId: '#1588', statut: 'absent' }, T), /statut autorisé/, 'changer_statut inchangé');
});

test('v2.24 lister_commandes : date de prise, tri « recentes », marque de liste coupée (A-02, A-03)', () => {
  assert.equal(controlerDemande({ action: 'lister_commandes', cree_debut: '2026-12-02', cree_fin: '2026-12-02' }, T), null);
  assert.equal(controlerDemande({ action: 'lister_commandes', tri: 'recentes', limite: 10 }, T), null);
  assert.match(controlerDemande({ action: 'lister_commandes', cree_debut: '02/12' }, T), /cree_debut invalide/);
  assert.match(controlerDemande({ action: 'lister_commandes', cree_debut: '2026-12-03', cree_fin: '2026-12-01' }, T), /inversée/);
  assert.match(controlerDemande({ action: 'lister_commandes', tri: 'numero' }, T), /tri : recentes ou livraison/);
  assert.equal(triListe({}), 'livraison', 'sans rien : comportement d’avant');
  assert.equal(triListe({ cree_debut: '2026-12-02' }), 'recentes');
  assert.equal(triListe({ tri: 'livraison', cree_debut: '2026-12-02' }), 'livraison', 'choix explicite respecté');
  assert.deepEqual(marqueListe(5, 5, 'livraison'), { tri: 'livraison', liste_coupee: false });
  const m = marqueListe(150, 30, 'livraison'); assert.equal(m.liste_coupee, true); assert.match(m.avertissement, /ne dit RIEN des commandes les plus récentes/);
  assert.match(marqueListe(40, 30, 'recentes').avertissement, /les plus récentes .* d'abord ; les 10 autres/);
  const src = fs.readFileSync(new URL('../functions/jarvis-action/index.ts', import.meta.url), 'utf8');
  const bloc = src.slice(src.indexOf("d.action === 'lister_commandes'"), src.indexOf("d.action === 'compter_commandes'"));
  assert.match(bloc, /gte\('date_commande', ddebut\)/); assert.match(bloc, /lte\('date_commande', dfin\)/);
  assert.match(bloc, /if \(prise\) q = q\.or\('origine\.is\.null,origine\.not\.ilike\.SAV%'\)/, 'mêmes SAV exclus que le comptage, origine vide gardée');
  assert.match(bloc, /!d\.date && !crit && !prise\) q = q\.not\('statut', 'in'/, 'avec une date de prise : toutes les commandes du jour, livrées et annulées comprises');
  assert.match(bloc, /tri === 'recentes' \? q\.order\('date_commande', \{ ascending: false, nullsFirst: false \}\)\.order\('created_at', \{ ascending: false \}\)/);
  assert.match(bloc, /\.\.\.marqueListe\(totalExact, n, tri\)/, 'revue #32 : la marque annonce le tri réellement appliqué');
});

test('v2.24 (revue #32, points 2 et 4) : tous les prix présents → totaux ; la limite d’instantané est toujours écrite', async () => {
  const r = await comptageCommandes(lecteur(JEU.map((x) => (x.prix === null ? { ...x, prix: 25 } : x))).l, { pageTaille: 4 });
  assert.equal(r.montants_complets, true); assert.equal(r.montant_ouvertes_eur, 300 + 450.5 + 200 + 150 + 99.9 + 120 + 40 + 25 + 60); assert.equal(r.montant_partiel, false);
  assert.deepEqual(r.par_paiement['Non payé'], { nombre: 8, montant_eur: 1385.4 });
  assert.match(r.limite_instantane, /plusieurs requêtes/);
});
test('revue #32, point 1 : origine vide gardée avec une date de prise (liste et comptage), SAV seuls exclus', () => {
  const src = fs.readFileSync(new URL('../functions/jarvis-action/index.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /not\('origine', 'ilike', 'SAV%'\)/, 'NOT (NULL ILIKE …) écarte aussi les origines vides');
  assert.equal(src.split(".or('origine.is.null,origine.not.ilike.SAV%')").length - 1, 3, 'liste, recherche approchée et comptage');
});

test('revue #572 (e7a680b, point 1, aligné) : lecture des montants coupée = jamais un total des ouvertes, même quand la base n’en compte aucune', async () => {
  const seulementTerminees = [c('#5001', 'livré', 10), c('#5002', 'annulé', 20)];
  const r = await comptageCommandes(lecteur(seulementTerminees, { refuser: 'page' }).l);
  assert.equal(r.ouvertes, 0); assert.equal(r.montant_ouvertes_eur, undefined); assert.equal(r.montant_ouvertes_incomplet, true);
  const ok = await comptageCommandes(lecteur(seulementTerminees).l);
  assert.equal(ok.montant_ouvertes_eur, 0, 'lecture complète : 0 € est un vrai total');
});

test('revue #32 (42274989, point 1) : statut fait d’espaces = sans statut ; statut connu entouré d’espaces = compté sous sa forme réelle, jamais un écart', async () => {
  const jeu = [c('#6001', '   ', 10), c('#6002', ' en-attente', 20), c('#6003', 'en-attente', 30), c('#6004', null, 40)];
  const r = await comptageCommandes(lecteur(jeu).l);
  assert.equal(r.ecart_lecture, undefined); assert.equal(ECART_LECTURE in r.par_statut, false);
  assert.equal(r.par_statut[SANS_STATUT], 2, 'null et espaces'); assert.equal(r.par_statut[' en-attente'], 1); assert.equal(r.par_statut['en-attente'], 1);
  assert.equal(Object.values(r.par_statut).reduce((a, b) => a + b, 0), r.total);
  assert.equal(r.montant_par_statut[SANS_STATUT].montant_eur, 50); assert.equal(r.montant_par_statut[' en-attente'].montant_eur, 20); assert.equal(r.montant_par_statut['en-attente'].montant_eur, 30);
  assert.equal(r.montants_complets, true);
});
test('revue #32 (42274989, point 2) : écart de lecture ailleurs = aucun montant présenté comme total, même pour un statut dont le nombre coïncide', async () => {
  const l = lecteur(JEU.map((x) => (x.prix === null ? { ...x, prix: 25 } : x)), { refuser: 'horsListe' }).l;
  const r = await comptageCommandes(l, { pageTaille: 4 });
  assert.equal(r.ecart_lecture, true);
  for (const [st, g] of Object.entries(r.montant_par_statut)) assert.equal(g.montant_eur, undefined, st);
  assert.equal(r.montant_par_statut['livré'].incomplet, true);
  assert.equal(r.montant_ouvertes_eur, undefined); assert.equal(r.montants_complets, false); assert.equal(r.montant_partiel, true);
});
test('revue #32 (42274989, point 3) : SAV reconnu par l’origine OU le numéro, la même règle dans les sommes et dans les filtres de la base', async () => {
  const jeu = [c('#SAV0000009', 'en-attente', 50, { origine: 'LeBonCoin' }), c('#sav0000010', 'en-attente', 60, { origine: null }), c('#6010', 'en-attente', 70, { origine: 'sav - reprise' })];
  const r = await comptageCommandes(lecteur(jeu).l);
  assert.equal(r.montant_par_statut['en-attente'].sav_exclus, 3); assert.equal(r.montant_par_statut['en-attente'].montant_eur, 0);
  const src = fs.readFileSync(new URL('../functions/jarvis-action/index.ts', import.meta.url), 'utf8');
  assert.equal(src.split(".not('id', 'ilike', '#SAV%')").length - 1, 3, 'liste, recherche approchée et comptage par date de prise : numéro #SAV exclu aussi');
});

test('revue #32 (136ba303, point 1) : 0 ouverte comptée mais une ligne ouverte apparaît à la lecture → jamais 0 € présenté comme total', async () => {
  const jeu = [c('#7001', 'livré', 10)]; const base = lecteur(jeu).l;
  const l = { ...base, page: async (de, a) => { const p = await base.page(de, a); return de === 0 ? [...p, c('#7002', 'en-attente', 99)] : p; } };
  const r = await comptageCommandes(l);
  assert.equal(r.ouvertes, 0); assert.equal(r.montant_ouvertes_eur, undefined); assert.equal(r.montant_ouvertes_incomplet, true);
  assert.equal(r.montants_complets, false); assert.equal(r.montant_partiel, true); assert.equal(r.montant_par_statut['livré'].montant_eur, undefined);
});
test('revue #32 (136ba303, point 2) : statuts gardés entiers (aucune coupe, aucun caractère remplacé), « __proto__ » compté comme les autres', async () => {
  const long1 = 'x'.repeat(40) + '-un', long2 = 'x'.repeat(40) + '-deux';
  const jeu = [c('#7101', long1, 1), c('#7102', long2, 2), c('#7103', 'a\nb', 3), c('#7104', 'a b', 4), c('#7105', '__proto__', 5), c('#7106', 'constructor', 6)];
  const r = await comptageCommandes(lecteur(jeu).l);
  assert.equal(r.ecart_lecture, undefined);
  for (const [k, v] of [[long1, 1], [long2, 1], ['a\nb', 1], ['a b', 1], ['__proto__', 1], ['constructor', 1]]) {
    assert.ok(Object.prototype.hasOwnProperty.call(r.par_statut, k), JSON.stringify(k)); assert.equal(r.par_statut[k], v, JSON.stringify(k));
    assert.ok(Object.prototype.hasOwnProperty.call(r.montant_par_statut, k), 'montant ' + JSON.stringify(k));
  }
  assert.equal(r.montant_par_statut['__proto__'].montant_eur, 5); assert.equal(r.montants_complets, true);
  assert.equal(JSON.parse(JSON.stringify(r)).par_statut['__proto__'], 1, 'sérialisé comme une clé ordinaire');
  // cas voisins : produit et statut de paiement « __proto__ » ou longs, gardés entiers
  const p = await comptageCommandes(lecteur([c('#7201', 'en-attente', 7, { produit: '__proto__', stpaie: '__proto__' }), c('#7202', 'en-attente', 8, { produit: 'P'.repeat(90) + '1' }), c('#7203', 'en-attente', 9, { produit: 'P'.repeat(90) + '2' })]).l);
  assert.equal(p.par_paiement['__proto__'].montant_eur, 7); assert.equal(p.par_produit.length, 3);
});
test('revue #32 (136ba303, point 4) : montant hors annulées sans SAV, même avec une origine seule', async () => {
  const r = await comptageCommandes(lecteur([c('#7301', 'en-attente', 100), c('#SAV7302', 'livré', 50), c('#7303', 'en-attente', 30, { origine: 'SAV - Reprise' }), c('#7304', 'en-attente', null, { origine: 'SAV - Échange' })]).l);
  assert.equal(r.montant_hors_annulees, 100); assert.equal(r.montant_partiel, false, 'le SAV sans prix ne rend pas le montant partiel');
});
