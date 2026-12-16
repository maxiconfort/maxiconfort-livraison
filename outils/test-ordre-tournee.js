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
    return L.ordonner(stops, pts, L.matriceRepli(pts), avecDomicile, 8 * 60).map((s) => s.cmdId);
  };
  let o = lance([mk('poissy', 'poissy'), mk('lagny', 'lagny'), mk('paris17', 'paris17'), mk('paris15', 'paris15')]);
  test('sans contrainte : on part de l\'est (Lagny) et on remonte vers l\'ouest jusqu\'à Poissy, près de Conflans', o[0] === 'lagny' && o[o.length - 1] === 'poissy', o);
  o = lance([mk('poissy', 'poissy'), mk('lagny', 'lagny', 'à partir de 13h'), mk('paris17', 'paris17'), mk('paris15', 'paris15')]);
  test('Lagny « à partir de 13h » : plus servi en premier malgré sa proximité du dépôt', o[0] !== 'lagny', o);
  o = lance([mk('lagny', 'lagny'), mk('poissy', 'poissy', 'IMPERATIF AVANT 9H30'), mk('paris17', 'paris17')]);
  test('Poissy « impératif avant 9h30 » : servi en premier (règle de l\'impératif matinal)', o[0] === 'poissy', o);
  test('le résultat contient chaque arrêt une seule fois', new Set(o).size === 3 && o.length === 3);
  const r = L.ordonner([mk('a', 'lagny'), mk('b', 'poissy')], [L.DEPOT, { lat: 48.8777, lng: 2.7014 }, { lat: 48.929, lng: 2.045 }], L.matriceRepli([L.DEPOT, { lat: 48.8777, lng: 2.7014 }, { lat: 48.929, lng: 2.045 }]), false, 480);
  test('les arrêts sont renumérotés 1..N et gardent leurs champs', r[0].num === 1 && r[1].num === 2 && r[0].adresse === 'a');
  test('dépôt = Noisy-le-Grand (≈ 48,833 ; 2,580), plus Villiers-sur-Marne', Math.abs(L.DEPOT.lat - 48.8333) < 0.01 && Math.abs(L.DEPOT.lng - 2.58) < 0.01);

  console.log('\n5. HEURE ET JOUR DE PARIS');
  test('05:30 UTC en décembre = 06:30 à Paris, le 16/12', L.minutesParis(new Date('2026-12-16T05:30:00Z')) === 390 && L.jourParis(new Date('2026-12-16T05:30:00Z')) === '2026-12-16');
  test('23:30 UTC le 15/12 = déjà le 16/12 à Paris', L.jourParis(new Date('2026-12-15T23:30:00Z')) === '2026-12-16');
  test('matrice de repli : 0 sur la diagonale, symétrique', (() => { const m = L.matriceRepli([L.DEPOT, dom]); return m[0][0] === 0 && Math.abs(m[0][1] - m[1][0]) < 1e-9 && m[0][1] > 20; })());

  console.log('\n6. GARDE-FOUS DE LA FONCTION (tournee-ordre-auto/index.ts)');
  const idx = fs.readFileSync(path.join(racine, 'supabase', 'functions', 'tournee-ordre-auto', 'index.ts'), 'utf8');
  test('réservée aux appels internes (x-cron-secret / clé secrète)', /appelInterne\(req\)\)\s*return refus\(\)/.test(idx));
  test('interrupteur ordre_auto_actif : sans « 1 », rien n\'est fait', /ordre_auto_actif/.test(idx) && /=== '1'/.test(idx) && /actif: false/.test(idx));
  test('écriture compare-and-set sur updated_at, une seule ligne attendue', /updated_at=eq\./.test(idx) && /data\.length !== 1/.test(idx));
  test('adresse introuvable : tournée non touchée', /adresse introuvable/.test(idx) && /non touchée/.test(idx));
  test('dryRun : calcul sans écriture', /if \(dryRun\) return resultat/.test(idx));
  test('seule la colonne stops de la table tournees est écrite (aucune commande, aucun SMS, aucun stock)', /PATCH/.test(idx) && /JSON\.stringify\(\{ stops: nouveaux \}\)/.test(idx) && !/commandes|send-sms|stock/i.test(idx.replace(/\/\/.*$/gm, '')));
  const mig = fs.readFileSync(path.join(racine, 'supabase', 'migrations', '051_ordre_tournee_auto.sql'), 'utf8');
  test('migration : interrupteur créé ÉTEINT (0) et déclaré non appliquée par la fusion', /'ordre_auto_actif', '0'/.test(mig) && /NON APPLIQUÉE/.test(mig));

  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.log('ÉCHEC exception : ' + (e && e.stack)); process.exit(1); });
