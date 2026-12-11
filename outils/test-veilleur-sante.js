// Banc de test des règles du veilleur de santé (11/12/2026). Usage : node outils/test-veilleur-sante.js (Node 22.18+ : lit le .ts directement)
const path = require('path'), fs = require('fs'), { pathToFileURL } = require('url');
let ok = 0, ko = 0;
const test = (nom, cond, det) => { if (cond) { ok++; console.log('  OK    ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (det !== undefined ? ' → ' + det : '')); } };
(async () => {
  const R = await import(pathToFileURL(path.join(__dirname, '..', 'supabase', 'functions', '_shared', 'veilleur-regles.ts')).href);
  const sain = { echecsSms: 0, envoyesSms: 10, ageShopifyMin: 8, ageTiktokMin: 9, ageGlsMin: 40 };

  test('tout va bien : aucune alerte', R.decider(sain, 2).length === 0);
  test('panne SMS du 10/12 (15 échecs, 2 envoyés) : alerte', R.decider({ ...sain, echecsSms: 15, envoyesSms: 2 }, 2).map((a) => a.type).join() === 'sms_echecs');
  test('bruit habituel (7 échecs) : pas d’alerte ; 10 échecs sur 10 envois réussis : pas de panne ; 10 échecs et 3 envoyés : alerte', R.decider({ ...sain, echecsSms: 7, envoyesSms: 0 }, 2).length === 0 && R.decider({ ...sain, echecsSms: 10, envoyesSms: 10 }, 2).length === 1 && R.decider({ ...sain, echecsSms: 9, envoyesSms: 0 }, 2).length === 0 && R.decider({ ...sain, echecsSms: 10, envoyesSms: 3 }, 2).length === 1);
  test('Shopify arrêtée depuis 46 min : alerte ; 45 min : non', R.decider({ ...sain, ageShopifyMin: 46 }, 2).length === 1 && R.decider({ ...sain, ageShopifyMin: 45 }, 2).length === 0);
  test('TikTok arrêtée : alerte', R.decider({ ...sain, ageTiktokMin: 300 }, 2)[0].type === 'sync_tiktok');
  test('gls-sync : 150 min tolérées, 151 alerte', R.decider({ ...sain, ageGlsMin: 150 }, 2).length === 0 && R.decider({ ...sain, ageGlsMin: 151 }, 2)[0].type === 'sync_gls');
  test('date illisible : alerte (jamais de silence)', R.decider({ ...sain, ageShopifyMin: null }, 2).length === 1);
  test('plusieurs pannes : plusieurs alertes distinctes', R.decider({ echecsSms: 20, envoyesSms: 0, ageShopifyMin: 99, ageTiktokMin: 99, ageGlsMin: 999 }, 2).length === 4);
  const a = R.decider({ ...sain, echecsSms: 20, envoyesSms: 0 }, 3)[0], b = R.decider({ ...sain, echecsSms: 20, envoyesSms: 0 }, 4)[0];
  test('anti-doublon : la clé change d\'un bloc de 3 h à l\'autre', a.cle !== b.cle && a.cle === 'sms-b3');
  test('aucune donnée personnelle dans les textes', !/\d{10}|@|client/i.test(R.decider({ echecsSms: 20, ageShopifyMin: 99, ageTiktokMin: 99, ageGlsMin: 999 }, 2).map((x) => x.texte).join(' ')));

  const c1 = R.creneauParis(new Date('2026-12-11T14:00:00Z')), c2 = R.creneauParis(new Date('2026-07-11T14:00:00Z')), c3 = R.creneauParis(new Date('2026-12-11T23:30:00Z'));
  test('créneau Paris en hiver (UTC+1) : 14h UTC = 15h → bloc 5', c1.jour === '2026-12-11' && c1.bloc === 5, JSON.stringify(c1));
  test('créneau Paris en été (UTC+2) : 14h UTC = 16h → bloc 5', c2.bloc === 5, JSON.stringify(c2));
  test('minuit passé à Paris : 23h30 UTC = 00h30 le lendemain', c3.jour === '2026-12-12' && c3.bloc === 0, JSON.stringify(c3));
  const t0 = new Date('2026-12-11T12:00:00Z');
  test('âge en minutes ; illisible → null', R.ageMinutes('2026-12-11T11:20:00Z', t0) === 40 && R.ageMinutes('', t0) === null && R.ageMinutes('n\'importe quoi', t0) === null && R.ageMinutes('2026-12-11T13:00:00Z', t0) === 0);

  // la fonction serveur : mêmes garde-fous que les autres (appelant interne, aucun secret écrit)
  const src = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', 'veilleur-sante', 'index.ts'), 'utf8');
  test('fonction : appelant interne exigé', /appelInterne\(req\)/.test(src) && /refus\(\)/.test(src));
  test('fonction : aucun jeton ni secret écrit en clair', !/\d{8,}:[A-Za-z0-9_-]{30,}/.test(src) && !/sb_secret_[A-Za-z0-9]/.test(src));
  test('fonction : n\'écrit que dans gls_alertes (anti-doublon)', (src.match(/\.from\('([a-z_]+)'\)\.(insert|update|delete|upsert)/g) || []).every((x) => x.includes("'gls_alertes'")));
  test('fonction : mode essai à blanc', /dryRun/.test(src));
  test('nouvelle alerte : envoyée ; déjà envoyée : non ; déjà enregistrée mais Telegram avait échoué : renvoyée', R.doitEnvoyer(true, null) && !R.doitEnvoyer(false, true) && R.doitEnvoyer(false, false) && !R.doitEnvoyer(false, null));
  test('fonction : une alerte non envoyée est retentée (relecture de envoye)', /select\('envoye'\)/.test(src) && /doitEnvoyer\(/.test(src));
  test('fonction : l\'écriture d\'envoi n\'est faite que si Telegram a répondu', /if \(ok\) await sb\.from\('gls_alertes'\)\.update/.test(src));
  console.log(ko ? '\n' + ko + ' échec(s)' : '\nTout est vert (' + ok + ')');
  process.exit(ko ? 1 : 0);
})();
