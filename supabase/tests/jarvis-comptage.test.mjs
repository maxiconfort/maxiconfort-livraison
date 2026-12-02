// Tests de compter_commandes v2.24 et de la marque de liste (audit JARVIS, lots R1 partie liste et R2, 02/12/2026).
// Jeu de données ENTIÈREMENT FABRIQUÉ (aucune base, aucun réseau) : une commande de chaque statut réel, plus les cas limites.
// Montants (revues #32 sur c156db24 et #572 sur 82f44ab2) : jamais un total exact — { montant_lu_eur, etat: indicatif | incomplet }.
// Lancer : node --test supabase/tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { comptageCommandes, controlerDemande, triListe, marqueListe, STATUTS_COMPTES, STATUTS_COMPTES_OUVERTS } from '../functions/_shared/jarvis-action-logique.ts';

const T = Date.parse('2026-12-02T16:21:00Z');
const c = (id, statut, prix, plus = {}) => ({ id, statut, prix, origine: 'LeBonCoin', stpaie: 'Non payé', produit: 'Matelas 140x190', ...plus });
// Une commande de chaque statut réel + sans statut (null et vide) + statut inconnu + SAV + #TEST (exclu de tout)
const JEU = [
  c('#3001', 'en-attente', 300), c('#3002', 'en-route', 450.5), c('#3003', 'arrivé', 200), c('#3004', 'absent', 150),
  c('#3005', 'reporté', 99.9), c('#3006', 'en-cours', 120), c('#3007', 'livré', 500, { stpaie: 'Payé' }), c('#3008', 'annulé', 800),
  c('#3009', null, 40), c('#3010', '', null, { produit: 'Sommier 140x190' }), c('#3011', 'litige-transport', 60, { stpaie: 'Partiel' }),
  c('#SAV0001', 'en-attente', 0, { origine: 'SAV - Échange', stpaie: 'Payé' }), c('#TEST01', 'en-attente', 9999),
];
const PRIX_COMPLETS = JEU.map((x) => (x.prix === null ? { ...x, prix: 25 } : x));
const plat = (o) => JSON.parse(JSON.stringify(o));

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
/** Aucun champ ne prétend à un total exact. */
const jamaisExact = (r) => { const t = JSON.stringify(r); assert.doesNotMatch(t, /"montant_eur"|montant_ouvertes_eur|montants_complets/); };

test('v2.24 : chaque statut RÉEL compté sous son nom ; statut vide compté à part (A-04)', async () => {
  const { l } = lecteur(JEU);
  const r = await comptageCommandes(l, { pageTaille: 4 });
  assert.equal(r.total, 12, '#TEST exclu');
  for (const st of ['en-attente', 'en-route', 'arrivé', 'absent', 'reporté', 'en-cours', 'livré', 'annulé']) assert.ok(st in r.par_statut, st);
  assert.equal(r.par_statut['en-attente'], 2, 'SAV compté dans le nombre'); assert.equal(r.par_statut.absent, 1); assert.equal(r.par_statut['en-route'], 1);
  assert.equal(r.sans_statut, 2, 'null et vide : à part, jamais sous un nom');
  assert.equal(r.par_statut['litige-transport'], 1, 'statut inconnu : compté sous SON nom');
  assert.ok(!Object.keys(r.par_statut).some((k) => /vide ou ancien|sans statut/.test(k)));
  assert.equal(Object.values(r.par_statut).reduce((a, b) => a + b, 0) + r.sans_statut, r.total, 'statuts nommés + sans statut = total');
  assert.equal(r.ouvertes, 10, 'ouvertes = total − livré − annulé (12 − 1 − 1)');
  assert.equal(r.commandes_test_exclues, 1); assert.equal(r.ecart_lecture, undefined);
});

