// Ordre automatique de la tournée du jour (16/12/2026) : logique pure, parité avec l'appli, garde-fous de la fonction.
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const racine = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(racine, 'maxiconfort-v7.html'), 'utf8');
let ok = 0, ko = 0;
function test(nom, cond, d) { if (cond) { ok++; console.log('  OK    ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (d !== undefined ? ' — ' + JSON.stringify(d).slice(0, 300) : '')); } }
const url = (f) => require('url').pathToFileURL(path.join(racine, 'supabase', 'functions', '_shared', f)).href;

(async () => {
  const algo = await import(url('ordre-tournee-algo.mjs'));
  const L = await import(url('ordre-tournee.mjs'));

  console.log('1. UNE SEULE SOURCE : LE MODULE SERVEUR EST GÉNÉRÉ DEPUIS L\'APPLI');
  const v = cp.spawnSync('node', [path.join(__dirname, 'generer-ordre-tournee.js'), '--verifier'], { encoding: 'utf8' });
  test('ordre-tournee-algo.mjs identique aux fonctions de maxiconfort-v7.html (sinon : node outils/generer-ordre-tournee.js)', v.status === 0, v.stdout);

  console.log('\n2. PARITÉ DE COMPORTEMENT AVEC L\'APPLI (mêmes entrées, même ordre)');
  const ctx = vm.createContext({ console, Math, Infinity, parseInt, String, Array, Object });
  const tr = (d, f) => { const i = html.indexOf(d), j = html.indexOf(f, i); return html.slice(i, j); };
  vm.runInContext(tr('function optimCoutCreneaux(', '// ── INIT PAGE ──') + tr('function optimDetecterCreneau(', 'async function optimCharger()') + tr('function optimNearestNeighbor(', '// Compatibilite : ancien optimiserNNH'), ctx);
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let egaux = 0, total = 40;
  for (let k = 0; k < total; k++) {
    const n = 4 + Math.floor(rnd() * 5);
    const pts = [{ lat: 48.833, lng: 2.58 }]; for (let i = 0; i < n; i++) pts.push({ lat: 48.7 + rnd() * 0.4, lng: 2.0 + rnd() * 0.8 }); pts.push({ lat: 48.99, lng: 2.09 });
    const m = L.matriceRepli(pts);
    const infos = {}; for (let i = 1; i <= n; i++) infos[i] = rnd() < 0.3 ? { ready: null, due: 540 + Math.floor(rnd() * 600) } : { ready: null, due: null };
    const idx = []; for (let i = 1; i <= n; i++) idx.push(i);
    const a = algo.optimOrdonnerCreneaux(idx, 0, n + 1, m, m, infos, 480, 15);
    ctx.__m = m; ctx.__i = infos; ctx.__idx = idx; ctx.__n = n;
    const b = vm.runInContext('optimOrdonnerCreneaux(__idx, 0, __n + 1, __m, __m, __i, 480, 15)', ctx);
    if (JSON.stringify(a) === JSON.stringify(Array.from(b))) egaux++;
  }
  test('40 tournées aléatoires : le serveur donne exactement le même ordre que l\'appli', egaux === total, egaux + '/' + total);
  const notes = ['IMPERATIF AVANT 9H30', 'entre 14h-16h', 'avant midi', ' à partir de 13h', 'appeler avant de livrer', 'code 4521', 'RDV 17h'];
  test('lecture des créneaux dans les notes identique à l\'appli', notes.every((t) => { ctx.__t = t; return JSON.stringify(algo.optimDetecterCreneau(t)) === JSON.stringify(vm.runInContext('optimDetecterCreneau(__t)', ctx)); }));

  console.log('\n2 bis. ÉCHÉANCE MATINALE : FORCÉE EN 1ER SEULEMENT SI ELLE EST MENACÉE (tournée T-199 du 19/12, v7.5.233)');
  {
    // 0 dépôt Noisy, 1 Joinville (« AVANT MIDI »), 2 Noisy-le-Grand, 3 Villeneuve-le-Roi, 4 Bagneux, 5 domicile du livreur (Conflans). Minutes OSRM réelles.
    const M = [[0,12,8,23,30,47],[11,0,15,18,22,47],[8,14,0,25,32,48],[23,19,25,0,23,57],[28,22,31,23,0,51],[48,46,49,58,52,0]];
    const cJ = algo.optimDetecterCreneau('Livraison samedi AVANT MIDI (demande cliente). Paiement à la réception CB ou espèces.');
    test('la note « AVANT MIDI » est bien lue comme une échéance à 12:00', cJ && cJ.creneauFin === '12:00', cJ);
    const infos = { 1: { ready: null, due: 720 }, 2: {}, 3: {}, 4: {} };
    for (const dep of [480, 540, 570, 600]) {
      const o = algo.optimOrdonnerCreneaux([1, 2, 3, 4], 0, 5, M, M, infos, dep, 15);
      test('T-199, départ ' + Math.floor(dep / 60) + 'h' + String(dep % 60).padStart(2, '0') + ' : Noisy (2) AVANT Joinville (1), plus d\'aller-retour', o.indexOf(2) < o.indexOf(1), o);
    }
    // échéance réellement menacée : « avant 10h30 » avec départ à 10 h -> reste forcée en 1er (comportement de sécurité conservé)
    const serre = { 1: { ready: null, due: 630 }, 2: {}, 3: {}, 4: {} };
    const o2 = algo.optimOrdonnerCreneaux([1, 2, 3, 4], 0, 5, M, M, serre, 600, 15);
    test('échéance « avant 10h30 » menacée (départ 10 h) : le client reste en 1er', o2[0] === 1, o2);
    const o3 = algo.optimOrdonnerCreneaux([1, 2, 3, 4], 0, 5, M, M, { 1: { ready: null, due: 570 }, 2: {}, 3: {}, 4: {} }, 480, 15);
    test('échéance « avant 9h30 » : le client reste en 1er (sécurité)', o3[0] === 1, o3);
    // avis chatgpt-review sur 7f95f9a : PLUSIEURS heures limites. Garantie testée sur toutes les combinaisons : dès qu'un ordre tient TOUTES
    // les heures limites matinales avec 30 min de marge (départ au plus tard 10 h), l'ordre rendu les tient aussi.
    {
      const perms = (a) => (a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])));
      const P = perms([1, 2, 3, 4]);
      const tient = (o, inf, dep) => { let c = dep, p = 0; for (const k of o) { c += M[p][k]; const d = inf[k] && inf[k].due; if (d != null && c > d - 30) return false; c += 15; p = k; } return true; };
      const dues = [null, 600, 630, 660, 690, 720];
      let faisables = 0, tenus = 0; const rates = [];
      for (const dep of [480, 540, 600]) for (const d1 of dues) for (const d2 of dues) for (const d3 of dues) for (const d4 of dues) {
        if (![d1, d2, d3, d4].some((d) => d != null)) continue;
        const inf = { 1: { ready: null, due: d1 }, 2: { ready: null, due: d2 }, 3: { ready: null, due: d3 }, 4: { ready: null, due: d4 } };
        const pire = Math.max(dep, 600);
        if (!P.some((o) => tient(o, inf, pire))) continue;
        faisables++;
        const o = algo.optimOrdonnerCreneaux([1, 2, 3, 4], 0, 5, M, M, inf, dep, 15);
        if (tient(o, inf, pire)) tenus++; else rates.push([dep, d1, d2, d3, d4, o.join('')].join(','));
      }
      test('plusieurs heures limites : toutes tenues avec marge dès que c\'est possible (' + tenus + '/' + faisables + ' combinaisons)', faisables > 200 && tenus === faisables, rates.slice(0, 5));
    }
    // cas de l'avis : Noisy « avant 10h50 » (tenue seulement en tête) et Bagneux « avant 11h10 » : on met Noisy d'abord, pas le client le plus lointain
    const oA = algo.optimOrdonnerCreneaux([1, 2, 3, 4], 0, 5, M, M, { 1: {}, 2: { ready: null, due: 650 }, 3: {}, 4: { ready: null, due: 670 } }, 540, 15);
    test('deux heures limites (Noisy 10h50, Bagneux 11h10) : Noisy d\'abord', oA[0] === 2, oA);
    // avis de la revue native Codex sur 753ed2b : scénario de 10 h impossible, mais le départ RÉEL (8 h) permet de tenir les deux limites
    {
      const M3 = [[0, 45, 5], [45, 0, 45], [5, 45, 0]];
      const o = algo.optimOrdonnerCreneaux([1, 2], 0, null, M3, M3, { 1: { ready: null, due: 540 }, 2: { ready: null, due: 660 } }, 480, 15);
      test('départ réel 8 h : les deux limites réelles tenues même si le scénario de 10 h est impossible (client 1 avant 9 h : [1, 2])', JSON.stringify(o) === '[1,2]', o);
    }
    // avis chatgpt-review sur 47b5d69 : l'ordre LIBRE qui tient toutes les limites avec marge est gardé, même si un autre ordre (un impératif en 1er),
    // tout aussi respectueux, est un peu moins long. Cas cherché sur des matrices aléatoires : avant, [1,4,3,2] (client 1 en tête) ; maintenant l'ordre libre.
    {
      const M5 = [[0,15,20,27,13,23],[19,0,9,22,16,37],[42,20,0,30,39,28],[32,16,36,0,27,34],[28,38,33,25,0,6],[25,29,39,20,35,0]];
      const inf5 = { 1: { ready: null, due: 700 }, 2: {}, 3: {}, 4: { ready: null, due: 684 } };
      const reel = (o, dep, marge) => { let c = dep, p = 0, r = 0; for (const k of o) { c += M5[p][k]; const d = inf5[k] && inf5[k].due; if (d != null && c > d - marge) r += c - (d - marge); c += 15; p = k; } return r; };
      const o5 = algo.optimOrdonnerCreneaux([1, 2, 3, 4], 0, 5, M5, M5, inf5, 480, 15);
      test('ordre libre qui tient toutes les limites avec marge : gardé (4 en tête, pas le client 1 forcé en 1er)', JSON.stringify(o5) === '[4,1,2,3]' && reel(o5, 480, 0) === 0 && reel(o5, 600, 30) === 0, o5);
      test('… et l\'ordre « client 1 en 1er » respecterait aussi les limites (le test distingue bien les deux cas)', reel([1, 4, 3, 2], 480, 0) === 0 && reel([1, 4, 3, 2], 600, 30) === 0);
    }
    // avis chatgpt-review sur 748fa5d, point 1 : départ APRÈS 10 h — l'heure réelle sert au calcul de la marge (cas cherché sur matrices
    // aléatoires : avec un départ « figé à 10 h », l'ordre rendu était [3,2,1], qui dépasse la marge de la limite 11h48 quand on part à 11 h)
    {
      const M6 = [[0,5,13,16,6],[3,0,22,25,11],[23,5,0,21,21],[22,24,15,0,27],[4,11,6,20,0]];
      const inf6 = { 1: {}, 2: { ready: null, due: 708 }, 3: {} };
      const marge6 = (o, dep) => { let c = dep, p = 0, r = 0; for (const k of o) { c += M6[p][k]; const d = inf6[k] && inf6[k].due; if (d != null && c > d - 30) r += c - (d - 30); c += 15; p = k; } return r; };
      const o6 = algo.optimOrdonnerCreneaux([1, 2, 3], 0, 4, M6, M6, inf6, 660, 15);
      test('départ à 11 h (après 10 h) : la marge de 30 min est calculée avec l\'heure réelle ([2,3,1] ; [3,2,1] la dépasserait)', JSON.stringify(o6) === '[2,3,1]' && marge6(o6, 660) === 0 && marge6([3, 2, 1], 660) > 0, o6);
    }
    // avis chatgpt-review sur 748fa5d, point 2 : ATTENTE avant l'ouverture d'un créneau. Client 1 « à partir de 11 h » (ouvre à 11 h), client 2 « avant 11h40 » :
    // passer par le client 1 d'abord fait attendre jusqu'à 11 h, puis le client 2 arrive trop tard (avec marge) ; le client 2 doit passer en 1er.
    {
      const M7 = [[0, 5, 5, 40], [5, 0, 10, 40], [5, 10, 0, 40], [40, 40, 40, 0]];
      const inf7 = { 1: { ready: 660, due: null }, 2: { ready: null, due: 700 } };
      const attente = (o, dep) => { let c = dep, p = 0, r = 0; for (const k of o) { c += M7[p][k]; const i = inf7[k]; if (i.ready != null && c < i.ready) c = i.ready; if (i.due != null && c > i.due - 30) r += c - (i.due - 30); c += 15; p = k; } return r; };
      const o7 = algo.optimOrdonnerCreneaux([1, 2], 0, 3, M7, M7, inf7, 600, 15);
      test('attente avant l\'ouverture d\'un créneau : le client à limite proche passe d\'abord ([2,1]) ; [1,2] le ferait arriver trop tard avec marge', JSON.stringify(o7) === '[2,1]' && attente(o7, 600) === 0 && attente([1, 2], 600) > 0, o7);
    }
    // même résultat dans l'appli (copie textuelle) que dans le module serveur
    ctx.__M = M; ctx.__I = infos;
    const oa = Array.from(vm.runInContext('optimOrdonnerCreneaux([1, 2, 3, 4], 0, 5, __M, __M, __I, 480, 15)', ctx));
    test('appli = serveur sur le cas T-199', JSON.stringify(oa) === JSON.stringify(algo.optimOrdonnerCreneaux([1, 2, 3, 4], 0, 5, M, M, infos, 480, 15)), oa);
  }

  console.log('\n3. QUAND ORDONNER (pourquoiIgnorer)');
  const aj = '2026-12-16';
  const stop = (id, statut = 'en-attente', extra = {}) => Object.assign({ cmdId: id, statut, adresse: '1 rue X 77400 Lagny', client: 'C' + id }, extra);
  const tour = (stops, extra = {}) => Object.assign({ id: 'T-9', livreur: 'RANOU', date_tournee: aj, statut: 'préparée', stops }, extra);
  test('tournée du jour, 3 arrêts en attente, jamais ordonnée : on ordonne', L.pourquoiIgnorer(tour([stop('#1'), stop('#2'), stop('#3')]), aj) === null);
  test('tournée d\'un autre jour : ignorée', /pas la tournée du jour/.test(L.pourquoiIgnorer(tour([stop('#1'), stop('#2')], { date_tournee: '2026-12-17' }), aj)));
  test('un seul arrêt : ignorée', /moins de 2/.test(L.pourquoiIgnorer(tour([stop('#1')]), aj)));
  test('un arrêt déjà « en-route » ou « livré » : tournée commencée, jamais réordonnée', /déjà commencée/.test(L.pourquoiIgnorer(tour([stop('#1', 'livré'), stop('#2')]), aj)) && /déjà commencée/.test(L.pourquoiIgnorer(tour([stop('#1', 'en-route'), stop('#2')]), aj)));
  test('arrêt sans adresse : ignorée', /sans adresse/.test(L.pourquoiIgnorer(tour([stop('#1'), stop('#2', 'en-attente', { adresse: '' })]), aj)));
  test('tournée terminée : ignorée', /statut de tournée/.test(L.pourquoiIgnorer(tour([stop('#1'), stop('#2')], { statut: 'terminée' }), aj)));
  const rang = (id, r, n = 3) => { const st = stop(id, 'en-attente', { ordreAutoRang: r, ordreAutoN: n }); st.ordreAutoSig = L.signatureArret(st); return st; };
  test('déjà ordonnée automatiquement (rangs 1,2,3 dans l\'ordre) et rien de changé : on ne refait pas', /déjà ordonnée/.test(L.pourquoiIgnorer(tour([rang('#1', 1), rang('#2', 2), rang('#3', 3)]), aj)));
  test('ordre changé à la main depuis la passe automatique (rangs dans le désordre) : RESPECTÉ', /modifié à la main/.test(L.pourquoiIgnorer(tour([rang('#2', 2), rang('#1', 1), rang('#3', 3)]), aj)));
  test('nouvelle commande ajoutée (sans rang, rangs des autres en ordre) : on réordonne', L.pourquoiIgnorer(tour([rang('#1', 1), rang('#2', 2), rang('#3', 3), stop('#4')]), aj) === null);
  test('AVIS CODEX : dernier arrêt RETIRÉ (rangs restants 1,2 encore en ordre) : on réordonne', L.pourquoiIgnorer(tour([rang('#1', 1), rang('#2', 2)]), aj) === null);
  test('arrêt retiré au milieu : on réordonne', L.pourquoiIgnorer(tour([rang('#1', 1), rang('#3', 3)]), aj) === null);
  test('AVIS CODEX : consigne ajoutée après la passe (créneau impératif) : on réordonne', (() => { const l = [rang('#1', 1), rang('#2', 2), rang('#3', 3)]; l[2].instr = 'IMPERATIF AVANT 9H30'; return L.pourquoiIgnorer(tour(l), aj) === null; })());
  test('adresse corrigée après la passe : on réordonne', (() => { const l = [rang('#1', 1), rang('#2', 2), rang('#3', 3)]; l[1].adresse = '99 rue Nouvelle, 77400 Lagny'; return L.pourquoiIgnorer(tour(l), aj) === null; })());
  test('commande retirée (rangs restants en ordre) : on réordonne', L.pourquoiIgnorer(tour([rang('#1', 1), rang('#3', 3), stop('#5')]), aj) === null);
  test('nouvelle commande glissée AU MILIEU des rangs en ordre : pas de faux « modifié à la main »', L.pourquoiIgnorer(tour([rang('#1', 1), stop('#9'), rang('#2', 2)]), aj) === null);
  test('ordre choisi dans l\'appli (ordreAdmin) : respecté même sans aucune passe', /administrateur/.test(L.pourquoiIgnorer(tour([stop('#1', 'en-attente', { ordreAdmin: true }), stop('#2')]), aj)));
  console.log('\n3 bis. PRÉCISION DE LA LOCALISATION (Nominatim)');
  const nom = (rank, cp) => ({ lat: '48.8', lon: '2.5', place_rank: rank, address: { postcode: cp } });
  test('adresse de niveau rue ou numéro (rang 26 à 30), même code postal : acceptée', L.resultatNominatimPrecis(nom(30, '77400'), '10 rue X, 77400 Lagny') && L.resultatNominatimPrecis(nom(26, '77400'), '10 rue X, 77400 Lagny'));
  test('centre de ville ou de code postal (rang < 26) : refusé', !L.resultatNominatimPrecis(nom(16, '77400'), '10 rue X, 77400 Lagny') && !L.resultatNominatimPrecis(nom(21, '77400'), '10 rue X, 77400 Lagny'));
  test('résultat dans un AUTRE code postal que celui de l\'adresse : refusé', !L.resultatNominatimPrecis(nom(30, '75001'), '10 rue X, 77400 Lagny'));
  test('AVIS CODEX : adresse AVEC code postal et résultat SANS code postal : refusé', !L.resultatNominatimPrecis({ lat: '48.8', lon: '2.5', place_rank: 26, address: { road: 'Rue X' } }, '1 rue X 77400 Lagny'));
  test('adresse SANS code postal : un résultat sans code postal reste accepté (rien à comparer)', L.resultatNominatimPrecis({ lat: '48.8', lon: '2.5', place_rank: 30, address: { road: 'Rue X' } }, '1 rue X Lagny'));
  test('résultat vide, sans coordonnées ou sans rang : refusé', !L.resultatNominatimPrecis(null, 'x') && !L.resultatNominatimPrecis({ lat: 'a', lon: 'b', place_rank: 30 }, 'x') && !L.resultatNominatimPrecis({ lat: '48', lon: '2' }, 'x'));

  console.log('\n3 quater. FENÊTRE HORAIRE LOCALE (été / hiver) ET SIGNATURE COMPLÈTE');
  const ouv = (iso) => L.fenetreOuverte(new Date(iso));
  test('HIVER (UTC+1) : 05:30Z = 06:30 Paris ouvert, 06:30Z = 07:30 Paris ouvert', ouv('2026-12-16T05:30:00Z') && ouv('2026-12-16T06:30:00Z'));
  test('ÉTÉ (UTC+2) : 05:30Z = 07:30 Paris ouvert, 06:30Z = 08:30 Paris REFUSÉ (après le départ)', ouv('2026-07-16T05:30:00Z') && !ouv('2026-07-16T06:30:00Z'));
  test('bornes : 05:59 refusé, 06:00 ouvert, 07:45 ouvert, 07:46 refusé (heure de Paris)', !ouv('2026-12-16T04:59:00Z') && ouv('2026-12-16T05:00:00Z') && ouv('2026-12-16T06:45:00Z') && !ouv('2026-12-16T06:46:00Z'));
  test('changement d\'heure d\'automne (25/10/2026) et de printemps (29/03/2026) : cohérent', ouv('2026-10-26T05:30:00Z') && !ouv('2026-10-25T10:00:00Z') && ouv('2026-03-30T05:30:00Z') && !ouv('2026-03-30T06:30:00Z'));
  const sg = (o) => L.signatureArret(Object.assign({ adresse: 'a', instr: '' }, o));
  test('AVIS CODEX : créneau structuré (imperatif, creneauDebut, creneauFin) dans la signature', sg({}) !== sg({ imperatif: true, creneauFin: '09:30' }) && sg({ creneauDebut: '13:00' }) !== sg({ creneauDebut: '14:00' }) && sg({ creneauFin: '12:00' }) !== sg({ creneauFin: '13:00' }));
  test('AVIS CODEX : modifier ce créneau après la passe : on réordonne', (() => { const l = [rang('#1', 1), rang('#2', 2), rang('#3', 3)]; l[2].imperatif = true; l[2].creneauFin = '09:30'; return L.pourquoiIgnorer(tour(l), aj) === null; })());

  test('AVIS CODEX : livreur ou domicile changé après la passe : on réordonne (autre point d\'arrivée)', (() => { const l = () => [rang('#1', 1), rang('#2', 2), rang('#3', 3)].map((st) => Object.assign(st, { ordreAutoSig: L.signatureArret(st, 'RANOU|Conflans') }));
    return L.pourquoiIgnorer(tour(l()), aj, 'RANOU|Conflans') !== null && L.pourquoiIgnorer(tour(l()), aj, 'AUTRE|Conflans') === null && L.pourquoiIgnorer(tour(l()), aj, 'RANOU|Poissy') === null; })());

  test('DOMICILE saisi au niveau de la commune (cas réel : « Conflans-Sainte-Honorine, France ») : accepté (rang commune), région ou pays refusés', L.resultatNominatimCommune({ lat: '48.99', lon: '2.09', place_rank: 16 }) && L.resultatNominatimCommune({ lat: '48.99', lon: '2.09', place_rank: 30 }) && !L.resultatNominatimCommune({ lat: '48', lon: '2', place_rank: 8 }) && !L.resultatNominatimCommune(null) && !L.resultatNominatimCommune({ lat: 'a', lon: 'b', place_rank: 16 }));
  test('le contrôle « adresse précise » (rue) refuserait ce même domicile : d\'où le contrôle séparé', !L.resultatNominatimPrecis({ lat: '48.99', lon: '2.09', place_rank: 16, address: {} }, 'Conflans-Sainte-Honorine, France'));

  console.log('\n3 ter. ATTENTE COMPTÉE QUELLE QUE SOIT L\'UNITÉ DU SCORE (modes de l\'appli : minutes, distance, trafic)');
  const A = await import(url('ordre-tournee-algo.mjs'));
  const dur = [[0, 10, 10], [10, 0, 10], [10, 10, 0]];
  const infos = [{}, { ready: 520 }, {}]; // l'arrêt 1 n'ouvre qu'à 8h40
  const coutDe = (score, ordre) => A.optimCoutCreneaux(ordre, score, dur, 0, null, infos, 480, 15);
  const kmScore = [[0, 5, 5], [5, 0, 5], [5, 5, 0]]; // mode « distance » : score en km, matrice distincte de la durée
  test('mode distance (score ≠ durée) : arriver tôt chez le client qui n\'ouvre qu\'à 8h40 coûte plus cher que de le servir après l\'autre', coutDe(kmScore, [1, 2]) > coutDe(kmScore, [2, 1]), [coutDe(kmScore, [1, 2]), coutDe(kmScore, [2, 1])]);
  const traficScore = dur.map((r) => r.map((v) => v * 1.4));
  test('mode trafic (minutes pondérées) : même conclusion', coutDe(traficScore, [1, 2]) > coutDe(traficScore, [2, 1]));
  test('mode minutes (même matrice) : même conclusion', A.optimCoutCreneaux([1, 2], dur, dur, 0, null, infos, 480, 15) > A.optimCoutCreneaux([2, 1], dur, dur, 0, null, infos, 480, 15));
  test('matrices inexploitables (tout à zéro) : pas de plantage, échelle 1', Number.isFinite(A.optimCoutCreneaux([1, 2], [[0, 0, 0], [0, 0, 0], [0, 0, 0]], dur, 0, null, infos, 480, 15)));

  console.log('\n4. L\'ORDRE : DÉPART NOISY-LE-GRAND, FIN VERS CONFLANS, CRÉNEAUX RESPECTÉS');
  const dom = { lat: 48.9938791, lng: 2.0949768 }; // Conflans-Sainte-Honorine
  const geo = { lagny: [48.8777, 2.7014], paris17: [48.8835, 2.3200], poissy: [48.9290, 2.0450], paris15: [48.8421, 2.2900] };
  const mk = (id, g, instr) => ({ cmdId: id, statut: 'en-attente', adresse: id, instr: instr || '', _lat: geo[g][0], _lng: geo[g][1] });
  const lance = (stops, avecDomicile = true) => {
    const pts = [L.DEPOT, ...stops.map((s) => ({ lat: s._lat, lng: s._lng }))]; if (avecDomicile) pts.push(dom);
    return L.ordonner(stops, pts, L.matriceRepli(pts), avecDomicile, 8 * 60).stops.map((s) => s.cmdId);
  };
  let o = lance([mk('poissy', 'poissy'), mk('lagny', 'lagny'), mk('paris17', 'paris17'), mk('paris15', 'paris15')]);
  test('sans contrainte : on part de l\'est (Lagny) et on remonte vers l\'ouest jusqu\'à Poissy, près de Conflans', o[0] === 'lagny' && o[o.length - 1] === 'poissy', o);
  o = lance([mk('poissy', 'poissy'), mk('lagny', 'lagny', 'à partir de 13h'), mk('paris17', 'paris17'), mk('paris15', 'paris15')]);
  test('Lagny « à partir de 13h » : plus servi en premier malgré sa proximité du dépôt', o[0] !== 'lagny', o);
  o = lance([mk('lagny', 'lagny'), mk('poissy', 'poissy', 'IMPERATIF AVANT 9H30'), mk('paris17', 'paris17')]);
  test('Poissy « impératif avant 9h30 » : servi en premier (règle de l\'impératif matinal)', o[0] === 'poissy', o);
  test('le résultat contient chaque arrêt une seule fois', new Set(o).size === 3 && o.length === 3);
  const rr = L.ordonner([mk('a', 'lagny'), mk('b', 'poissy')], [L.DEPOT, { lat: 48.8777, lng: 2.7014 }, { lat: 48.929, lng: 2.045 }], L.matriceRepli([L.DEPOT, { lat: 48.8777, lng: 2.7014 }, { lat: 48.929, lng: 2.045 }]), false, 480).stops;
  test('les arrêts sont renumérotés 1..N et gardent leurs champs', rr[0].num === 1 && rr[1].num === 2 && rr[0].adresse === 'a');
  test('dépôt = Noisy-le-Grand (≈ 48,833 ; 2,580), plus Villiers-sur-Marne', Math.abs(L.DEPOT.lat - 48.8333) < 0.01 && Math.abs(L.DEPOT.lng - 2.58) < 0.01);

  console.log('\n5. HEURE ET JOUR DE PARIS');
  test('05:30 UTC en décembre = 06:30 à Paris, le 16/12', L.minutesParis(new Date('2026-12-16T05:30:00Z')) === 390 && L.jourParis(new Date('2026-12-16T05:30:00Z')) === '2026-12-16');
  test('23:30 UTC le 15/12 = déjà le 16/12 à Paris', L.jourParis(new Date('2026-12-15T23:30:00Z')) === '2026-12-16');
  test('matrice de repli : 0 sur la diagonale, symétrique', (() => { const m = L.matriceRepli([L.DEPOT, dom]); return m[0][0] === 0 && Math.abs(m[0][1] - m[1][0]) < 1e-9 && m[0][1] > 20; })());

  console.log('\n6. COMPORTEMENT DE LA FONCTION (base et réseau simulés)');
  const S = await import(url('ordre-tournee-service.mjs'));
  const geoTable = { '1 rue Lagny': [48.8777, 2.7014], '2 rue Paris17': [48.8835, 2.32], '3 rue Poissy': [48.929, 2.045], 'Conflans-Sainte-Honorine': [48.9938, 2.0949] };
  // Fausse base : domicile et tournées ; options pour simuler les pannes
  function monde(opt = {}) {
    const j = { ecrit: [], lectures: [], version: '2026-12-16T05:00:00Z' };
    j.sb = async (chemin, init = {}) => {
      if (chemin.startsWith('parametres?select=valeur&cle=eq.livreur_')) { if (opt.domicileHttp) return { ok: false, status: opt.domicileHttp, data: null }; return { ok: true, status: 200, data: opt.sansDomicile ? [] : [{ valeur: 'Conflans-Sainte-Honorine' }] }; }
      if (chemin.startsWith('tournees?id=')) {
        j.ecrit.push([chemin, init.body]); if (opt.ecritureHttp) return { ok: false, status: opt.ecritureHttp, data: null }; if (opt.ecritureConcurrente) return { ok: true, status: 200, data: [] };
        // base à état : l'écriture ne réussit que si updated_at lu = updated_at courant, et ne fait avancer la version que si le corps en fournit une NOUVELLE
        const lu = decodeURIComponent((chemin.match(/updated_at=eq\.(.+)$/) || [])[1] || '');
        if (lu !== j.version) return { ok: true, status: 200, data: [] };
        const corps = JSON.parse(init.body); if (corps.updated_at && corps.updated_at !== j.version) j.version = corps.updated_at; j.stopsEcrits = corps.stops;
        return { ok: true, status: 200, data: [{}] };
      }
      throw new Error('appel inattendu ' + chemin + ' (plus aucune écriture dans parametres)');
    };
    j.geocoder = async (a) => (opt.adresseInconnue && a === opt.adresseInconnue ? null : a === 'Conflans-Sainte-Honorine' ? null : geoTable[a] ? { lat: geoTable[a][0], lng: geoTable[a][1] } : null); // le contrôle « précis » refuse une commune seule, comme en réel
    j.geocoderDomicile = async (a) => (opt.domicileIntrouvable ? null : geoTable[a] ? { lat: geoTable[a][0], lng: geoTable[a][1] } : null);
    j.matriceOsrm = async () => (opt.osrm === undefined ? null : opt.osrm);
    return j;
  }
  const T = (extra = {}, instrs = {}) => Object.assign({ id: 'T-9', livreur: 'RANOU', date_tournee: aj, statut: 'préparée', updated_at: '2026-12-16T05:00:00Z',
    stops: [['#1', '3 rue Poissy'], ['#2', '1 rue Lagny'], ['#3', '2 rue Paris17']].map(([id, ad]) => ({ cmdId: id, statut: 'en-attente', adresse: ad, instr: instrs[id] || '' })) }, extra);
  const lancer = (w, t, dry = false) => S.traiterTournee(t, aj, 6 * 60 + 30, dry, w);
  let w = monde(); let r = await lancer(w, T());
  test('cas normal : tournée ordonnée en UNE SEULE écriture', r.action === 'ordonnée' && w.ecrit.length === 1, r);
  const ecrits = w.ecrit.length ? JSON.parse(w.ecrit[0][1]).stops : [];
  test('ordre écrit : de l\'est (Lagny) vers l\'ouest (Poissy)', ecrits.map((s) => s.cmdId)[0] === '#2' && ecrits.map((s) => s.cmdId).pop() === '#1', ecrits.map((s) => s.cmdId));
  test('la mémoire de la passe (ordreAutoRang 1..N) est DANS cette même écriture', ecrits.map((s) => s.ordreAutoRang).join() === '1,2,3', ecrits.map((s) => s.ordreAutoRang));
  test('compare-and-set : l\'écriture exige le updated_at lu', /updated_at=eq\./.test(w.ecrit[0][0]));
  const apres = T({ stops: ecrits.map((s) => ({ ...s })) });
  w = monde(); r = await lancer(w, apres);
  test('2e passage juste après : « déjà ordonnée », rien écrit', r.action === 'ignorée' && /déjà ordonnée/.test(r.raison) && w.ecrit.length === 0, r);
  w = monde(); r = await lancer(w, T({ stops: ecrits.slice().reverse().map((s) => ({ ...s })) }));
  test('ordre changé à la main après la passe : RESPECTÉ, rien écrit', r.action === 'ignorée' && /à la main/.test(r.raison) && w.ecrit.length === 0, r);
  w = monde(); const rd = await lancer(w, T(), true);
  test('dryRun : calcule mais n\'écrit rien', rd.action.startsWith('calculée') && w.ecrit.length === 0);
  const tAdmin = T(); tAdmin.stops[0].ordreAdmin = true; w = monde(); r = await lancer(w, tAdmin);
  test('ordre choisi par l\'administrateur dans l\'appli : respecté', r.action === 'ignorée' && /administrateur/.test(r.raison) && w.ecrit.length === 0, r);
  w = monde({ adresseInconnue: '2 rue Paris17' }); r = await lancer(w, T());
  test('adresse introuvable avec précision : tournée intacte', r.action === 'ignorée' && /introuvable/.test(r.raison) && w.ecrit.length === 0, r);
  // Cause du refus du géocodage journalisée (20/12) : elle voyage AVEC le résultat, texte court, jamais l'adresse
  w = monde({ adresseInconnue: '2 rue Paris17' }); const geoNul = w.geocoder; w.geocoder = async (ad) => (ad === '2 rue Paris17' ? { refus: 'service de géocodage : HTTP 429' } : geoNul(ad)); r = await lancer(w, T());
  test('cause du refus ajoutée à la raison (« HTTP 429 »), sans l\'adresse', r.action === 'ignorée' && /\(service de géocodage : HTTP 429\)/.test(r.raison) && !/Paris17/.test(r.raison) && w.ecrit.length === 0, r);
  w = monde({ adresseInconnue: '2 rue Paris17' }); r = await lancer(w, T());
  test('refus sans cause (null) : raison inchangée, aucune erreur', r.action === 'ignorée' && /introuvable avec précision : #3 — tournée/.test(r.raison), r);
  // deux tournées traitées EN MÊME TEMPS : chaque raison porte SA cause (aucun état partagé)
  const wA = monde({ adresseInconnue: '1 rue Lagny' }), wB = monde({ adresseInconnue: '1 rue Lagny' });
  const geoBase = wA.geocoder;
  const geoSimul = async (ad) => { await new Promise((ok2) => setTimeout(ok2, ad === '3 rue Poissy' ? 30 : 5)); return ad === '3 rue Poissy' ? { refus: 'service de géocodage : HTTP 403' } : ad === '1 rue Lagny' ? { refus: 'service de géocodage : aucun résultat' } : geoBase(ad); };
  wA.geocoder = geoSimul; wB.geocoder = geoSimul;
  const tA = T({ id: 'T-A', stops: [{ cmdId: '#A', statut: 'en-attente', adresse: '3 rue Poissy', instr: '' }, { cmdId: '#A2', statut: 'en-attente', adresse: '2 rue Paris17', instr: '' }] });
  const tB = T({ id: 'T-B', stops: [{ cmdId: '#B', statut: 'en-attente', adresse: '1 rue Lagny', instr: '' }, { cmdId: '#B2', statut: 'en-attente', adresse: '2 rue Paris17', instr: '' }] });
  const [rA, rB] = await Promise.all([lancer(wA, tA), lancer(wB, tB)]);
  test('2 tournées simultanées : chacune garde SA cause (403 et aucun résultat), jamais mélangées', /HTTP 403/.test(rA.raison) && !/aucun résultat/.test(rA.raison) && /aucun résultat/.test(rB.raison) && !/HTTP 403/.test(rB.raison), [rA.raison, rB.raison]);
  w = monde({ domicileHttp: 500 }); r = await lancer(w, T());
  test('domicile du livreur illisible : tournée intacte', r.action === 'ignorée' && w.ecrit.length === 0, r);
  w = monde({ domicileIntrouvable: true }); r = await lancer(w, T());
  test('domicile introuvable (commune inconnue) : tournée intacte', r.action === 'ignorée' && /introuvable/.test(r.raison) && w.ecrit.length === 0, r);
  w = monde(); r = await lancer(w, T());
  test('CAS RÉEL : domicile au niveau de la commune (refusé par le contrôle précis des arrêts) : la tournée est bien ordonnée', r.action === 'ordonnée', r);
  w = monde({ sansDomicile: true }); r = await lancer(w, T());
  test('domicile NON renseigné : tournée intacte (la fin près du domicile ne peut pas être tenue)', r.action === 'ignorée' && /non renseigné/.test(r.raison) && w.ecrit.length === 0, r);
  w = monde({ osrm: 'impossible' }); r = await lancer(w, T());
  test('service de routes : durée absente = trajet impossible, tournée intacte', r.action === 'ignorée' && /impossible/.test(r.raison) && w.ecrit.length === 0, r);
  w = monde({ osrm: null }); r = await lancer(w, T());
  test('service de routes injoignable : repli sur la distance, tournée ordonnée', r.action === 'ordonnée' && r.source === 'repli distance', r);
  w = monde({ ecritureHttp: 503 }); r = await lancer(w, T());
  test('écriture refusée (HTTP 503) : signalé en erreur', r.action === 'erreur' && /503/.test(r.raison), r);
  w = monde({ ecritureConcurrente: true }); r = await lancer(w, T());
  test('tournée modifiée pendant le calcul (0 ligne mise à jour) : rien d\'écrasé, signalé', r.action === 'ignorée' && /pendant le calcul/.test(r.raison), r);
  const deux = monde(); const [ra, rb] = await Promise.all([lancer(deux, T()), lancer(deux, T())]);
  test('AVIS CODEX : deux passages concurrents sur la même version : UNE SEULE écriture réussit, l\'autre n\'écrase rien', [ra, rb].filter((r) => r.action === 'ordonnée').length === 1 && [ra, rb].filter((r) => r.action === 'ignorée' && /pendant le calcul/.test(r.raison)).length === 1 && deux.version !== '2026-12-16T05:00:00Z', [ra, rb]);
  test('l\'écriture porte une NOUVELLE version (updated_at) et la mémoire de passe complète (rang, effectif, signature)', JSON.parse(deux.ecrit[0][1]).updated_at && JSON.parse(deux.ecrit[0][1]).stops.every((st, k) => st.ordreAutoRang === k + 1 && st.ordreAutoN === 3 && typeof st.ordreAutoSig === 'string'));
  w = monde(); r = await lancer(w, T({}, { '#2': 'IMPERATIF AVANT 6H30' }));
  test('créneau de fin impossible à tenir : tournée intacte, créneau cité', r.action === 'ignorée' && /impossible/.test(r.raison) && /#2/.test(r.raison) && w.ecrit.length === 0, r);
  w = monde(); r = await lancer(w, T({}, { '#1': 'IMPERATIF AVANT 10H30' }));
  test('créneau tenable : #1 (Poissy) passe en premier et la tournée est écrite', r.action === 'ordonnée' && r.nouvelOrdre[0] === '#1', r);
  const idx = fs.readFileSync(path.join(racine, 'supabase', 'functions', 'tournee-ordre-auto', 'index.ts'), 'utf8');
  test('le handler applique la fenêtre locale (sauf essai à blanc)', /!dryRun && !fenetreOuverte\(now\)/.test(idx));
  test('appel réservé aux tâches internes, interrupteur ordre_auto_actif, jamais de repli sur le code postal, précision Nominatim contrôlée', /appelInterne\(req\)\)\s*return refus\(\)/.test(idx) && /=== '1'/.test(idx) && !/approx/.test(idx) && /decisionNominatim\(r\.status/.test(idx) && /resultatNominatimPrecis\(donnees\[0\], adresse\)/.test(fs.readFileSync(path.join(racine, 'supabase', 'functions', '_shared', 'ordre-tournee.mjs'), 'utf8')) && /geocoderDomicile/.test(idx) && /'impossible'/.test(idx));
  const mig = fs.readFileSync(path.join(racine, 'supabase', 'migrations', '051_ordre_tournee_auto.sql'), 'utf8');
  test('migration : interrupteur créé ÉTEINT (0) et non appliquée par la fusion', /'ordre_auto_actif', '0'/.test(mig) && /NON APPLIQUÉE/.test(mig));
  test('l\'appli marque les ordres choisis par l\'administrateur (ordreAdmin) dans les deux chemins', (html.match(/ordreAdmin = true/g) || []).length === 2);

  // causeNominatim / causeException : textes courts, jamais d'adresse
  const ad = '28 Promenade Maxime Gorki, 78500 Sartrouville';
  const rN = (rang, cp) => ({ lat: '48.9', lon: '2.19', place_rank: rang, address: cp ? { postcode: cp } : {} });
  test('cause : HTTP 429 / 403 / 500', /HTTP 429/.test(L.causeNominatim(429, null, ad)) && /HTTP 403/.test(L.causeNominatim(403, 'x', ad)) && /HTTP 500/.test(L.causeNominatim(500, [], ad)));
  test('cause : réponse inattendue, aucun résultat, coordonnées invalides', /inattendue/.test(L.causeNominatim(200, { a: 1 }, ad)) && /aucun résultat/.test(L.causeNominatim(200, [], ad)) && /coordonnées invalides/.test(L.causeNominatim(200, [{ lat: 'x', lon: 'y' }], ad)));
  test('cause : précision insuffisante avec le rang (rue 26, commune 12)', /rang 21, il faut 26/.test(L.causeNominatim(200, [rN(21, '78500')], ad)) && /rang 8, il faut 12/.test(L.causeNominatim(200, [rN(8, '78500')], 'Conflans', true)));
  test('cause : code postal différent / résultat sans code postal', /code postal différent/.test(L.causeNominatim(200, [rN(26, '75001')], ad)) && /sans code postal/.test(L.causeNominatim(200, [rN(26, '')], ad)));
  test('cause : aucune donnée client dans le texte (ni adresse, ni nom de rue, ni code postal)', [429, 200].every((st) => [null, [], [rN(21, '75001')], [rN(26, '75001')]].every((d) => { const c = L.causeNominatim(st, d, ad); return !/Gorki|Promenade|Sartrouville|78500|75001/.test(c); })));
  test('cause : exception = un NOM CONNU seulement (TimeoutError, TypeError…), jamais le message ni un nom libre (nom de client)', /TimeoutError/.test(L.causeException({ name: 'TimeoutError', message: 'fetch https://x?q=28 Promenade Maxime Gorki failed' })) && /TypeError/.test(L.causeException({ name: 'TypeError', message: 'q=28 rue X' })) && !/Gorki|fetch|rue X/.test(L.causeException({ name: 'TypeError', message: 'q=28 Promenade Maxime Gorki' })) && /inconnue/.test(L.causeException(null)) && /inconnue/.test(L.causeException({ name: '28 Promenade Gorki' })) && /inconnue/.test(L.causeException({ name: 'Borhen' })) && !/Borhen|Dupont/.test(L.causeException({ name: 'Dupont' })) && /inconnue/.test(L.causeException({ name: 'Dupont' })));
  const rOk = { lat: '48.9449988', lon: '2.1973629', place_rank: 26, address: { postcode: '78500' } };
  test('décision : 429 au corps illisible = « HTTP 429 » (pas « réponse illisible »)', /HTTP 429/.test(L.decisionNominatim(429, null, ad, false, true).refus) && !/illisible/.test(L.decisionNominatim(429, null, ad, false, true).refus));
  test('décision : une réponse HTTP en ERREUR (403, 429, 500) avec un corps qui ressemble à un résultat valide n\'est JAMAIS acceptée', [403, 429, 500].every((st) => { const x = L.decisionNominatim(st, [rOk], ad); return x.refus && /HTTP/.test(x.refus) && x.lat === undefined; }));
  test('décision : 200 + résultat précis → coordonnées ; 200 corps illisible → refus « illisible » ; 200 vide → « aucun résultat »', L.decisionNominatim(200, [rOk], ad).lat === 48.9449988 && /illisible/.test(L.decisionNominatim(200, null, ad, false, true).refus) && /aucun résultat/.test(L.decisionNominatim(200, [], ad).refus));
  test('décision : 200 + rang insuffisant ou autre code postal → refus avec la cause', /rang 21/.test(L.decisionNominatim(200, [{ ...rOk, place_rank: 21 }], ad).refus) && /code postal différent/.test(L.decisionNominatim(200, [{ ...rOk, address: { postcode: '75001' } }], ad).refus));
  test('décision : le domicile (commune) est accepté au rang 12, refusé en dessous', L.decisionNominatim(200, [{ ...rOk, place_rank: 12 }], 'Conflans-Sainte-Honorine', true).lat === 48.9449988 && /rang 8/.test(L.decisionNominatim(200, [{ ...rOk, place_rank: 8 }], 'Conflans', true).refus));
  const src = fs.readFileSync(path.join(racine, 'supabase', 'functions', 'tournee-ordre-auto', 'index.ts'), 'utf8');
  test('index.ts : la décision est prise par decisionNominatim (statut → corps → précision), la cause voyage avec le résultat, aucune variable partagée', /return decisionNominatim\(r\.status, d, adresse, commune, illisible\)/.test(src) && /if \(r\.ok\) \{ try \{ d = await r\.json\(\)/.test(src) && /return \{ refus: causeException\(e\) \}/.test(src) && !/causeGeo/.test(src.replace(/\/\/[^\n]*/g, '')));
  test('index.ts : un refus { refus } n\'est jamais pris pour des coordonnées (le service exige lat et lng numériques)', /typeof c\.lat !== 'number'/.test(fs.readFileSync(path.join(racine, 'supabase', 'functions', '_shared', 'ordre-tournee-service.mjs'), 'utf8')));
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.log('ÉCHEC exception : ' + (e && e.stack)); process.exit(1); });
