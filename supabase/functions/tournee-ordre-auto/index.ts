// ════════════════════════════════════════════════════════════════════
// Edge Function : tournee-ordre-auto (v1 — 16/12/2026, demande Borhen)
// ════════════════════════════════════════════════════════════════════
// Range AUTOMATIQUEMENT la tournée du jour avant le départ du livreur : départ dépôt (Noisy-le-Grand), fin proche du
// domicile du livreur (parametres.livreur_<NOM>_domicile), créneaux horaires des notes de commande respectés
// (même algorithme que le bouton « Optimiser » de l'appli : _shared/ordre-tournee-algo.mjs, généré depuis l'appli).
//
// GARDE-FOUS
//  - INTERRUPTEUR parametres.ordre_auto_actif : ÉTEINT par défaut (valeur autre que '1' = la fonction ne fait rien).
//  - Ne touche que la tournée DU JOUR, tant qu'AUCUN arrêt n'est commencé (tous « en-attente »).
//  - Écriture « compare-and-set » sur updated_at : si la tournée a bougé entre la lecture et l'écriture, rien n'est écrit.
//  - Adresse non trouvée avec précision, marqueur ou domicile illisible, créneau impossible à tenir : la tournée n'est pas touchée (jamais d'ordre faux).
//  - Ordre choisi par l'administrateur dans l'appli (ordreAdmin) ou modifié à la main après la passe (ordreAutoRang, écrit avec l'ordre) : respecté.
//  - Sans domicile du livreur, adresse de précision insuffisante (niveau rue, même code postal) ou durée de trajet absente : tournée intacte. Aucune commande, aucun stock, aucun SMS touchés.
//  - Appel réservé aux tâches internes (x-cron-secret / clé secrète) ; { dryRun:true } calcule sans écrire.
// ════════════════════════════════════════════════════════════════════
// deno-lint-ignore-file no-explicit-any
import { appelInterne, refus, EN_TETES_AUTORISES } from '../_shared/controle-appelant.ts';
import { jourParis, minutesParis, resultatNominatimPrecis, resultatNominatimCommune, resultatBanPrecis, adressePourBan, fenetreOuverte } from '../_shared/ordre-tournee.mjs';
import { traiterTournee } from '../_shared/ordre-tournee-service.mjs';

const SB_URL = Deno.env.get('SUPABASE_URL') || '';
const SB_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const H = { 'apikey': SB_KEY, 'Authorization': 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': EN_TETES_AUTORISES };
const JSON_H = { 'Content-Type': 'application/json', ...CORS };
const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sb(path: string, init: any = {}) {
  const r = await fetch(SB_URL + '/rest/v1/' + path, { ...init, headers: { ...H, ...(init.headers || {}) } });
  const t = await r.text();
  let j: any = null; try { j = t ? JSON.parse(t) : null; } catch { j = t; }
  return { ok: r.ok, status: r.status, data: j };
}

async function nominatim(q: string, adresse: string, commune = false): Promise<{ lat: number; lng: number } | null> {
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&countrycodes=fr&q=' + encodeURIComponent(q),
      { headers: { 'User-Agent': 'maxiconfort-livraison-tournee-auto/1.0', 'Accept-Language': 'fr' }, signal: AbortSignal.timeout(15000) });
    const d = await r.json();
    // Précision contrôlée (niveau rue au moins, même code postal) : sinon aucune coordonnée, donc tournée intacte
    if (Array.isArray(d) && d.length && (commune ? resultatNominatimCommune(d[0]) : resultatNominatimPrecis(d[0], adresse))) return { lat: parseFloat(d[0].lat), lng: parseFloat(d[0].lon) };
  } catch (_e) { /* null */ }
  return null;
}
// Adresse précise seulement (1 requête/seconde exigée par Nominatim). Jamais de repli sur le centre de la commune.
// Secours (20/12/2026) : Base Adresse Nationale, tolérante aux compléments (bâtiment, étage, digicode…) qui font échouer Nominatim.
async function ban(adresse: string): Promise<{ lat: number; lng: number } | null> {
  // Données clients : seule l'adresse postale (numéro, rue, code postal, ville) part à la BAN, jamais téléphone ni complément ; sans code postal : rien n'est envoyé.
  const q = adressePourBan(adresse);
  if (!q) return null;
  try {
    const r = await fetch('https://api-adresse.data.gouv.fr/search/?limit=1&q=' + encodeURIComponent(q), { signal: AbortSignal.timeout(15000) });
    const d = await r.json();
    const f = d && Array.isArray(d.features) ? d.features[0] : null;
    if (f && resultatBanPrecis(f, q)) return { lat: Number(f.geometry.coordinates[1]), lng: Number(f.geometry.coordinates[0]) };
  } catch (_e) { /* null */ }
  return null;
}
async function geocoder(adresse: string) {
  let c = await nominatim(adresse + ', France', adresse); await attendre(1100);
  if (!c) c = await ban(adresse);   // jamais d'écriture : seulement une coordonnée plus sûre pour l'ordre ; refus si la précision n'est pas là
  return c;
}
// Domicile du livreur (saisi au niveau de la commune, ex. « Conflans-Sainte-Honorine, France ») : une commune suffit, c'est un point d'arrivée indicatif.
async function geocoderDomicile(adresse: string) { const c = await nominatim(/france/i.test(adresse) ? adresse : adresse + ', France', adresse, true); await attendre(1100); return c; }

