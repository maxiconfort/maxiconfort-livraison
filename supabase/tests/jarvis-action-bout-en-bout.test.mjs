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
];
globalThis.__FAUSSE_BASE = { commandes: BASE };
const appeler = async (corps) => { globalThis.__REQUETES = []; const r = await gestionnaire(new Request('http://x/', { method: 'POST', headers: { 'x-jarvis-secret': SECRET }, body: JSON.stringify(corps) }));
  return { http: r.status, j: await r.json(), requetes: globalThis.__REQUETES }; };

test('bout en bout compter_commandes : statuts réels, ouvertes, montants, #TEST à part, aucune donnée client', async () => {
  const { http, j, requetes } = await appeler({ action: 'compter_commandes' });
  assert.equal(http, 200, JSON.stringify(j));
  assert.equal(j.total, 12); assert.equal(j.ouvertes, 10); assert.equal(j.commandes_test_exclues, 1); assert.equal(j.statuts_reels, true);
  assert.deepEqual(j.par_statut, { 'en-attente': 3, 'en-route': 1, 'arrivé': 1, 'absent': 1, 'reporté': 1, 'en-cours': 1, 'livré': 1, 'annulé': 1, 'sans statut (vide)': 2 });
  assert.equal(j.montant_par_statut['en-attente'].montant_eur, 910); assert.equal(j.montant_par_statut['en-attente'].sav_exclus, 1);
  assert.equal(j.montant_ouvertes_eur, 300 + 450.5 + 200 + 150 + 99.9 + 120 + 40 + 610);
  assert.equal(j.montants_complets, true); assert.equal(j.montant_hors_annulees, undefined, 'seulement avec origine ou date de prise (comme avant)');
  const t = JSON.stringify(j); for (const x of ['Client Fictif', '0600000000', 'fictif@', 'rue Fictive']) assert.ok(!t.includes(x), x);
  // charge : 11 requêtes « head » + 1 page (12 lignes), aucune lecture par commande, aucune colonne client
  assert.equal(requetes.filter((q) => q.head).length, 11); assert.equal(requetes.filter((q) => !q.head).length, 1);
  for (const q of requetes) assert.doesNotMatch(q.cols, /client|tel|email|adresse|\*/);
});

test('bout en bout compter_commandes par date de PRISE : SAV et #TEST exclus, montant hors annulées', async () => {
  const { j } = await appeler({ action: 'compter_commandes', cree_debut: '2026-12-02', cree_fin: '2026-12-02' });
  assert.equal(j.total, 3, '#2286, #2287, #2290 (le SAV et le #TEST ne sont pas des ventes)');
  assert.equal(j.par_statut['livré'], 1); assert.equal(j.par_statut['annulé'], 1); assert.equal(j.par_statut['en-attente'], 1);
  assert.equal(j.montant_hors_annulees, 1110); assert.equal(j.montant_partiel, false); assert.equal(j.ouvertes, 1);
});

test('bout en bout lister_commandes : commandes prises aujourd’hui, plus récentes d’abord, toutes statuts, numéros exacts', async () => {
  const { http, j } = await appeler({ action: 'lister_commandes', cree_debut: '2026-12-02', cree_fin: '2026-12-02' });
  assert.equal(http, 200, JSON.stringify(j));
  assert.deepEqual(j.commandes.map((x) => x.cmd), ['#2290', '#2287', '#2286'], 'livrée et annulée comprises, SAV et #TEST exclus, plus récente d’abord');
  assert.equal(j.total, 3); assert.equal(j.tri, 'recentes'); assert.equal(j.liste_coupee, false); assert.equal(j.sav_exclus, true);
  assert.equal(j.commandes[0].date_commande, '2026-12-02');
  const t = JSON.stringify(j); for (const x of ['0600000000', 'fictif@', 'rue Fictive']) assert.ok(!t.includes(x), x);
});

test('bout en bout lister_commandes : liste coupée marquée ; sans tri, l’ancienne liste (date de livraison) le dit', async () => {
  const coupee = (await appeler({ action: 'lister_commandes', tri: 'recentes', limite: 2 })).j;
  assert.deepEqual(coupee.commandes.map((x) => x.cmd), ['#SAV0000001', '#2290'], 'sans date de prise : SAV compris comme avant');
  assert.equal(coupee.liste_coupee, true); assert.match(coupee.avertissement, /les plus récentes/);
  const ancienne = (await appeler({ action: 'lister_commandes', limite: 2 })).j;
  assert.equal(ancienne.tri, 'livraison'); assert.equal(ancienne.liste_coupee, true); assert.match(ancienne.avertissement, /ne dit RIEN des commandes les plus récentes/);
  assert.ok(!ancienne.commandes.some((x) => ['livré', 'annulé'].includes(x.statut)), 'liste par défaut : ouvertes seulement (inchangé)');
  const absent = (await appeler({ action: 'lister_commandes', statut: 'absent' })).j;
  assert.deepEqual(absent.commandes.map((x) => x.cmd), ['#2283']);
});
