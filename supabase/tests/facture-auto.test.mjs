// Tests unitaires de supabase/functions/_shared/facture-auto.ts (facture automatique par SMS après livraison, migration 047).
// Lancer : node --test supabase/tests/facture-auto.test.mjs
// VALEURS FICTIVES uniquement (dépôt PUBLIC) : aucun client, aucun numéro, aucun prix réel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

globalThis.Deno ??= { env: { get: () => undefined } }; // ovh-sms.ts lit ses réglages à l'import (aucun secret ici)
const F = await import('../functions/_shared/facture-auto.ts');
const { mesureSms } = await import('../functions/_shared/jarvis-action-logique.ts');

const JETON = '0123abcd-0000-4000-8000-00000000beef'; // forme d'un jeton de l'appli (UUID), fictif
const LIEN = 'https://livraison.maxiconfort.fr/facture.html?t=' + JETON;
const LIEN_AVIS = 'https://g.page/r/exemple-fictif/review';
const cmd = (o = {}) => ({ id: '#2000', client: 'Client Fictif', tel: '06 00 00 00 00', statut: 'livré', stpaie: 'Payé', tracking_token: JETON,
  origine: 'LeBonCoin', paie: 'Espèces', mode_paie: '', payment_source: '', sms_envoyes: [], ...o });

test('interrupteur : seules les valeurs exactes allument quelque chose ; tout le reste = éteint', () => {
  assert.equal(F.modeFacture('actif'), 'actif');
  assert.equal(F.modeFacture(' ACTIF '), 'actif');
  assert.equal(F.modeFacture('apercu'), 'apercu');
  assert.equal(F.modeFacture('aperçu'), 'apercu');
  for (const v of ['eteint', '', null, undefined, '1', 'oui', 'true', 'on', 'actif!', 'actifs']) assert.equal(F.modeFacture(v), 'eteint', String(v));
});

test('commande livrée, payée, portable, jeton : admissible avec SON lien', () => {
  const a = F.admissibiliteFacture(cmd());
  assert.equal(a.ok, true);
  assert.equal(a.lien, LIEN);
  assert.equal(F.admissibiliteFacture(cmd({ tel: '+33 7 00 00 00 00' })).ok, true);
});

test('exclusions : annulée, non livrée, non payée, SAV, sans jeton, sans portable', () => {
  const motif = (o) => { const a = F.admissibiliteFacture(cmd(o)); assert.equal(a.ok, false, JSON.stringify(o)); return a.motif; };
  assert.match(motif({ statut: 'annulé' }), /annulée/);
  assert.match(motif({ statut: 'en-route' }), /non livrée/);
  assert.match(motif({ stpaie: 'Non payé' }), /non payée/);
  assert.match(motif({ stpaie: '' }), /non payée/);
  assert.match(motif({ stpaie: 'Partiel' }), /non payée/);
  assert.match(motif({ id: '#SAV1234567' }), /SAV/);
  assert.match(motif({ tracking_token: '' }), /jeton/);
  assert.match(motif({ tel: '' }), /téléphone/);
  assert.match(motif({ tel: '01 00 00 00 00' }), /portable/);
  assert.match(motif({ tel: '09 00 00 00 00' }), /portable/);
  assert.match(motif({ tel: '06 00 00 00' }), /portable/);
  assert.equal(F.admissibiliteFacture(null).ok, false);
});

