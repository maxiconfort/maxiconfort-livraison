// ════════════════════════════════════════════════════════════════════
// Edge Function : jarvis-action (v2 — 30/10/2026 ; v2.1 04/11/2026 : lister_commandes { client } = recherche par nom / téléphone / e-mail ;
// v2.2 04/11/2026 : recherche approchée par nom quand rien d'exact — « approchee: true » + score ;
// v2.4 09/11/2026 : compter_commandes par origine et date de prise de commande (date_commande), + montant hors annulées et hors SAV
// v2.16 17/11/2026 : envoyer_facture_sms { cmdId } (N3) = facture par SMS : lien et texte FIXE construits ici (factureSms), envoi par send-sms
//   (type jarvis) au portable de la commande ; aperçu = destinataire masqué + « [lien de la facture] » ; le lien ne sort jamais dans une réponse ;
//   aperçu et confirmation liés par une empreinte HMAC (JARVIS_ACTION_SECRET) de tel + lien + texte : commande changée entre-temps = 409, rien n'est parti
//   6e série Codex #389 (18/11) : l'empreinte devient une AUTORISATION À USAGE UNIQUE (nonce aléatoire + expiration 10 min, signée) ; la confirmation
//   la CONSOMME atomiquement (insertion dans oauth_etats, clé primaire : une seule requête gagne) AVANT send-sms ; rejeu ou expirée = 409, zéro SMS
//   toujours 1 SMS : jeton ≤ JETON_FACTURE_MAX (44) sinon 422 sans envoi ; réponse sans champ libre de la commande (ni produit, nom, ville, transporteur)
// v2.14 15/11/2026 : credits_sms (N1, lecture seule) = solde de crédits SMS du compte OVH (GET /sms/{service}) : crédits, état ok / bas / zéro / indisponible ; jamais de secret ni d'envoi
// v2.13 14/11/2026 : sms_statut (N1, lecture seule) = SMS parti ou non pour une commande : commandes.sms_envoyes + sms_historique (échecs, envois manuels) ; jamais texte, téléphone ni nom
// v2.11 10/11/2026 : nom complet du client (client_nom) dans chaque commande renvoyée (colonne client lue aussi pour la liste d'un jour) ;
// v2.3 06/11/2026 : « total » = nombre EXACT compté par la base (plus la longueur de la liste coupée) + action compter_commandes)
// v2.24 02/12/2026 (audit JARVIS R1 liste + R2) : lister_commandes { cree_debut, cree_fin, tri: recentes | livraison } + marque « liste_coupee » ; compter_commandes :
//   statuts RÉELS sous leur nom (absent compris, plus de case « statut vide ou ancien »), ouvertes = ni livrées ni annulées, montant par statut,
//   par statut de paiement et par produit, nombre de #TEST exclus rendu à part (logique : comptageCommandes dans _shared)
// ════════════════════════════════════════════════════════════════════
// Porte d'entrée RÉSERVÉE À JARVIS (MAXI BRAIN, mini-PC de Borhen). Décision de Borhen du 30/10 : « autorisation totale sur
// commandes et stock », confirmation vocale en deux temps, graduée par NIVEAU (logique dans _shared/jarvis-action-logique.ts) :
//   N1 lecture    : lire_commande, lister_commandes, compter_commandes, lire_stock, lien_facture (v2.5), suivi_gls (v2.10), sms_statut (v2.13), credits_sms (v2.14) — exécutées directement ;
//   N2 réversible : creer_commande (depuis un mail), modifier_commande, planifier, deplacer, changer_statut, sav, gls_etiquette,
//                   gls_retour, litige, stock_entree, stock_chargement, stock_retour_depot — aperçu puis exécution ;
//   N3 critique   : creer_commande (dictée), annuler_commande, supprimer_commande, modifier_prix, envoyer_sms, envoyer_facture_sms (v2.16),
//                   marquer_livre, stock_correction — aperçu puis exécution, confirmation à chaque fois côté JARVIS.
// Toujours en 2 temps pour N2/N3 : { ..., confirme:false } → APERÇU (rien n'est écrit) ; { ..., confirme:true } → exécution.
// Hors liste, toujours : encaissement (marquer payé, montant encaissé, remboursement), Shopify, TikTok, tables secrètes.
// Appelant : en-tête x-jarvis-secret = secret JARVIS_ACTION_SECRET (dédié, révocable en le changeant). Aucun autre accès.
// Réponses : jamais de téléphone, e-mail ni adresse complète (code postal et ville seulement) ; PDF non renvoyé. Nom complet du
// client depuis la v2.11 (GO Borhen 10/11/2026 18:50 « go noms complets » ; JARVIS ne le donne qu'au cerveau Claude de son abonnement).
// Les compteurs journaliers (150 / jour, 20 N3, 30 SMS) et le « oui, toujours » sont tenus côté JARVIS (livraison-actions-locaux.js).
// Déploiement : npx supabase functions deploy jarvis-action --project-ref jmvfjtnmebstkzcfnlgp --no-verify-jwt --use-api
// ════════════════════════════════════════════════════════════════════

// deno-lint-ignore-file no-explicit-any
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { VERSION, alerteCorrectionStock, apercuCommande, catalogueJarvis, avantLitige, champsAnnulation, champsLitige, champsModification, champsPlanification, champsPrix, construireCommande, construireSav,
  controlerCommande, controlerDemande, critereClient, comptageCommandes, triListe, marqueListe, type FiltreComptage, origineCanonique, egal, initiales, rechercheApprochee, entreeStock, estimerStock, ficheCommande, lienFacture, coordonneesDepuis, nomConcorde, resumeSuivi, resumeSms, variantesTel, resumeCredits, lignesCommande, produitPrincipalNonVendable, produitNonVendableDeCommande, remiseGlobaleModifiee, mouvementCamion, niveauDe, prochainNumero, telMasque, STATUTS_TERMINES, type Catalogue, type Demande } from '../_shared/jarvis-action-logique.ts';
