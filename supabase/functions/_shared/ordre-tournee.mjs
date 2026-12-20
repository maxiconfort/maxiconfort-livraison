// ════════════════════════════════════════════════════════════════════
// Ordre automatique de la tournée du jour (demande Borhen du 16/12/2026) — LOGIQUE PURE, sans réseau ni base.
// L'algorithme d'ordonnancement (créneaux, 2-opt, or-opt) est celui de l'appli : ordre-tournee-algo.mjs (généré).
// Ici : quand ordonner, avec quels points de départ / d'arrivée, et comment reconstruire la liste d'arrêts.
// ════════════════════════════════════════════════════════════════════
import { optimOrdonnerCreneaux, optimResoudreCreneau } from './ordre-tournee-algo.mjs';

// Dépôt : 10 rue du Ballon, 93160 Noisy-le-Grand (géocodé le 16/12/2026). L'appli avait Villiers-sur-Marne par erreur.
export const DEPOT = { lat: 48.833265, lng: 2.5798 };
export const DUREE_ARRET_MIN = 15;
export const DEPART_MIN = 8 * 60;

// Un arrêt « actif » n'est pas encore commencé. Tout autre statut (livré, absent, reporté, arrivé…) est figé.
export const STATUTS_ACTIFS = ['en-attente'];
const norm = (s) => String(s == null ? '' : s).trim();

// Signature des entrées du calcul pour UN arrêt (ce qui peut changer l'ordre) : adresse et consigne.
// ctx = livreur + domicile utilisés pour la passe : s'ils changent (autre livreur, autre domicile), le point d'arrivée change et il faut recalculer.
export function signatureArret(s, ctx) {
  // tout ce qui entre dans le calcul de l'ordre : adresse, consigne, ET le créneau structuré (imperatif / creneauDebut / creneauFin) que l'appli peut poser
  return [norm(s.adresse), norm(s.instr), s.imperatif ? '1' : '0', norm(s.creneauDebut), norm(s.creneauFin), norm(ctx)].join('|');
}

// Raison de ne PAS ordonner (null = on peut ordonner).
// Mémoire de la dernière passe automatique = le champ ordreAutoRang (1, 2, 3…) posé sur chaque arrêt DANS LA MÊME ÉCRITURE que le nouvel
// ordre : aucune seconde écriture, donc rien qui puisse se désynchroniser. Si les arrêts qui portent ce champ ne sont plus rangés dans
// l'ordre de leur rang, quelqu'un a modifié l'ordre à la main : on n'y touche plus.
export function pourquoiIgnorer(tournee, aujourdhui, ctx) {
  if (!tournee || !Array.isArray(tournee.stops)) return 'tournée sans arrêts lisibles';
  if (norm(tournee.date_tournee) !== aujourdhui) return 'pas la tournée du jour';
  if (!/pr[ée]par[ée]e|en cours/i.test(norm(tournee.statut))) return 'statut de tournée ' + norm(tournee.statut);
  const stops = tournee.stops;
  if (stops.some((s) => !s || !norm(s.cmdId))) return 'arrêt sans numéro de commande';
  if (stops.length < 2) return 'moins de 2 arrêts';
  if (stops.some((s) => !STATUTS_ACTIFS.includes(norm(s.statut)))) return 'tournée déjà commencée (un arrêt n\'est plus « en-attente »)';
  if (stops.some((s) => !norm(s.adresse))) return 'arrêt sans adresse';
  if (stops.some((s) => s.ordreAdmin === true)) return 'ordre choisi par l’administrateur (appli) : respecté';
  const rangs = stops.map((s) => (Number.isInteger(s.ordreAutoRang) ? s.ordreAutoRang : null));
  const classes = rangs.filter((r) => r !== null);
  if (classes.length) {
    for (let i = 1; i < classes.length; i++) if (classes[i] <= classes[i - 1]) return 'ordre modifié à la main depuis la dernière passe : respecté';
    // La passe précédente est-elle encore EXACTEMENT d'actualité ? Même effectif (un arrêt ajouté ou retiré invalide) et mêmes entrées du calcul
    // (adresse et consigne de chaque arrêt : un créneau ajouté après coup invalide) ; sinon on recalcule.
    const aJour = classes.length === stops.length && stops.every((s) => s.ordreAutoN === stops.length && s.ordreAutoSig === signatureArret(s, ctx));
    if (aJour) return 'déjà ordonnée automatiquement (rien de nouveau)';
  }
  return null;
}