// Durées en minutes ; null = service injoignable (repli distance) ; 'impossible' = le service répond mais une durée est absente
async function matriceOsrm(points: { lat: number; lng: number }[]): Promise<number[][] | null | 'impossible'> {
  try {
    const coords = points.map((p) => p.lng + ',' + p.lat).join(';');
    const r = await fetch('https://router.project-osrm.org/table/v1/driving/' + coords + '?annotations=duration', { signal: AbortSignal.timeout(20000) });
    if (!r.ok) return null;
    const d = await r.json();
    if (d.code !== 'Ok' || !Array.isArray(d.durations)) return null;
    const n = points.length;
    if (d.durations.length !== n || d.durations.some((row: any) => !Array.isArray(row) || row.length !== n || row.some((v: any) => typeof v !== 'number' || !isFinite(v)))) return 'impossible';
    return d.durations.map((row: number[]) => row.map((v) => v / 60));
  } catch (_e) { return null; }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (!appelInterne(req)) return refus();
  try {
    let body: any = {}; try { body = await req.json(); } catch { /* corps vide */ }
    const dryRun = !!body.dryRun;
    const sw = await sb('parametres?select=valeur&cle=eq.ordre_auto_actif');
    if (!(sw.data && sw.data[0] && String(sw.data[0].valeur).trim() === '1')) {
      return new Response(JSON.stringify({ ok: true, actif: false, info: 'interrupteur ordre_auto_actif éteint : rien fait' }), { headers: JSON_H });
    }
    const now = new Date(), jour = jourParis(now), minutes = minutesParis(now);
    if (!dryRun && !fenetreOuverte(now)) {
      return new Response(JSON.stringify({ ok: true, actif: true, info: 'hors de la fenêtre locale 06:00–07:45 (heure de Paris) : rien fait', heureParis: minutes }), { headers: JSON_H });
    }
    const lt = await sb('tournees?select=id,livreur,date_tournee,statut,stops,updated_at&date_tournee=eq.' + jour);
    if (!lt.ok) return new Response(JSON.stringify({ ok: false, error: 'lecture des tournées HTTP ' + lt.status }), { status: 500, headers: JSON_H });
    const resultats = [];
    for (const t of lt.data || []) resultats.push(await traiterTournee(t, jour, minutes, dryRun, { sb, geocoder, geocoderDomicile, matriceOsrm }));
    console.log('tournee-ordre-auto', jour, JSON.stringify(resultats));
    return new Response(JSON.stringify({ ok: true, actif: true, dryRun, jour, resultats }), { headers: JSON_H });
  } catch (e: any) {
    console.error('tournee-ordre-auto exception:', e?.message || e);
    return new Response(JSON.stringify({ ok: false, error: String(e?.message || e) }), { status: 500, headers: JSON_H });
  }
});