import { lireCompteSmsOVH } from '../_shared/ovh-sms.ts';
import { nomNormalise } from '../_shared/produits-vendables.ts';
import { envoyerAvecReservation, echecCertain, phraseIndetermine } from '../_shared/sms-prevenir.ts';
import { actionFactureSms, FOURNISSEUR_USAGE } from '../_shared/jarvis-facture-sms.ts';
import { libererAvis, reserverFactureManuelle } from '../_shared/facture-auto.ts';   // 8e retour Codex #36 : clé facture partagée (active à la prochaine remise à niveau, sur GO)

const SB_URL = Deno.env.get('SUPABASE_URL') || '';
const SECRET_JARVIS = Deno.env.get('JARVIS_ACTION_SECRET') || '';
function cleServeur(): string {
  const sr = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (sr.startsWith('sb_secret_')) return sr;
  try { for (const v of Object.values(JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'))) if (typeof v === 'string' && v.startsWith('sb_secret_')) return v; } catch { /* */ }
  return '';
}
const CLE = cleServeur();
const sb = createClient(SB_URL, CLE, { auth: { autoRefreshToken: false, persistSession: false } });
const H = { 'Content-Type': 'application/json' };
const rep = (code: number, o: unknown) => new Response(JSON.stringify({ version: VERSION, ...(o as object) }), { status: code, headers: H });

/** Appel interne d'une autre Edge Function (contrôle d'appelant : clé secrète du projet). */
/** 6e série de réserves Codex #389 : consommation ATOMIQUE d'une autorisation de facture par SMS. Table EXISTANTE oauth_etats (migration 019 :
 *  « etat » clé primaire, RLS forcée, aucun droit anon / authenticated — seule la clé serveur y écrit) : une ligne
 *  « jarvis-facture-sms:<nonce> » est INSÉRÉE ; une seconde insertion du même nonce (rejeu, double clic, requêtes simultanées) est refusée
 *  par la base (23505) = 'deja'. Toute autre erreur = 'erreur' (aucun envoi). Aucune migration. Les lignes expirées sont purgées par le
 *  ménage de tiktok-oauth-callback (expirées depuis 24 h) ; le fournisseur différent les rend inutilisables comme état OAuth TikTok. */
async function consommerUsageFacture(etat: string, expire_at: string): Promise<'ok' | 'deja' | 'erreur'> {
  const { error } = await sb.from('oauth_etats').insert({ etat, fournisseur: FOURNISSEUR_USAGE, expire_at, utilise_at: new Date().toISOString() });
  if (!error) return 'ok';
  return (error as any).code === '23505' ? 'deja' : 'erreur';
}
async function interne(nom: string, corps: Record<string, unknown>) {
  const r = await fetch(`${SB_URL}/functions/v1/${nom}`, { method: 'POST', headers: { ...H, Authorization: 'Bearer ' + CLE, apikey: CLE }, body: JSON.stringify(corps) });
  let j: any = null; try { j = await r.json(); } catch { /* */ }
  return { http: r.status, j };
}
/** Résumé d'une réponse GLS sans donnée client ni PDF. */
function resumeGls(j: any) {
  const p = j?.payload || {}; const s = p?.Shipment || p?.shipment || {};
  const unites = s?.ShipmentUnit || s?.shipmentUnit || [];
  return { colis: Array.isArray(unites) ? unites.length : null, poids: Array.isArray(unites) ? unites.map((u: any) => Number(u?.Weight ?? u?.weight) || null) : null,
    suivis: Array.isArray(j?.parcels) ? j.parcels.map((x: any) => x?.trackId || x?.parcelNumber).filter(Boolean) : j?.trackId ? [j.trackId] : [] };
}
async function catalogue(): Promise<Catalogue | null> {
  // v2.18 : select * (lecture seule) pour lire vendable / prix_vente_defini / composants, présents seulement après la migration 039
  // v2.19 (revue Codex PR 26 sur 66def07) : plus de lecture unique plafonnée — catalogue COMPLET par pages (ordre stable par id) +
  // composants manquants par identifiants (catalogueJarvis / lireCatalogueComplet). Lecture impossible = null (502), jamais partiel.
  try {
    return await catalogueJarvis(
      async (debut, fin) => { const { data, error } = await sb.from('produits').select('*').order('id').range(debut, fin); if (error) throw error; return (data as any[]) || []; },
      async (ids) => { const { data, error } = await sb.from('produits').select('*').in('id', ids); if (error) throw error; return (data as any[]) || []; },
    );
  } catch (e) { console.error('catalogue : lecture impossible', e); return null; }
}
const catalogueIllisible = () => rep(502, { ok: false, erreur: 'catalogue illisible pour l’instant (rien n’a été fait)' });
const ecritureRefusee = (e: unknown) => rep(502, { ok: false, erreur: 'écriture refusée par la base' + (e && (e as any).code ? ' (' + (e as any).code + ')' : '') });

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return rep(405, { ok: false, erreur: 'POST seulement' });
  if (!SECRET_JARVIS || !egal(req.headers.get('x-jarvis-secret') || '', SECRET_JARVIS)) return rep(401, { ok: false, erreur: 'refusé' });
  if (!CLE) return rep(503, { ok: false, erreur: 'clé serveur absente' });
  let d: Demande & { confirme?: boolean }; try { d = await req.json(); } catch { return rep(400, { ok: false, erreur: 'JSON invalide' }); }
  const confirme = d.confirme === true;
  const forme = controlerDemande(d); if (forme) return rep(422, { ok: false, erreur: forme });
  const niveau = niveauDe(d);

  let c: Record<string, unknown> | null = null;
  if (d.cmdId) { const { data } = await sb.from('commandes').select('*').eq('id', d.cmdId).maybeSingle(); c = data as any; }
  const fond = controlerCommande(d, c); if (fond) return rep(422, { ok: false, erreur: fond });
  const base: Record<string, unknown> = { ok: true, action: d.action, niveau, confirme, ...(c ? { commande: apercuCommande(c) } : {}) };

  try {
    // ── N1 : lectures ──────────────────────────────────────────────────────────────────────────────────────────────
    if (d.action === 'lire_commande') return rep(200, { ...base, fiche: ficheCommande(c!) });
    if (d.action === 'suivi_gls') { // v2.10 : lecture GLS en direct (gls-sync, mode audit : jamais d'écriture)
      if (String(c!.transporteur || '') !== 'GLS' || !String(c!.tracking_transporteur || '').trim()) return rep(422, { ok: false, erreur: 'pas de colis GLS enregistré sur cette commande' });
      const r = await interne('gls-sync', { cmdIds: [String(c!.id)] });
      if (r.http !== 200 || !r.j?.ok || r.j?.lectureSeule !== true) return rep(502, { ok: false, erreur: 'suivi GLS indisponible pour l’instant' });
      const s = resumeSuivi((r.j.commandes || [])[0]); return 'erreur' in s ? rep(/ne répond pas/.test(String(s.erreur)) ? 502 : 404, { ok: false, erreur: s.erreur }) : rep(200, { ...base, suivi: s });
    }
    if (d.action === 'credits_sms') { // v2.14 : lecture seule (GET OVH), aucun envoi, aucune écriture ; seul le solde et le nom du service sortent
      const r = await lireCompteSmsOVH();
      return rep(200, { ok: true, action: d.action, niveau, confirme, ...resumeCredits(r) });
    }
    if (d.action === 'sms_statut') { // v2.13 : lecture seule, aucune écriture, aucun envoi ; ni texte (msg), ni téléphone, ni nom dans la réponse
      let lignes: unknown[] | null = null;
      try {
        const tel = String(c!.tel || '').trim(); const chiffres = tel.replace(/\D/g, '');
        if (!chiffres) lignes = [];
        else {
          const depuis = /^\d{4}-\d{2}-\d{2}/.test(String(c!.created_at || '')) ? String(c!.created_at).slice(0, 10) : '2000-01-01';
          const lire = (colonnes: string) => sb.from('sms_historique').select(colonnes).in('tel', variantesTel(tel))   // revue Codex #21 : national, +33, 33, 0033 (l'appli envoie en +33)
            
            .gte('date_sms', depuis).order('date_sms', { ascending: false }).order('heure', { ascending: false }).limit(20);
          let r = await lire('type_sms, statut, date_sms, heure, cmd_id');   // revue Codex #20 : la commande de chaque envoi (migration 038) ; colonne absente = on relit sans elle (comportement d'avant)
          if (r.error) r = await lire('type_sms, statut, date_sms, heure');
          lignes = r.error ? null : (r.data as unknown[] | null) || [];
        }
      } catch { lignes = null; }
      return rep(200, { ok: true, action: d.action, niveau, confirme, ...resumeSms(c, lignes) });
    }
    if (d.action === 'lien_facture') { const f = lienFacture(d, c!); return 'erreur' in f ? rep(422, { ok: false, erreur: f.erreur }) : rep(200, { ...base, facture: f }); }
    if (d.action === 'lister_commandes') {
      // v2.1 (04/11) : recherche par client (nom / téléphone / e-mail) — toutes commandes, les plus récentes d'abord ; nom complet (client_nom, v2.11), jamais téléphone, e-mail ni adresse.
      const crit = d.client !== undefined ? critereClient(d.client) : null;
      // v2.24 (audit JARVIS R1, partie liste) : + date de PRISE (cree_debut / cree_fin sur date_commande, SAV exclus comme compter_commandes)
      // et tri « recentes » (date de prise la plus récente d'abord) ; la réponse dit si la liste est coupée et ce qu'on peut en conclure.
      const ddebut = (d as any).cree_debut ? String((d as any).cree_debut) : null, dfin = (d as any).cree_fin ? String((d as any).cree_fin) : null;
      const prise = !!(ddebut || dfin); const tri = triListe({ ...(d as any), client: d.client });
      let q = sb.from('commandes').select('id, produit, statut, transporteur, date_livraison, adresse, tracking_transporteur, livreur, created_at, client, date_commande', { count: 'exact' }).limit(d.limite || 30);
      q = q.not('id', 'like', '#TEST%'); // v2.3 : mêmes exclusions que compter_commandes (relecture : sinon 73 ici, 72 là)
      if (ddebut) q = q.gte('date_commande', ddebut);
      if (dfin) q = q.lte('date_commande', dfin);
      if (prise) q = q.or('origine.is.null,origine.not.ilike.SAV%').not('id', 'ilike', '#SAV%'); // revue #32 : origine vide gardée ; SAV par origine OU numéro
      if (d.date) q = q.eq('date_livraison', d.date);
      if ((d as any).sans_date) q = q.or('date_livraison.is.null,date_livraison.eq.'); // v2.6 : sans date (vide ou absente)
      if (d.statut) q = q.eq('statut', d.statut); else if (!d.date && !crit && !prise) q = q.not('statut', 'in', '(' + STATUTS_TERMINES.map((s) => '"' + s + '"').join(',') + ')');
      if (d.livreur) q = q.eq('transporteur', d.livreur);
      for (const f of crit?.filtres || []) q = q.filter(f.colonne, f.operateur, f.valeur);
      // revue #32 : le tri annoncé est celui appliqué, critère client compris (« recentes » = date de prise décroissante)
      const { data, error, count } = await (tri === 'recentes' ? q.order('date_commande', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).order('id', { ascending: false })
        : q.order('date_livraison', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false }));
      if (error) return rep(502, { ok: false, erreur: 'lecture refusée par la base' });
      // v2.2 : rien d'exact pour un NOM → recherche approchée sur les 3 000 commandes les plus récentes (mêmes filtres date / statut /
      // livreur), réponse marquée « approchee » avec un score par ligne ; nom complet (client_nom, v2.11), jamais téléphone, e-mail ni adresse.
      if (crit && crit.genre === 'nom' && !(data || []).length) {
        // Relecture v2.2 (MAJEUR 1) : Supabase rend au plus 1 000 lignes par requête → 3 tranches de 1 000, comme klaviyo-exclusion.
        const tous: any[] = []; let parcoursCoupe = true; // vrai tant que la dernière tranche lue était pleine (d'autres commandes, non parcourues)
        for (let de = 0; de < 3000; de += 1000) {
          // revue native #32 (717dedaf) : mêmes filtres que la liste exacte — #TEST, date de prise, SAV par origine OU numéro
          let q2 = sb.from('commandes').select('id, produit, statut, transporteur, date_livraison, adresse, tracking_transporteur, livreur, created_at, client, date_commande').not('client', 'is', null).not('id', 'like', '#TEST%');
          if (ddebut) q2 = q2.gte('date_commande', ddebut);
          if (dfin) q2 = q2.lte('date_commande', dfin);
          if (prise) q2 = q2.or('origine.is.null,origine.not.ilike.SAV%').not('id', 'ilike', '#SAV%');
          if (d.date) q2 = q2.eq('date_livraison', d.date);
          if ((d as any).sans_date) q2 = q2.or('date_livraison.is.null,date_livraison.eq.'); // v2.6 (relecture, mineur)
          if (d.statut) q2 = q2.eq('statut', d.statut);
          if (d.livreur) q2 = q2.eq('transporteur', d.livreur);
          const { data: t, error: e2 } = await q2.order('created_at', { ascending: false }).order('id', { ascending: true }).range(de, de + 999); // ordre stable entre tranches
          if (e2) return rep(502, { ok: false, erreur: 'lecture refusée par la base' });
          tous.push(...(t || [])); if (!t || t.length < 1000) { parcoursCoupe = false; break; }
        }
        const vus = new Set<string>(); const uniques = tous.filter((x) => { const k = String(x.id); if (vus.has(k)) return false; vus.add(k); return true; }); // commande lue deux fois entre deux tranches
        const max = Math.min(d.limite || 10, 10);
        const proches = rechercheApprochee(String(d.client), uniques, max);
        // revue #32 (d976bbb1, point 2) : jamais de « total » (ce n'est pas le nombre des correspondances) ; limites dites, coupure marquée
        return rep(200, { ...base, recherche: 'nom', approchee: true, tri: 'score', ...((d as any).sans_date ? { sans_date: true } : {}), ...(prise ? { cree_debut: ddebut, cree_fin: dfin, sav_exclus: true } : {}),
          affichees: proches.length, ...(proches.plus ? { plus: true } : {}), parcours_coupe: parcoursCoupe, liste_coupee: !!proches.plus || parcoursCoupe,
          limites: `recherche approchée : au plus ${max} résultats, parmi les 3 000 commandes les plus récentes ; « affichees » n’est pas le total des correspondances`,
          commandes: proches.map((x: any) => ({ ...apercuCommande(x), date_commande: String(x.date_commande || ''), livreur: String(x.livreur || ''), client_initiales: initiales(String(x.client || '')), score: x.score })) });
      }
      // v2.3 (06/11, recette Borhen) : « total » était la longueur de la liste COUPÉE (30 par défaut, 100 au plus) → JARVIS comptait faux.
      // revue #32 (136ba303) : sans nombre exact de la base, on ne sait pas si la liste est coupée → refus, jamais « complète » par défaut
      if (typeof count !== 'number') return rep(502, { ok: false, erreur: 'nombre exact de la liste refusé par la base : rien n’est rendu plutôt qu’une liste peut-être coupée' });
      const n = (data || []).length; const totalExact = count;
      return rep(200, { ...base, ...(crit ? { recherche: crit.genre } : {}), ...((d as any).sans_date ? { sans_date: true } : {}), total: totalExact, affichees: n, tronquee: totalExact > n,
        ...marqueListe(totalExact, n, tri), ...(prise ? { cree_debut: ddebut, cree_fin: dfin, sav_exclus: true } : {}),
        commandes: (data || []).map((x: any) => ({ ...apercuCommande(x), date_commande: String(x.date_commande || ''), livreur: String(x.livreur || ''), ...(crit ? { client_initiales: initiales(String(x.client || '')) } : {}) })) });
    }
    if (d.action === 'compter_commandes') {
      // v2.3 (06/11) : un comptage exact par statut, fait par la base (requêtes « head », aucune ligne lue, aucune donnée client).
      // v2.4 (09/11) : + origine (valeur de l'appli, casse ignorée) et date de PRISE de commande = colonne date_commande (relecture :
      // c'est la date des statistiques de l'appli, corrigeable, pas created_at). Avec une date de prise, les SAV sont exclus comme
      // dans l'appli (ce ne sont pas des ventes).
      const origine = d.origine ? origineCanonique(d.origine) : null;
      const prise = !!((d as any).cree_debut || (d as any).cree_fin);
      const filtresPrise = (q: any) => {
        if (origine) q = q.ilike('origine', origine.replace(/[%_\\]/g, '\\$&'));
        if ((d as any).cree_debut) q = q.gte('date_commande', String((d as any).cree_debut));
        if ((d as any).cree_fin) q = q.lte('date_commande', String((d as any).cree_fin));
        if (prise) q = q.or('origine.is.null,origine.not.ilike.SAV%').not('id', 'ilike', '#SAV%'); // revue #32 : origine vide gardée ; SAV par origine OU numéro
        return q;
      };
      // v2.24 (audit JARVIS R2, 02/12) : statuts RÉELS sous leur nom, « ouvertes » = ni livrées ni annulées, montant par statut, par paiement
      // et par produit — logique testée dans _shared (comptageCommandes). Nombres : requêtes « head » (aucune ligne) ; montants : colonnes
      // non nominatives lues par pages de 1 000 (jamais une requête par commande). Aucune donnée client.
      const filtres = (q: any) => {
        if (d.livreur) q = q.eq('transporteur', d.livreur);
        if (d.date) q = q.eq('date_livraison', d.date);
        if ((d as any).date_debut) q = q.gte('date_livraison', (d as any).date_debut);
        if ((d as any).date_fin) q = q.lte('date_livraison', (d as any).date_fin);
        if ((d as any).sans_date) q = q.or('date_livraison.is.null,date_livraison.eq.'); // v2.6
        return filtresPrise(q);
      };
      const liste = (st: string[]) => '(' + st.map((x) => '"' + x + '"').join(',') + ')';
      const r = await comptageCommandes({
        compter: async (f: FiltreComptage) => {
          let q = sb.from('commandes').select('id', { count: 'exact', head: true });
          q = f.test ? q.like('id', '#TEST%') : q.not('id', 'like', '#TEST%');
          if (f.statut) q = q.eq('statut', f.statut);
          if (f.sansStatut) q = q.or('statut.is.null,statut.eq.');
          const { count, error } = await filtres(q); return error || typeof count !== 'number' ? null : count;
        },
        statutsHorsListe: async (st) => {
          const { data, error } = await filtres(sb.from('commandes').select('statut').not('id', 'like', '#TEST%').not('statut', 'in', liste(st)).neq('statut', '')).limit(1000);
          return error ? null : ((data as any[]) || []).map((x) => String(x.statut ?? ''));
        },
        page: async (de, a) => {
          const { data, error } = await filtres(sb.from('commandes').select('id, statut, prix, origine, stpaie, produit').not('id', 'like', '#TEST%')).order('id', { ascending: true }).range(de, a);
          return error ? null : ((data as any[]) || []);
        },
      });
      if ('erreur' in r) return rep(502, { ok: false, erreur: r.erreur });
      const { montant_hors_annulees, montant_partiel, montant_hors_annulees_etat, ...comptage } = r;
      // revue #32 (d976bbb1, point 1) : plus d'« exact: true » — les nombres viennent de requêtes séparées, sans instantané commun
      return rep(200, { ...base, limite_nombres: 'nombres comptés par la base en requêtes séparées, sans instantané commun : une commande modifiée pendant le comptage peut décaler un nombre (voir ecart_lecture)', filtres: { livreur: d.livreur || null, date: d.date || null, date_debut: (d as any).date_debut || null, date_fin: (d as any).date_fin || null, sans_date: !!(d as any).sans_date,
        origine, cree_debut: (d as any).cree_debut || null, cree_fin: (d as any).cree_fin || null },
        ...comptage, ...(origine || prise ? { montant_hors_annulees, montant_partiel, montant_hors_annulees_etat } : {}) });
    }
    if (d.action === 'lire_stock') {
      const cat = await catalogue(); if (!cat) return catalogueIllisible(); const voulu = d.produit ? String(d.produit).toLowerCase() : '';
      const produits = [...cat.values()].filter((p) => p.actif && !p.ancienne_offre && (!voulu || p.id.toLowerCase() === voulu || p.nom.toLowerCase().includes(voulu)));
      if (!produits.length) return rep(404, { ok: false, erreur: 'produit inconnu au catalogue' });
      const { data: cpt } = await sb.from('stock_comptage').select('id, fin').eq('statut', 'valide').order('fin', { ascending: false }).limit(1).maybeSingle();
      const lignes = cpt ? (await sb.from('stock_comptage_lignes').select('app_produit_id, quantite').eq('comptage_id', (cpt as any).id)).data || [] : [];
      const { data: cmds } = await sb.from('commandes').select('statut, created_at, lignes').not('statut', 'in', '(' + STATUTS_TERMINES.map((s) => '"' + s + '"').join(',') + ')');
      const { data: entrees } = cpt ? await sb.from('stock_entrees').select('app_produit_id, quantite, date_entree').gte('date_entree', (cpt as any).fin) : { data: [] };
      const stock = produits.slice(0, 60).map((p) => { const l = (lignes as any[]).find((x) => x.app_produit_id === p.id); return { nom: p.nom, ...estimerStock(p.id, l ? Number(l.quantite) : null, cpt ? String((cpt as any).fin) : null, (cmds as any[]) || [], (entrees as any[]) || []) }; });
      return rep(200, { ...base, estimation: true, dernier_comptage: cpt ? String((cpt as any).fin) : null, stock });
    }

    // ── N2 / N3 : aperçu puis exécution ───────────────────────────────────────────────────────────────────────────
    if (d.action === 'gls_etiquette') {
      const r = await interne('gls-create-shipment', { cmdId: d.cmdId, dryRun: !confirme });
      if (!r.j?.ok) return rep(r.http === 409 ? 409 : 502, { ok: false, erreur: 'GLS : ' + String(r.j?.error || r.j?.erreur || 'refus (HTTP ' + r.http + ')').slice(0, 200) });
      return rep(200, { ...base, gls: resumeGls(r.j), fait: confirme });
    }
    if (d.action === 'gls_retour') {
      const r = await interne('gls-create-shipment', { action: 'pickReturn', cmdId: d.cmdId, poids: d.poids ?? 15, dryRun: !confirme });
      if (!r.j?.ok) return rep(502, { ok: false, erreur: 'GLS : ' + String(r.j?.error || 'refus (HTTP ' + r.http + ')').slice(0, 200) });
      return rep(200, { ...base, gls: resumeGls(r.j), poids: d.poids ?? 15, fait: confirme });
    }
    if (d.action === 'planifier' || d.action === 'deplacer') {
      const p = champsPlanification(d, c!); const avant = { date: String(c!.date_livraison || ''), transporteur: String(c!.transporteur || ''), statut: String(c!.statut || '') };
      const apres = { date: d.date, transporteur: String(p.transporteur || avant.transporteur), statut: String(p.statut || avant.statut) };
      if (!confirme) return rep(200, { ...base, avant, apres });
      const { error } = await sb.from('commandes').update(p).eq('id', d.cmdId); if (error) return ecritureRefusee(error);
      return rep(200, { ...base, avant, apres, fait: true });
    }
    if (d.action === 'changer_statut') {
      const avant = String(c!.statut || '');
      if (!confirme) return rep(200, { ...base, avant, apres: d.statut });
      const { error } = await sb.from('commandes').update({ statut: d.statut, updated_at: new Date().toISOString() }).eq('id', d.cmdId); if (error) return ecritureRefusee(error);
      return rep(200, { ...base, avant, apres: d.statut, fait: true });
    }
    if (d.action === 'marquer_livre') {
      if (!confirme) return rep(200, { ...base, avant: String(c!.statut || ''), apres: 'livré', rappel: 'preuve de livraison RANOU : vérifier avec le livreur' });
      const { error } = await sb.from('commandes').update({ statut: 'livré', updated_at: new Date().toISOString() }).eq('id', d.cmdId); if (error) return ecritureRefusee(error);
      return rep(200, { ...base, avant: String(c!.statut || ''), apres: 'livré', fait: true });
    }
    if (d.action === 'modifier_commande') {
      const m = champsModification(d, c!);
      // v2.22 (revue Codex PR 26 sur cf58971) : commande sans lignes dont le produit principal CHANGE vers un produit non vendable
      if (m.apres.produit !== undefined && nomNormalise(m.apres.produit) !== nomNormalise(c!.produit)) {
        const catM = await catalogue(); if (!catM) return catalogueIllisible();
        const nvM = produitPrincipalNonVendable(m.apres.lignes !== undefined ? m.apres.lignes : c!.lignes, m.apres.produit, catM);
        if (nvM) return rep(422, { ok: false, erreur: `« ${nvM.nom} » n'est pas encore vendable (prix de vente à définir)` });
      }
      const visible = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'updated_at').map(([k, v]) => [k, k === 'tel' ? telMasque(String(v)) : k === 'adresse' ? String(v).replace(/^.*?(\b\d{5}\b)/, '… $1') : k === 'client' ? '(nom)' : v]));
      if (!confirme) return rep(200, { ...base, avant: visible(m.avant), apres: visible(m.apres), avertissements: m.avertissements });
      const { error } = await sb.from('commandes').update(m.apres).eq('id', d.cmdId); if (error) return ecritureRefusee(error);
      return rep(200, { ...base, avant: visible(m.avant), apres: visible(m.apres), avertissements: m.avertissements, fait: true });
    }
    if (d.action === 'modifier_prix') {
      const p = champsPrix(d, c!); const avant = Number(c!.prix) || 0;
      // v2.23 (revue Codex PR 26 sur 40f0bd6) : modifier_prix efface la remise globale ; elle est FIGÉE si la commande contient un produit
      // non vendable (la base refuse aussi : commandes_produit_vendable_garde) → refus clair, avant tout aperçu
      if (remiseGlobaleModifiee(c!, p)) {
        const catP = await catalogue(); if (!catP) return catalogueIllisible();
        const nvP = produitNonVendableDeCommande(c!.lignes, c!.produit, catP);
        if (nvP) return rep(422, { ok: false, erreur: `« ${nvP.nom} » n'est pas encore vendable (prix de vente à définir) : la remise globale de cette commande est figée, modifier_prix l'effacerait (passer par l'appli, administrateur)` });
      }
      if (!confirme) return rep(200, { ...base, avant, apres: d.prix, motif: d.motif });
      const { error } = await sb.from('commandes').update(p).eq('id', d.cmdId); if (error) return ecritureRefusee(error);
      const { data: v } = await sb.from('commandes').select('prix').eq('id', d.cmdId).maybeSingle();
      if (!v || Number((v as any).prix) !== d.prix) return rep(409, { ok: false, erreur: 'la base a refusé le nouveau prix (verrou de paiement) : passer par l\'appli, administrateur' });
      return rep(200, { ...base, avant, apres: d.prix, motif: d.motif, fait: true });
    }
    if (d.action === 'annuler_commande') {
      const p = champsAnnulation(d); const apres = { statut: 'annulé', motif: p.annulation_motif, commentaire: p.annulation_commentaire };
      if (!confirme) return rep(200, { ...base, avant: String(c!.statut || ''), apres });
      const { error } = await sb.from('commandes').update(p).eq('id', d.cmdId); if (error) return ecritureRefusee(error);
      return rep(200, { ...base, avant: String(c!.statut || ''), apres, fait: true });
    }
    if (d.action === 'supprimer_commande') {
      if (!confirme) return rep(200, { ...base, suppression: { motif: d.motif, irreversible: true } });
      const { error } = await sb.from('commandes').delete().eq('id', d.cmdId); if (error) return ecritureRefusee(error);
      return rep(200, { ...base, suppression: { motif: d.motif, irreversible: true }, fait: true });
    }
    if (d.action === 'envoyer_sms') {
      const tel = String(c!.tel || '').trim(); const apercu = { destinataire: telMasque(tel), texte: String(d.texte).trim() };
      if (!confirme) return rep(200, { ...base, sms: apercu });
      // 22/11/2026 : SMS « prévenir les clients de demain » (d.prevenir === true) : parcours testé de bout en bout (envoyerAvecReservation) : réservation ATOMIQUE tous canaux
      // AVANT l'envoi ; déjà prévenu = 409 ; base injoignable = 503 (rien ne part) ; échec CERTAIN (send-sms répond success:false) = réservation libérée sur le jour réservé ;
      // échec INDÉTERMINÉ (exception, passerelle illisible) = réservation GARDÉE (aucun doublon) et l'appelant est prévenu de vérifier l'historique SMS.
      if ((d as any).prevenir === true) {
        let dernier: { http: number; j: any } | null = null;
        const issue = await envoyerAvecReservation({
          sb, cmdId: String(c!.id), canal: 'jarvis',
          envoyer: async () => { const r = await interne('send-sms', { tel, message: apercu.texte, type: 'jarvis', client: String(c!.client || ''), cmdId: String(c!.id) }); dernier = r; return { ok: !!r.j?.success && r.j?.indetermine !== true, certain: echecCertain(r) }; },   // revue Codex #20 : un « succès » marqué indéterminé (200 OVH illisible) n'est PAS un succès : réservation gardée
        });
        // revue Codex #20 : send-sms signale `journal_echoue` quand l'historique n'a pas pu être écrit : JARVIS le dit (aucune trace de cet envoi dans l'historique)
        const jEch = (dernier as any)?.j?.journal_echoue === true; const noteJ = jEch ? ' ATTENTION : l’historique SMS n’a pas pu être écrit, il ne contient aucune trace de cet envoi.' : '';
        if (issue.issue === 'deja') return rep(409, { ok: false, erreur: issue.raison });
        if (issue.issue === 'bloque_indisponible') return rep(issue.code, { ok: false, erreur: issue.raison });
        if (issue.issue === 'echec_certain') return rep(502, { ok: false, erreur: 'SMS non envoyé (HTTP ' + (dernier as any)?.http + ')' + (issue.liberation_echouee ? ' ; ATTENTION : la réservation du jour n’a pas pu être libérée, ce client restera bloqué jusqu’à minuit (prévenir à la main ou réessayer demain)' : '') + noteJ });
        if (issue.issue === 'echec_indetermine') return rep(502, { ok: false, erreur: 'résultat de l’envoi INDÉTERMINÉ : le SMS est peut-être parti, vérifie l’historique SMS (commande ' + String(c!.id) + ') ; ' + phraseIndetermine(issue.jour) + noteJ });
        return rep(200, { ...base, sms: apercu, fait: true, ...(jEch ? { journal_echoue: true, avertissement: noteJ.trim() } : {}) });
      }
      let r: { http: number; j: any }; try { r = await interne('send-sms', { tel, message: apercu.texte, type: 'jarvis', client: String(c!.client || ''), cmdId: String(c!.id) }); } catch { r = { http: 0, j: null }; }   // revue Codex #21 : exception ou réponse absente = INDÉTERMINÉ
      const jE2 = r.j?.journal_echoue === true; const nJ2 = jE2 ? ' ATTENTION : l’historique SMS n’a pas pu être écrit, il ne contient aucune trace de cet envoi.' : '';
      if (r.j?.indetermine === true || (r.j?.success !== true && !echecCertain(r))) return rep(502, { ok: false, erreur: 'résultat de l’envoi INDÉTERMINÉ : le SMS est peut-être parti, vérifie l’historique SMS (commande ' + String(c!.id) + ')' + nJ2 });
      if (!r.j?.success) return rep(502, { ok: false, erreur: 'SMS non envoyé (HTTP ' + r.http + ')' + nJ2 });
      return rep(200, { ...base, sms: apercu, fait: true, ...(jE2 ? { journal_echoue: true, avertissement: nJ2.trim() } : {}) });
    }
    // v2.16 : rien de JARVIS dans le SMS ; le texte réel (avec le lien) ne part que vers send-sms (gestionnaire testé : _shared/jarvis-facture-sms.ts)
    if (d.action === 'envoyer_facture_sms') return actionFactureSms(c!, confirme, base, { interne, rep, cle: SECRET_JARVIS, consommer: consommerUsageFacture, reserverFacture: (id) => reserverFactureManuelle(sb, id), libererFacture: (id) => libererAvis(sb, ['facture:' + id]) }, d.autorisation);
    if (d.action === 'sav') {
      const sav = construireSav(d, c!);
      // v2.22 (revue Codex PR 26 sur cf58971) : SAV sans lignes = produit à livrer contrôlé comme une ligne (la base le refuse aussi)
      const catS = await catalogue(); if (!catS) return catalogueIllisible();
      const nvS = produitPrincipalNonVendable(sav.lignes, sav.produit, catS);
      if (nvS) return rep(422, { ok: false, erreur: `« ${nvS.nom} » n'est pas encore vendable (prix de vente à définir)` });
      const visible ={ id: sav.id, produit: sav.produit, origine: sav.origine, date_livraison: sav.date_livraison, instr: sav.instr };
      if (!confirme) return rep(200, { ...base, sav: visible });
      const { data: existe } = await sb.from('commandes').select('id').eq('id', sav.id).maybeSingle();
      if (existe) return rep(409, { ok: false, erreur: 'numéro de SAV déjà pris : recommence dans une seconde' });
      const { error } = await sb.from('commandes').insert(sav); if (error) return rep(502, { ok: false, erreur: 'création du SAV refusée par la base' });
      return rep(200, { ...base, sav: visible, fait: true });
    }
    if (d.action === 'litige') {
      const p = champsLitige(d); const avant = avantLitige(c!);
      if (!confirme) return rep(200, { ...base, litige: { avant, apres: p } });
      const { error } = await sb.from('commandes').update(p).eq('id', d.cmdId); if (error) return ecritureRefusee(error);
      return rep(200, { ...base, litige: { avant, apres: p }, fait: true });
    }
    if (d.action === 'creer_commande') {
      let reprise: Record<string, unknown> = {};
      if (d.source === 'commande') { // v2.7 : coordonnées recopiées par le serveur, jamais renvoyées
        const { data: src } = await sb.from('commandes').select('client, tel, email, adresse, etage, ascenseur, code, statut').eq('id', d.depuis).maybeSingle();
        const co = coordonneesDepuis(src as any); if ('erreur' in co) return rep(422, { ok: false, erreur: co.erreur });
        reprise = { statut_source: String((src as any).statut || ''), ...(d.nom_annonce ? { nom_concorde: nomConcorde(String(d.nom_annonce), co.champs.client) } : {}) }; // relecture : dit, jamais le nom
        Object.assign(d, co.champs);
      }
      const cat = await catalogue(); if (!cat) return catalogueIllisible(); const l = lignesCommande(d.lignes!, cat); if (l.erreur) return rep(422, { ok: false, erreur: l.erreur });
      const { data: ids } = await sb.from('commandes').select('id').like('id', '#%').order('created_at', { ascending: false }).limit(300);
      let id = prochainNumero((ids || []).map((x: any) => String(x.id)));
      const cmd = construireCommande(d, id, l.lignes);
      const visible = { id, ...(l.rapproches ? { produits_rapproches: l.rapproches } : {}), ...(d.source === 'commande' ? { coordonnees_reprises_de: d.depuis, client_initiales: initiales(String(d.client || '')), client_nom: String(d.client || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60), ...reprise } : {}), produit: cmd.produit, prix: cmd.prix, cp: d.cp, ville: d.ville, transporteur: cmd.transporteur, date_livraison: cmd.date_livraison, origine: cmd.origine, paiement: 'à la livraison', sans_prix: l.lignes.filter((x) => !x.produitId).map((x) => x.produit) };
      if (!confirme) return rep(200, { ...base, nouvelle: visible });
      let { error } = await sb.from('commandes').insert(cmd);
      if (error && String((error as any).code) === '23505') { id = '#' + (Number(id.slice(1)) + 1); ({ error } = await sb.from('commandes').insert({ ...cmd, id })); }
      if (error) return ecritureRefusee(error);
      return rep(200, { ...base, nouvelle: { ...visible, id }, fait: true });
    }
    if (d.action === 'stock_entree' || d.action === 'stock_correction') {
      const { data: p } = await sb.from('produits').select('id, nom').eq('id', d.produit).maybeSingle();
      if (!p) return rep(404, { ok: false, erreur: 'produit inconnu (identifiant de l\'appli attendu)' });
      if (d.action === 'stock_entree') {
        const e = entreeStock(d); const visible = { produit: (p as any).nom, quantite: d.qte, motif: e.motif };
        if (!confirme) return rep(200, { ...base, entree: visible });
        const { error } = await sb.from('stock_entrees').insert(e); if (error) return ecritureRefusee(error);
        return rep(200, { ...base, entree: visible, fait: true });
      }
      const a = alerteCorrectionStock(d); const visible = { produit: (p as any).nom, quantite: -d.qte!, motif: d.motif, traitement: 'alerte pour le prochain comptage (aucune écriture de stock silencieuse)' };
      if (!confirme) return rep(200, { ...base, correction: visible });
      const { error } = await sb.from('gls_alertes').insert(a); if (error) return ecritureRefusee(error);
      return rep(200, { ...base, correction: visible, fait: true });
    }
    if (d.action === 'stock_chargement' || d.action === 'stock_retour_depot') {
      const m = mouvementCamion(d); const visible = { type: m.type, produit: m.produit_libelle, quantite: m.quantite, livreur: d.livreur };
      if (!confirme) return rep(200, { ...base, mouvement: visible });
      const { error } = await sb.from('mouvements_stock').insert(m); if (error) return ecritureRefusee(error);
      return rep(200, { ...base, mouvement: visible, fait: true });
    }
  } catch (_e) { return rep(500, { ok: false, erreur: 'erreur interne' }); }
  return rep(422, { ok: false, erreur: 'action non autorisée' });
});
