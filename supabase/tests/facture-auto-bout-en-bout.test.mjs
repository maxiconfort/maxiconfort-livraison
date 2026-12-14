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
let A_LA_RELECTURE = null; let APPEL_EN_PANNE = false;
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
    if (APPEL_EN_PANNE) throw new Error('appel interne interrompu (test)');
    return envoyer(new Request('http://x/', { method: 'POST', headers: init.headers, body: init.body }));
  }
  throw new Error('appel réseau inattendu : ' + u);
};

await import('../functions/send-cmd-sms/index.ts');
const envoyer = gestionnaires[0];
await import('../functions/sms-avis/index.ts');
const smsAvis = gestionnaires[1];
await import('../functions/sms-avis-relance/index.ts');
const smsAvisRelance = gestionnaires[2];
const appelDirect = (corps) => envoyer(new Request('http://x/', { method: 'POST', headers: { Authorization: 'Bearer sb_secret_fictif' }, body: JSON.stringify(corps) })).then((r) => r.json());

const aujourdhui = new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
const hier = (() => { const d = new Date(aujourdhui + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); })();
const JETON = (n) => '0000abcd-0000-4000-8000-' + String(n).padStart(12, '0');
const LIEN = (n) => 'https://livraison.maxiconfort.fr/facture.html?t=' + JETON(n);
let num = 0;
const cmd = (id, o = {}) => ({ id, client: 'Client Fictif', tel: '06000000' + String(++num % 100).padStart(2, '0'), statut: 'livré', stpaie: 'Payé', transporteur: 'RANOU',
  tracking_transporteur: '', sms_envoyes: [], date_livraison: hier, instr: '', litige_statut: null, litige_clos_at: null, gls_livraison_etat: null,
  gls_livraison_detail: null, tracking_token: JETON(Number(id.replace(/\D/g, '')) || 1), origine: 'LeBonCoin', paie: 'Espèces', mode_paie: '', payment_source: '', ...o });

// jarvis : attestation de la remise à niveau de jarvis-action (9e retour), posée par défaut ; false = absente
function preparer(mode, commandes, historique = [], jarvis = true) {
  globalThis.__FAUSSE_BASE = {
    commandes, sms_historique: historique, avis_google_recus: [], avis_google_controles: [{ jour: aujourdhui, statut: 'ok' }],
    avis_relances_bloquees: [], parametres: [...(mode === null ? [] : [{ cle: 'facture_sms_auto', valeur: mode }]), ...(jarvis ? [{ cle: 'facture_sms_jarvis_a_jour', valeur: 'reservation-facture-v1' }] : [])],
    sms_reservation: [], // réservations de la migration 047 (table présente = migration appliquée)
  };
  globalThis.__PANNES = []; globalThis.__ECRITURES = []; envoisOvh = []; appelsInternes = []; OVH = 'ok'; A_LA_RELECTURE = null; APPEL_EN_PANNE = false;
  globalThis.__LIGNES_MAX_PAR_REPONSE = undefined; globalThis.__SANS_COMPTE = undefined;
}
const passer = async (corps = {}) => { const r = await smsAvis(new Request('http://x/', { method: 'POST', headers: { 'x-cron-secret': ENV.INTERNAL_CRON_SECRET }, body: JSON.stringify(corps) }));
  return { http: r.status, j: await r.json() }; };
