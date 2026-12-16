// ════════════════════════════════════════════════════════════════════
// Traitement d'UNE tournée par l'ordre automatique (logique testée hors Deno : les accès réseau sont injectés).
// deps = { sb(path, init), geocoder(adresse) -> {lat,lng}|null, matriceOsrm(points) -> minutes|null }
// Règle de prudence : au moindre doute (lecture impossible, marqueur illisible, adresse non trouvée avec précision,
// créneau impossible à tenir, tournée modifiée pendant le calcul), la tournée n'est PAS touchée.
// ════════════════════════════════════════════════════════════════════
import { DEPOT, DEPART_MIN, pourquoiIgnorer, matriceRepli, ordonner } from './ordre-tournee.mjs';

export async function traiterTournee(t, aujourdhui, maintenantMin, dryRun, deps) {
  const { sb, geocoder, matriceOsrm } = deps;
  const cleMarq = 'ordre_auto_' + t.id;
  // Marqueur : absent (aucune ligne) ≠ illisible (erreur de lecture, JSON invalide, forme inattendue) → illisible = on ne touche à rien
  const m = await sb('parametres?select=valeur&cle=eq.' + encodeURIComponent(cleMarq));
  if (!m.ok || !Array.isArray(m.data)) return { tournee: t.id, action: 'ignorée', raison: 'marqueur de l\'ordre automatique illisible (HTTP ' + m.status + ') : tournée non touchée' };
  let marqueur = null;
  if (m.data.length) {
    try { marqueur = JSON.parse(m.data[0].valeur); } catch { marqueur = undefined; }
    if (!marqueur || !Array.isArray(marqueur.ordre)) return { tournee: t.id, action: 'ignorée', raison: 'marqueur de l\'ordre automatique mal formé : tournée non touchée' };
  }
  const raison = pourquoiIgnorer(t, marqueur, aujourdhui);
  if (raison) return { tournee: t.id, action: 'ignorée', raison };

  // Coordonnées PRÉCISES seulement : adresse non trouvée = tournée intacte (jamais le centre de la commune)
  const stops = t.stops.map((s) => ({ ...s }));
  for (const s of stops) {
    if (typeof s._lat === 'number' && typeof s._lng === 'number' && s._geoAdresse === s.adresse && !s._geoApprox) continue;
    const c = await geocoder(String(s.adresse));
    if (!c) return { tournee: t.id, action: 'ignorée', raison: 'adresse introuvable avec précision : ' + s.cmdId + ' — tournée non touchée' };
    s._lat = c.lat; s._lng = c.lng; s._geoAdresse = s.adresse; s._geoApprox = false;
  }
  // Domicile du livreur (fin de tournée) : lecture impossible = tournée non touchée (ordre faux sinon)
  const nom = String(t.livreur || '').toUpperCase().trim();
  const dom = await sb('parametres?select=valeur&cle=eq.' + encodeURIComponent('livreur_' + nom + '_domicile'));
  if (!dom.ok || !Array.isArray(dom.data)) return { tournee: t.id, action: 'ignorée', raison: 'domicile du livreur illisible (HTTP ' + dom.status + ') : tournée non touchée' };
  const adrDom = dom.data[0] ? String(dom.data[0].valeur || '').trim() : '';
  let domicile = null;
  if (adrDom) {
    domicile = await geocoder(adrDom);
    if (!domicile) return { tournee: t.id, action: 'ignorée', raison: 'domicile du livreur introuvable : tournée non touchée' };
  }

  const points = [DEPOT, ...stops.map((s) => ({ lat: s._lat, lng: s._lng }))];
  if (domicile) points.push(domicile);
  const osrm = await matriceOsrm(points);
  const matrice = osrm || matriceRepli(points);
  const departMin = Math.max(DEPART_MIN, maintenantMin);
  const calc = ordonner(stops, points, matrice, !!domicile, departMin);
  // Créneau de fin impossible à tenir : on laisse l'ordre actuel et on le dit
  if (calc.retards.length) return { tournee: t.id, action: 'ignorée', raison: 'créneau(x) impossible(s) à tenir (' + calc.retards.map((r) => r.cmdId + ' arrivée ' + r.arrivee + ' min > fin ' + r.fin + ' min').join(' ; ') + ') : tournée non touchée' };

  const ancienOrdre = t.stops.map((s) => s.cmdId), nouvelOrdre = calc.stops.map((s) => s.cmdId);
  const resultat = { tournee: t.id, action: dryRun ? 'calculée (aucune écriture)' : 'ordonnée', ancienOrdre, nouvelOrdre, source: osrm ? 'osrm' : 'repli distance', domicile: !!domicile };
  if (dryRun) return resultat;

  // 1) Le marqueur d'abord : sans lui, aucune écriture (il protège l'ordre contre un réordonnancement ultérieur).
  //    Si la suite échoue, le marqueur périmé fait considérer l'ordre comme « modifié à la main » : on ne touche plus à la tournée (prudent).
  const mw = await sb('parametres?on_conflict=cle', { method: 'POST', headers: { 'Prefer': 'resolution=merge-duplicates' },
    body: JSON.stringify({ cle: cleMarq, valeur: JSON.stringify({ at: new Date().toISOString(), ordre: nouvelOrdre }) }) });
  if (!mw.ok) return { tournee: t.id, action: 'ignorée', raison: 'marqueur non écrit (HTTP ' + mw.status + ') : tournée non touchée' };
  // 2) Écriture compare-and-set : seulement si la tournée n'a pas bougé depuis la lecture
  const w = await sb('tournees?id=eq.' + encodeURIComponent(t.id) + '&updated_at=eq.' + encodeURIComponent(t.updated_at),
    { method: 'PATCH', headers: { 'Prefer': 'return=representation' }, body: JSON.stringify({ stops: calc.stops }) });
  if (!w.ok) return { tournee: t.id, action: 'erreur', raison: 'écriture refusée HTTP ' + w.status };
  if (!Array.isArray(w.data) || w.data.length !== 1) return { tournee: t.id, action: 'ignorée', raison: 'tournée modifiée pendant le calcul : rien écrit' };
  return resultat;
}
