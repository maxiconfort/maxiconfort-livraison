// Test de BOUT EN BOUT de la facture automatique (migration 047) : les VRAIES fonctions sms-avis (v2.6) et send-cmd-sms (v3.3)
// reçoivent de vraies requêtes HTTP, lisent et écrivent une base EN MÉMOIRE (supabase/tests/outils/faux-supabase.mjs) ; l'appel
// sms-avis → send-cmd-sms est branché en mémoire et l'API SMS d'OVH est un FAUX qui note chaque message. Aucune base, aucun
// réseau, aucun SMS réel, aucun secret réel. VALEURS FICTIVES uniquement (dépôt PUBLIC).
// Lancer : node --test supabase/tests/facture-auto-bout-en-bout.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./outils/chargeur-faux-supabase.mjs', import.meta.url);
const SB_URL = 'http://base-fictive.invalid';
const ENV = { SUPABASE_URL: SB_URL, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_fictif', INTERNAL_CRON_SECRET: 'cron-de-test-uniquement',
  OVH_APP_KEY: 'ak-fictive', OVH_APP_SECRET: 'as-fictif', OVH_CONSUMER_KEY: 'ck-fictive', OVH_SMS_SERVICE: 'sms-fictif', OVH_SMS_SENDER: 'FICTIF' };
const gestionnaires = [];
globalThis.Deno = { env: { get: (k) => ENV[k] }, serve: (h) => { gestionnaires.push(h); } };

// Faux réseau : OVH (heure + envoi), appel interne vers send-cmd-sms ; toute autre adresse = échec du test
let OVH = 'ok'; let envoisOvh = []; let appelsInternes = [];
// A_LA_RELECTURE : modification de la base faite ENTRE la sélection par sms-avis et la relecture par send-cmd-sms (revue Codex #36)
let A_LA_RELECTURE = null;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u === 'https://eu.api.ovh.com/1.0/auth/time') return new Response(String(Math.floor(Date.now() / 1000)));
  if (u === 'https://eu.api.ovh.com/1.0/sms/sms-fictif/jobs') {
    const corps = JSON.parse(init.body); envoisOvh.push(corps);
    if (OVH === 'refus') return new Response(JSON.stringify({ message: 'refusé' }), { status: 400 });
    if (OVH === 'indetermine') return new Response('panne', { status: 503 });
    return new Response(JSON.stringify({ ids: [1], validReceivers: corps.receivers }), { status: 200 });
  }
  if (u === SB_URL + '/functions/v1/send-cmd-sms') {
    appelsInternes.push(JSON.parse(init.body));
    if (A_LA_RELECTURE) A_LA_RELECTURE(JSON.parse(init.body));
    return envoyer(new Request('http://x/', { method: 'POST', headers: init.headers, body: init.body }));
  }
  throw new Error('appel réseau inattendu : ' + u);
};

await import('../functions/send-cmd-sms/index.ts');
const envoyer = gestionnaires[0];
await import('../functions/sms-avis/index.ts');
const smsAvis = gestionnaires[1];

const aujourdhui = new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
const hier = (() => { const d = new Date(aujourdhui + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); })();
const JETON = (n) => '0000abcd-0000-4000-8000-' + String(n).padStart(12, '0');
const LIEN = (n) => 'https://livraison.maxiconfort.fr/facture.html?t=' + JETON(n);
let num = 0;
const cmd = (id, o = {}) => ({ id, client: 'Client Fictif', tel: '06000000' + String(++num).padStart(2, '0'), statut: 'livré', stpaie: 'Payé', transporteur: 'RANOU',
  tracking_transporteur: '', sms_envoyes: [], date_livraison: hier, instr: '', litige_statut: null, litige_clos_at: null, gls_livraison_etat: null,
  gls_livraison_detail: null, tracking_token: JETON(Number(id.replace(/\D/g, '')) || 1), origine: 'LeBonCoin', paie: 'Espèces', mode_paie: '', payment_source: '', ...o });

