// ════════════════════════════════════════════════════════════════════
// Edge Function : sms-avis (v2.5 — 13/10/2026)
// ════════════════════════════════════════════════════════════════════
// Tourne en CRON 1x/jour (~11h Paris) : demande d'avis Google le LENDEMAIN
// de la livraison.
//
// Scan : commandes livrees HIER (date_livraison = J-1 Paris, fenetre J-3..J-1),
//        statut="livré", tel valide, hors #SAV, NON exclues (note), pas deja
//        sollicitee (dedupe sms_envoyes type "avis").
// Pour chaque : appelle send-cmd-sms { type:"avis" }.
//
// EXCLUSION "client a risque" (v1.1) : si la note de commande (instr) contient
//   "PAS D'AVIS" / "SANS AVIS" / "NO AVIS" -> pas de demande d'avis.
//
// v2.0 (28/09/2026) : SUSPENSION PENDANT LITIGE / SAV (_shared/avis-garde.ts)
//   - bloque : litige ouvert, SAV ouvert lie (note du SAV « cmd origine #... »),
//     livraison GLS partielle ou retour (gls_livraison_etat), note PAS D'AVIS.
//   - reprise : quand litige ET SAV lies sont clos, UNE seule demande a J+2
//     apres la cloture (fenetre 3 jours) ; sms-avis-relance ne relance jamais
//     ces commandes.
//
// v2.1 (02/10/2026) : ANTI-DOUBLON DURABLE + PAIEMENT + GLS
//   - sms_envoyes est par commande : un client a plusieurs commandes recevait
//     une demande par commande. On verifie aussi sms_historique : aucune
//     demande « avis » deja envoyee a ce NUMERO depuis 60 j (et arret apres
//     3 echecs OVH en 7 j). Dans un meme passage, un numero n'est servi qu'une fois.
//   - pas de demande si stpaie != « Payé », si un colis GLS n'a jamais ete
//     scanne / livraison partielle / GLS illisible sans « livre » en base.
//
// v2.2 (13/10/2026, decision Borhen) : AUTOMATIQUE = TRANSPORTEUR RANOU SEULEMENT
//   - le passage quotidien n'envoie plus qu'aux commandes livrees par notre equipe
//     (transporteur RANOU) ; GLS et tout autre transporteur : skip_sur_validation.
//   - corps { valides: ["#1234", ...] } : envoi REEL d'UNE demande aux commandes
//     validees par Borhen (liste soumise a la main), quelle que soit la date de
//     livraison ; toutes les autres gardes restent actives (note PAS D AVIS,
//     litige, SAV, paiement, doublon par numero, relecture GLS en direct).
//   - sms-avis-relance ne relance jamais une commande hors RANOU.
//
// v2.4 (13/10/2026, decision Borhen) : AVIS GOOGLE DEJA RECU
//   - si un avis Google est rapproche avec certitude de la fiche ou du numero du client
//     (table avis_google_recus, type « certain » ou « valide »), aucune demande ne part :
//     ni automatique, ni sur liste validee (GLS). Journal : avis_relances_bloquees.
//   - la NOTE de l'avis n'est jamais lue : 1 etoile et 5 etoiles = meme arret.
//
// v2.5 (13/10/2026 au soir, decision Borhen) : VERROU DU CONTROLE GOOGLE
//   - sans controle Google reussi du jour meme (table avis_google_controles), aucune demande
//     d'avis ne part : ni automatique, ni manuelle sur liste. Alerte Telegram (une fois par
//     jour, partagee avec sms-avis-relance). Reprise au passage suivant.
//
// v2.6 (07/12/2026, migration 047) : FACTURE + AVIS (_shared/facture-auto.ts)
//   - interrupteur parametres.facture_sms_auto : 'eteint' (defaut) = rien ne change ; 'apercu' = le SMS d'avis part
//     SEUL comme avant, la reponse (factureAuto) et le reglage facture_sms_auto_dernier_apercu listent les commandes qui
//     auraient recu leur facture (numeros de commande et motifs seulement) ; 'actif' = send-cmd-sms { avecFacture:true }
//     ajoute la facture au SMS d'avis (2 SMS au plus) apres avoir RELU la commande et l'interrupteur.
//   - la facture n'est evaluee que pour une commande qui recoit sa demande d'avis aujourd'hui (toutes les gardes ci-dessus
//     passees) ; exclusions propres : non payee, annulee, SAV, marketplace qui facture elle-meme, sans portable 06/07,
//     facture deja envoyee par SMS (sms_envoyes OU lien deja dans sms_historique). Historique illisible en mode actif :
//     la commande est REPORTEE au passage suivant (fenetre de 3 jours), jamais envoyee sans la verification.
//   - 'actif' n'ajoute la facture que si l'attestation facture_sms_jarvis_a_jour est posee (jarvis-action remis a niveau) ;
//     sinon la commande est listee 'exclue:jarvis_non_a_jour' et le SMS d'avis part seul.
//   - dryRun / cmdIds : la decision facture est montree quel que soit l'interrupteur (aucun envoi).
//   - revue Codex #36 : en apercu et en dryRun / cmdIds, les details de la reponse sont RECONSTRUITS depuis une liste blanche
//     (numero de commande, origine, action codee, facture codee : detailsApercu), motifs d'exclusion CODES (codeMotif) ; l'historique en echec CERTAIN ne compte pas comme facture
//     envoyee ; un refus de send-cmd-sms (exclusion relue, reservation) = aucun SMS, commande reprise plus tard.
//
// ⏸️ PAUSE PROVINCE/GLS (v1.2, demande Borhen 17/07/2026) — levee le 14/09
//   (v1.4) pour les livraisons GLS a partir de AVIS_GLS_DEPUIS ; remplacee le
//   13/10/2026 par la regle « sur validation » ci-dessus.
//
// ⚠️ Demande d'avis HONNETE, sans condition ni recompense. 1 SMS = 1 credit OVH.
//
// Body : { dryRun?: boolean, dateCible?: "YYYY-MM-DD" }
//   ou   { valides: [...], dryRun?: true } : commandes validees par Borhen (voir v2.2)
//   ou   { cmdIds: [...], simulation?: true } (toujours dryRun) : simulation = ignore
//        la fenetre de date et les dedoublonnages (sms_envoyes, sms_historique)
//        pour verifier les autres gardes (paiement, litige, GLS en direct).
// ════════════════════════════════════════════════════════════════════