test('marketplaces qui facturent elles-mêmes : exclues par origine, mode de paiement ou source ; Leboncoin et le site restent', () => {
  for (const o of [{ origine: 'TikTok Shop' }, { origine: 'Amazon' }, { origine: 'cdiscount' }, { origine: 'ManoMano' }, { paie: 'TikTok Shop' },
    { paie: 'Manomano' }, { paie: 'Autre plateforme' }, { mode_paie: 'Fnac Darty' }, { payment_source: 'TIKTOK' },
    // revue Codex #36 (2e retour) : la liste vaut aussi pour payment_source
    { payment_source: 'Amazon' }, { payment_source: 'AMAZON' }, { payment_source: 'cdiscount' }, { payment_source: 'FNAC_DARTY' },
    { payment_source: 'tiktok_shop' }, { payment_source: 'ManoMano' }, { payment_source: 'Rue-du-Commerce' }, { origine: 'fnac-darty' }]) {
    const a = F.admissibiliteFacture(cmd(o));
    assert.equal(a.ok, false, JSON.stringify(o));
    assert.match(a.motif, /facturée par/);
  }
  for (const o of [{ origine: 'LeBonCoin' }, { origine: 'Site Maxiconfort' }, { origine: 'Appel direct' }, { paie: 'LeBonCoin' }, { payment_source: 'LEBONCOIN' }, { origine: 'TikTok Ads' }]) {
    assert.equal(F.admissibiliteFacture(cmd(o)).ok, true, JSON.stringify(o));
  }
});

test('une seule fois : marque « facture » de sms_envoyes (même indéterminée) ou lien déjà dans l’historique', () => {
  assert.match(F.admissibiliteFacture(cmd({ sms_envoyes: [{ type: 'facture', at: 'x' }] })).motif, /déjà envoyée/);
  assert.match(F.admissibiliteFacture(cmd({ sms_envoyes: [{ type: 'facture', at: 'x', indetermine: true }] })).motif, /déjà envoyée/);
  assert.equal(F.admissibiliteFacture(cmd({ sms_envoyes: [{ type: 'veille' }, { type: 'depart' }] })).ok, true);
  assert.match(F.motifHistorique(['Bonjour, voici la facture de votre commande 2000 : ' + LIEN + '\nMaxiconfort'], LIEN), /historique/);
  assert.equal(F.motifHistorique(['autre SMS', null, 'facture.html?t=autre-jeton-0000'], LIEN), null);
});

test('historique : un échec CERTAIN ne compte pas comme facture envoyée ; envoyé, indéterminé, statut vide ou inconnu comptent', () => {
  const msg = 'Bonjour, merci pour votre confiance. Votre facture Maxiconfort : ' + LIEN;
  assert.equal(F.motifHistorique([{ msg, statut: 'échec' }], LIEN), null);
  assert.equal(F.motifHistorique([{ msg, statut: 'echec' }], LIEN), null);
  for (const statut of ['envoyé', 'indéterminé (peut-être parti)', '', null, undefined, 'inconnu', 'Échec', ' échec']) {
    assert.match(F.motifHistorique([{ msg, statut }], LIEN), /historique/, 'compte (prudence) : ' + String(statut));
  }
  assert.match(F.motifHistorique([{ msg, statut: 'échec' }, { msg, statut: 'indéterminé (peut-être parti)' }], LIEN), /historique/);
  assert.equal(F.echecCertainHistorique('indéterminé (peut-être parti)'), false);
  assert.equal(F.echecCertainHistorique('échec'), true);
  // revue Codex #36 (3e retour) : le MÊME ensemble sert au filtre en base (avant la limite) : recherche exhaustive
  assert.equal(F.ORS_STATUTS_QUI_COMPTENT, 'statut.is.null,statut.not.in.("échec","echec")');
});

test('aperçu / dryRun : les détails sont renvoyés sans nom, téléphone ni nom Google', () => {
  const d = F.detailsSansClient([{ id: '#1', action: 'would_send', client: 'Nom Fictif', to: '0600000000', facture: 'inclurait' },
    { id: '#2', action: 'skip_avis_google_deja_recu', nomGoogle: 'Nom Google Fictif', tel: '0700000000', motif: 'm' }]);
  assert.deepEqual(d, [{ id: '#1', action: 'would_send', facture: 'inclurait' }, { id: '#2', action: 'skip_avis_google_deja_recu', motif: 'm' }]);
});