test('v2.24 : montants LUS, indicatifs (jamais exacts) ; prix absent = incomplet ; SAV exclus des sommes (A-10)', async () => {
  const { l, appels } = lecteur(JEU);
  const r = await comptageCommandes(l, { pageTaille: 4 });
  jamaisExact(r);
  assert.equal(r.montants_etat, 'incomplet', '#3010 n’a pas de prix');
  assert.deepEqual(r.montant_par_statut['en-attente'], { montant_lu_eur: 300, etat: 'indicatif', commandes_dans_la_somme: 1, sans_prix: 0, sav_exclus: 1 });
  assert.equal(r.montant_par_statut['en-route'].montant_lu_eur, 450.5);
  assert.deepEqual(r.montant_sans_statut, { montant_lu_eur: 40, etat: 'incomplet', commandes_dans_la_somme: 1, sans_prix: 1, sav_exclus: 0 });
  assert.equal(r.montant_par_statut['litige-transport'].etat, 'indicatif');
  assert.deepEqual(r.montant_ouvertes, { montant_lu_eur: 300 + 450.5 + 200 + 150 + 99.9 + 120 + 40 + 60, etat: 'incomplet', sans_prix: 1 });
  assert.equal(r.montant_hors_annulees, 300 + 450.5 + 200 + 150 + 99.9 + 120 + 500 + 40 + 60); assert.equal(r.montant_partiel, true); assert.equal(r.montant_hors_annulees_etat, 'incomplet');
  assert.deepEqual(plat(r.par_paiement), { 'Non payé': { nombre: 8, montant_lu_eur: 1360.4, etat: 'incomplet', sans_prix: 1 }, 'Payé': { nombre: 1, montant_lu_eur: 500, etat: 'indicatif' }, 'Partiel': { nombre: 1, montant_lu_eur: 60, etat: 'indicatif' } });
  assert.deepEqual(r.par_produit, [{ produit: 'Matelas 140x190', nombre: 9, montant_lu_eur: 1920.4, etat: 'indicatif' }, { produit: 'Sommier 140x190', nombre: 1, montant_lu_eur: 0, etat: 'incomplet', sans_prix: 1 }]);
  assert.match(r.limite_instantane, /INDICATIFS, jamais un total exact/); assert.equal(r.produits_non_affiches, undefined);
  // charge : 11 nombres en parallèle + 1 relecture des statuts inconnus + 4 pages — jamais une requête par commande
  assert.equal(appels.compter, STATUTS_COMPTES.length + 3); assert.equal(appels.horsListe, 1); assert.equal(appels.page, 4);
});

test('v2.24 : tous les prix présents et lecture cohérente → tout est « indicatif » (jamais « exact »)', async () => {
  const r = await comptageCommandes(lecteur(PRIX_COMPLETS).l, { pageTaille: 4 });
  jamaisExact(r); assert.equal(r.montants_etat, 'indicatif'); assert.equal(r.montant_partiel, false);
  assert.deepEqual(r.montant_ouvertes, { montant_lu_eur: 300 + 450.5 + 200 + 150 + 99.9 + 120 + 40 + 25 + 60, etat: 'indicatif' });
  assert.deepEqual(r.par_paiement['Non payé'], { nombre: 8, montant_lu_eur: 1385.4, etat: 'indicatif' });
  for (const g of Object.values(r.montant_par_statut)) assert.equal(g.etat, 'indicatif');
});

test('v2.24 : chiffres du 02/12 17h21 rejoués (154 ouvertes, pas 121)', async () => {
  const lignes = []; let n = 1000;
  for (const [st, k] of Object.entries({ 'en-attente': 110, 'en-route': 27, 'reporté': 10, 'absent': 5, 'arrivé': 1, 'en-cours': 1, 'livré': 1022, 'annulé': 143 }))
    for (let i = 0; i < k; i++) lignes.push(c('#' + (n++), st, 100));
  const { l, appels } = lecteur(lignes);
  const r = await comptageCommandes(l);
  assert.equal(r.total, 1319); assert.equal(r.ouvertes, 154); assert.equal(r.par_statut.absent, 5); assert.equal(r.sans_statut, 0);
  assert.equal(appels.horsListe, 0, 'aucun statut inconnu : pas de relecture');
  assert.equal(r.montant_par_statut['en-attente'].montant_lu_eur, 11000); assert.deepEqual(r.montant_ouvertes, { montant_lu_eur: 15400, etat: 'indicatif' });
  assert.equal(appels.page, 2, '1 319 lignes = 2 pages de 1 000');
});

