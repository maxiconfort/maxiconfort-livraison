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
//  - Un ordre modifié à la main après la passe automatique est respecté (marqueur parametres.ordre_auto_<tournée>).
//  - Écriture « compare-and-set » sur updated_at : si la tournée a bougé entre la lecture et l'écriture, rien n'est écrit.
//  - Adresse introuvable : la tournée n'est pas touchée (jamais d'ordre faux). Aucune commande, aucun stock, aucun SMS touchés.
//  - Appel réservé aux tâches internes (x-cron-secret / clé secrète) ; { dryRun:true } calcule sans écrire.
// ════════════════════════════════════════════════════════════════════
// deno-lint-ignore-file no-explicit-any
import { appelInterne, refus, EN_TETES_AUTORISES } from '../_shared/controle-appelant.ts';
import { DEPOT, DEPART_MIN, jourParis, minutesParis, pourquoiIgnorer, matriceRepli, ordonner } from '../_shared/ordre-tournee.mjs';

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

async function nominatim(q: string): Promise<{ lat: number; lng: number } | null> {
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=fr&q=' + encodeURIComponent(q),
      { headers: { 'User-Agent': 'maxiconfort-livraison-tournee-auto/1.0', 'Accept-Language': 'fr' }, signal: AbortSignal.timeout(15000) });
    const d = await r.json();
    if (Array.isArray(d) && d.length) return { lat: parseFloat(d[0].lat), lng: parseFloat(d[0].lon) };
  } catch (_e) { /* null */ }
  return null;
}
// Géocode une adresse (1 requête/seconde exigée par Nominatim). Repli : code postal seul = centre de la commune (approximatif).
async function geocoder(adresse: string): Promise<{ lat: number; lng: number; approx?: boolean } | null> {
  let c: any = await nominatim(adresse + ', France'); await attendre(1100);
  if (c) return c;
  const cp = adresse.match(/\b\d{5}\b/);
  if (cp) { c = await nominatim(cp[0] + ', France'); await attendre(1100); if (c) return { ...c, approx: true }; }
  return null;
}

async function matriceOsrm(points: { lat: number; lng: number }[]): Promise<number[][] | null> {
  try {
    const coords = points.map((p) => p.lng + ',' + p.lat).join(';');
    const r = await fetch('https://router.project-osrm.org/table/v1/driving/' + coords + '?annotations=duration', { signal: AbortSignal.timeout(20000) });
    if (!r.ok) return null;
    const d = await r.json();
    if (d.code !== 'Ok' || !Array.isArray(d.durations)) return null;
    return d.durations.map((row: number[]) => row.map((v) => (v ? v / 60 : 0)));
  } catch (_e) { return null; }
}

async function traiterTournee(t: any, aujourdhui: string, maintenantMin: number, dryRun: boolean): Promise<any> {
  const cleMarq = 'ordre_auto_' + t.id;
  const m = await sb('parametres?select=valeur&cle=eq.' + encodeURIComponent(cleMarq));
  let marqueur: any = null;
  try { marqueur = m.data && m.data[0] ? JSON.parse(m.data[0].valeur) : null; } catch { marqueur = null; }
  const raison = pourquoiIgnorer(t, marqueur, aujourdhui);
  if (raison) return { tournee: t.id, action: 'ignorée', raison };

  // Coordonnées : réutilise celles déjà mémorisées sur l'arrêt si l'adresse n'a pas changé
  const stops: any[] = t.stops.map((s: any) => ({ ...s }));
  for (const s of stops) {
    if (typeof s._lat === 'number' && typeof s._lng === 'number' && s._geoAdresse === s.adresse) continue;
    const c = await geocoder(String(s.adresse));
    if (!c) return { tournee: t.id, action: 'ignorée', raison: 'adresse introuvable : ' + s.cmdId + ' (' + s.adresse + ') — tournée non touchée' };
    s._lat = c.lat; s._lng = c.lng; s._geoAdresse = s.adresse; s._geoApprox = !!c.approx;
  }
  // Domicile du livreur (fin de tournée)
  let domicile: { lat: number; lng: number } | null = null;
  const nom = String(t.livreur || '').toUpperCase().trim();
  const dom = await sb('parametres?select=valeur&cle=eq.' + encodeURIComponent('livreur_' + nom + '_domicile'));
  const adrDom = dom.data && dom.data[0] ? String(dom.data[0].valeur || '').trim() : '';
  if (adrDom) domicile = await geocoder(adrDom);

  const points = [DEPOT, ...stops.map((s) => ({ lat: s._lat, lng: s._lng }))];
  if (domicile) points.push(domicile);
  const osrm = await matriceOsrm(points);
  const matrice = osrm || matriceRepli(points);
  const departMin = Math.max(DEPART_MIN, maintenantMin);
  const nouveaux = ordonner(stops, points, matrice, !!domicile, departMin);

  const ancienOrdre = t.stops.map((s: any) => s.cmdId), nouvelOrdre = nouveaux.map((s: any) => s.cmdId);
  const resultat: any = { tournee: t.id, action: dryRun ? 'calculée (aucune écriture)' : 'ordonnée', ancienOrdre, nouvelOrdre, source: osrm ? 'osrm' : 'repli distance', domicile: !!domicile };
  if (dryRun) return resultat;

  // Écriture compare-and-set : seulement si la tournée n'a pas bougé depuis la lecture
  const w = await sb('tournees?id=eq.' + encodeURIComponent(t.id) + '&updated_at=eq.' + encodeURIComponent(t.updated_at),
    { method: 'PATCH', headers: { 'Prefer': 'return=representation' }, body: JSON.stringify({ stops: nouveaux }) });
  if (!w.ok) return { tournee: t.id, action: 'erreur', raison: 'écriture refusée HTTP ' + w.status };
  if (!Array.isArray(w.data) || w.data.length !== 1) return { tournee: t.id, action: 'ignorée', raison: 'tournée modifiée pendant le calcul : rien écrit' };
  await sb('parametres?on_conflict=cle', { method: 'POST', headers: { 'Prefer': 'resolution=merge-duplicates' },
    body: JSON.stringify({ cle: cleMarq, valeur: JSON.stringify({ at: new Date().toISOString(), ordre: nouvelOrdre }) }) });
  return resultat;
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
    const lt = await sb('tournees?select=id,livreur,date_tournee,statut,stops,updated_at&date_tournee=eq.' + jour);
    if (!lt.ok) return new Response(JSON.stringify({ ok: false, error: 'lecture des tournées HTTP ' + lt.status }), { status: 500, headers: JSON_H });
    const resultats = [];
    for (const t of lt.data || []) resultats.push(await traiterTournee(t, jour, minutes, dryRun));
    console.log('tournee-ordre-auto', jour, JSON.stringify(resultats));
    return new Response(JSON.stringify({ ok: true, actif: true, dryRun, jour, resultats }), { headers: JSON_H });
  } catch (e: any) {
    console.error('tournee-ordre-auto exception:', e?.message || e);
    return new Response(JSON.stringify({ ok: false, error: String(e?.message || e) }), { status: 500, headers: JSON_H });
  }
});
