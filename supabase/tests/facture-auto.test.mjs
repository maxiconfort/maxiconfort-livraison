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

test('aperçu / dryRun : détails RECONSTRUITS depuis une liste blanche, facture et motifs CODÉS (aucun texte libre)', () => {
  const d = F.detailsApercu([
    { id: '#1', source: 'livraison', action: 'would_send', client: 'Nom Fictif', to: '0600000000', facture: 'exclue:marketplace' },
    { id: '#2', source: 'reprise', action: 'skip_avis_google_deja_recu', nomGoogle: 'Nom Google Fictif', tel: '0700000000', motif: 'm', dateAvis: '2026-01-01' },
    { id: '#3', action: 'skip_doublon_numero', motif: 'avis deja envoye a ce numero 0612345678', transporteur: 'X', surValidation: true, cloture: '2026-01-01' },
    { id: '#4', action: 'would_send', facture: 'exclue : facturée par Client Nomfictif' }]);
  assert.deepEqual(d, [{ id: '#1', source: 'livraison', action: 'would_send', facture: 'exclue:marketplace' },
    { id: '#2', source: 'reprise', action: 'skip_avis_google_deja_recu' }, { id: '#3', action: 'skip_doublon_numero', surValidation: true },
    { id: '#4', action: 'would_send', facture: 'autre' }]);
  const motifs = { 'commande annulée': 'annulee', 'non livrée (en-route)': 'non_livree', 'non payée (Partiel)': 'non_payee', 'facturée par Amazon': 'marketplace',
    'facture déjà envoyée par SMS': 'deja_envoyee', 'facture déjà envoyée par SMS (historique)': 'deja_envoyee_historique',
    'un SAV n’a pas de facture propre : envoyer celle de la commande d’origine': 'sav', 'commande sans lien de facture (pas de jeton de suivi)': 'sans_jeton',
    'le numéro de cette commande n’est pas un portable (06 / 07) ou il est invalide : un fixe ne reçoit pas les SMS, la facture ne partirait pas': 'pas_portable',
    'pas de numéro de téléphone sur cette commande : impossible d’envoyer la facture par SMS': 'sans_telephone',
    'texte facture + avis trop long (plus de 2 SMS)': 'texte_trop_long', 'historique SMS illisible': 'lecture_illisible', 'Client Nomfictif 0612345678': 'autre' };
  for (const [m, c] of Object.entries(motifs)) assert.equal(F.codeMotif(m), c, m);
  for (const c of Object.values(motifs)) assert.ok(F.CODES_MOTIF_CONNUS.includes(c));
});