// 7e retour : clés réservées (avis:<commande>, facture:<commande>, tel:<numéro>)
const cles = () => globalThis.__FAUSSE_BASE.sms_reservation.map((r) => r.cle).sort();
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
  assert.equal(j.factureAuto.exclues[0].motif, 'marketplace');   // 6e retour : motifs CODÉS
  assert.equal(j.factureAuto.exclues[1].motif, 'pas_portable');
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
  assert.deepEqual(motifs, { '#3031': 'marketplace', '#3032': 'marketplace', '#3033': 'pas_portable', '#3034': 'deja_envoyee_historique', '#3038': 'deja_envoyee', '#3039': 'marketplace' });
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
  assert.deepEqual(cles(), ['avis:#3051', 'facture:#3051', 'tel:' + ligne('#3051').tel.slice(-9)], 'réservation GARDÉE (indéterminé)');
  OVH = 'ok'; envoisOvh = [];
  await passer();
  assert.equal(envoisOvh.length, 0, 'pas de renvoi après un résultat indéterminé');

  preparer('actif', [cmd('#3052')]); OVH = 'refus';
  await passer();
  assert.deepEqual(ligne('#3052').sms_envoyes, [], 'refus certain : rien n’est parti, rien de marqué (comme le SMS d’avis d’avant)');
  assert.equal(globalThis.__FAUSSE_BASE.sms_historique[0].statut, 'échec');
  assert.deepEqual(globalThis.__FAUSSE_BASE.sms_reservation, [], 'refus certain : réservation LIBÉRÉE');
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
  assert.deepEqual(cles().filter((c) => c.startsWith('avis:')), ['avis:#3081']);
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
  preparer('eteint', [cmd('#3111')]); delete globalThis.__FAUSSE_BASE.sms_reservation;
  const { j } = await passer();
  assert.equal(j.sent, 1, JSON.stringify(j.details)); assert.equal(envoisOvh.length, 1);
  assert.equal(messages()[0], 'Bonjour Client, votre livraison Maxiconfort s\'est bien passee ? Votre avis nous aide beaucoup : https://g.page/r/CbtQ5liS28rbEBM/review');
  assert.deepEqual(ligne('#3111').sms_envoyes.map((e) => e.type), ['avis']);
  preparer(null, [cmd('#3112')]); delete globalThis.__FAUSSE_BASE.sms_reservation;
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
  // 5e retour : l'historique « indéterminé » de ce numéro bloque désormais dès la sélection (anti-doublon par numéro) ;
  // la réservation, elle, bloquerait de toute façon l'avis seul (vérifié par appel direct ci-dessous)
  assert.equal(j.details[0].action, 'skip_doublon_numero', JSON.stringify(j.details));
  assert.equal(envoisOvh.length, 0);
  const direct = await appelDirect({ cmdId: '#3122', type: 'avis' });
  assert.equal(direct.reason, 'avis_deja_reserve'); assert.equal(envoisOvh.length, 0, 'bloqué par la réservation');
  // lecture de la réservation en panne (migration appliquée) : aucun SMS, même interrupteur éteint ; reprise ensuite
  preparer('eteint', [cmd('#3123')]); globalThis.__PANNES = ['rpc:reserver_sms'];
  const { j: j2 } = await passer();
  assert.equal(envoisOvh.length, 0); assert.equal(j2.details[0].reason, 'reservation_avis_impossible');
  assert.deepEqual(ligne('#3123').sms_envoyes, []);
  globalThis.__PANNES = [];
  assert.equal((await passer()).j.sent, 1, 'reprise au passage suivant');
});

test('RÉSERVATION non vérifiable (migration absente, panne de la base) → AUCUN SMS, ni facture ni avis, reprise au passage suivant', async () => {
  for (const panne of ['table absente', 'rpc:reserver_sms']) {
    preparer('actif', [cmd('#3085')]);
    if (panne === 'table absente') delete globalThis.__FAUSSE_BASE.sms_reservation; else globalThis.__PANNES = [panne];
    const { j } = await passer();
    assert.equal(envoisOvh.length, 0, panne);
    assert.equal(j.details[0].action, 'skip_send'); assert.equal(j.details[0].reason, 'reservation_avis_impossible', panne);
    assert.deepEqual(ligne('#3085').sms_envoyes, [], panne + ' : rien de marqué');
  }
  globalThis.__FAUSSE_BASE.sms_reservation = []; globalThis.__PANNES = [];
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
    assert.equal(j.details[0].action, 'skip_send', nom); assert.equal(j.details[0].reason, 'avis_bloque_relecture', nom);
    assert.match(j.details[0].facture, /^bloquee : exclusion d’avis à la relecture/, nom);
    assert.deepEqual(ligne('#3091').sms_envoyes, [], nom + ' : rien de marqué');
    assert.deepEqual(globalThis.__FAUSSE_BASE.sms_reservation, [], nom + ' : rien de réservé');
  }
});

