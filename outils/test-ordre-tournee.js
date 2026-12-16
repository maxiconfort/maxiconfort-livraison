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

  console.log('\n3. QUAND ORDONNER (pourquoiIgnorer)');
  const aj = '2026-12-16';
  const stop = (id, statut = 'en-attente', extra = {}) => Object.assign({ cmdId: id, statut, adresse: '1 rue X 77400 Lagny', client: 'C' + id }, extra);
  const tour = (stops, extra = {}) => Object.assign({ id: 'T-9', livreur: 'RANOU', date_tournee: aj, statut: 'préparée', stops }, extra);
  test('tournée du jour, 3 arrêts en attente, jamais ordonnée : on ordonne', L.pourquoiIgnorer(tour([stop('#1'), stop('#2'), stop('#3')]), null, aj) === null);
  test('tournée d\'un autre jour : ignorée', /pas la tournée du jour/.test(L.pourquoiIgnorer(tour([stop('#1'), stop('#2')], { date_tournee: '2026-12-17' }), null, aj)));
  test('un seul arrêt : ignorée', /moins de 2/.test(L.pourquoiIgnorer(tour([stop('#1')]), null, aj)));
  test('un arrêt déjà « en-route » ou « livré » : tournée commencée, jamais réordonnée', /déjà commencée/.test(L.pourquoiIgnorer(tour([stop('#1', 'livré'), stop('#2')]), null, aj)) && /déjà commencée/.test(L.pourquoiIgnorer(tour([stop('#1', 'en-route'), stop('#2')]), null, aj)));
  test('arrêt sans adresse : ignorée', /sans adresse/.test(L.pourquoiIgnorer(tour([stop('#1'), stop('#2', 'en-attente', { adresse: '' })]), null, aj)));
  test('tournée terminée : ignorée', /statut de tournée/.test(L.pourquoiIgnorer(tour([stop('#1'), stop('#2')], { statut: 'terminée' }), null, aj)));
  const s3 = [stop('#1'), stop('#2'), stop('#3')];
  test('déjà ordonnée automatiquement et rien de changé : on ne refait pas', /déjà ordonnée/.test(L.pourquoiIgnorer(tour(s3), { ordre: ['#1', '#2', '#3'] }, aj)));
  test('ordre changé à la main depuis la passe automatique : RESPECTÉ', /modifié à la main/.test(L.pourquoiIgnorer(tour([stop('#2'), stop('#1'), stop('#3')]), { ordre: ['#1', '#2', '#3'] }, aj)));
  test('nouvelle commande ajoutée (ordre des anciennes intact) : on réordonne', L.pourquoiIgnorer(tour([stop('#1'), stop('#2'), stop('#3'), stop('#4')]), { ordre: ['#1', '#2', '#3'] }, aj) === null);
  test('commande retirée (ordre des autres intact) : on réordonne', L.pourquoiIgnorer(tour([stop('#1'), stop('#3')]), { ordre: ['#1', '#2', '#3'] }, aj) === null);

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
  // Fausse base : parametres (marqueur, domicile) et tournees ; options pour simuler les pannes
  function monde(opt = {}) {
    const j = { ecrit: [], marqueur: opt.marqueur, tournee: opt.tournee };
    j.sb = async (chemin, init = {}) => {
      if (chemin.startsWith('parametres?select=valeur&cle=eq.ordre_auto_')) { if (opt.marqueurHttp) return { ok: false, status: opt.marqueurHttp, data: null }; return { ok: true, status: 200, data: opt.marqueur === undefined ? [] : [{ valeur: opt.marqueur }] }; }
      if (chemin.startsWith('parametres?select=valeur&cle=eq.livreur_')) { if (opt.domicileHttp) return { ok: false, status: opt.domicileHttp, data: null }; return { ok: true, status: 200, data: [{ valeur: 'Conflans-Sainte-Honorine' }] }; }
      if (chemin.startsWith('parametres?on_conflict')) { j.ecrit.push(['marqueur', init.body]); return opt.marqueurEcritureHttp ? { ok: false, status: opt.marqueurEcritureHttp, data: null } : { ok: true, status: 201, data: null }; }
      if (chemin.startsWith('tournees?id=')) { j.ecrit.push(['tournee', chemin, init.body]); if (opt.ecritureConcurrente) return { ok: true, status: 200, data: [] }; return { ok: true, status: 200, data: [{}] }; }
      throw new Error('appel inattendu ' + chemin);
    };
    j.geocoder = async (a) => (opt.adresseInconnue && a === opt.adresseInconnue ? null : geoTable[a] ? { lat: geoTable[a][0], lng: geoTable[a][1] } : null);
    j.matriceOsrm = async () => null;
    return j;
  }
  const T = (extra = {}, instrs = {}) => Object.assign({ id: 'T-9', livreur: 'RANOU', date_tournee: aj, statut: 'préparée', updated_at: '2026-12-16T05:00:00Z',
    stops: [['#1', '3 rue Poissy'], ['#2', '1 rue Lagny'], ['#3', '2 rue Paris17']].map(([id, ad]) => ({ cmdId: id, statut: 'en-attente', adresse: ad, instr: instrs[id] || '' })) }, extra);
  const lancer = (w, t, dry = false) => S.traiterTournee(t, aj, 6 * 60 + 30, dry, w);
  let w = monde(); let r1 = await lancer(w, T());
  test('cas normal : tournée ordonnée, marqueur écrit AVANT la tournée', r1.action === 'ordonnée' && w.ecrit[0][0] === 'marqueur' && w.ecrit[1][0] === 'tournee', r1);
  test('ordre écrit : de l\'est (Lagny) vers l\'ouest (Poissy)', JSON.parse(w.ecrit[1][2]).stops.map((s) => s.cmdId)[0] === '#2' && JSON.parse(w.ecrit[1][2]).stops.map((s) => s.cmdId).pop() === '#1');
  test('compare-and-set : l\'écriture exige le updated_at lu', /updated_at=eq\./.test(w.ecrit[1][1]));
  w = monde(); const rd = await lancer(w, T(), true);
  test('dryRun : calcule mais n\'écrit rien', rd.action.startsWith('calculée') && w.ecrit.length === 0);
  w = monde({ marqueurHttp: 503 }); r = await lancer(w, T());
  test('lecture du marqueur en panne (HTTP 503) : tournée NON touchée, rien écrit', r.action === 'ignorée' && /illisible/.test(r.raison) && w.ecrit.length === 0, r);
  w = monde({ marqueur: 'pas du json' }); r = await lancer(w, T());
  test('marqueur au JSON invalide : tournée non touchée', r.action === 'ignorée' && /mal formé/.test(r.raison) && w.ecrit.length === 0, r);
  w = monde({ marqueur: JSON.stringify({ at: 'x' }) }); r = await lancer(w, T());
  test('marqueur sans liste d\'ordre : tournée non touchée', r.action === 'ignorée' && w.ecrit.length === 0, r);
  w = monde({ marqueur: JSON.stringify({ ordre: ['#1', '#2', '#3'] }) }); r = await lancer(w, T({ stops: T().stops.slice().reverse() }));
  test('ordre modifié à la main depuis la passe automatique : respecté', r.action === 'ignorée' && /à la main/.test(r.raison) && w.ecrit.length === 0, r);
  const tAdmin = T(); tAdmin.stops[0].ordreAdmin = true; w = monde(); r = await lancer(w, tAdmin);
  test('ordre choisi par l\'administrateur dans l\'appli (avant toute passe) : respecté', r.action === 'ignorée' && /administrateur/.test(r.raison) && w.ecrit.length === 0, r);
  w = monde({ adresseInconnue: '2 rue Paris17' }); r = await lancer(w, T());
  test('une adresse introuvable avec précision : tournée intacte (pas de repli sur la commune)', r.action === 'ignorée' && /introuvable/.test(r.raison) && w.ecrit.length === 0, r);
  w = monde({ domicileHttp: 500 }); r = await lancer(w, T());
  test('domicile du livreur illisible : tournée intacte', r.action === 'ignorée' && w.ecrit.length === 0, r);
  w = monde({ marqueurEcritureHttp: 500 }); r = await lancer(w, T());
  test('marqueur impossible à écrire : la tournée n\'est PAS réécrite', r.action === 'ignorée' && w.ecrit.every((e) => e[0] === 'marqueur'), r);
  w = monde({ ecritureConcurrente: true }); r = await lancer(w, T());
  test('tournée modifiée pendant le calcul (0 ligne mise à jour) : signalé, rien d\'écrasé', r.action === 'ignorée' && /pendant le calcul/.test(r.raison), r);
  w = monde(); r = await lancer(w, T({}, { '#2': 'IMPERATIF AVANT 6H30' }));
  test('créneau de fin impossible à tenir : tournée intacte, créneau cité', r.action === 'ignorée' && /impossible/.test(r.raison) && /#2/.test(r.raison) && w.ecrit.length === 0, r);
  w = monde(); r = await lancer(w, T({}, { '#1': 'IMPERATIF AVANT 10H30' }));
  test('créneau tenable : #1 (Poissy) passe en premier et la tournée est écrite', r.action === 'ordonnée' && r.nouvelOrdre[0] === '#1', r);
  const idx = fs.readFileSync(path.join(racine, 'supabase', 'functions', 'tournee-ordre-auto', 'index.ts'), 'utf8');
  test('appel réservé aux tâches internes, interrupteur ordre_auto_actif, jamais de repli sur le code postal', /appelInterne\(req\)\)\s*return refus\(\)/.test(idx) && /=== '1'/.test(idx) && !/approx/.test(idx));
  const mig = fs.readFileSync(path.join(racine, 'supabase', 'migrations', '051_ordre_tournee_auto.sql'), 'utf8');
  test('migration : interrupteur créé ÉTEINT (0) et non appliquée par la fusion', /'ordre_auto_actif', '0'/.test(mig) && /NON APPLIQUÉE/.test(mig));
  test('l\'appli marque les ordres choisis par l\'administrateur (ordreAdmin) dans les deux chemins', (html.match(/ordreAdmin = true/g) || []).length === 2);

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.log('ÉCHEC exception : ' + (e && e.stack)); process.exit(1); });