test('réservation commune des SMS d’avis : réservée / déjà prise / fonction absente AVÉRÉE / toute autre erreur = indisponible ; libération confirmée seulement', async () => {
  let appel = null;
  const sb = (r) => ({ rpc: async (nom, args) => { appel = { nom, args }; if (r instanceof Error) throw r; return r; } });
  assert.deepEqual(await F.reserverAvis(sb({ data: { reserve: true }, error: null }), '#1', true), { etat: 'reserve' });
  assert.deepEqual(appel, { nom: 'reserver_avis_sms', args: { p_cmd: '#1', p_facture: true } });
  await F.reserverAvis(sb({ data: { reserve: true }, error: null }), '#1', false);
  assert.equal(appel.args.p_facture, false);
  assert.deepEqual(await F.reserverAvis(sb({ data: { reserve: false }, error: null }), '#1', false), { etat: 'deja' });
  assert.deepEqual(await F.reserverAvis(sb({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }), '#1', false), { etat: 'absente' });
  assert.deepEqual(await F.reserverAvis(sb({ data: null, error: { code: '42883', message: 'function does not exist' } }), '#1', false), { etat: 'absente' });
  assert.deepEqual(await F.reserverAvis(sb({ data: null, error: { message: 'Could not find the function public.reserver_avis_sms(p_cmd, p_facture) in the schema cache' } }), '#1', false), { etat: 'absente' });
  for (const r of [{ data: null, error: { code: '42501', message: 'Could not find the function (permission)' } }, { data: null, error: { code: '08006', message: 'connexion' } },
    { data: null, error: { message: 'base HS' } }, { data: { autre: 1 }, error: null }, { data: null, error: null }, new Error('réseau')]) {
    assert.equal((await F.reserverAvis(sb(r), '#1', false)).etat, 'indisponible', JSON.stringify(r));
  }
  assert.equal((await F.reserverAvis({}, '#1', false)).etat, 'indisponible', 'client sans rpc');
  assert.equal(await F.libererAvis(sb({ data: true, error: null }), '#1'), true);
  assert.deepEqual(appel, { nom: 'liberer_avis_sms', args: { p_cmd: '#1' } });
  assert.equal(await F.libererAvis(sb({ data: false, error: null }), '#1'), false);
  assert.equal(await F.libererAvis(sb({ data: null, error: { message: 'x' } }), '#1'), false);
  assert.equal(await F.libererAvis(sb(new Error('x')), '#1'), false);
});

test('texte facture + avis : deux lignes, sans accent, lien de la facture puis lien d’avis, 2 SMS au plus', () => {
  const t = F.texteAvisFacture('Mme Éloïse Fictive', LIEN, LIEN_AVIS);
  assert.equal(t.texte, 'Bonjour Eloise, merci pour votre confiance. Votre facture Maxiconfort : ' + LIEN + '\nVotre avis nous aide beaucoup : ' + LIEN_AVIS);
  assert.equal(t.sms, 2, 'deux liens = deux SMS');
  assert.equal(mesureSms(t.texte).codage, 'GSM-7');
  assert.ok(t.texte.indexOf(LIEN) < t.texte.indexOf(LIEN_AVIS));
});

test('prénom : civilité retirée, caractères spéciaux retirés, nom absent ou trop long = sans prénom ou coupé', () => {
  assert.equal(F.prenomSms('M. Jean-Pierre Fictif'), 'Jean-Pierre');
  assert.equal(F.prenomSms('Madame Zoé'), 'Zoe');
  assert.equal(F.prenomSms('😀 Test'), 'Test', 'emoji retiré');
  assert.equal(F.prenomSms('😀Test'), 'Test', 'emoji collé retiré');
  assert.equal(F.prenomSms('- Test'), 'Test', 'signe isolé en tête sauté');
  assert.equal(F.prenomSms('Mme 😀 Zoé'), 'Zoe');
  assert.equal(F.prenomSms('😀'), '');
  assert.equal(F.prenomSms('😀 - 123'), '', 'aucun mot avec une lettre');
  assert.match(F.texteAvisFacture('😀 Test', LIEN, LIEN_AVIS).texte, /^Bonjour Test, merci/);
  assert.equal(F.prenomSms(''), '');
  assert.equal(F.prenomSms('A'.repeat(50)).length, 20);
  assert.match(F.texteAvisFacture('', LIEN, LIEN_AVIS).texte, /^Bonjour, merci/);
  assert.match(F.texteAvisFacture('{}[]', LIEN, LIEN_AVIS).texte, /^Bonjour, merci/, 'jamais de caractère d’extension GSM dans le prénom');
});