// Le DOMICILE du livreur est saisi au niveau de la commune (« Conflans-Sainte-Honorine, France ») : on accepte une commune ou plus fin (place_rank >= 12),
// jamais une région ou un pays. C'est seulement le point d'arrivée approximatif de la tournée.
export function resultatNominatimCommune(r) {
  if (!r || !Number.isFinite(parseFloat(r.lat)) || !Number.isFinite(parseFloat(r.lon))) return false;
  const rang = Number(r.place_rank);
  return Number.isFinite(rang) && rang >= 12;
}

// Un résultat Nominatim est-il assez PRÉCIS pour ordonner une tournée ? Au moins le niveau « rue » (place_rank >= 26) ; si l'adresse
// contient un code postal, le résultat doit être dans le même code postal. Sinon : refusé (la tournée n'est pas touchée).
export function resultatNominatimPrecis(r, adresse) {
  if (!r || !Number.isFinite(parseFloat(r.lat)) || !Number.isFinite(parseFloat(r.lon))) return false;
  const rang = Number(r.place_rank);
  if (!Number.isFinite(rang) || rang < 26) return false;
  const cp = String(adresse || '').match(/\b\d{5}\b/);
  const cpRes = r.address && r.address.postcode ? String(r.address.postcode).replace(/\s/g, '') : '';
  if (cp && cpRes !== cp[0]) return false; // code postal dans l'adresse : le résultat doit en renvoyer UN, identique (sinon sa commune n'est pas vérifiable)
  return true;
}

// 20/12/2026 (essai à blanc de la nuit : #2377 « introuvable » sans cause connue, les journaux ne disaient rien) : JOURNALISER LA CAUSE du refus du géocodage.
// Texte court, SANS aucune donnée client (jamais l'adresse, ni la réponse brute) : statut HTTP, nature de l'erreur, rang ou code postal refusé.
export function causeNominatim(statut, donnees, adresse, commune = false) {
  if (!(statut >= 200 && statut < 300)) return 'service de géocodage : HTTP ' + (Number.isFinite(Number(statut)) ? Number(statut) : '?');
  if (!Array.isArray(donnees)) return 'service de géocodage : réponse inattendue';
  if (!donnees.length) return 'service de géocodage : aucun résultat';
  const r = donnees[0];
  if (!r || !Number.isFinite(parseFloat(r.lat)) || !Number.isFinite(parseFloat(r.lon))) return 'service de géocodage : coordonnées invalides';
  const rang = Number(r.place_rank);
  if (!Number.isFinite(rang)) return 'service de géocodage : rang absent';
  if (commune ? rang < 12 : rang < 26) return 'précision insuffisante (rang ' + rang + ', il faut ' + (commune ? 12 : 26) + ')';
  if (!commune) {
    const cp = String(adresse || '').match(/\b\d{5}\b/);
    const cpRes = r.address && r.address.postcode ? String(r.address.postcode).replace(/\s/g, '') : '';
    if (cp && cpRes !== cp[0]) return cpRes ? 'code postal différent du résultat' : 'résultat sans code postal';
  }
  return 'refusé pour une raison inconnue';
}
// Décision PURE sur la réponse du service de géocodage (testable) : le STATUT HTTP est examiné d'abord (une réponse en erreur n'est jamais acceptée, même avec
// un corps qui ressemble à un résultat ; un 429 au corps illisible reste « HTTP 429 »), puis la lisibilité du corps, puis la précision.
// Renvoie des coordonnées { lat, lng } ou un refus { refus } portant une cause courte, sans donnée client.
export function decisionNominatim(statut, donnees, adresse, commune = false, illisible = false) {
  if (!(statut >= 200 && statut < 300)) return { refus: causeNominatim(statut, null, adresse, commune) };
  if (illisible) return { refus: 'service de géocodage : réponse illisible (HTTP ' + statut + ')' };
  if (Array.isArray(donnees) && donnees.length && (commune ? resultatNominatimCommune(donnees[0]) : resultatNominatimPrecis(donnees[0], adresse))) return { lat: parseFloat(donnees[0].lat), lng: parseFloat(donnees[0].lon) };
  return { refus: causeNominatim(statut, donnees, adresse, commune) };
}