test('v2.24 : lecture coupée, page refusée ou écart de nombre = « incomplet » partout', async () => {
  const tousIncomplets = (r) => { for (const g of Object.values(r.montant_par_statut)) assert.equal(g.etat, 'incomplet'); assert.equal(r.montant_ouvertes.etat, 'incomplet'); assert.equal(r.montants_etat, 'incomplet'); assert.equal(r.montant_partiel, true); assert.equal(r.par_paiement, undefined); jamaisExact(r); };
  const coupee = await comptageCommandes(lecteur(PRIX_COMPLETS, { pagesMax: 1 }).l, { pageTaille: 4 }); tousIncomplets(coupee); assert.equal(coupee.total, 12, 'les NOMBRES restent exacts');
  tousIncomplets(await comptageCommandes(lecteur(PRIX_COMPLETS).l, { pageTaille: 4, lignesMax: 8 }));
  tousIncomplets(await comptageCommandes(lecteur(PRIX_COMPLETS, { pageCoupee: true }).l, { pageTaille: 4 }));
  const refus = await comptageCommandes(lecteur(PRIX_COMPLETS, { refuser: 'page' }).l); tousIncomplets(refus); assert.equal(refus.total, 12);
  assert.deepEqual(await comptageCommandes(lecteur(JEU, { refuser: 'compter' }).l), { erreur: 'comptage refusé par la base' });
  // statut inconnu non relu : écart chiffré à part, jamais une case « statut vide »
  const ecart = await comptageCommandes(lecteur(PRIX_COMPLETS, { refuser: 'horsListe' }).l, { pageTaille: 4 });
  assert.equal(ecart.statuts_non_relus, 1); assert.equal(ecart.ecart_lecture, true); tousIncomplets(ecart);
});

test('revue native #32 (c156db24) : un statut changé entre comptage et lecture (même total) = incomplet, jamais 0 € « complet »', async () => {
  const base = lecteur([c('#9001', 'livré', 100)]).l;
  const l = { ...base, page: async (de, a) => (de === 0 ? [c('#9001', 'en-attente', 100)] : []) }; // rouverte entre les deux requêtes
  const r = await comptageCommandes(l);
  assert.equal(r.par_statut['livré'], 1); assert.equal(r.ouvertes, 0);
  assert.equal(r.montant_ouvertes.etat, 'incomplet'); assert.equal(r.montants_etat, 'incomplet');
  assert.equal(r.montant_par_statut['en-attente'].etat, 'incomplet'); assert.equal(r.montant_par_statut['livré'].etat, 'incomplet'); jamaisExact(r);
});

test('revue #572 (82f44ab2, point 1) : modification concurrente aux nombres inchangés — indétectable, donc toujours « indicatif » et la limite est dite', async () => {
  const base = lecteur([c('#9101', 'en-attente', 100)]).l;
  const l = { ...base, page: async (de, a) => (de === 0 ? [c('#9101', 'en-attente', 999)] : []) }; // prix changé pendant la lecture
  const r = await comptageCommandes(l);
  assert.equal(r.montant_par_statut['en-attente'].etat, 'indicatif'); assert.match(r.limite_instantane, /LUS À L’INSTANT/); jamaisExact(r);
});