test('réservation commune des SMS d’avis : réservée / déjà prise / fonction absente AVÉRÉE / toute autre erreur = indisponible ; libération confirmée seulement', async () => {
  let appel = null;
  const sb = (r) => ({ rpc: async (nom, args) => { appel = { nom, args }; if (r instanceof Error) throw r; return r; } });
  // 7e retour : clés commande (définitive), facture (définitive, si ajoutée), numéro (60 j, 9 derniers chiffres)
  assert.deepEqual(F.clesAvis('#1', '+33 6 12 34 56 78', true), { cles: ['avis:#1', 'facture:#1', 'tel:612345678'], jours: [null, null, 60] });
  assert.deepEqual(F.clesAvis('#1', '0612', false), { cles: ['avis:#1'], jours: [null] }, 'numéro sans 9 chiffres : pas de clé numéro');
  assert.deepEqual(await F.reserverAvis(sb({ data: { reserve: true }, error: null }), '#1', true, '0612345678'), { etat: 'reserve', cles: ['avis:#1', 'facture:#1', 'tel:612345678'] });
  assert.deepEqual(appel, { nom: 'reserver_sms', args: { p_cles: ['avis:#1', 'facture:#1', 'tel:612345678'], p_jours: [null, null, 60] } });
  for (const cle of ['avis', 'facture', 'tel']) assert.deepEqual(await F.reserverAvis(sb({ data: { reserve: false, cle }, error: null }), '#1', false, ''), { etat: 'deja', cle });
  assert.deepEqual(await F.reserverAvis(sb({ data: { reserve: false, cle: 'autre chose' }, error: null }), '#1', false, ''), { etat: 'deja', cle: 'avis' });
  assert.deepEqual(await F.reserverAvis(sb({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }), '#1', false, ''), { etat: 'absente' });
  assert.deepEqual(await F.reserverAvis(sb({ data: null, error: { code: '42883', message: 'function does not exist' } }), '#1', false, ''), { etat: 'absente' });
  assert.deepEqual(await F.reserverAvis(sb({ data: null, error: { message: 'Could not find the function public.reserver_sms(p_cles, p_jours) in the schema cache' } }), '#1', false, ''), { etat: 'absente' });
  for (const r of [{ data: null, error: { code: '42501', message: 'Could not find the function (permission)' } }, { data: null, error: { code: '08006', message: 'connexion' } },
    { data: null, error: { message: 'base HS' } }, { data: { autre: 1 }, error: null }, { data: null, error: null }, new Error('réseau')]) {
    assert.equal((await F.reserverAvis(sb(r), '#1', false, '')).etat, 'indisponible', JSON.stringify(r));
  }
  assert.equal((await F.reserverAvis({}, '#1', false, '')).etat, 'indisponible', 'client sans rpc');
  assert.equal(await F.libererAvis(sb({ data: 2, error: null }), ['avis:#1', 'tel:612345678']), true);
  assert.deepEqual(appel, { nom: 'liberer_sms', args: { p_cles: ['avis:#1', 'tel:612345678'] } });
  assert.equal(await F.libererAvis(sb({ data: 1, error: null }), ['avis:#1', 'tel:612345678']), false, 'une clé non libérée');
  assert.equal(await F.libererAvis(sb({ data: null, error: { message: 'x' } }), ['avis:#1']), false);
  assert.equal(await F.libererAvis(sb(new Error('x')), ['avis:#1']), false);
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
  assert.doesNotMatch(actif, /\b(update\s+public\.|drop|truncate|alter\s+table\s+public\.(?!sms_reservation))/i, 'aucune modification de l’existant');
  assert.deepEqual([...actif.matchAll(/\bcreate\b[^(;]*/gi)].map((m) => m[0].replace(/\s+/g, ' ').trim()),
    ['create table if not exists public.sms_reservation', 'create or replace function public.reserver_sms', 'create or replace function public.liberer_sms'], 'seuls objets créés');
  assert.deepEqual([...actif.matchAll(/\bdelete from ([\w.]+)/gi)].map((m) => m[1]), ['public.sms_reservation'], 'seule suppression : la réservation, dans liberer_sms');
  assert.match(actif, /cle\s+text\s+primary key/, 'une seule réservation par clé (clé primaire)');
  assert.match(actif, /on conflict \(cle\) do update set expire_at = excluded\.expire_at, cree_at = now\(\)\s+where public\.sms_reservation\.expire_at is not null and public\.sms_reservation\.expire_at <= now\(\)/, 'seule une clé EXPIRÉE est reprise');
  assert.match(actif, /order by c loop/, 'clés prises dans un ordre fixe (pas d’interblocage)');
  assert.match(actif, /alter table public\.sms_reservation enable row level security/);
  assert.match(actif, /revoke all on table public\.sms_reservation from public, anon, authenticated/);
  for (const f of ['reserver_sms\\(text\\[\\], integer\\[\\]\\)', 'liberer_sms\\(text\\[\\]\\)']) {
    assert.match(actif, new RegExp('revoke all on function public\\.' + f + ' from public, anon, authenticated'));
    assert.match(actif, new RegExp('grant execute on function public\\.' + f + ' to service_role;'));
  }
  assert.doesNotMatch(actif, /grant [^;]* to (anon|authenticated|public)/i);
  assert.match(sql, /RETOUR ARRIÈRE[\s\S]*update public\.parametres set valeur = 'eteint'[\s\S]*delete from public\.parametres where cle in \('facture_sms_auto', 'facture_sms_auto_dernier_apercu', 'facture_sms_jarvis_a_jour'\)/);
  // 9e retour : la migration ne pose JAMAIS l'attestation de JARVIS (seulement documentée dans MISE EN SERVICE)
  assert.doesNotMatch(actif, /facture_sms_jarvis_a_jour|reservation-facture-v1/);
  assert.match(sql, /MISE EN SERVICE[\s\S]*jarvis-action[\s\S]*'facture_sms_jarvis_a_jour', 'reservation-facture-v1'[\s\S]*valeur = 'actif'/, 'attestation AVANT actif');
  const F2 = F;
  assert.equal(F2.jarvisAJour('reservation-facture-v1'), true);
  for (const v of [undefined, null, '', 'oui', 'RESERVATION-FACTURE-V1', 'reservation-facture-v2']) assert.equal(F2.jarvisAJour(v), false, String(v));
  assert.deepEqual(F2.reglagesFacture([{ cle: 'facture_sms_auto', valeur: 'actif' }]), { mode: 'actif', jarvis: false });
  assert.deepEqual(F2.reglagesFacture([{ cle: 'facture_sms_auto', valeur: 'actif' }, { cle: 'facture_sms_jarvis_a_jour', valeur: 'reservation-facture-v1' }]), { mode: 'actif', jarvis: true });
  assert.deepEqual(F2.reglagesFacture(null), { mode: 'eteint', jarvis: false });
  // 9e retour : comparaison du lien sans la casse, comme ILIKE
  assert.match(F2.motifHistorique([{ msg: 'x ' + 'HTTPS://LIVRAISON.MAXICONFORT.FR/FACTURE.HTML?T=ABC', statut: 'envoyé' }], 'https://livraison.maxiconfort.fr/facture.html?t=abc'), /historique/);
});

test('lecture ciblée (revue Codex #36, 6e retour) : UN appel, total exact ; tronquée, total inconnu, erreur = refus ; numéro retrouvé par ses 9 derniers chiffres', async () => {
  globalThis.Deno ??= { env: { get: () => undefined } };
  const LC = await import('../functions/_shared/lecture-ciblee.ts');
  const q = (rep) => ({ lim: null, limit(n) { this.lim = n; return Promise.resolve(typeof rep === 'function' ? rep(n) : rep); } });
  assert.deepEqual((await LC.lireEnUneFois(q({ data: [{ id: 1 }, { id: 2 }], error: null, count: 2 }))).lignes, [{ id: 1 }, { id: 2 }]);
  const qq = q({ data: [], error: null, count: 0 }); await LC.lireEnUneFois(qq); assert.equal(qq.lim, LC.LIMITE_CIBLEE, 'plafond demandé');
  assert.match((await LC.lireEnUneFois(q({ data: [{ id: 1 }], error: null, count: 3 }))).erreur, /tronquée/);
  assert.match((await LC.lireEnUneFois(q({ data: [{ id: 1 }], error: null, count: null }))).erreur, /inconnu/);
  assert.match((await LC.lireEnUneFois(q({ data: null, error: { message: 'panne' }, count: null }))).erreur, /panne/);
  assert.match((await LC.lireEnUneFois({ limit() { throw new Error('réseau'); } })).erreur, /réseau/);
  const re = (tel) => new RegExp(LC.motifNumero(tel).split(String.fromCharCode(92) + 'D').join('[^0-9]'));
  for (const t of ['0612345678', '+33 6 12 34 56 78', '06.12.34.56.78', '0033612345678']) assert.ok(re('0612345678').test(t), t);
  assert.ok(!re('0612345678').test('0612345679'));
  assert.ok(!re('0612345678').test('06123456780'), 'ancré sur la fin');
  assert.equal(LC.motifNumero('0612'), '');
});

test('filtre des SAV (8e retour) : toute note que indexerSav rattache à la commande est retenue par le motif ILIKE (sur-ensemble)', async () => {
  const LC = await import('../functions/_shared/lecture-ciblee.ts');
  const { indexerSav } = await import('../functions/_shared/avis-garde.ts');
  // ILIKE simulé fidèlement : « \x » = caractère x littéral, « % » = n'importe quoi, « _ » = un caractère, insensible à la casse
  const BS = String.fromCharCode(92);
  const litteral = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, (m) => BS + m);
  const ilike = (motif, texte) => { let re = ''; for (let i = 0; i < motif.length; i++) { const ch = motif[i];
    if (ch === BS) re += litteral(motif[++i]); else if (ch === '%') re += '[^]*'; else if (ch === '_') re += '[^]'; else re += litteral(ch); }
    return new RegExp('^' + re + '$', 'i').test(texte); };
  const formes = (n) => ['cmd origine #' + n, 'CMD ORIGINE # ' + n, 'origine #' + n + '.', '(#' + n + ')', 'voir #' + n + ', puis #999', 'SAV de la commande #' + n + '\nretour', '#\t' + n, 'Cmd #' + n + ' et site #5555'];
  for (const id of ['#123', '#3301', '#456789', '#sav12', '#SAV12']) {
    const n = id.slice(1); const motif = LC.motifSavCommande(id);
    for (const instr of formes(n)) {
      const lie = indexerSav([{ id: '#SAV900', statut: 'en-route', instr }]).has(id.toUpperCase());
      if (lie) assert.ok(ilike(motif, instr), id + ' / ' + JSON.stringify(instr) + ' : rattachée par indexerSav mais pas retenue par ' + motif);
    }
  }
  assert.ok(formes('3301').every((f) => indexerSav([{ id: '#SAV900', statut: 'en-route', instr: f }]).has('#3301') || /site #/.test(f)), 'les formes usuelles sont bien rattachées');
  assert.equal(LC.motifSavCommande(''), '');
  assert.equal(LC.motifSavCommande('#1_2%3'), '%1' + BS + '_2' + BS + '%3%', 'jokers échappés');
  assert.ok(ilike(LC.motifSavCommande('#1_2%3'), 'x #1_2%3 y') && !ilike(LC.motifSavCommande('#1_2%3'), 'x #1a2b3 y'), 'jokers pris littéralement');
});