function preparer(mode, commandes, historique = []) {
  globalThis.__FAUSSE_BASE = {
    commandes, sms_historique: historique, avis_google_recus: [], avis_google_controles: [{ jour: aujourdhui, statut: 'ok' }],
    avis_relances_bloquees: [], parametres: mode === null ? [] : [{ cle: 'facture_sms_auto', valeur: mode }],
    sms_avis_envoi: [], // réservations de la migration 047 (table présente = migration appliquée)
  };
  globalThis.__PANNES = []; globalThis.__ECRITURES = []; envoisOvh = []; appelsInternes = []; OVH = 'ok'; A_LA_RELECTURE = null;
}
const passer = async (corps = {}) => { const r = await smsAvis(new Request('http://x/', { method: 'POST', headers: { 'x-cron-secret': ENV.INTERNAL_CRON_SECRET }, body: JSON.stringify(corps) }));
  return { http: r.status, j: await r.json() }; };
const ligne = (id) => globalThis.__FAUSSE_BASE.commandes.find((c) => c.id === id);
const messages = () => envoisOvh.map((e) => e.message);

test('interrupteur ÉTEINT (valeur de la migration) : le SMS d’avis part comme avant, sans facture', async () => {
  preparer('eteint', [cmd('#3001')]);
  const { http, j } = await passer();
  assert.equal(http, 200, JSON.stringify(j));
  assert.equal(j.sent, 1); assert.equal(j.factureAuto.mode, 'eteint');
  assert.equal(envoisOvh.length, 1);
  assert.doesNotMatch(messages()[0], /facture/i);
  assert.match(messages()[0], /s'est bien passee \? Votre avis nous aide beaucoup/);
  assert.deepEqual(appelsInternes, [{ cmdId: '#3001', type: 'avis' }], 'avecFacture jamais demandé');
  assert.deepEqual(ligne('#3001').sms_envoyes.map((e) => e.type), ['avis']);
});

test('réglage ABSENT ou illisible = éteint', async () => {
  preparer(null, [cmd('#3002')]);
  assert.equal((await passer()).j.factureAuto.mode, 'eteint');
  assert.doesNotMatch(messages()[0], /facture/i);
  preparer('actif', [cmd('#3003')]); globalThis.__PANNES = ['parametres:select'];
  const { j } = await passer();
  assert.equal(j.factureAuto.mode, 'eteint'); assert.equal(j.factureAuto.interrupteurIllisible, true);
  assert.equal(envoisOvh.length, 1); assert.doesNotMatch(messages()[0], /facture/i);
});

test('APERÇU : le SMS d’avis part SEUL, la liste du jour (numéros et motifs seulement) est gardée dans parametres', async () => {
  preparer('apercu', [cmd('#3011'), cmd('#3012', { origine: 'TikTok Shop' }), cmd('#3013', { tel: '01 00 00 00 13' })]);
  const { j } = await passer();
  assert.equal(j.sent, 2, 'le fixe est refusé par le module OVH avant tout envoi (comportement d’avant)');
  assert.equal(envoisOvh.length, 2);
  for (const m of messages()) assert.doesNotMatch(m, /facture/i, 'aucune facture ne part en aperçu');
  for (const a of appelsInternes) assert.equal(a.avecFacture, undefined);
  assert.deepEqual(j.factureAuto.inclurait, ['#3011']);
  assert.deepEqual(j.factureAuto.exclues.map((e) => e.id), ['#3012', '#3013']);
  assert.match(j.factureAuto.exclues[0].motif, /facturée par TikTok Shop/);
  assert.match(j.factureAuto.exclues[1].motif, /portable/);
  const ap = globalThis.__FAUSSE_BASE.parametres.find((p) => p.cle === 'facture_sms_auto_dernier_apercu');
  const v = JSON.parse(ap.valeur);
  assert.equal(v.jour, aujourdhui); assert.deepEqual(v.inclurait, ['#3011']);
  assert.doesNotMatch(ap.valeur, /Client Fictif|0600|01 00|facture\.html/, 'ni nom, ni numéro, ni lien');
  assert.equal(globalThis.__FAUSSE_BASE.parametres.find((p) => p.cle === 'facture_sms_auto').valeur, 'apercu', 'l’interrupteur n’est jamais modifié');
  for (const id of ['#3011', '#3012', '#3013']) assert.ok(!ligne(id).sms_envoyes.some((e) => e.type === 'facture'));
});

test('ACTIF : livrée + payée → UN SMS « facture + avis » avec SON lien, marques posées, historique écrit ; second passage : rien', async () => {
  preparer('actif', [cmd('#3021', { client: 'Mme Éloïse Fictive' })]);
  const { j } = await passer();
  assert.equal(j.sent, 1); assert.equal(j.factureAuto.envoyees, 1);
  assert.deepEqual(appelsInternes, [{ cmdId: '#3021', type: 'avis', avecFacture: true }]);
  assert.equal(envoisOvh.length, 1);
  assert.equal(messages()[0], 'Bonjour Eloise, merci pour votre confiance. Votre facture Maxiconfort : ' + LIEN(3021) +
    '\nVotre avis nous aide beaucoup : https://g.page/r/CbtQ5liS28rbEBM/review');
  assert.deepEqual(envoisOvh[0].receivers, ['+33' + ligne('#3021').tel.slice(1)], 'au portable de CETTE commande');
  assert.deepEqual(ligne('#3021').sms_envoyes.map((e) => [e.type, e.facture ?? e.canal]), [['avis', true], ['facture', 'avis']]);
  const h = globalThis.__FAUSSE_BASE.sms_historique;
  assert.equal(h.length, 1); assert.equal(h[0].type_sms, 'avis'); assert.equal(h[0].statut, 'envoyé'); assert.equal(h[0].cmd_id, '#3021');
  assert.ok(h[0].msg.includes(LIEN(3021)));
  assert.equal(j.details[0].facture, 'envoyee');
  envoisOvh = [];
  const r2 = await passer();
  assert.equal(envoisOvh.length, 0, 'jamais deux fois');
  assert.equal(r2.j.sent, 0);
});

test('ACTIF : exclusions — marketplace, fixe, facture déjà envoyée (JARVIS, historique) : SMS d’avis SEUL ; non payée, SAV, annulée : rien', async () => {
  const anc = { id: 'sms_ancien', tel: '0699999999', type_sms: 'jarvis', statut: 'envoyé', date_sms: '2026-11-01',
    msg: 'Bonjour, voici la facture de votre commande 3034 : ' + LIEN(3034) + '\nMaxiconfort' };
  preparer('actif', [cmd('#3031', { origine: 'Amazon' }), cmd('#3032', { paie: 'TikTok Shop' }), cmd('#3039', { payment_source: 'CDISCOUNT' }), cmd('#3033', { tel: '01 00 00 00 33' }), cmd('#3034'),
    cmd('#3035', { stpaie: 'Non payé' }), cmd('#SAV3036'), cmd('#3037', { statut: 'annulé' }), cmd('#3038', { sms_envoyes: [{ type: 'facture', at: 'x' }] })], [anc]);
  const { j } = await passer();
  assert.equal(j.factureAuto.envoyees, 0);
  for (const m of messages()) assert.doesNotMatch(m, /facture/i);
  assert.deepEqual(appelsInternes.map((a) => a.cmdId).sort(), ['#3031', '#3032', '#3033', '#3034', '#3038', '#3039'], 'les demandes d’avis normales partent');
  for (const a of appelsInternes) assert.equal(a.avecFacture, undefined, a.cmdId);
  const motifs = Object.fromEntries(j.factureAuto.exclues.map((e) => [e.id, e.motif]));
  assert.match(motifs['#3031'], /Amazon/); assert.match(motifs['#3032'], /TikTok Shop/); assert.match(motifs['#3033'], /portable/);
  assert.match(motifs['#3034'], /historique/); assert.match(motifs['#3038'], /déjà envoyée/); assert.match(motifs['#3039'], /facturée par CDISCOUNT/);
  for (const id of ['#3035', '#SAV3036', '#3037']) assert.ok(!appelsInternes.some((a) => a.cmdId === id), id + ' : aucune demande');
});

test('ACTIF : historique SMS illisible → commande REPORTÉE (aucun SMS), reprise au passage suivant', async () => {
  preparer('actif', [cmd('#3041')]);
  const { j: j0 } = await passer({ dryRun: true });
  assert.equal(j0.details[0].facture, 'inclurait');
  globalThis.__PANNES = ['sms_historique:recherche']; // seule la recherche du lien échoue (le reste de l'historique se lit)
  const { j } = await passer();
  assert.equal(envoisOvh.length, 0, 'aucun SMS sans la vérification');
  assert.equal(j.details[0].action, 'skip_facture_verif_impossible');
  assert.deepEqual(ligne('#3041').sms_envoyes, [], 'rien n’est marqué : repris au passage suivant');
  globalThis.__PANNES = [];
  const { j: j2 } = await passer();
  assert.equal(j2.factureAuto.envoyees, 1); assert.match(messages()[0], /Votre facture Maxiconfort/);
});

test('ACTIF : envoi OVH INDÉTERMINÉ → marques posées quand même (indéterminé), jamais de second envoi ; refus certain → rien de marqué', async () => {
  preparer('actif', [cmd('#3051')]); OVH = 'indetermine';
  const { j } = await passer();
  assert.equal(j.failed, 1); assert.equal(envoisOvh.length, 1);
  assert.deepEqual(ligne('#3051').sms_envoyes.map((e) => [e.type, e.indetermine]), [['avis', true], ['facture', true]]);
  assert.match(globalThis.__FAUSSE_BASE.sms_historique[0].statut, /^indéterminé/);
  assert.deepEqual(globalThis.__FAUSSE_BASE.sms_avis_envoi.map((r) => r.cmd_id), ['#3051'], 'réservation GARDÉE (indéterminé)');
  OVH = 'ok'; envoisOvh = [];
  await passer();
  assert.equal(envoisOvh.length, 0, 'pas de renvoi après un résultat indéterminé');

  preparer('actif', [cmd('#3052')]); OVH = 'refus';
  await passer();
  assert.deepEqual(ligne('#3052').sms_envoyes, [], 'refus certain : rien n’est parti, rien de marqué (comme le SMS d’avis d’avant)');
  assert.equal(globalThis.__FAUSSE_BASE.sms_historique[0].statut, 'échec');
  assert.deepEqual(globalThis.__FAUSSE_BASE.sms_avis_envoi, [], 'refus certain : réservation LIBÉRÉE');
  // revue native Codex #36 (P2) : la ligne « échec » qui contient le lien ne compte PAS comme facture déjà envoyée
  OVH = 'ok'; envoisOvh = [];
  const { j: j3 } = await passer();
  assert.equal(j3.factureAuto.envoyees, 1, JSON.stringify(j3.details));
  assert.equal(envoisOvh.length, 1); assert.match(messages()[0], /Votre facture Maxiconfort : /);
});

test('CONCURRENCE : deux passages simultanés de sms-avis → UN SEUL SMS « facture + avis » (réservation atomique avant OVH)', async () => {
  preparer('actif', [cmd('#3081')]);
  const [a, b] = await Promise.all([passer(), passer()]);
  assert.equal(envoisOvh.length, 1, 'jamais deux envois : ' + JSON.stringify([a.j.details, b.j.details]));
  assert.equal(a.j.factureAuto.envoyees + b.j.factureAuto.envoyees, 1);
  const perdant = [a.j, b.j].find((j) => j.factureAuto.envoyees === 0);
  assert.equal(perdant.details[0].action, 'skip_send'); assert.equal(perdant.details[0].reason, 'avis_deja_reserve');
  assert.deepEqual(globalThis.__FAUSSE_BASE.sms_avis_envoi.map((r) => r.cmd_id), ['#3081']);
});

test('CONCURRENCE : deux appels directs simultanés à send-cmd-sms { avecFacture } → un seul envoi', async () => {
  preparer('actif', [cmd('#3082')]);
  const appel = () => envoyer(new Request('http://x/', { method: 'POST', headers: { Authorization: 'Bearer sb_secret_fictif' }, body: JSON.stringify({ cmdId: '#3082', type: 'avis', avecFacture: true }) })).then((r) => r.json());
  const rs = await Promise.all([appel(), appel(), appel()]);
  assert.equal(envoisOvh.length, 1, JSON.stringify(rs));
  assert.equal(rs.filter((r) => r.sent).length, 1);
});

test('PANNES D’ÉCRITURE après l’envoi (historique ET marques) : la réservation persiste, aucun renvoi au passage suivant', async () => {
  preparer('actif', [cmd('#3083')]);
  globalThis.__PANNES = ['sms_historique:insert', 'commandes:update'];
  const { j } = await passer();
  assert.equal(j.factureAuto.envoyees, 1); assert.equal(envoisOvh.length, 1);
  assert.deepEqual(ligne('#3083').sms_envoyes, [], 'marques non écrites (panne)');
  assert.equal(globalThis.__FAUSSE_BASE.sms_historique.length, 0, 'historique non écrit (panne)');
  globalThis.__PANNES = []; envoisOvh = [];
  const { j: j2 } = await passer();
  assert.equal(envoisOvh.length, 0, 'aucun renvoi : ' + JSON.stringify(j2.details));
  assert.equal(j2.details[0].reason, 'avis_deja_reserve');
  // même panne d'écriture avec un résultat INDÉTERMINÉ : réservation gardée, aucun renvoi
  preparer('actif', [cmd('#3084')]); OVH = 'indetermine'; globalThis.__PANNES = ['sms_historique:insert', 'commandes:update'];
  await passer();
  globalThis.__PANNES = []; OVH = 'ok'; envoisOvh = [];
  await passer();
  assert.equal(envoisOvh.length, 0, 'indéterminé + pannes d’écriture : jamais de renvoi');
});

test('ÉTEINT et migration 047 NON appliquée (fonctions absentes) : le SMS d’avis part EXACTEMENT comme avant', async () => {
  preparer('eteint', [cmd('#3111')]); delete globalThis.__FAUSSE_BASE.sms_avis_envoi;
  const { j } = await passer();
  assert.equal(j.sent, 1, JSON.stringify(j.details)); assert.equal(envoisOvh.length, 1);
  assert.equal(messages()[0], 'Bonjour Client, votre livraison Maxiconfort s\'est bien passee ? Votre avis nous aide beaucoup : https://g.page/r/CbtQ5liS28rbEBM/review');
  assert.deepEqual(ligne('#3111').sms_envoyes.map((e) => e.type), ['avis']);
  preparer(null, [cmd('#3112')]); delete globalThis.__FAUSSE_BASE.sms_avis_envoi;
  assert.equal((await passer()).j.sent, 1, 'réglage absent + migration absente : comme avant');
});

test('RÉSERVATION existante : aucun nouvel avis, quel que soit le mode, même sans marque ni historique ; lecture illisible : aucun SMS', async () => {
  for (const mode of ['eteint', 'apercu', 'actif', null]) {
    // passage 1 (actif) : envoi réussi mais historique ET marques non écrits ; puis le mode change
    preparer('actif', [cmd('#3121')]); globalThis.__PANNES = ['sms_historique:insert', 'commandes:update'];
    await passer();
    assert.equal(envoisOvh.length, 1);
    globalThis.__PANNES = []; envoisOvh = [];
    globalThis.__FAUSSE_BASE.parametres = mode === null ? [] : [{ cle: 'facture_sms_auto', valeur: mode }];
    const { j } = await passer();
    assert.equal(envoisOvh.length, 0, 'mode ' + mode + ' : aucun avis seul après la réservation : ' + JSON.stringify(j.details));
    assert.equal(j.details[0].reason, 'avis_deja_reserve', String(mode));
  }
  // revue native P2 : résultat INDÉTERMINÉ, seules les marques échouent (l'historique contient le lien) → la facture est
  // exclue (historique) au passage suivant, l'avis seul est demandé : la réservation le bloque
  preparer('actif', [cmd('#3122')]); OVH = 'indetermine'; globalThis.__PANNES = ['commandes:update'];
  await passer();
  OVH = 'ok'; globalThis.__PANNES = []; envoisOvh = [];
  const { j } = await passer();
  assert.match(j.factureAuto.exclues[0]?.motif || '', /historique/);
  assert.equal(appelsInternes.at(-1).avecFacture, undefined, 'avis seul demandé');
  assert.equal(envoisOvh.length, 0, 'bloqué par la réservation');
  // lecture de la réservation en panne (migration appliquée) : aucun SMS, même interrupteur éteint ; reprise ensuite
  preparer('eteint', [cmd('#3123')]); globalThis.__PANNES = ['rpc:reserver_avis_sms'];
  const { j: j2 } = await passer();
  assert.equal(envoisOvh.length, 0); assert.equal(j2.details[0].reason, 'reservation_avis_impossible');
  assert.deepEqual(ligne('#3123').sms_envoyes, []);
  globalThis.__PANNES = [];
  assert.equal((await passer()).j.sent, 1, 'reprise au passage suivant');
});

test('RÉSERVATION non vérifiable (migration absente, panne de la base) → AUCUN SMS, ni facture ni avis, reprise au passage suivant', async () => {
  for (const panne of ['table absente', 'rpc:reserver_avis_sms']) {
    preparer('actif', [cmd('#3085')]);
    if (panne === 'table absente') delete globalThis.__FAUSSE_BASE.sms_avis_envoi; else globalThis.__PANNES = [panne];
    const { j } = await passer();
    assert.equal(envoisOvh.length, 0, panne);
    assert.equal(j.details[0].action, 'skip_send'); assert.equal(j.details[0].reason, 'reservation_avis_impossible', panne);
    assert.deepEqual(ligne('#3085').sms_envoyes, [], panne + ' : rien de marqué');
  }
  globalThis.__FAUSSE_BASE.sms_avis_envoi = []; globalThis.__PANNES = [];
  const { j } = await passer();
  assert.equal(j.factureAuto.envoyees, 1, 'repris une fois la base revenue');
});

test('RELECTURE : litige ouvert, note « PAS D AVIS » ou SAV lié apparus après la sélection → AUCUN SMS (ni facture, ni avis)', async () => {
  const cas = {
    'litige ouvert': (id) => { ligne(id).litige_statut = 'ouvert'; },
    'note PAS D AVIS': (id) => { ligne(id).instr = 'PAS D AVIS client mécontent'; },
    'SAV lié ouvert': (id) => { globalThis.__FAUSSE_BASE.commandes.push(cmd('#SAV9' + id.slice(1), { statut: 'en-route', instr: 'cmd origine ' + id })); },
  };
  for (const [nom, modifier] of Object.entries(cas)) {
    preparer('actif', [cmd('#3091')]);
    A_LA_RELECTURE = (corps) => modifier(corps.cmdId);
    const { j } = await passer();
    assert.equal(appelsInternes.length, 1, nom + ' : sms-avis avait bien sélectionné la commande');
    assert.equal(envoisOvh.length, 0, nom + ' : aucun SMS');
    assert.equal(j.details[0].action, 'skip_send', nom); assert.equal(j.details[0].reason, 'facture_avis_bloque', nom);
    assert.match(j.details[0].facture, /^bloquee : exclusion d’avis à la relecture/, nom);
    assert.deepEqual(ligne('#3091').sms_envoyes, [], nom + ' : rien de marqué');
    assert.deepEqual(globalThis.__FAUSSE_BASE.sms_avis_envoi, [], nom + ' : rien de réservé');
  }
});

test('RELECTURE : historique SMS ou SAV illisibles à la SECONDE vérification → AUCUN SMS (pas d’avis seul)', async () => {
  for (const panne of ['sms_historique:recherche', 'commandes:recherche']) {
    preparer('actif', [cmd('#3095')]);
    A_LA_RELECTURE = () => { globalThis.__PANNES = [panne]; };
    const { j } = await passer();
    assert.equal(appelsInternes.length, 1, panne);
    assert.equal(envoisOvh.length, 0, panne + ' : aucun SMS');
    assert.equal(j.details[0].reason, 'facture_avis_bloque', panne);
    assert.deepEqual(ligne('#3095').sms_envoyes, [], panne);
    globalThis.__PANNES = []; A_LA_RELECTURE = null;
    const { j: j2 } = await passer();
    assert.equal(j2.factureAuto.envoyees, 1, panne + ' : repris au passage suivant');
  }
});

test('APERÇU et dryRun : AUCUNE donnée client (nom, téléphone) dans la réponse', async () => {
  const commandes = () => [cmd('#3101', { client: 'Mme Nomfictif Unique' }), cmd('#3102', { client: 'Autre Nomfictif', instr: 'PAS D AVIS' }),
    cmd('#3103', { client: 'Troisieme Nomfictif', transporteur: 'GLS' })];
  for (const [mode, corps] of [['apercu', {}], ['eteint', { dryRun: true }], ['actif', { dryRun: true }], ['eteint', { cmdIds: ['#3101', '#3102', '#3103'] }]]) {
    preparer(mode, commandes());
    const r = await smsAvis(new Request('http://x/', { method: 'POST', headers: { 'x-cron-secret': ENV.INTERNAL_CRON_SECRET }, body: JSON.stringify(corps) }));
    const texte = await r.text(); const j = JSON.parse(texte);
    assert.ok(j.details.length >= 2, mode + ' ' + JSON.stringify(corps));
    assert.doesNotMatch(texte, /Nomfictif|0600000|\+336/, mode + ' ' + JSON.stringify(corps) + ' : ' + texte);
    for (const d of j.details) for (const k of ['client', 'to', 'tel', 'nomGoogle']) assert.equal(d[k], undefined, k);
  }
  preparer('actif', [cmd('#3104', { client: 'Mme Nomfictif Reel' })]);
  const { j } = await passer();
  assert.ok(j.details[0].to, 'mode actif réel : le destinataire reste dans la réponse (comportement d’avant)');
});

test('send-cmd-sms relit l’interrupteur et la commande : avecFacture sans « actif » = SMS d’avis seul ; depuis l’appli = refusé', async () => {
  preparer('apercu', [cmd('#3061')]);
  const r = await envoyer(new Request('http://x/', { method: 'POST', headers: { Authorization: 'Bearer sb_secret_fictif' }, body: JSON.stringify({ cmdId: '#3061', type: 'avis', avecFacture: true }) }));
  const j = await r.json();
  assert.equal(j.sent, true); assert.equal(j.facture, false); assert.match(j.factureMotif, /non actif/);
  assert.doesNotMatch(messages()[0], /facture/i);

  preparer('actif', [cmd('#3062', { stpaie: 'Non payé' })]);
  const j2 = await (await envoyer(new Request('http://x/', { method: 'POST', headers: { Authorization: 'Bearer sb_secret_fictif' }, body: JSON.stringify({ cmdId: '#3062', type: 'avis', avecFacture: true }) }))).json();
  // revue Codex #36 : « non payée » est aussi une exclusion d'AVIS (evaluerAvis) réappliquée à la relecture → AUCUN SMS
  assert.equal(j2.skipped, true); assert.equal(j2.reason, 'facture_avis_bloque'); assert.match(j2.motif, /paiement non confirme/);
  assert.equal(envoisOvh.length, 0);

  preparer('actif', [cmd('#3063')]);
  const r3 = await envoyer(new Request('http://x/', { method: 'POST', headers: { 'x-app-secret': 'faux' }, body: JSON.stringify({ cmdId: '#3063', type: 'avis', avecFacture: true }) }));
  assert.notEqual(r3.status, 200); assert.equal(envoisOvh.length, 0);
});

test('dryRun : la décision facture est montrée même interrupteur éteint, AUCUN envoi, aucune écriture', async () => {
  preparer('eteint', [cmd('#3071'), cmd('#3072', { origine: 'Cdiscount' })]);
  const { j } = await passer({ dryRun: true });
  assert.equal(envoisOvh.length, 0); assert.equal(appelsInternes.length, 0);
  assert.deepEqual(j.details.map((d) => [d.id, d.action, d.facture?.replace(/ :.*/, '')]), [['#3071', 'would_send', 'inclurait'], ['#3072', 'would_send', 'exclue']]);
  assert.deepEqual(globalThis.__ECRITURES, []);
});

// ───── revue Codex #36, 3e retour ─────
const appelDirect = (corps) => envoyer(new Request('http://x/', { method: 'POST', headers: { Authorization: 'Bearer sb_secret_fictif' }, body: JSON.stringify(corps) })).then((r) => r.json());

test('CROISEMENT : un avis seul et un « facture + avis » simultanés pour la même commande → UN SEUL SMS (réservation commune)', async () => {
  for (const ordre of [['seul', 'facture'], ['facture', 'seul']]) {
    preparer('actif', [cmd('#3131')]);
    const corps = { seul: { cmdId: '#3131', type: 'avis' }, facture: { cmdId: '#3131', type: 'avis', avecFacture: true } };
    const rs = await Promise.all(ordre.map((k) => appelDirect(corps[k])));
    assert.equal(envoisOvh.length, 1, ordre + ' : ' + JSON.stringify(rs));
    assert.equal(rs.filter((r) => r.sent).length, 1);
    assert.equal(rs.filter((r) => r.reason === 'avis_deja_reserve').length, 1);
    assert.equal(globalThis.__FAUSSE_BASE.sms_avis_envoi.length, 1);
  }
  // même croisement, interrupteur éteint (deux avis seuls) : un seul SMS
  preparer('eteint', [cmd('#3132')]);
  await Promise.all([appelDirect({ cmdId: '#3132', type: 'avis' }), appelDirect({ cmdId: '#3132', type: 'avis' })]);
  assert.equal(envoisOvh.length, 1);
});

test('AVIS SEUL : refus CERTAIN → réservation libérée, reprise légitime au passage suivant ; INDÉTERMINÉ → gardée, aucun renvoi', async () => {
  preparer('eteint', [cmd('#3133')]); OVH = 'refus';
  const { j } = await passer();
  assert.equal(j.failed, 1); assert.deepEqual(globalThis.__FAUSSE_BASE.sms_avis_envoi, [], 'libérée');
  assert.equal(globalThis.__FAUSSE_BASE.sms_historique[0].statut, 'échec');
  OVH = 'ok'; envoisOvh = [];
  const { j: j2 } = await passer();
  assert.equal(j2.sent, 1, 'reprise : ' + JSON.stringify(j2.details)); assert.equal(envoisOvh.length, 1);
  assert.deepEqual(ligne('#3133').sms_envoyes.map((e) => e.type), ['avis']);

  preparer('eteint', [cmd('#3134')]); OVH = 'indetermine';
  await passer();
  assert.deepEqual(globalThis.__FAUSSE_BASE.sms_avis_envoi.map((r) => [r.cmd_id, r.facture]), [['#3134', false]], 'gardée');
  assert.match(globalThis.__FAUSSE_BASE.sms_historique[0].statut, /^indéterminé/);
  OVH = 'ok'; envoisOvh = [];
  await passer();
  assert.equal(envoisOvh.length, 0, 'aucun renvoi après un résultat indéterminé');
});

test('HISTORIQUE : 60 échecs certains contenant le lien ne masquent pas un envoi réussi plus ancien (recherche exhaustive)', async () => {
  const lignes = [];
  for (let i = 0; i < 60; i++) lignes.push({ id: 'sms_e' + i, tel: '0699999998', type_sms: 'jarvis', statut: 'échec', date_sms: '2026-11-02', msg: 'Votre facture : ' + LIEN(3141) });
  lignes.push({ id: 'sms_ok', tel: '0699999998', type_sms: 'jarvis', statut: 'envoyé', date_sms: '2026-11-01', msg: 'Votre facture : ' + LIEN(3141) });
  preparer('actif', [cmd('#3141')], lignes);
  const { j } = await passer();
  assert.match(j.factureAuto.exclues.find((e) => e.id === '#3141')?.motif || '', /historique/, JSON.stringify(j.factureAuto));
  for (const m of messages()) assert.doesNotMatch(m, /facture/i, 'la facture ne repart pas');
  // seconde vérification (send-cmd-sms) : même résultat sur un appel direct
  preparer('actif', [cmd('#3142')], lignes.map((l) => ({ ...l, msg: 'Votre facture : ' + LIEN(3142) })));
  const r = await appelDirect({ cmdId: '#3142', type: 'avis', avecFacture: true });
  assert.equal(r.facture, false); assert.match(r.factureMotif, /historique/);
  // et seuls des échecs certains : la facture part bien
  preparer('actif', [cmd('#3143')], lignes.slice(0, 60).map((l) => ({ ...l, msg: 'Votre facture : ' + LIEN(3143) })));
  const { j: j3 } = await passer();
  assert.equal(j3.factureAuto.envoyees, 1, JSON.stringify(j3.details));
});