test('revue #572 (82f44ab2, point 2) : statut écrit « sans statut » ≠ statut vide ; statut d’espaces = vide', async () => {
  const jeu = [c('#9201', 'sans statut', 10), c('#9202', null, 20), c('#9203', '   ', 30), c('#9204', ' en-attente', 40), c('#9205', 'en-attente', 50)];
  const r = await comptageCommandes(lecteur(jeu).l);
  assert.equal(r.par_statut['sans statut'], 1, 'statut littéral, compté sous son nom'); assert.equal(r.sans_statut, 2, 'null et espaces');
  assert.equal(r.par_statut[' en-attente'], 1); assert.equal(r.par_statut['en-attente'], 1); assert.equal(r.ecart_lecture, undefined);
  assert.equal(r.montant_par_statut['sans statut'].montant_lu_eur, 10); assert.equal(r.montant_sans_statut.montant_lu_eur, 50);
  assert.equal(r.montants_etat, 'indicatif');
});

test('revue #32 (136ba303, point 2) : statuts gardés entiers, « __proto__ » et « constructor » comptés comme les autres', async () => {
  const long1 = 'x'.repeat(40) + '-un', long2 = 'x'.repeat(40) + '-deux';
  const jeu = [c('#7101', long1, 1), c('#7102', long2, 2), c('#7103', 'a\nb', 3), c('#7104', 'a b', 4), c('#7105', '__proto__', 5), c('#7106', 'constructor', 6)];
  const r = await comptageCommandes(lecteur(jeu).l);
  assert.equal(r.ecart_lecture, undefined);
  for (const k of [long1, long2, 'a\nb', 'a b', '__proto__', 'constructor']) {
    assert.ok(Object.prototype.hasOwnProperty.call(r.par_statut, k), JSON.stringify(k)); assert.equal(r.par_statut[k], 1, JSON.stringify(k));
    assert.ok(Object.prototype.hasOwnProperty.call(r.montant_par_statut, k), 'montant ' + JSON.stringify(k));
  }
  assert.equal(r.montant_par_statut['__proto__'].montant_lu_eur, 5); assert.equal(plat(r).par_statut['__proto__'], 1);
  const p = await comptageCommandes(lecteur([c('#7201', 'en-attente', 7, { produit: '__proto__', stpaie: '__proto__' }), c('#7202', 'en-attente', 8, { produit: 'P'.repeat(90) + '1' }), c('#7203', 'en-attente', 9, { produit: 'P'.repeat(90) + '2' })]).l);
  assert.equal(p.par_paiement['__proto__'].montant_lu_eur, 7); assert.equal(p.par_produit.length, 3);
});

test('SAV : reconnu par l’origine OU le numéro, même règle dans les sommes, le montant hors annulées et les filtres de la base', async () => {
  const r = await comptageCommandes(lecteur([c('#SAV0000009', 'en-attente', 50, { origine: 'LeBonCoin' }), c('#sav0000010', 'en-attente', 60, { origine: null }), c('#6010', 'en-attente', 70, { origine: 'sav - reprise' })]).l);
  assert.equal(r.montant_par_statut['en-attente'].sav_exclus, 3); assert.equal(r.montant_par_statut['en-attente'].montant_lu_eur, 0);
  const h = await comptageCommandes(lecteur([c('#7301', 'en-attente', 100), c('#SAV7302', 'livré', 50), c('#7303', 'en-attente', 30, { origine: 'SAV - Reprise' }), c('#7304', 'en-attente', null, { origine: 'SAV - Échange' })]).l);
  assert.equal(h.montant_hors_annulees, 100); assert.equal(h.montant_partiel, false, 'un SAV sans prix ne rend pas le montant partiel');
  const src = fs.readFileSync(new URL('../functions/jarvis-action/index.ts', import.meta.url), 'utf8');
  assert.equal(src.split(".not('id', 'ilike', '#SAV%')").length - 1, 3, 'liste, recherche approchée et comptage par date de prise');
  assert.doesNotMatch(src, /not\('origine', 'ilike', 'SAV%'\)/, 'NOT (NULL ILIKE …) écarte aussi les origines vides');
  assert.equal(src.split(".or('origine.is.null,origine.not.ilike.SAV%')").length - 1, 3);
});