test('texte trop long : refus (le SMS d’avis partira seul), jamais plus de 2 SMS', () => {
  const r = F.texteAvisFacture('Fictif', LIEN, 'https://exemple.test/' + 'a'.repeat(200));
  assert.ok('erreur' in r);
  assert.match(r.erreur, /trop long/);
});

test('marques posées après envoi : avis + facture, indéterminé noté', () => {
  assert.deepEqual(F.marquesAvisFacture('T'), [{ type: 'avis', at: 'T', facture: true }, { type: 'facture', at: 'T', canal: 'avis' }]);
  assert.deepEqual(F.marquesAvisFacture('T', true).map((m) => m.indetermine), [true, true]);
});

test('migration 047 : interrupteur ÉTEINT par défaut, valeur existante jamais écrasée, réservation atomique serveur seulement, retour arrière fourni', () => {
  const sql = fs.readFileSync(new URL('../migrations/047_facture_sms_auto.sql', import.meta.url), 'utf8');
  const actif = sql.split(/\r?\n/).map((l) => l.replace(/--.*$/, '')).join('\n');
  assert.match(actif, /insert into public\.parametres \(cle, valeur\) values\s+\('facture_sms_auto', 'eteint'\)/);
  assert.match(actif, /on conflict \(cle\) do nothing/);
  assert.doesNotMatch(actif, /'actif'|'apercu'/, 'la migration n’allume jamais rien');
  assert.doesNotMatch(actif, /\b(update|drop|truncate|alter\s+table\s+public\.(?!sms_avis_envoi))\b/i, 'aucune modification de l’existant');
  assert.deepEqual([...actif.matchAll(/\bcreate\b[^(;]*/gi)].map((m) => m[0].replace(/\s+/g, ' ').trim()),
    ['create table if not exists public.sms_avis_envoi', 'create or replace function public.reserver_avis_sms', 'create or replace function public.liberer_avis_sms'], 'seuls objets créés');
  assert.deepEqual([...actif.matchAll(/\bdelete from ([\w.]+)/gi)].map((m) => m[1]), ['public.sms_avis_envoi'], 'seule suppression : la réservation, dans liberer_avis_sms');
  assert.match(actif, /cmd_id\s+text\s+primary key/, 'une seule réservation par commande (clé primaire)');
  assert.match(actif, /on conflict \(cmd_id\) do nothing/);
  assert.match(actif, /alter table public\.sms_avis_envoi enable row level security/);
  assert.match(actif, /revoke all on table public\.sms_avis_envoi from public, anon, authenticated/);
  for (const f of ['reserver_avis_sms\\(text, boolean\\)', 'liberer_avis_sms\\(text\\)']) {
    assert.match(actif, new RegExp('revoke all on function public\\.' + f + ' from public, anon, authenticated'));
    assert.match(actif, new RegExp('grant execute on function public\\.' + f + ' to service_role;'));
  }
  assert.doesNotMatch(actif, /grant [^;]* to (anon|authenticated|public)/i);
  assert.match(sql, /RETOUR ARRIÈRE[\s\S]*update public\.parametres set valeur = 'eteint'[\s\S]*delete from public\.parametres where cle in \('facture_sms_auto', 'facture_sms_auto_dernier_apercu'\)/);
});

test('lecture complète et cohérente (revue Codex #36, 4e et 5e retours) : curseur sur la clé, total vérifié à chaque page et à la fin, mutation entre pages = reprise puis refus', async () => {
  const { lireComplet } = await import('../functions/_shared/lecture-complete.ts');
  // fausse table : plafond par réponse, compte exact (filtré par le curseur), crochet appelé AVANT chaque lecture
  const table = (lignes, o = {}) => {
    let appels = 0;
    const base = () => { const q = { gtv: undefined, lim: 1000,
      gt(c, v) { this.gtv = v; return this; }, order() { return this; }, limit(n) { this.lim = n; return this; },
      then(ok, ko) { try { appels++; o.avant?.(appels, lignes); if (o.panne) return Promise.resolve({ data: null, error: { message: 'panne' }, count: null }).then(ok, ko);
        const tri = [...lignes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).filter((r) => q.gtv === undefined || r.id > q.gtv);
        const data = (o.doublon && q.gtv !== undefined ? [tri[0] && lignes.find((r) => r.id === q.gtv)].filter(Boolean) : []).concat(tri.slice(0, Math.min(q.lim, o.max || 1000)));
        return Promise.resolve({ data, error: null, count: o.sansCompte ? null : tri.length }).then(ok, ko); } catch (e) { return Promise.reject(e).then(ok, ko); } } };
      return q; };
    return { base, appels: () => appels };
  };
  const L7 = () => Array.from({ length: 7 }, (_, i) => ({ id: i + 1 }));
  assert.deepEqual((await lireComplet(table(L7(), { max: 3 }).base, 'id', 1000)).lignes.map((r) => r.id), [1, 2, 3, 4, 5, 6, 7], 'plafond du service plus petit que la page');
  assert.equal((await lireComplet(table(L7()).base, 'id', 2)).lignes.length, 7);
  assert.match((await lireComplet(table(L7(), { sansCompte: true }).base)).erreur, /inconnu/);
  assert.match((await lireComplet(table(L7(), { panne: true }).base)).erreur, /panne/);
  assert.match((await lireComplet(() => { throw new Error('réseau'); })).erreur, /réseau/);
  // insertion AVANT le curseur entre deux pages (cas reproduit par la revue native) : détectée par le total final, reprise réussie
  let fait = false;
  const t1 = table([{ id: 2 }, { id: 3 }], { max: 1, avant: (n, l) => { if (n === 2 && !fait) { fait = true; l.push({ id: 1 }); } } });
  const r1 = await lireComplet(t1.base, 'id', 1);
  assert.deepEqual(r1.lignes.map((r) => r.id), [1, 2, 3], 'reprise depuis le début, la ligne insérée est lue');
  // insertion APRÈS le curseur : détectée par le compte de la page suivante
  fait = false;
  const r2 = await lireComplet(table([{ id: 1 }, { id: 2 }], { max: 1, avant: (n, l) => { if (n === 2 && !fait) { fait = true; l.push({ id: 9 }); } } }).base, 'id', 1);
  assert.deepEqual(r2.lignes.map((r) => r.id), [1, 2, 9]);
  // suppression entre pages (même nombre si une autre ligne arrive) : remplacement d'une ligne lue → total final identique mais
  // compte de page différent → reprise
  fait = false;
  const r3 = await lireComplet(table([{ id: 1 }, { id: 2 }, { id: 3 }], { max: 1, avant: (n, l) => { if (n === 2 && !fait) { fait = true; l.splice(2, 1); l.push({ id: 0 }); } } }).base, 'id', 1);
  assert.deepEqual(r3.lignes.map((r) => r.id), [0, 1, 2]);
  // la table change à CHAQUE lecture : refus après 3 essais
  let k = 100;
  const r4 = await lireComplet(table([{ id: 1 }, { id: 2 }], { max: 1, avant: (n, l) => { l.push({ id: ++k }); } }).base, 'id', 1);
  assert.match(r4.erreur, /a changé pendant la lecture/); assert.match(r4.erreur, /3 essais/);
  // ligne répétée par la base : refus (reprise puis erreur)
  assert.match((await lireComplet(table(L7(), { max: 2, doublon: true }).base, 'id', 2)).erreur, /répétée|changé/);
});