// deno-lint-ignore-file no-explicit-any
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { appelInterne, refus } from '../_shared/controle-appelant.ts';
import { livraisonGlsContestee } from '../_shared/avis-gls.ts';
import { avisRecusDe, histoDuNumero, savDeCommande } from '../_shared/lecture-ciblee.ts';   // revue Codex #36 (6e retour) : contrôles lus par commande, en un appel
import {
  type AvisRecu, statutApresAppel, avisGoogleDejaRecu, relancesAutorisees, ajouterJours, DELAI_ANTI_DOUBLON_JOURS, demandeDueAujourdhui, envoiAutomatiqueAutorise, estSav, evaluerAvis, gardeHistorique, indexerSav, type LigneHisto,
} from '../_shared/avis-garde.ts';
import { admissibiliteFacture, CLE_FACTURE_AUTO, CLE_FACTURE_JARVIS, MOTIF_JARVIS, reglagesFacture, CLE_FACTURE_DERNIER_APERCU, codeMotif, detailsApercu, motifHistorique, ORS_STATUTS_QUI_COMPTENT, type ModeFacture } from '../_shared/facture-auto.ts';

const SB_URL    = Deno.env.get('SUPABASE_URL') || '';
const SB_SR_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const AVIS_GLS_DEPUIS = '2026-09-14';

const sb = createClient(SB_URL, SB_SR_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey',
  'Content-Type': 'application/json',
};

const COLS = 'id,client,tel,statut,stpaie,transporteur,tracking_transporteur,sms_envoyes,date_livraison,instr,litige_statut,litige_clos_at,gls_livraison_etat,gls_livraison_detail,tracking_token,origine,paie,mode_paie,payment_source';

// v2.6 : la facture de cette commande peut-elle accompagner sa demande d'avis ?
async function factureAdmissible(c: any): Promise<{ ok: true } | { ok: false; motif: string; verifImpossible?: true }> {
  const a = admissibiliteFacture(c);
  if (!a.ok) return { ok: false, motif: a.motif };
  // revue Codex #36 : filtre EN BASE sur les statuts qui comptent (tout sauf l'echec certain) : recherche exhaustive, une ligne suffit
  const { data, error } = await sb.from('sms_historique').select('msg,statut').ilike('msg', '%' + a.lien + '%').or(ORS_STATUTS_QUI_COMPTENT).limit(1);
  if (error) return { ok: false, motif: 'historique SMS illisible', verifImpossible: true };
  const deja = motifHistorique((data || []) as any[], a.lien);
  return deja ? { ok: false, motif: deja } : { ok: true };
}