// Liste FERMÉE de noms d'erreurs connus (jamais un nom libre : un nom de client ne doit jamais pouvoir être journalisé).
const ERREURS_CONNUES = ['TimeoutError', 'AbortError', 'TypeError', 'SyntaxError', 'RangeError', 'NetworkError', 'Error'];
export function causeException(e) {
  return 'service de géocodage : exception ' + (e && ERREURS_CONNUES.includes(e.name) ? e.name : 'inconnue');   // le nom seulement, jamais le message qui peut contenir l'adresse
}

// Distance à vol d'oiseau (km) et temps de repli quand le service de routes ne répond pas (×1,3 route, 35 km/h en ville).
export function distanceKm(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export function matriceRepli(points) {
  return points.map((a) => points.map((b) => (a === b ? 0 : (distanceKm(a, b) * 1.3 / 35) * 60)));
}

// Calcule le nouvel ordre. points = [dépôt, arrêt 1…N, (domicile)] ; matriceMin = minutes ; retourne les arrêts réordonnés.
export function ordonner(stops, points, matriceMin, avecDomicile, departMin) {
  const n = stops.length;
  const indices = []; for (let i = 1; i <= n; i++) indices.push(i);
  const endpoint = avecDomicile ? n + 1 : null;
  const infos = {};
  stops.forEach((s, k) => { const r = optimResoudreCreneau(s); infos[k + 1] = { ready: r.ready, due: r.due }; });
  const ordre = optimOrdonnerCreneaux(indices, 0, endpoint, matriceMin, matriceMin, infos, departMin, DUREE_ARRET_MIN);
  return {
    stops: ordre.map((idx, pos) => Object.assign({}, stops[idx - 1], { num: pos + 1 })),
    retards: creneauxEnRetard(ordre, stops, matriceMin, departMin),
  };
}

// Arrivées simulées dans l'ordre choisi (ordreIdx = indices 1..N des points) : liste des arrêts servis APRÈS la fin de leur créneau.
export function creneauxEnRetard(ordreIdx, stops, matriceMin, departMin) {
  const retards = [];
  let t = departMin, prec = 0;
  ordreIdx.forEach((idx) => {
    const s = stops[idx - 1];
    t += matriceMin[prec][idx] || 0;
    const r = optimResoudreCreneau(s);
    if (r.ready != null && t < r.ready) t = r.ready;
    if (r.due != null && t > r.due) retards.push({ cmdId: s.cmdId, arrivee: Math.round(t), fin: r.due });
    t += DUREE_ARRET_MIN; prec = idx;
  });
  return retards;
}

export function minutesParis(date) {
  const p = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(date);
  const h = +p.find((x) => x.type === 'hour').value % 24, m = +p.find((x) => x.type === 'minute').value;
  return h * 60 + m;
}
export function jourParis(date) {
  return new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
export function marqueurPour(stops) { return { at: null, ordre: stops.map((s) => norm(s.cmdId)) }; }

// Fenêtre locale d'exécution (heure de Paris) : 06:00 – 07:45. Les deux passages du cron sont en UTC (05:30 et 06:30) pour couvrir l'heure d'été et
// l'heure d'hiver ; en dehors de cette fenêtre la fonction ne fait RIEN (jamais d'ordre changé après le départ prévu de 8 h). Un essai à blanc (dryRun) passe toujours.
export const FENETRE_DEBUT_MIN = 6 * 60;
export const FENETRE_FIN_MIN = 7 * 60 + 45;
export function fenetreOuverte(date) {
  const m = minutesParis(date);
  return m >= FENETRE_DEBUT_MIN && m <= FENETRE_FIN_MIN;
}
