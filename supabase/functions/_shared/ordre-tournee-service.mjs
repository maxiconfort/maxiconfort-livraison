// ════════════════════════════════════════════════════════════════════
// Traitement d'UNE tournée par l'ordre automatique (logique testée hors Deno : les accès réseau sont injectés).
// deps = { sb(path, init), geocoder(adresse) -> {lat,lng}|null (précis), geocoderDomicile(adresse) -> {lat,lng}|null (commune suffisante), matriceOsrm(points) -> minutes|null }
// Règle de prudence : au moindre doute (lecture impossible, marqueur illisible, adresse non trouvée avec précision,
// créneau impossible à tenir, tournée modifiée pendant le calcul), la tournée n'est PAS touchée.
// ════════════════════════════════════════════════════════════════════
import { DEPOT, DEPART_MIN, pourquoiIgnorer, matriceRepli, ordonner, signatureArret } from './ordre-tournee.mjs';

export async function traiterTournee(t, aujourdhui, maintenantMin, dryRun, deps) {
  const { sb, geocoder, matriceOsrm } = deps;
  const geocoderDomicile = deps.geocoderDomicile || geocoder; // le domicile est saisi au niveau de la commune : jamais le contrôle « adresse précise » des arrêts
  // Domicile du livreur (fin de tournée) : lecture impossible = tournée non touchée (ordre faux sinon)
  const nom = String(t.livreur || '').toUpperCase().trim();
  const dom = await sb('parametres?select=valeur&cle=eq.' + encodeURIComponent('livreur_' + nom + '_domicile'));
  if (!dom.ok || !Array.isArray(dom.data)) return { tournee: t.id, action: 'ignorée', raison: 'domicile du livreur illisible (HTTP ' + dom.status + ') : tournée non touchée' };
  const adrDom = dom.data[0] ? String(dom.data[0].valeur || '').trim() : '';
  // Sans domicile, la tournée ne peut pas « finir près du domicile » : elle est laissée intacte (jamais d'ordre à moitié conforme)
  if (!adrDom) return { tournee: t.id, action: 'ignorée', raison: 'domicile du livreur non renseigné (livreur_' + nom + '_domicile) : tournée non touchée' };
  // Mémoire de passe : livreur + domicile font partie des entrées (un autre livreur ou un autre domicile = autre point d'arrivée = nouveau calcul)
  const ctx = nom + '|' + adrDom;
  const raison = pourquoiIgnorer(t, aujourdhui, ctx);
  if (raison) return { tournee: t.id, action: 'ignorée', raison };

  // Coordonnées PRÉCISES seulement : adresse non trouvée = tournée intacte (jamais le centre de la commune)
  const stops = t.stops.map((s) => ({ ...s }));
  for (const s of stops) {
    if (typeof s._lat === 'number' && typeof s._lng === 'number' && s._geoAdresse === s.adresse && !s._geoApprox) continue;
    const c = await geocoder(String(s.adresse));
    // Le géocodage renvoie des coordonnées {lat,lng} ou null, ou un refus { refus: 'cause courte, sans donnée client' } : la cause voyage AVEC le résultat (jamais un état partagé)
    if (!c || typeof c.lat !== 'number' || typeof c.lng !== 'number') return { tournee: t.id, action: 'ignorée', raison: 'adresse introuvable avec précision : ' + s.cmdId + (c && typeof c.refus === 'string' && c.refus ? ' (' + c.refus + ')' : '') + ' — tournée non touchée' };
    s._lat = c.lat; s._lng = c.lng; s._geoAdresse = s.adresse; s._geoApprox = false;
  }
  const domicile = await geocoderDomicile(adrDom);
  if (!domicile || typeof domicile.lat !== 'number' || typeof domicile.lng !== 'number') return { tournee: t.id, action: 'ignorée', raison: 'domicile du livreur introuvable' + (domicile && typeof domicile.refus === 'string' && domicile.refus ? ' (' + domicile.refus + ')' : '') + ' : tournée non touchée' };

  const points = [DEPOT, ...stops.map((s) => ({ lat: s._lat, lng: s._lng }))];
  points.push(domicile);
  const osrm = await matriceOsrm(points);
  if (osrm === 'impossible') return { tournee: t.id, action: 'ignorée', raison: 'trajet impossible signalé par le service de routes (durée absente) : tournée non touchée' };
  const matrice = osrm || matriceRepli(points);
  const departMin = Math.max(DEPART_MIN, maintenantMin);
  const calc = ordonner(stops, points, matrice, true, departMin);
  // Créneau de fin impossible à tenir : on laisse l'ordre actuel et on le dit
  if (calc.retards.length) return { tournee: t.id, action: 'ignorée', raison: 'créneau(x) impossible(s) à tenir (' + calc.retards.map((r) => r.cmdId + ' arrivée ' + r.arrivee + ' min > fin ' + r.fin + ' min').join(' ; ') + ') : tournée non touchée' };

  // L'ordre ET sa mémoire (ordreAutoRang / ordreAutoN / ordreAutoSig sur chaque arrêt) partent dans UNE SEULE écriture, qui fait aussi avancer updated_at
  // (sinon le compare-and-set laisserait passer deux écrivains partis de la même version)
  const nouveaux = calc.stops.map((s, k) => ({ ...s, ordreAutoRang: k + 1, ordreAutoN: calc.stops.length, ordreAutoSig: signatureArret(s, ctx) }));
  const ancienOrdre = t.stops.map((s) => s.cmdId), nouvelOrdre = nouveaux.map((s) => s.cmdId);
  const resultat = { tournee: t.id, action: dryRun ? 'calculée (aucune écriture)' : 'ordonnée', ancienOrdre, nouvelOrdre, source: osrm ? 'osrm' : 'repli distance', domicile: true };
  if (dryRun) return resultat;

  // Écriture compare-and-set : seulement si la tournée n'a pas bougé depuis la lecture (une seule écriture : ordre + mémoire de la passe)
  const w = await sb('tournees?id=eq.' + encodeURIComponent(t.id) + '&updated_at=eq.' + encodeURIComponent(t.updated_at),
    { method: 'PATCH', headers: { 'Prefer': 'return=representation' }, body: JSON.stringify({ stops: nouveaux, updated_at: new Date().toISOString() }) });
  if (!w.ok) return { tournee: t.id, action: 'erreur', raison: 'écriture refusée HTTP ' + w.status };
  if (!Array.isArray(w.data) || w.data.length !== 1) return { tournee: t.id, action: 'ignorée', raison: 'tournée modifiée pendant le calcul : rien écrit' };
  return resultat;
}