// v2.4 : journal d'audit des SMS d'avis non envoyes parce que le client a deja laisse son avis Google
async function journaliserAvisRecu(c: any, typeSms: string, r: AvisRecu) {
  const site = (String(c.instr || '').match(/site #([0-9]+)/) || [])[1] || null;
  await sb.from('avis_relances_bloquees').upsert({
    cmd_id: c.id, type_sms: typeSms, client: c.client, commande_site: site, nom_google: r.nom_google, note: r.note,
    date_avis: r.date_avis, type_match: r.type_match, raison: 'RELANCE ANNULEE - AVIS GOOGLE DEJA RECU',
  }, { onConflict: 'cmd_id,type_sms', ignoreDuplicates: true });
}

async function envoyerTelegram(texte: string): Promise<boolean> {
  const token = Deno.env.get('TELEGRAM_TOKEN') || '', chat = Deno.env.get('TELEGRAM_CHAT_ID') || '';
  if (!token || !chat) return false;
  try {
    const r = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: texte.slice(0, 4000), disable_web_page_preview: true }),
    });
    return r.ok;
  } catch { return false; }
}

function jourParis(): string {
  return new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
}

Deno.serve(async (req: Request) => {
  // 27/09/2026 : controle d'appelant (crons = x-cron-secret ; fonctions/scripts serveur = cle secrete sb_secret_)
  if (req.method !== 'OPTIONS' && !appelInterne(req)) return refus();
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  const t0 = Date.now();
  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }

  // Mode test { cmdIds:[...] } : evalue ces commandes quelle que soit leur date (toujours dryRun)
  const testIds: string[] | null = Array.isArray(body.cmdIds) ? body.cmdIds.map(String) : null;
  // v2.2 : commandes validees par Borhen (hors RANOU) -> envoi reel, sans fenetre de date
  const valides: string[] | null = !testIds && Array.isArray(body.valides) && body.valides.length ? body.valides.map(String) : null;
  const dryRun = body.dryRun === true || !!testIds;
  const simulation = !!testIds && body.simulation === true;
  const aujourdhui = jourParis();

  // v1.3 : fenetre de 3 jours (J-3..J-1) ; body.dateCible (jour unique) pour tests/rattrapages.
  const dateMin: string = body.dateCible || ajouterJours(aujourdhui, -3);
  const dateMax: string = body.dateCible || ajouterJours(aujourdhui, -1);
  const dateCible = dateMin === dateMax ? dateMin : `${dateMin}..${dateMax}`;

  // SAV (non annules) : sert SEULEMENT a trouver les commandes a reprendre (SAV clos recemment). Revue Codex #36 (6e retour) : les
  // GARDES (SAV lies, historique du numero, avis Google) sont lues PAR COMMANDE plus bas, en un appel cible et complet chacune ;
  // une liste tronquee ici ne ferait que manquer une reprise (moins d'envois, jamais un envoi a tort).
  const { data: savs, error: errSav } = await sb.from('commandes')
    .select('id,statut,instr,date_livraison,updated_at').ilike('id', '%sav%').neq('statut', 'annulé');
  if (errSav) return new Response(JSON.stringify({ error: 'select SAV failed', details: errSav.message }), { status: 500, headers: CORS });
  const savReprises = indexerSav(savs || []);
  // SMS d'avis tentes PENDANT ce passage (2e commande du meme numero) ; l'historique en base est lu par numero, commande par commande
  const histoPassage: LigneHisto[] = [];

  // v2.6 : interrupteur de la facture automatique (illisible = eteint : le SMS d'avis part seul, comme avant)
  // revue Codex #36 (9e retour) : + attestation de la remise à niveau de JARVIS (sans elle, 'actif' n'ajoute aucune facture)
  const { data: pFact, error: errFact } = await sb.from('parametres').select('cle,valeur').in('cle', [CLE_FACTURE_AUTO, CLE_FACTURE_JARVIS]);
  const reglages = errFact ? { mode: 'eteint' as ModeFacture, jarvis: false } : reglagesFacture(pFact as any[]);
  const factureMode: ModeFacture = reglages.mode;
  const factureActive = factureMode === 'actif' && reglages.jarvis;
  const factureAuto = { mode: factureMode, jarvisAJour: reglages.jarvis, interrupteurIllisible: errFact ? true : undefined, inclurait: [] as string[], exclues: [] as { id: string; motif: string }[], envoyees: 0 };

  // v2.5 : VERROU — sans controle Google reussi du jour meme, AUCUNE demande d'avis ne part
  // (decision Borhen du 13/10/2026 au soir : un client peut avoir laisse un avis spontanement
  // avant notre premiere demande). Vaut pour le passage automatique ET pour l'envoi manuel sur
  // liste validee. Le mode de verification { cmdIds } reste utilisable (rien n'y est envoye).
  // Ce verrou ne concerne que les sollicitations d'avis : aucun autre SMS n'en depend.
  const { data: ctl } = await sb.from('avis_google_controles').select('jour,statut,detail,alerte_at').eq('jour', aujourdhui).maybeSingle();
  const controleGoogle = relancesAutorisees(ctl, aujourdhui) ? 'ok' : (ctl?.statut && ctl.statut !== 'ok' ? ctl.statut : 'non_fait');
  if (controleGoogle !== 'ok' && !testIds) {
    let alerteControle = ctl?.alerte_at ? 'alerte deja envoyee aujourd hui' : 'alerte a envoyer';
    if (!dryRun && !ctl?.alerte_at) {
      const ok = await envoyerTelegram('ALERTE AVIS GOOGLE — le controle des avis Google du jour n a pas reussi (' + (ctl?.detail || 'aucun passage') + '). Les demandes d avis sont RETENUES : aucune demande envoyee. Elles reprendront au prochain passage apres un controle reussi.');
      await sb.from('avis_google_controles').upsert({ jour: aujourdhui, statut: controleGoogle, detail: ctl?.detail || 'aucun passage du controle avant les demandes', alerte_at: new Date().toISOString() }, { onConflict: 'jour' });
      alerteControle = ok ? 'alerte Telegram envoyee' : 'ALERTE NON ENVOYEE (Telegram indisponible)';
    }
    return new Response(JSON.stringify({
      ok: true, version: 'v2.6', dryRun, simulation, valides: valides ? valides.length : undefined, controleGoogle, alerteControle,
      demandesRetenues: true, scanned: 0, sent: 0, skipped: 0, failed: 0, duration_ms: Date.now() - t0, details: [],
    }), { headers: CORS });
  }

  // 1) livraisons de la fenetre normale
  const { data: cmds, error } = (testIds || valides)
    ? await sb.from('commandes').select(COLS).in('id', (testIds || valides) as string[])
    : await sb.from('commandes').select(COLS)
      .gte('date_livraison', dateMin)
      .lte('date_livraison', dateMax)
      .eq('statut', 'livré');
  if (error) {
    return new Response(JSON.stringify({ error: 'select commandes failed', details: error.message }),
      { status: 500, headers: CORS });
  }

  // 2) reprises : litige clos ou SAV lie livre dans les 6 derniers jours
  const candidats = new Map<string, any>();
  for (const c of cmds || []) candidats.set(c.id, { ...c, _source: 'livraison' });
  if (!body.dateCible && !testIds && !valides) {
    const depuis = ajouterJours(aujourdhui, -6);
    const idsReprise = new Set<string>();
    for (const [cible, l] of savReprises) if (l.some((s) => !s.ouvert && s.cloture && s.cloture >= depuis)) idsReprise.add(cible);
    const { data: clos } = await sb.from('commandes').select(COLS).eq('statut', 'livré').gte('litige_clos_at', depuis + 'T00:00:00Z');
    for (const c of clos || []) if (!candidats.has(c.id)) candidats.set(c.id, { ...c, _source: 'reprise' });
    const manquants = [...idsReprise].filter((id) => !candidats.has(id));
    if (manquants.length) {
      const { data: r2 } = await sb.from('commandes').select(COLS).in('id', manquants).eq('statut', 'livré');
      for (const c of r2 || []) candidats.set(c.id, { ...c, _source: 'reprise' });
    }
  }

  let scanned = 0, sent = 0, skipped = 0, failed = 0;
  const details: any[] = [];

  for (const c of candidats.values()) {
    scanned++;
    const base = { id: c.id, source: c._source };
    if (estSav(c.id)) { skipped++; details.push({ ...base, action: 'skip_sav' }); continue; }
    const estGls = /gls/i.test(String(c.transporteur || ''));
    // v2.2 : hors RANOU, rien d'automatique (le mode test { cmdIds } evalue quand meme les autres gardes)
    const auto = envoiAutomatiqueAutorise(c.transporteur);
    if (!auto && !valides && !testIds) { skipped++; details.push({ ...base, action: 'skip_sur_validation', transporteur: c.transporteur, client: c.client }); continue; }
    // v2.0 : litige / SAV / note / livraison partielle — revue Codex #36 (6e retour) : SAV lies de CETTE commande lus en un appel complet
    const lusSav = await savDeCommande(sb, c.id);
    if ('erreur' in lusSav) { skipped++; details.push({ ...base, action: 'skip_lecture_incomplete', reason: 'lecture_sav' }); continue; }
    const ev = evaluerAvis(c, lusSav.idx);
    if (ev.bloque) {
      skipped++; details.push({ ...base, action: ev.bloque.startsWith('note') ? 'skip_exclu_note' : 'skip_suspendu', motif: ev.bloque, client: c.client }); continue;
    }
    if (estGls && String(c.date_livraison || '') < AVIS_GLS_DEPUIS) {
      skipped++; details.push({ ...base, action: 'skip_gls_avant_reprise', client: c.client }); continue;
    }
    if (!simulation && !valides && (ev.historique || testIds)) {
      const due = demandeDueAujourdhui(String(c.date_livraison || '').substring(0, 10), ev, aujourdhui);
      if (due !== 'oui') {
        skipped++; details.push({ ...base, action: due === 'trop_tot' ? 'skip_attente_reprise_J+2' : (ev.historique ? 'skip_reprise_expiree' : 'skip_hors_fenetre'), cloture: ev.cloture, client: c.client }); continue;
      }
    }
    const tel = (c.tel || '').replace(/[^0-9+]/g, '');
    if (!tel || tel.length < 8) { skipped++; details.push({ ...base, action: 'skip_no_tel' }); continue; }
    const dejaEnvoyes: any[] = Array.isArray(c.sms_envoyes) ? c.sms_envoyes : [];
    if (!simulation && dejaEnvoyes.some((e: any) => e.type === 'avis')) { skipped++; details.push({ ...base, action: 'skip_already_sent' }); continue; }
    // v2.4 : le client a deja laisse son avis Google -> aucune demande, quelle que soit la note
    const lusRecus = await avisRecusDe(sb, c);
    if ('erreur' in lusRecus) { skipped++; details.push({ ...base, action: 'skip_lecture_incomplete', reason: 'lecture_avis_google' }); continue; }
    const dejaAvis = avisGoogleDejaRecu(c, lusRecus.lignes as AvisRecu[]);
    if (dejaAvis) {
      skipped++; details.push({ ...base, action: 'skip_avis_google_deja_recu', nomGoogle: dejaAvis.nom_google, dateAvis: dejaAvis.date_avis, typeMatch: dejaAvis.type_match, client: c.client });
      if (!dryRun) await journaliserAvisRecu(c, 'avis', dejaAvis);
      continue;
    }
    // v2.1 : source durable sms_historique (meme numero < 60 j, autre commande comprise)
    let dejaNumero: string | null = null;
    if (!simulation) {
      const lusHisto = await histoDuNumero(sb, tel, aujourdhui);
      if ('erreur' in lusHisto) { skipped++; details.push({ ...base, action: 'skip_lecture_incomplete', reason: 'lecture_historique' }); continue; }
      dejaNumero = gardeHistorique('avis', tel, [...lusHisto.lignes, ...histoPassage], aujourdhui);
    }
    if (dejaNumero) { skipped++; details.push({ ...base, action: 'skip_doublon_numero', motif: dejaNumero, client: c.client }); continue; }
    // v2.0 : client GLS -> relecture des colis chez GLS (faux livre / partiel / retour)
    const contestee = await livraisonGlsContestee(c);
    if (contestee) { skipped++; details.push({ ...base, action: 'skip_suspendu', motif: contestee, client: c.client }); continue; }

    // v2.6 : facture + avis (evaluee seulement quand la demande d'avis part aujourd'hui)
    let facture: string | undefined; let avecFacture = false;
    if (factureMode !== 'eteint' || dryRun) {
      const fa0 = await factureAdmissible(c);
      const fa: typeof fa0 = fa0.ok && factureMode === 'actif' && !reglages.jarvis ? { ok: false, motif: MOTIF_JARVIS } : fa0;
      if (fa.ok) {
        avecFacture = factureActive && !dryRun;
        facture = avecFacture ? 'demandee' : 'inclurait';
        factureAuto.inclurait.push(c.id);
      } else if (fa.verifImpossible && factureActive && !dryRun) {
        // jamais de SMS d'avis sans la facture faute d'avoir pu verifier : la commande est reprise au passage suivant
        skipped++; details.push({ ...base, action: 'skip_facture_verif_impossible', motif: fa.motif }); continue;
      } else {
        // revue Codex #36 (6e retour) : motif CODÉ, jamais de texte libre (aperçu, réglage du jour, réponse)
        facture = 'exclue:' + codeMotif(fa.motif);
        factureAuto.exclues.push({ id: c.id, motif: codeMotif(fa.motif) });
      }
    }

    if (dryRun) {
      sent++;
      histoPassage.push({ tel, type_sms: 'avis', statut: 'envoyé', date_sms: aujourdhui });
      details.push({ ...base, action: 'would_send', client: c.client, to: tel, reprise: ev.historique ? ev.cloture : undefined, surValidation: auto ? undefined : true, facture });
      continue;
    }
    try {
      const resp = await fetch(`${SB_URL}/functions/v1/send-cmd-sms`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${SB_SR_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(avecFacture ? { cmdId: c.id, type: 'avis', avecFacture: true } : { cmdId: c.id, type: 'avis' }),
      });
      const data = await resp.json().catch(() => ({}));
      // v2.1 : memoriser l'essai pour la suite du passage (2e commande du meme client)
      // revue Codex #36 (5e retour) : un résultat indéterminé n'est JAMAIS noté « échec » (2e commande du même numéro bloquée)
      const stMem = statutApresAppel(data);
      if (stMem) histoPassage.push({ tel, type_sms: 'avis', statut: stMem, date_sms: aujourdhui });
      if (avecFacture) facture = data.skipped ? ('bloquee : ' + (data.motif || data.reason || '?')) : data.facture === true ? (data.sent ? 'envoyee' : 'envoi_echoue_ou_indetermine') : ('non ajoutee : ' + (data.factureMotif || data.reason || data.error || '?'));
      if (data.sent && data.facture === true) factureAuto.envoyees++;
      if (data.sent) { sent++; details.push({ ...base, action: 'sent', to: data.to, facture }); }
      else if (data.skipped) { skipped++; details.push({ ...base, action: 'skip_send', reason: data.reason, ...(avecFacture ? { facture } : {}) }); }
      else { failed++; details.push({ ...base, action: 'failed', error: data.error }); }
    } catch (e: any) {
      // appel interrompu : le SMS est peut-être parti (indéterminé, jamais « échec »)
      histoPassage.push({ tel, type_sms: 'avis', statut: statutApresAppel(null, true) as string, date_sms: aujourdhui });
      failed++; details.push({ ...base, action: 'exception', error: e.message });
    }
  }

  // v2.6 : mode apercu (passage reel) -> la liste du jour est gardee dans parametres (numeros de commande et motifs seulement)
  if (factureMode === 'apercu' && !dryRun) {
    const { error: errAp } = await sb.from('parametres').upsert({ cle: CLE_FACTURE_DERNIER_APERCU, valeur: JSON.stringify({ jour: aujourdhui, a: new Date().toISOString(), inclurait: factureAuto.inclurait, exclues: factureAuto.exclues }) }, { onConflict: 'cle' });
    if (errAp) console.warn('sms-avis: apercu facture non enregistre : ' + errAp.message);
  }

  return new Response(JSON.stringify({
    ok: true, version: 'v2.6', dryRun, simulation, valides: valides ? valides.length : undefined, controleGoogle, demandesRetenues: false, dateCible, scanned, sent, skipped, failed,
    // revue Codex #36 : en apercu et en dryRun, la reponse ne contient AUCUNE donnee client (ni nom, ni telephone)
    factureAuto, duration_ms: Date.now() - t0, details: (dryRun || factureMode === 'apercu') ? detailsApercu(details) : details,
  }), { headers: CORS });
});
