// Test de BOUT EN BOUT de la fonction jarvis-action (index.ts) sur une base EN MÉMOIRE fabriquée : la vraie fonction reçoit une vraie
// requête HTTP et lit le faux client (supabase/tests/outils/faux-supabase.mjs). Aucune base, aucun réseau, aucun secret réel.
// Audit JARVIS, lots R1 (partie liste) et R2, 02/12/2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./outils/chargeur-faux-supabase.mjs', import.meta.url);
const SECRET = 'secret-de-test-uniquement';
const ENV = { JARVIS_ACTION_SECRET: SECRET, SUPABASE_URL: 'http://base-fictive.invalid', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_fictif' };
let gestionnaire = null;
globalThis.Deno = { env: { get: (k) => ENV[k] }, serve: (h) => { gestionnaire = h; } };
await import('../functions/jarvis-action/index.ts');

const c = (id, statut, prix, plus = {}) => ({ id, statut, prix, origine: 'LeBonCoin', stpaie: 'Non payé', produit: 'Matelas 140x190', transporteur: 'RANOU',
  date_livraison: '2026-12-01', date_commande: '2026-11-20', created_at: '2026-11-20T10:00:00Z', client: 'Client Fictif ' + id, tel: '0600000000', email: 'fictif@exemple.test',
  adresse: '1 rue Fictive 93160 Noisy-le-Grand', livreur: '', tracking_transporteur: '', ...plus });
// Une commande de chaque statut réel, sans statut, statut inconnu, SAV et #TEST ; trois commandes prises le 02/12
const BASE = [
  c('#2280', 'en-attente', 300, { date_livraison: null }), c('#2281', 'en-route', 450.5), c('#2282', 'arrivé', 200), c('#2283', 'absent', 150),
  c('#2284', 'reporté', 99.9), c('#2285', 'en-cours', 120), c('#2286', 'livré', 500, { stpaie: 'Payé', date_commande: '2026-12-02', created_at: '2026-12-02T09:00:00Z' }),
  c('#2287', 'annulé', 800, { date_commande: '2026-12-02', created_at: '2026-12-02T11:00:00Z' }), c('#2288', null, 40), c('#2289', '', null),
  c('#2290', 'en-attente', 610, { date_commande: '2026-12-02', created_at: '2026-12-02T15:00:00Z', date_livraison: '2026-12-09' }),
  c('#SAV0000001', 'en-attente', 0, { origine: 'SAV - Échange', date_commande: '2026-12-02', created_at: '2026-12-02T16:00:00Z' }),
  c('#TEST01', 'annulé', 9999, { date_commande: '2026-12-02' }),
  c('#SAV0000002', 'en-attente', 0, { origine: 'LeBonCoin', date_commande: '2026-12-02', created_at: '2026-12-02T18:00:00Z' }),
  c('#2291', 'en-attente', 75, { origine: null, date_commande: '2026-12-02', created_at: '2026-12-02T17:00:00Z', date_livraison: '2026-12-20' }),
];
globalThis.__FAUSSE_BASE = { commandes: BASE };
const appeler = async (corps) => { globalThis.__REQUETES = []; const r = await gestionnaire(new Request('http://x/', { method: 'POST', headers: { 'x-jarvis-secret': SECRET }, body: JSON.stringify(corps) }));
  return { http: r.status, j: await r.json(), requetes: globalThis.__REQUETES }; };

test('bout en bout compter_commandes : statuts réels, ouvertes, montants, #TEST à part, aucune donnée client', async () => {
  const { http, j, requetes } = await appeler({ action: 'compter_commandes' });
  assert.equal(http, 200, JSON.stringify(j));
  assert.equal(j.total, 14); assert.equal(j.ouvertes, 12); assert.equal(j.commandes_test_exclues, 1); assert.equal(j.statuts_reels, true);
  assert.deepEqual(j.par_statut, { 'en-attente': 5, 'en-route': 1, 'arrivé': 1, 'absent': 1, 'reporté': 1, 'en-cours': 1, 'livré': 1, 'annulé': 1 }); assert.equal(j.sans_statut, 2, 'statut vide : à part');
  assert.equal(j.montant_par_statut['en-attente'].montant_lu_eur, 985); assert.equal(j.montant_par_statut['en-attente'].etat, 'indicatif', 'lecture cohérente, tous les prix de ce statut présents : indicatif (jamais exact)'); assert.equal(j.montant_par_statut['en-attente'].sav_exclus, 2);
  assert.deepEqual(j.montant_ouvertes, { montant_lu_eur: 300 + 450.5 + 200 + 150 + 99.9 + 120 + 40 + 610 + 75, etat: 'incomplet', sans_prix: 1 }, '#2289 sans prix');
  assert.equal(j.montants_etat, 'incomplet'); assert.doesNotMatch(JSON.stringify(j), /"montant_eur"|montant_ouvertes_eur|montants_complets/, 'jamais un total exact');
  assert.match(j.limite_instantane, /INDICATIFS, jamais un total exact/); assert.equal(j.montant_hors_annulees, undefined, 'seulement avec origine ou date de prise (comme avant)');
  const t = JSON.stringify(j); for (const x of ['Client Fictif', '0600000000', 'fictif@', 'rue Fictive']) assert.ok(!t.includes(x), x);
  // charge : 11 requêtes « head » + 1 page (14 lignes), aucune lecture par commande, aucune colonne client
  assert.equal(requetes.filter((q) => q.head).length, 11); assert.equal(requetes.filter((q) => !q.head).length, 1);
  for (const q of requetes) assert.doesNotMatch(q.cols, /client|tel|email|adresse|\*/);
});

test('bout en bout compter_commandes par date de PRISE : SAV et #TEST exclus, montant hors annulées', async () => {
  const { j } = await appeler({ action: 'compter_commandes', cree_debut: '2026-12-02', cree_fin: '2026-12-02' });
  assert.equal(j.total, 4, '#2286, #2287, #2290 et #2291 (origine vide : gardée) ; le SAV et le #TEST ne sont pas des ventes');
  assert.equal(j.par_statut['livré'], 1); assert.equal(j.par_statut['annulé'], 1); assert.equal(j.par_statut['en-attente'], 2);
  assert.equal(j.montant_hors_annulees, 1185); assert.equal(j.montant_partiel, false); assert.equal(j.montant_hors_annulees_etat, 'indicatif'); assert.equal(j.ouvertes, 2);
});

test('bout en bout lister_commandes : commandes prises aujourd’hui, plus récentes d’abord, toutes statuts, numéros exacts', async () => {
  const { http, j } = await appeler({ action: 'lister_commandes', cree_debut: '2026-12-02', cree_fin: '2026-12-02' });
  assert.equal(http, 200, JSON.stringify(j));
  assert.deepEqual(j.commandes.map((x) => x.cmd), ['#2291', '#2290', '#2287', '#2286'], 'livrée et annulée comprises, origine vide gardée, SAV et #TEST exclus, plus récente d’abord');
  assert.equal(j.total, 4); assert.equal(j.tri, 'recentes'); assert.equal(j.liste_coupee, false); assert.equal(j.sav_exclus, true);
  assert.equal(j.commandes[0].date_commande, '2026-12-02');
  const t = JSON.stringify(j); for (const x of ['0600000000', 'fictif@', 'rue Fictive']) assert.ok(!t.includes(x), x);
});

test('bout en bout lister_commandes : liste coupée marquée ; sans tri, l’ancienne liste (date de livraison) le dit', async () => {
  const coupee = (await appeler({ action: 'lister_commandes', tri: 'recentes', limite: 2 })).j;
  assert.deepEqual(coupee.commandes.map((x) => x.cmd), ['#SAV0000002', '#2291'], 'sans date de prise : SAV compris comme avant');
  assert.equal(coupee.liste_coupee, true); assert.match(coupee.avertissement, /les plus récentes/);
  const ancienne = (await appeler({ action: 'lister_commandes', limite: 2 })).j;
  assert.equal(ancienne.tri, 'livraison'); assert.equal(ancienne.liste_coupee, true); assert.match(ancienne.avertissement, /ne dit RIEN des commandes les plus récentes/);
  assert.ok(!ancienne.commandes.some((x) => ['livré', 'annulé'].includes(x.statut)), 'liste par défaut : ouvertes seulement (inchangé)');
  const absent = (await appeler({ action: 'lister_commandes', statut: 'absent' })).j;
  assert.deepEqual(absent.commandes.map((x) => x.cmd), ['#2283']);
});

test('bout en bout lister_commandes avec un client : le tri demandé est appliqué et annoncé (revue #32, point 3)', async () => {
  const BASE2 = [c('#4001', 'en-attente', 10, { client: 'Rubini Un', date_commande: '2026-11-01', created_at: '2026-11-01T08:00:00Z', date_livraison: '2026-12-10' }),
    c('#4002', 'en-attente', 10, { client: 'Rubini Deux', date_commande: '2026-11-20', created_at: '2026-11-20T08:00:00Z', date_livraison: '2026-12-05' }),
    c('#4003', 'en-attente', 10, { client: 'Rubini Trois', date_commande: '2026-11-10', created_at: '2026-11-25T08:00:00Z', date_livraison: '2026-12-01' })];
  const avant = globalThis.__FAUSSE_BASE; globalThis.__FAUSSE_BASE = { commandes: BASE2 };
  try {
    const liv = (await appeler({ action: 'lister_commandes', client: 'Rubini', tri: 'livraison', limite: 2 })).j;
    assert.equal(liv.tri, 'livraison'); assert.deepEqual(liv.commandes.map((x) => x.cmd), ['#4003', '#4002'], 'date de livraison croissante');
    assert.equal(liv.liste_coupee, true); assert.match(liv.avertissement, /date de LIVRAISON/);
    const rec = (await appeler({ action: 'lister_commandes', client: 'Rubini' })).j;
    assert.equal(rec.tri, 'recentes'); assert.deepEqual(rec.commandes.map((x) => x.cmd), ['#4002', '#4003', '#4001'], 'date de PRISE décroissante, comme annoncé');
  } finally { globalThis.__FAUSSE_BASE = avant; }
});

test('revue #32 (136ba303, point 3) : sans nombre exact de la base, la liste est refusée (jamais déclarée complète)', async () => {
  globalThis.__SANS_COMPTE = true;
  try {
    const { http, j } = await appeler({ action: 'lister_commandes', limite: 2 });
    assert.equal(http, 502); assert.match(j.erreur, /nombre exact/); assert.equal(j.commandes, undefined);
  } finally { globalThis.__SANS_COMPTE = false; }
});

test('revue native #32 (717dedaf, P2) : la recherche APPROCHÉE applique les mêmes filtres que la liste (date de prise, SAV, #TEST) et le dit', async () => {
  const BASE3 = [c('#8001', 'livré', 10, { client: 'Laurence Rubini', date_commande: '2026-11-01', created_at: '2026-11-01T08:00:00Z' }),
    c('#8002', 'en-attente', 20, { client: 'Laurence Rubini', date_commande: '2026-12-02', created_at: '2026-12-02T08:00:00Z' }),
    c('#SAV8003', 'en-attente', 0, { client: 'Laurence Rubini', origine: 'LeBonCoin', date_commande: '2026-12-02', created_at: '2026-12-02T09:00:00Z' }),
    c('#8004', 'en-attente', 0, { client: 'Laurence Rubini', origine: 'SAV - Échange', date_commande: '2026-12-02', created_at: '2026-12-02T10:00:00Z' }),
    c('#TEST8005', 'en-attente', 0, { client: 'Laurence Rubini', date_commande: '2026-12-02', created_at: '2026-12-02T11:00:00Z' })];
  const avant = globalThis.__FAUSSE_BASE; globalThis.__FAUSSE_BASE = { commandes: BASE3 };
  try {
    const j = (await appeler({ action: 'lister_commandes', client: 'Laurence Rubigny', cree_debut: '2026-12-02', cree_fin: '2026-12-02' })).j;
    assert.equal(j.approchee, true); assert.deepEqual(j.commandes.map((x) => x.cmd), ['#8002'], 'hors période, SAV (origine ou numéro) et #TEST écartés');
    assert.equal(j.cree_debut, '2026-12-02'); assert.equal(j.cree_fin, '2026-12-02'); assert.equal(j.sav_exclus, true); assert.equal(j.tri, 'score');
    const vide = (await appeler({ action: 'lister_commandes', client: 'Laurence Rubigny', cree_debut: '2026-12-03', cree_fin: '2026-12-03' })).j;
    assert.equal(vide.commandes.length, 0, 'aucune commande ce jour-là : liste vide, jamais une commande d’un autre jour'); assert.equal(vide.total, undefined);
    const sansPrise = (await appeler({ action: 'lister_commandes', client: 'Laurence Rubigny' })).j;
    assert.ok(!sansPrise.commandes.some((x) => x.cmd.startsWith('#TEST')), '#TEST écarté aussi sans période (cas voisin)');
  } finally { globalThis.__FAUSSE_BASE = avant; }
});

test('revue #32 (d976bbb1, point 1) : compter_commandes n’affirme jamais « exact » ; les nombres disent qu’ils n’ont pas d’instantané commun', async () => {
  const { http, j } = await appeler({ action: 'compter_commandes' });
  assert.equal(http, 200); assert.equal(j.exact, undefined, 'aucune affirmation d’exactitude, écart ou pas');
  assert.match(j.limite_nombres, /requêtes séparées, sans instantané commun/);
  const avecPrise = (await appeler({ action: 'compter_commandes', cree_debut: '2026-12-02', cree_fin: '2026-12-02' })).j;
  assert.equal(avecPrise.exact, undefined); assert.match(avecPrise.limite_nombres, /sans instantané commun/);
});

test('revue #32 (d976bbb1, point 2) : recherche approchée — jamais de « total », limites dites, liste coupée marquée', async () => {
  const avant = globalThis.__FAUSSE_BASE;
  try {
    // 12 noms proches : 10 affichés au plus → coupée
    globalThis.__FAUSSE_BASE = { commandes: Array.from({ length: 12 }, (_, i) => c('#81' + String(i).padStart(2, '0'), 'en-attente', 10, { client: 'Laurence Rubini' })) };
    const j = (await appeler({ action: 'lister_commandes', client: 'Laurence Rubigny' })).j;
    assert.equal(j.approchee, true); assert.equal(j.total, undefined, 'le nombre affiché n’est pas le total des correspondances');
    assert.equal(j.affichees, 10); assert.equal(j.liste_coupee, true); assert.equal(j.parcours_coupe, false);
    assert.match(j.limites, /au plus 10 résultats.*3 000 commandes les plus récentes/);
    // plus de 3 000 commandes : le parcours s'arrête → coupée même avec un seul résultat
    globalThis.__FAUSSE_BASE = { commandes: Array.from({ length: 3001 }, (_, i) => c('#9' + String(i).padStart(5, '0'), 'en-attente', 10, { client: i === 0 ? 'Laurence Rubini' : 'Zzz Yyy ' + i })) };
    const k = (await appeler({ action: 'lister_commandes', client: 'Laurence Rubigny' })).j;
    assert.equal(k.approchee, true); assert.equal(k.total, undefined); assert.equal(k.parcours_coupe, true); assert.equal(k.liste_coupee, true);
    // peu de commandes, peu de résultats : ni coupée ni total
    globalThis.__FAUSSE_BASE = { commandes: [c('#8201', 'en-attente', 10, { client: 'Laurence Rubini' })] };
    const m = (await appeler({ action: 'lister_commandes', client: 'Laurence Rubigny' })).j;
    assert.equal(m.total, undefined); assert.equal(m.affichees, 1); assert.equal(m.liste_coupee, false); assert.equal(m.parcours_coupe, false);
  } finally { globalThis.__FAUSSE_BASE = avant; }
});

test('bout en bout lire_stock : 60 produits = liste complète ; 61 = 60 lignes, vrai total et liste annoncée coupée (revue #40)', async () => {
  const produits = (n) => Array.from({ length: n }, (_, i) => ({ id: 'pr' + String(i).padStart(3, '0'), nom: 'Matelas 140×190 Fictif ' + i, prix: 100, actif: true }));
  const avant = globalThis.__FAUSSE_BASE;
  try {
    for (const [n, coupee] of [[60, false], [61, true]]) {
      // un produit d'une autre taille : ni dans la liste, ni dans le total
      globalThis.__FAUSSE_BASE = { commandes: [], produits: [...produits(n), { id: 'zz', nom: 'Matelas 90×190 Autre', prix: 100, actif: true }] };
      const { http, j } = await appeler({ action: 'lire_stock', produit: 'matelas 140x190' });
      assert.equal(http, 200, JSON.stringify(j));
      assert.equal(j.stock.length, 60, n + ' produits'); assert.equal(j.produits_total, n); assert.equal(j.liste_coupee, coupee);
      // chaque ligne porte « nom » ET « produit » (identifiant, posé par estimerStock) : l'exclusion se vérifie sur les deux
      assert.ok(j.stock.every((l) => /^pr\d{3}$/.test(l.produit) && /140×190/.test(l.nom)));
      assert.ok(!j.stock.some((l) => l.produit === 'zz' || l.nom === 'Matelas 90×190 Autre'));
    }
  } finally { globalThis.__FAUSSE_BASE = avant; }
});