test('lecture des montants coupée : le montant des ouvertes est « incomplet », même quand la base n’en compte aucune', async () => {
  const seulementTerminees = [c('#5001', 'livré', 10), c('#5002', 'annulé', 20)];
  const r = await comptageCommandes(lecteur(seulementTerminees, { refuser: 'page' }).l);
  assert.equal(r.ouvertes, 0); assert.deepEqual(r.montant_ouvertes, { montant_lu_eur: 0, etat: 'incomplet' });
  assert.deepEqual((await comptageCommandes(lecteur(seulementTerminees).l)).montant_ouvertes, { montant_lu_eur: 0, etat: 'indicatif' });
  const base = lecteur([c('#7001', 'livré', 10)]).l; // une ouverte apparaît à la lecture
  const v = await comptageCommandes({ ...base, page: async (de, a) => { const p = await base.page(de, a); return de === 0 ? [...p, c('#7002', 'en-attente', 99)] : p; } });
  assert.equal(v.montant_ouvertes.etat, 'incomplet'); assert.equal(v.montant_partiel, true);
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
  assert.match(bloc, /\.\.\.marqueListe\(totalExact, n, tri\)/, 'la marque annonce le tri réellement appliqué');
});

test('revue #32 (92f575a9) : paiement ou produit VIDE compté à part, jamais fusionné avec « non renseigné » ou « (sans produit) » enregistrés', async () => {
  const jeu = [c('#7301', 'en-attente', 10, { stpaie: 'non renseigné', produit: '(sans produit)' }), c('#7302', 'en-attente', 20, { stpaie: null, produit: null }),
    c('#7303', 'en-attente', 30, { stpaie: '   ', produit: '' }), c('#7304', 'en-attente', null, { stpaie: '', produit: '  ' })];
  const r = await comptageCommandes(lecteur(jeu).l);
  assert.deepEqual(plat(r.par_paiement), { 'non renseigné': { nombre: 1, montant_lu_eur: 10, etat: 'indicatif' } }, 'seulement les statuts de paiement ENREGISTRÉS');
  assert.deepEqual(plat(r.paiement_vide), { nombre: 3, montant_lu_eur: 50, etat: 'incomplet', sans_prix: 1 });
  assert.deepEqual(r.par_produit, [{ produit: '(sans produit)', nombre: 1, montant_lu_eur: 10, etat: 'indicatif' }]);
  assert.deepEqual(plat(r.produit_vide), { nombre: 3, montant_lu_eur: 50, etat: 'incomplet', sans_prix: 1 });
  const sansVide = await comptageCommandes(lecteur([c('#7401', 'en-attente', 10)]).l);
  assert.equal(sansVide.paiement_vide, undefined); assert.equal(sansVide.produit_vide, undefined);
});

test('revue #32 (0ea2eb56) : plus de 15 produits — TOUS rendus avec leur montant, aucun produit caché', async () => {
  const jeu = Array.from({ length: 20 }, (_, i) => c('#75' + String(i).padStart(2, '0'), 'en-attente', 10 + i, { produit: 'Produit ' + String(i).padStart(2, '0') }));
  const r = await comptageCommandes(lecteur(jeu).l);
  assert.equal(r.par_produit.length, 20); assert.equal(r.produits_non_affiches, undefined, 'plus de produits « non affichés »');
  assert.equal(r.par_produit.reduce((a, p) => a + p.nombre, 0), 20);
  assert.deepEqual(r.par_produit.find((p) => p.produit === 'Produit 19'), { produit: 'Produit 19', nombre: 1, montant_lu_eur: 29, etat: 'indicatif' });
});