test('RELECTURE : historique SMS ou SAV illisibles à la SECONDE vérification → AUCUN SMS (pas d’avis seul)', async () => {
  for (const panne of ['sms_historique:recherche', 'commandes:recherche']) {
    preparer('actif', [cmd('#3095')]);
    A_LA_RELECTURE = () => { globalThis.__PANNES = [panne]; };
    const { j } = await passer();
    assert.equal(appelsInternes.length, 1, panne);
    assert.equal(envoisOvh.length, 0, panne + ' : aucun SMS');
    assert.equal(j.details[0].reason, panne === 'commandes:recherche' ? 'avis_bloque_relecture' : 'facture_avis_bloque', panne);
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
  assert.equal(j2.skipped, true); assert.equal(j2.reason, 'avis_bloque_relecture'); assert.match(j2.motif, /paiement non confirme/);
  assert.equal(envoisOvh.length, 0);

  preparer('actif', [cmd('#3063')]);
  const r3 = await envoyer(new Request('http://x/', { method: 'POST', headers: { 'x-app-secret': 'faux' }, body: JSON.stringify({ cmdId: '#3063', type: 'avis', avecFacture: true }) }));
  assert.notEqual(r3.status, 200); assert.equal(envoisOvh.length, 0);
});

test('dryRun : la décision facture est montrée même interrupteur éteint, AUCUN envoi, aucune écriture', async () => {
  preparer('eteint', [cmd('#3071'), cmd('#3072', { origine: 'Cdiscount' })]);
  const { j } = await passer({ dryRun: true });
  assert.equal(envoisOvh.length, 0); assert.equal(appelsInternes.length, 0);
  assert.deepEqual(j.details.map((d) => [d.id, d.action, d.facture]), [['#3071', 'would_send', 'inclurait'], ['#3072', 'would_send', 'exclue:marketplace']]);
  assert.deepEqual(globalThis.__ECRITURES, []);
});

// ───── revue Codex #36, 3e retour ─────

test('CROISEMENT : un avis seul et un « facture + avis » simultanés pour la même commande → UN SEUL SMS (réservation commune)', async () => {
  for (const ordre of [['seul', 'facture'], ['facture', 'seul']]) {
    preparer('actif', [cmd('#3131')]);
    const corps = { seul: { cmdId: '#3131', type: 'avis' }, facture: { cmdId: '#3131', type: 'avis', avecFacture: true } };
    const rs = await Promise.all(ordre.map((k) => appelDirect(corps[k])));
    assert.equal(envoisOvh.length, 1, ordre + ' : ' + JSON.stringify(rs));
    assert.equal(rs.filter((r) => r.sent).length, 1);
    assert.equal(rs.filter((r) => r.reason === 'avis_deja_reserve').length, 1);
    assert.equal(cles().filter((c) => c.startsWith('avis:')).length, 1);
  }
  // même croisement, interrupteur éteint (deux avis seuls) : un seul SMS
  preparer('eteint', [cmd('#3132')]);
  await Promise.all([appelDirect({ cmdId: '#3132', type: 'avis' }), appelDirect({ cmdId: '#3132', type: 'avis' })]);
  assert.equal(envoisOvh.length, 1);
});

test('AVIS SEUL : refus CERTAIN → réservation libérée, reprise légitime au passage suivant ; INDÉTERMINÉ → gardée, aucun renvoi', async () => {
  preparer('eteint', [cmd('#3133')]); OVH = 'refus';
  const { j } = await passer();
  assert.equal(j.failed, 1); assert.deepEqual(globalThis.__FAUSSE_BASE.sms_reservation, [], 'libérée');
  assert.equal(globalThis.__FAUSSE_BASE.sms_historique[0].statut, 'échec');
  OVH = 'ok'; envoisOvh = [];
  const { j: j2 } = await passer();
  assert.equal(j2.sent, 1, 'reprise : ' + JSON.stringify(j2.details)); assert.equal(envoisOvh.length, 1);
  assert.deepEqual(ligne('#3133').sms_envoyes.map((e) => e.type), ['avis']);

  preparer('eteint', [cmd('#3134')]); OVH = 'indetermine';
  await passer();
  assert.deepEqual(cles(), ['avis:#3134', 'tel:' + ligne('#3134').tel.slice(-9)], 'gardée (avis seul : pas de clé facture)');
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

// ───── revue Codex #36, 4e retour : relecture avant TOUT SMS d'avis ; lectures complètes ─────
const litige = (id) => { ligne(id).litige_statut = 'ouvert'; };
const savOuvert = (id) => { globalThis.__FAUSSE_BASE.commandes.push(cmd('#SAV7' + id.slice(1), { statut: 'en-route', instr: 'cmd origine ' + id })); };

test('RELECTURE avant TOUT avis : éteint, aperçu, facture exclue à la sélection → litige ou SAV apparus = AUCUN SMS', async () => {
  for (const [mode, o] of [['eteint', {}], ['apercu', {}], [null, {}], ['actif', { origine: 'Amazon' }], ['actif', { tel: '07 00 00 00 99', sms_envoyes: [{ type: 'facture', at: 'x' }] }]]) {
    for (const [nom, modifier] of [['litige', litige], ['SAV lié', savOuvert], ['PAS D AVIS', (id) => { ligne(id).instr = 'PAS D AVIS'; }], ['non payé', (id) => { ligne(id).stpaie = 'Non payé'; }]]) {
      preparer(mode, [cmd('#3151', o)]);
      A_LA_RELECTURE = (corps) => modifier(corps.cmdId);
      const { j } = await passer();
      const quoi = mode + ' ' + JSON.stringify(o) + ' ' + nom;
      assert.equal(appelsInternes.length, 1, quoi + ' : sélectionnée');
      assert.equal(appelsInternes[0].avecFacture, undefined, quoi + ' : avis seul demandé');
      assert.equal(envoisOvh.length, 0, quoi + ' : aucun SMS');
      assert.equal(j.details[0].reason, 'avis_bloque_relecture', quoi);
      assert.deepEqual(globalThis.__FAUSSE_BASE.sms_reservation, [], quoi + ' : rien de réservé');
    }
  }
});

test('RELECTURE avant les RELANCES (appel direct) : litige, SAV lié ouvert, SAV clos (jamais de relance) = aucun SMS ; cas normal = envoyée', async () => {
  const relance = (id, type) => appelDirect({ cmdId: id, type });
  for (const type of ['avis-relance', 'avis-relance2']) {
    preparer('eteint', [cmd('#3161', { litige_statut: 'ouvert', sms_envoyes: [{ type: 'avis', at: 'x' }] })]);
    assert.equal((await relance('#3161', type)).reason, 'avis_bloque_relecture');
    preparer('eteint', [cmd('#3162', { sms_envoyes: [{ type: 'avis', at: 'x' }] })]); savOuvert('#3162');
    assert.equal((await relance('#3162', type)).reason, 'avis_bloque_relecture');
    preparer('eteint', [cmd('#3163', { sms_envoyes: [{ type: 'avis', at: 'x' }] }), cmd('#SAV3163', { statut: 'livré', instr: 'cmd origine #3163' })]);
    const r = await relance('#3163', type);
    assert.equal(r.reason, 'avis_bloque_relecture'); assert.match(r.motif, /jamais de relance/);
    assert.equal(envoisOvh.length, 0, type);
    preparer('eteint', [cmd('#3164', { sms_envoyes: [{ type: 'avis', at: 'x' }] })]);
    const rn = await relance('#3164', type); assert.equal(rn.sent, true, type + ' normale : ' + JSON.stringify(rn));
  }
});

test('LECTURES CIBLÉES (6e retour) : relecture des SAV en UN appel filtré sur la commande ; liste tronquée ou total inconnu = aucun SMS', async () => {
  // beaucoup d'autres SAV, plafond de 2 lignes par réponse : le SAV lié est trouvé (filtré en base sur la commande)
  preparer('eteint', [cmd('#3171'), ...Array.from({ length: 30 }, (_, n) => cmd('#SAV10' + String(n).padStart(2, '0'), { statut: 'livré', instr: 'cmd origine #4' + String(n).padStart(3, '0') })),
    cmd('#SAV1999', { statut: 'en-route', instr: 'cmd origine #3171' })]);
  globalThis.__LIGNES_MAX_PAR_REPONSE = 2; globalThis.__REQUETES = [];
  const r = await appelDirect({ cmdId: '#3171', type: 'avis' });
  assert.equal(r.reason, 'avis_bloque_relecture'); assert.match(r.motif, /SAV ouvert #SAV1999/, JSON.stringify(r));
  assert.equal(globalThis.__REQUETES.filter((q) => q.table === 'commandes' && /instr/.test(q.cols)).length, 1, 'UNE seule lecture des SAV (instantané cohérent)');
  assert.equal(envoisOvh.length, 0);
  // trois SAV citent la commande, la réponse est plafonnée à 2 : tronquée → aucun SMS (jamais de liste partielle)
  preparer('eteint', [cmd('#3172'), ...[1, 2, 3].map((n) => cmd('#SAV200' + n, { statut: 'livré', instr: 'cmd origine #3172', date_livraison: '2026-01-0' + n }))]);
  globalThis.__LIGNES_MAX_PAR_REPONSE = 2;
  const r2 = await appelDirect({ cmdId: '#3172', type: 'avis' });
  assert.equal(r2.reason, 'avis_bloque_relecture'); assert.match(r2.motif, /tronquée/);
  // total inconnu : aucun SMS
  preparer('eteint', [cmd('#3173')]); globalThis.__SANS_COMPTE = true;
  const r3 = await appelDirect({ cmdId: '#3173', type: 'avis' });
  assert.equal(r3.reason, 'avis_bloque_relecture'); assert.match(r3.motif, /inconnu/);
  assert.equal(envoisOvh.length, 0);
});

test('sms-avis et sms-avis-relance (6e retour) : historique du numéro, avis Google et SAV lus PAR COMMANDE en un appel ; tronqué = cette commande seule n’est pas traitée', async () => {
  const tel = '0611111111';
  // 40 lignes d'historique d'autres numéros + celle du bon numéro, plafond 2 : le numéro est retrouvé (filtre en base)
  const autres = Array.from({ length: 40 }, (_, i) => ({ id: 'h' + i, tel: '0622' + String(i).padStart(6, '0'), type_sms: 'avis', statut: 'envoyé', date_sms: hier }));
  preparer('eteint', [cmd('#3181', { tel })], [...autres, { id: 'h99', tel: '+33 6 11 11 11 11', type_sms: 'avis', statut: 'envoyé', date_sms: hier }]);
  globalThis.__LIGNES_MAX_PAR_REPONSE = 2;
  let { j } = await passer();
  assert.equal(j.details[0].action, 'skip_doublon_numero', JSON.stringify(j.details)); assert.equal(envoisOvh.length, 0);
  // historique du numéro tronqué (3 lignes, plafond 2) : la commande n'est pas traitée, une autre commande l'est
  preparer('eteint', [cmd('#3182', { tel }), cmd('#3183')], [1, 2, 3].map((i) => ({ id: 'x' + i, tel, type_sms: 'avis-relance', statut: 'échec', date_sms: hier })));
  globalThis.__LIGNES_MAX_PAR_REPONSE = 2;
  ({ j } = await passer());
  assert.deepEqual(j.details.find((d) => d.id === '#3182'), { id: '#3182', source: 'livraison', action: 'skip_lecture_incomplete', reason: 'lecture_historique' });
  assert.equal(envoisOvh.length, 1, 'l’autre commande part');
  // avis Google déjà reçu, parmi beaucoup d'autres : retrouvé par la commande
  preparer('eteint', [cmd('#3184')]); globalThis.__LIGNES_MAX_PAR_REPONSE = 2;
  globalThis.__FAUSSE_BASE.avis_google_recus = Array.from({ length: 30 }, (_, n) => ({ id: n, cmd_id: '#9' + n, tel_cle: null, type_match: 'certain' })).concat([{ id: 99, cmd_id: '#3184', type_match: 'certain' }]);
  ({ j } = await passer({ dryRun: true }));
  assert.equal(j.details[0].action, 'skip_avis_google_deja_recu', JSON.stringify(j.details));
  // total inconnu : aucune commande n'est traitée, aucun SMS (le passage ne s'arrête pas en erreur)
  preparer('eteint', [cmd('#3185'), cmd('#3186')]); globalThis.__SANS_COMPTE = true;
  ({ j } = await passer());
  assert.equal(envoisOvh.length, 0); assert.ok(j.details.every((d) => d.action === 'skip_lecture_incomplete'), JSON.stringify(j.details));
  // sms-avis-relance (vérification) : SAV CLOS lié parmi d'autres → jamais de relance
  preparer('eteint', [cmd('#3187', { sms_envoyes: [{ type: 'avis', at: 'x' }] }), ...[1, 2, 3].map((n) => cmd('#SAV300' + n, { statut: 'livré', instr: 'autre' })),
    cmd('#SAV3009', { statut: 'livré', instr: 'cmd origine #3187', date_livraison: '2026-01-01' })]);
  globalThis.__LIGNES_MAX_PAR_REPONSE = 2;
  const rr = await smsAvisRelance(new Request('http://x/', { method: 'POST', headers: { 'x-cron-secret': ENV.INTERNAL_CRON_SECRET }, body: JSON.stringify({ cmdIds: ['#3187'] }) }));
  const jr = await rr.json();
  assert.ok(jr.details.length > 0 && jr.details.every((d) => d.action === 'skip_litige_sav_sans_relance'), JSON.stringify(jr.details));
  preparer('eteint', [cmd('#3188', { sms_envoyes: [{ type: 'avis', at: 'x' }] })]); globalThis.__SANS_COMPTE = true;
  const jr2 = await (await smsAvisRelance(new Request('http://x/', { method: 'POST', headers: { 'x-cron-secret': ENV.INTERNAL_CRON_SECRET }, body: JSON.stringify({ cmdIds: ['#3188'] }) }))).json();
  assert.ok(jr2.details.every((d) => d.action === 'skip_lecture_incomplete'), JSON.stringify(jr2.details));
});


// ───── revue Codex #36, 5e retour ─────

test('MÊME NUMÉRO dans un passage : après un résultat INDÉTERMINÉ (ou un appel interrompu), la 2e commande ne reçoit RIEN — sms-avis et sms-avis-relance', async () => {
  const tel = '0612345678';
  // sms-avis, OVH indéterminé
  preparer('eteint', [cmd('#3201', { tel }), cmd('#3202', { tel })]); OVH = 'indetermine';
  let { j } = await passer();
  assert.equal(envoisOvh.length, 1, JSON.stringify(j.details));
  assert.equal(j.details.find((d) => d.action === 'skip_doublon_numero')?.motif?.includes('deja envoye'), true, JSON.stringify(j.details));
  // passage suivant : l'historique en base « indéterminé » bloque aussi ce numéro
  OVH = 'ok'; envoisOvh = [];
  ({ j } = await passer());
  assert.equal(envoisOvh.length, 0, 'historique indéterminé en base : aucun envoi au même numéro');
  // sms-avis, appel à send-cmd-sms interrompu
  preparer('eteint', [cmd('#3203', { tel }), cmd('#3204', { tel })]); APPEL_EN_PANNE = true;
  ({ j } = await passer());
  assert.equal(appelsInternes.length, 1, 'une seule commande tentée'); assert.ok(j.details.some((d) => d.action === 'skip_doublon_numero'));
  // sms-avis, refus CERTAIN : la 2e commande est tentée (comportement d'avant, échec isolé réessayé)
  preparer('eteint', [cmd('#3205', { tel }), cmd('#3206', { tel })]); OVH = 'refus';
  await passer();
  assert.equal(envoisOvh.length, 2, 'refus certain : rien n’est parti, la 2e commande est tentée');
  // sms-avis-relance, OVH indéterminé sur la 1re relance
  const jour = (() => { const d = new Date(aujourdhui + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 4); return d.toISOString().slice(0, 10); })();
  const deja = [{ type: 'avis', at: 'x' }];
  preparer('eteint', [cmd('#3207', { tel, date_livraison: jour, sms_envoyes: deja }), cmd('#3208', { tel, date_livraison: jour, sms_envoyes: deja })]); OVH = 'indetermine';
  const rr = await smsAvisRelance(new Request('http://x/', { method: 'POST', headers: { 'x-cron-secret': ENV.INTERNAL_CRON_SECRET }, body: JSON.stringify({ dateCible: jour, etape: 1 }) }));
  const jr = await rr.json();
  assert.equal(envoisOvh.length, 1, JSON.stringify(jr.details));
  assert.ok(jr.details.some((d) => d.action === 'skip_doublon_numero'), JSON.stringify(jr.details));
  assert.match(globalThis.__FAUSSE_BASE.sms_historique[0].statut, /^indéterminé/, 'relance indéterminée notée telle quelle');
});

test('APERÇU et dryRun (6e retour) : réponse en LISTE BLANCHE, aucun texte libre même pour les cas de blocage', async () => {
  const tel = '0612398765';
  const commandes = () => [
    cmd('#3211', { client: 'Mme Nomfictif Un' }),
    cmd('#3212', { client: 'Nomfictif Deux', instr: 'PAS D AVIS client Nomfictif' }),
    cmd('#3213', { client: 'Nomfictif Trois', litige_statut: 'ouvert Nomfictif' }),
    cmd('#3214', { client: 'Nomfictif Quatre', tel }),
    cmd('#3215', { client: 'Nomfictif Cinq', transporteur: 'GLS Nomfictif' }),
    cmd('#3216', { client: 'Nomfictif Six', origine: 'Nomfictif Shop' }),
    cmd('#3217', { client: 'Nomfictif Sept', statut: 'livré', stpaie: 'Payé', tel: '01 98 76 54 32' }),
  ];
  const histo = [{ id: 'hz', tel, type_sms: 'avis', statut: 'envoyé', date_sms: hier }];
  for (const [mode, corps] of [['apercu', {}], ['actif', { dryRun: true }], ['eteint', { cmdIds: ['#3211', '#3212', '#3213', '#3214', '#3215', '#3216', '#3217'] }]]) {
    preparer(mode, commandes(), histo);
    globalThis.__FAUSSE_BASE.avis_google_recus = [{ id: 1, cmd_id: '#3216', nom_google: 'Nomfictif Google', type_match: 'certain' }];
    const r = await smsAvis(new Request('http://x/', { method: 'POST', headers: { 'x-cron-secret': ENV.INTERNAL_CRON_SECRET }, body: JSON.stringify(corps) }));
    const texte = await r.text(); const j = JSON.parse(texte);
    const quoi = mode + ' ' + JSON.stringify(corps);
    assert.doesNotMatch(texte, /Nomfictif|0612|98 76|ouvert|PAS D AVIS|deja envoye|facturée|\bportable/i, quoi + ' : ' + texte);
    for (const d of j.details) for (const k of Object.keys(d)) assert.ok(['id', 'source', 'action', 'reason', 'facture', 'surValidation'].includes(k), quoi + ' champ ' + k);
    assert.ok(j.details.length >= 5, quoi);
    for (const e of j.factureAuto.exclues) assert.match(e.motif, /^[a-z_]+$/, quoi);
  }
  const ap = JSON.parse(globalThis.__FAUSSE_BASE.parametres.find((p) => p.cle === 'facture_sms_auto_dernier_apercu')?.valeur || '{}');
  assert.ok(Array.isArray(ap.exclues ?? []));
});

// ───── revue Codex #36, 7e retour : réservation commune commande + numéro + facture ─────
test('CONCURRENCE PAR NUMÉRO : deux commandes du même numéro, deux passages ou deux appels simultanés → UN SEUL avis', async () => {
  const tel = '0687654321';
  // deux appels directs simultanés, commandes différentes, même numéro (historique vide, aucune marque)
  preparer('eteint', [cmd('#3221', { tel }), cmd('#3222', { tel: '+33 6 87 65 43 21' })]);
  const rs = await Promise.all([appelDirect({ cmdId: '#3221', type: 'avis' }), appelDirect({ cmdId: '#3222', type: 'avis' })]);
  assert.equal(envoisOvh.length, 1, JSON.stringify(rs));
  assert.equal(rs.filter((r) => r.reason === 'numero_deja_reserve').length, 1);
  // deux passages sms-avis simultanés, chacun voit les deux commandes
  preparer('actif', [cmd('#3223', { tel }), cmd('#3224', { tel })]);
  await Promise.all([passer(), passer()]);
  assert.equal(envoisOvh.length, 1, 'un seul SMS pour ce numéro');
  // la clé numéro dure 60 jours ; expirée, une autre commande peut recevoir sa demande
  preparer('eteint', [cmd('#3225', { tel })]);
  globalThis.__FAUSSE_BASE.sms_reservation.push({ cle: 'tel:687654321', expire_at: new Date(Date.now() + 86400000).toISOString() });
  let r = await appelDirect({ cmdId: '#3225', type: 'avis' });
  assert.equal(r.reason, 'numero_deja_reserve'); assert.equal(envoisOvh.length, 0);
  globalThis.__FAUSSE_BASE.sms_reservation[0].expire_at = new Date(Date.now() - 1000).toISOString();
  r = await appelDirect({ cmdId: '#3225', type: 'avis' });
  assert.equal(r.sent, true, JSON.stringify(r));
  const t = globalThis.__FAUSSE_BASE.sms_reservation.find((x) => x.cle === 'tel:687654321');
  assert.ok(Date.parse(t.expire_at) > Date.now() + 59 * 86400000, 'nouvelle clé numéro pour 60 jours');
  // refus CERTAIN : toutes les clés libérées (commande et numéro), la 2e commande du numéro peut être servie ensuite
  preparer('eteint', [cmd('#3226', { tel }), cmd('#3227', { tel })]); OVH = 'refus';
  await appelDirect({ cmdId: '#3226', type: 'avis' });
  assert.deepEqual(cles(), [], 'refus certain : rien gardé');
  OVH = 'ok';
  assert.equal((await appelDirect({ cmdId: '#3227', type: 'avis' })).sent, true);
});

test('FACTURE réservée par un autre parcours (clé facture:<commande>) : la facture n’est pas renvoyée, l’avis part seul ; migration absente : éteint inchangé', async () => {
  preparer('actif', [cmd('#3231')]);
  globalThis.__FAUSSE_BASE.sms_reservation.push({ cle: 'facture:#3231', expire_at: null });
  const r = await appelDirect({ cmdId: '#3231', type: 'avis', avecFacture: true });
  // relecture d'ensemble (9e retour) : la facture n'est pas renvoyée, mais la demande d'avis reste due → SMS d'avis SEUL
  assert.equal(r.sent, true, JSON.stringify(r)); assert.equal(r.facture, false); assert.match(r.factureMotif, /autre parcours/);
  assert.equal(envoisOvh.length, 1); assert.doesNotMatch(messages()[0], /facture/i);
  assert.deepEqual(cles(), ['avis:#3231', 'facture:#3231', 'tel:' + ligne('#3231').tel.slice(-9)]);
  // sans la 047 : l'avis seul part exactement comme avant (aucune clé), la facture jamais
  preparer('eteint', [cmd('#3232')]);
  delete globalThis.__FAUSSE_BASE.sms_reservation;
  assert.equal((await appelDirect({ cmdId: '#3232', type: 'avis' })).sent, true);
  preparer('actif', [cmd('#3234')]); delete globalThis.__FAUSSE_BASE.sms_reservation;
  const r2 = await appelDirect({ cmdId: '#3234', type: 'avis', avecFacture: true });
  assert.equal(r2.reason, 'reservation_avis_impossible'); assert.equal(envoisOvh.length, 0);
});

// ───── revue Codex #36, 8e retour : clé « facture:<commande> » partagée avec l'envoi MANUEL de JARVIS ─────
const { actionFactureSms } = await import('../functions/_shared/jarvis-facture-sms.ts');
const FA = await import('../functions/_shared/facture-auto.ts');
const { createClient: fauxClient } = await import('./outils/faux-supabase.mjs');
const sbJ = fauxClient();
let envoisJarvis = []; let JARVIS_SMS = 'ok';
const depsJarvis = () => {
  const usages = new Set();
  return { cle: 'cle-fictive-de-test', rep: (code, o) => ({ code, o }),
    consommer: async (etat) => { if (usages.has(etat)) return 'deja'; usages.add(etat); return 'ok'; },
    reserverFacture: (id) => FA.reserverFactureManuelle(sbJ, id), libererFacture: (id) => FA.libererAvis(sbJ, ['facture:' + id]),
    interne: async (nom, corps) => { await new Promise((r) => setTimeout(r, 1)); envoisJarvis.push(corps.message);
      return JARVIS_SMS === 'refus' ? { http: 502, j: { success: false } } : { http: 200, j: { success: true } }; } };
};
const jarvisFacture = async (id) => {
  const c = ligne(id); const d = depsJarvis(); const base = { ok: true };
  const ap = await actionFactureSms(c, false, base, d);
  return actionFactureSms(ligne(id), true, base, d, ap.o.autorisation);
};
const liensEnvoyes = (id) => [...envoisOvh.map((e) => e.message), ...envoisJarvis].filter((m) => String(m).includes(LIEN(Number(id.replace(/\D/g, ''))))).length;

test('FACTURE : envoi automatique et envoi manuel JARVIS simultanés → le lien part UNE seule fois (clé facture:<commande> partagée)', async () => {
  for (const ordre of [['auto', 'jarvis'], ['jarvis', 'auto']]) {
    preparer('actif', [cmd('#3301')]); envoisJarvis = []; JARVIS_SMS = 'ok';
    const appels = { auto: () => appelDirect({ cmdId: '#3301', type: 'avis', avecFacture: true }), jarvis: () => jarvisFacture('#3301') };
    const rs = await Promise.all(ordre.map((k) => appels[k]()));
    assert.equal(liensEnvoyes('#3301'), 1, ordre + ' : ' + JSON.stringify(rs));
  }
  // JARVIS d'abord : l'automatique ne renvoie pas la facture
  preparer('actif', [cmd('#3302')]); envoisJarvis = [];
  assert.equal((await jarvisFacture('#3302')).code, 200);
  const r = await appelDirect({ cmdId: '#3302', type: 'avis', avecFacture: true });
  assert.equal(r.sent, true); assert.equal(r.facture, false); assert.equal(liensEnvoyes('#3302'), 1, 'le lien n’est pas renvoyé, l’avis part seul');
  // automatique d'abord : JARVIS refuse (409), rien ne part
  preparer('actif', [cmd('#3303')]); envoisJarvis = [];
  assert.equal((await appelDirect({ cmdId: '#3303', type: 'avis', avecFacture: true })).sent, true);
  const j = await jarvisFacture('#3303');
  assert.equal(j.code, 409); assert.match(j.o.erreur, /déjà envoyée ou en cours/); assert.equal(envoisJarvis.length, 0);
});

test('FACTURE manuelle JARVIS : refus certain = clé libérée ; migration absente = comme avant ; réservation en panne = 503 sans envoi', async () => {
  preparer('actif', [cmd('#3311')]); envoisJarvis = []; JARVIS_SMS = 'refus';
  assert.equal((await jarvisFacture('#3311')).code, 502);
  assert.deepEqual(cles(), [], 'refus certain : clé facture libérée');
  JARVIS_SMS = 'ok';
  assert.equal((await appelDirect({ cmdId: '#3311', type: 'avis', avecFacture: true })).facture, true, 'la facture part ensuite par le parcours automatique');
  preparer('eteint', [cmd('#3312')]); envoisJarvis = []; delete globalThis.__FAUSSE_BASE.sms_reservation;
  assert.equal((await jarvisFacture('#3312')).code, 200, '047 non appliquée : comportement d’avant'); assert.equal(envoisJarvis.length, 1);
  preparer('eteint', [cmd('#3313')]); envoisJarvis = []; globalThis.__PANNES = ['rpc:reserver_sms'];
  const r = await jarvisFacture('#3313');
  assert.equal(r.code, 503); assert.equal(envoisJarvis.length, 0);
});

// ───── revue Codex #36, 9e retour ─────
test('ORDRE DE MISE EN SERVICE : « actif » sans attestation de la remise à niveau de JARVIS → AUCUNE facture (avis seul), avec → facture', async () => {
  for (const valeur of [undefined, '', 'oui', 'reservation-facture-v0', 'RESERVATION-FACTURE-V1']) {
    preparer('actif', [cmd('#3401')], [], false);
    if (valeur !== undefined) globalThis.__FAUSSE_BASE.parametres.push({ cle: 'facture_sms_jarvis_a_jour', valeur });
    const { j } = await passer();
    assert.equal(j.factureAuto.jarvisAJour, false, String(valeur));
    assert.equal(j.factureAuto.envoyees, 0, String(valeur)); assert.equal(envoisOvh.length, 1, 'le SMS d’avis part seul');
    assert.doesNotMatch(messages()[0], /facture/i);
    assert.deepEqual(j.factureAuto.exclues, [{ id: '#3401', motif: 'jarvis_non_a_jour' }]);
    assert.equal(appelsInternes[0].avecFacture, undefined);
    // send-cmd-sms refuse aussi d'ajouter la facture (vérification indépendante)
    preparer('actif', [cmd('#3402')], [], false);
    if (valeur !== undefined) globalThis.__FAUSSE_BASE.parametres.push({ cle: 'facture_sms_jarvis_a_jour', valeur });
    const r = await appelDirect({ cmdId: '#3402', type: 'avis', avecFacture: true });
    assert.equal(r.sent, true); assert.equal(r.facture, false); assert.match(r.factureMotif, /JARVIS pas encore à jour/);
  }
  preparer('actif', [cmd('#3403')]);   // attestation exacte posée
  const { j } = await passer();
  assert.equal(j.factureAuto.jarvisAJour, true); assert.equal(j.factureAuto.envoyees, 1);
});

test('HISTORIQUE et casse : une ligne au lien de casse différente puis la ligne exacte → facture déjà envoyée (recherche et vérification cohérentes)', async () => {
  const lien = LIEN(3411);
  const h = [{ id: 'a1', tel: '0699999997', type_sms: 'jarvis', statut: 'envoyé', date_sms: '2026-11-01', msg: 'Facture : ' + lien.toUpperCase() },
    { id: 'a2', tel: '0699999997', type_sms: 'jarvis', statut: 'envoyé', date_sms: '2026-11-02', msg: 'Facture : ' + lien }];
  preparer('actif', [cmd('#3411')], h);
  const { j } = await passer();
  assert.deepEqual(j.factureAuto.exclues, [{ id: '#3411', motif: 'deja_envoyee_historique' }]);
  for (const m of messages()) assert.doesNotMatch(m, /facture/i);
  preparer('actif', [cmd('#3412')], [{ ...h[0], msg: 'Facture : ' + LIEN(3412).toUpperCase() }, { ...h[1], msg: 'Facture : ' + LIEN(3412) }]);
  const r = await appelDirect({ cmdId: '#3412', type: 'avis', avecFacture: true });
  assert.equal(r.facture, false); assert.match(r.factureMotif, /historique/);
});
