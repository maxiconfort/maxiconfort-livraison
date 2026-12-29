// Banc de test « Suivi des reports » (demande de Borhen du 14/12/2026).
// Usage : node outils/test-reports.js
// Il EXTRAIT le vrai code de maxiconfort-v7.html (bloc RPT-DEBUT … RPT-FIN, fenêtre de report du livreur, bloc RT pour la date
// de report) et l'exécute dans un bac à sable : aucune connexion, aucune donnée réelle (valeurs fictives), fausse base en mémoire.
// Couvre : trace au report (livreur avec / sans date, client absent, bureau), changement de date, compteur, « date à fixer »,
// alertes (a) sans date, (b) plus de 24 h, (c) date passée sans livraison, affichage tournée d'origine / de destination, fiche,
// anciennes commandes sans trace, rejeu sans doublon (file hors ligne), migration 050 absente, badge « date à fixer » de la liste des commandes,
// reports multiples (12 → 14 → 17), deux appareils, date passée refusée, hors ligne, et ce qui ne doit PAS changer.
const fs = require('fs'), path = require('path'), vm = require('vm');
const racine = path.join(__dirname, '..');
const html = fs.readFileSync(process.env.MX_HTML || path.join(racine, 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');

function extraireBloc(debut, fin) { const i = html.indexOf(debut), j = html.indexOf(fin, i); if (i < 0 || j < 0) throw new Error('bloc introuvable : ' + debut); return html.slice(i, j); }
function extraireFonction(signature) {
  const i = html.indexOf(signature); if (i < 0) throw new Error('fonction introuvable : ' + signature);
  let k = html.indexOf('{', i), n = 0, dansChaine = null, ech = false;
  for (let p = k; p < html.length; p++) { const ch = html[p];
    if (dansChaine) { if (ech) ech = false; else if (ch === '\\') ech = true; else if (ch === dansChaine) dansChaine = null; continue; }
    if (ch === '/' && html[p + 1] === '/') { p = html.indexOf('\n', p); continue; }
    if (ch === "'" || ch === '"' || ch === '`') { dansChaine = ch; continue; }
    if (ch === '{') n++; else if (ch === '}') { n--; if (n === 0) return html.slice(i, p + 1); } }
  throw new Error('accolade non refermée : ' + signature);
}
let ok = 0, ko = 0;
function test(nom, cond, detail) { if (cond) { ok++; console.log('  OK    ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 400) : '')); } }
const attendre = async (n) => { for (let i = 0; i < (n || 6); i++) await new Promise((r) => setImmediate(r)); };

// ---------- fausse base : commandes.reports + fonction ajouter_report (même règles que la migration 050) ----------
function fausseBase() {
  return { etat: 'absente', reports: {}, appels: 0, refus: null,
    repondre(url, opt) {
      this.appels++;
      if (this.etat === 'panne') throw new Error('réseau coupé');
      const rep = (status, json) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(json), json: async () => json });
      if (/\/rest\/v1\/rpc\/ajouter_report$/.test(url)) {
        if (this.etat === 'absente') return rep(404, { code: 'PGRST202', message: 'Could not find the function public.ajouter_report' });
        const b = JSON.parse(opt.body);
        if (this.pendantRpc) { const f = this.pendantRpc; this.pendantRpc = null; f(b); } // événement simulé PENDANT la requête
        this.rpcRecus = (this.rpcRecus || []).concat([b.p_cmd + '|' + b.p_entree.id]);
        if (this.refus) return rep(200, { ok: false, erreur: this.refus });
        const pe = b.p_entree;
        if (pe.type === 'date' && this.roleSession && this.roleSession() === 'livreur') return rep(200, { ok: false, erreur: 'interdit' }); // 050 : date = bureau seulement // 050 : un report vers une date qui n'est pas APRÈS la date d'origine est refusé
        if ((pe.type === 'report' || pe.type === 'absent') && pe.de && pe.vers && pe.vers <= pe.de) return rep(200, { ok: false, erreur: 'date_passee' });
        const liste = this.reports[b.p_cmd] = this.reports[b.p_cmd] || [];
        if (liste.some((e) => e.id === b.p_entree.id)) return rep(200, { ok: true, ajoute: false, reports: liste });
        // comme la 050 (retour 5) : numéro d'ordre attribué par la base = suivant de la commande (indépendant des horloges)
        const ordre = liste.reduce((m, x) => Math.max(m, Number.isInteger(x.ordre) ? x.ordre : 0), 0) + 1;
        liste.push(Object.assign({}, b.p_entree, { recu: '2026-12-12T18:00:00Z', ordre }));
        return rep(200, { ok: true, ajoute: true, reports: liste });
      }
      if (/\/rest\/v1\/commandes\?select=id,reports/.test(url)) {
        if (this.etat === 'absente') return rep(400, { code: '42703', message: 'column commandes.reports does not exist' });
        // comme PostgREST : au plus maxLignes lignes par réponse (limite du serveur), pages par limit / offset
        const toutes = Object.keys(this.reports).filter((k) => this.reports[k].length).sort().map((k) => ({ id: k, reports: this.reports[k] }));
        // retour 8 : pagination par identifiant (&id=gt.<dernier>, même ordre que le tri) ; « off » = rang de la 1re ligne renvoyée
        const lim = Math.min(+((url.match(/[?&]limit=(\d+)/) || [])[1] || 1e9), this.maxLignes || 1e9);
        const gt = url.match(/[?&]id=gt\.([^&]+)/), apres = gt && !this.ignorerGt ? decodeURIComponent(gt[1]) : null;
        let off = +((url.match(/[?&]offset=(\d+)/) || [])[1] || 0);
        if (apres !== null) { off = toutes.findIndex((x) => x.id > apres); if (off < 0) off = toutes.length; }
        this.urlsPages = (this.urlsPages || []).concat([url]);
        this.pagesLues = (this.pagesLues || 0) + 1;
        if (this.pannePage && off >= this.pannePage) return rep(503, { message: 'indisponible' });
        const page = JSON.parse(JSON.stringify(toutes.slice(off, off + lim)));
        if (this.apresPage) this.apresPage(off, page.length); // événement simulé APRÈS la lecture de cette page
        return rep(200, page);
      }
      // lecture d'une ligne de commande (retour 7 : vérification d'une écriture au résultat incertain)
      const ml = url.match(/\/rest\/v1\/commandes\?select=id,statut,date_livraison&id=eq\.([^&]+)/);
      if (ml) { this.lectures = (this.lectures || 0) + 1; const id = decodeURIComponent(ml[1]); return rep(200, this.lignes && this.lignes[id] ? [this.lignes[id]] : []); }
      return rep(200, {});
    } };
}
function fauxElement(id) { return { id, value: '', min: '', style: {}, dataset: {}, innerHTML: '', textContent: '', classList: { add() {}, remove() {}, contains() { return false; } }, focus() { this._focus = true; } }; }
function nouveauBac(opts) {
  opts = opts || {};
  const els = {}, mem = {}, envois = [], base = opts.base || fausseBase();
  const bac = {
    console, Math, Date, JSON, String, Array, Object, Number, isNaN, parseInt, parseFloat, Promise, encodeURIComponent, setTimeout: (f) => { if (typeof f === 'function') f(); return 0; },
    SUPABASE_URL: 'https://exemple.invalid', SUPABASE_KEY: 'cle-de-test',
    document: { getElementById: (id) => (els[id] = els[id] || fauxElement(id)), querySelectorAll: () => [], querySelector: () => null },
    mxLire: (k) => (Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null), mxEcrire: (k, v) => { mem[k] = String(v); },
    fetch: async (url, opt) => { envois.push({ url, opt }); await null; return base.repondre(url, opt); }, // réponse asynchrone, comme le vrai fetch
    role: opts.role || 'admin', livNom: opts.livNom || '', commandes: [], tournees: [], offlineQueue: [],
    toast(m, t) { bac._toasts.push([m, t]); }, _toasts: [], renderDash() { bac._rendus++; }, renderTournees() {}, renderLivreur() {}, _rendus: 0,
    fmtDate: (d) => d, ouvrirEditionCommande(id) { bac._edition = id; }, ouvrirCmd(id) { bac._ouvert = id; },
  };
  vm.createContext(bac);
  base.roleSession = () => bac.role; // la fausse base connaît le rôle de la session, comme la 050
  vm.runInContext(extraireBloc('// ── RPT-DEBUT', '// RPT-FIN'), bac);
  return { bac, els, mem, envois, base };
}
// bac du livreur : fenêtre de report réelle (lvReporter / lvValiderReport), setLvSt simulé (le banc retour-tournee couvre setLvSt)
function bacLivreur(base) {
  const r = nouveauBac({ role: 'livreur', livNom: 'RANOU', base });
  vm.runInContext(extraireBloc('// ── RT-DEBUT', '// RT-FIN'), r.bac);
  for (const f of ['function lvReporter(tid, idx, statut)', 'function lvFermerReport()', 'function lvValiderReport()', 'function lvAbsent(tid, idx)']) vm.runInContext(extraireFonction(f), r.bac);
  vm.runInContext('var lvReportCible = null;', r.bac);
  r.bac._setLvSt = [];
  // setLvSt simulé : rend, comme la page, la promesse du résultat de sbSaveCommande (_resStatut ; refus définitif = _syncRefus posé)
  r.bac._resStatut = { ok: true };
  r.bac.setLvSt = (tid, idx, st) => { const t = r.bac.tournees.find((x) => x.id === tid); const s = t.stops[idx]; s.statut = st; const c = r.bac.commandes.find((x) => x.id === s.cmdId); if (c) c.statut = st; r.bac._setLvSt.push([tid, idx, st]);
    const res = r.bac._resStatut; if (c && res && res.ok === false && res.definitif) c._syncRefus = { status: 400, message: 'refus' }; return c ? Promise.resolve(res) : undefined; };
  return r;
}
const CMD = (plus) => Object.assign({ id: '#9001', client: 'Client fictif', statut: 'en-route', date: '2026-12-12', instr: '', transporteur: 'RANOU', livreur: 'RANOU', updatedAt: '' }, plus || {});
const TOURNEE = (id, date, stops) => ({ id, date, livreur: 'RANOU', statut: 'en cours', stops: stops || [] });
const ARRET = (cmdId, plus) => Object.assign({ num: 1, cmdId, client: 'Client fictif', produit: 'Matelas fictif', prix: 100, statut: 'en-route' }, plus || {});
const H = (iso) => Date.parse(iso);

(async () => {
  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n1. FONCTIONS PURES : entrées, nettoyage, fusion, identifiants');
  {
    const { bac: p } = nouveauBac();
    test('types de trace : report, absent, date', JSON.stringify(p.RPT_TYPES) === JSON.stringify(['report', 'absent', 'date']));
    test('nettoyer : rien, null, texte, objets invalides → liste vide, sans erreur', p.rptNettoyer(null).length === 0 && p.rptNettoyer('x').length === 0 && p.rptNettoyer([null, 3, {}, { id: 'a' }, { id: 'b', type: 'autre' }]).length === 0);
    const e1 = { id: 'x1', type: 'report', de: '2026-12-12', vers: null, quand: '2026-12-12T10:00:00.000Z' };
    const e2 = { id: 'x2', type: 'date', de: '2026-12-12', vers: '2026-12-14', quand: '2026-12-12T09:00:00.000Z' };
    const n = p.rptNettoyer([e1, e2, Object.assign({}, e1, { vers: '2026-12-20' })]);
    test('nettoyer : un id = une entrée (la première gardée), triées par heure', n.length === 2 && n[0].id === 'x2' && n[1].id === 'x1' && n[1].vers === null, n);
    test('fusion base + appareil : entrée de la base prioritaire, aucune en double', (() => { const f = p.rptFusion([Object.assign({}, e1, { recu: 'base' })], [e1, e2]); return f.length === 2 && f.find((x) => x.id === 'x1').recu === 'base'; })());
    const c = p.rptCreer('report', '2026-12-12', '', { role: 'admin', nom: 'Bureau' }, '2026-12-12T10:00:00.000Z', 'T12');
    test('créer : date vide = null (à fixer), date invalide = null, rôle et nom gardés', c.type === 'report' && c.de === '2026-12-12' && c.vers === null && c.par.role === 'admin' && c.par.nom === 'Bureau' && c.tournee === 'T12'
      && p.rptCreer('date', '12/12/2026', 'n\'importe', {}, 'q').de === null);
    test('identifiant du livreur : même arrêt, même résultat, même date = même identifiant', p.rptIdLivreur('#1', 'T12', 'report', '2026-12-12', '2026-12-14') === p.rptIdLivreur('#1', 'T12', 'report', '2026-12-12', '2026-12-14')
      && p.rptIdLivreur('#1', 'T12', 'report', '2026-12-12', '') !== p.rptIdLivreur('#1', 'T12', 'report', '2026-12-12', '2026-12-14'));
    test('dates courtes : 14/12, valeur absente = « ? »', p.rptCourt('2026-12-14') === '14/12' && p.rptCourt('') === '?' && p.rptCourt(null) === '?');
  }

  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n2. TRACE AU REPORT DU LIVREUR (fenêtre « Livraison reportée », vraie fonction de la page)');
  {
    const base = fausseBase(); base.etat = 'ok';
    const { bac, els } = bacLivreur(base);
    bac.commandes = [CMD(), CMD({ id: '#9002' })];
    bac.tournees = [TOURNEE('T12', '2026-12-12', [ARRET('#9001'), ARRET('#9002', { num: 2 })])];
    bac.lvReporter('T12', 0, 'reporté'); els['report-date'].value = '2026-12-14'; bac.lvValiderReport();
    await attendre(); await bac.rptEnvoyer(); await attendre();
    const tr = bac.rptTraces('#9001');
    test('report AVEC date : une entrée « report » du 12/12 vers le 14/12, tournée T12, par le livreur RANOU', tr.length === 1 && tr[0].type === 'report' && tr[0].de === '2026-12-12'
      && tr[0].vers === '2026-12-14' && tr[0].tournee === 'T12' && tr[0].par.role === 'livreur' && tr[0].par.nom === 'RANOU', tr);
    test('comportement existant gardé : arrêt reportAu, instructions de la commande, statut « reporté » (setLvSt), date de livraison INCHANGÉE',
      bac.tournees[0].stops[0].reportAu === '2026-12-14' && /Report demandé par le client au 2026-12-14/.test(bac.commandes[0].instr) && bac._setLvSt.length === 1 && bac._setLvSt[0][2] === 'reporté' && bac.commandes[0].date === '2026-12-12');
    test('enregistrée dans la base (fonction ajouter_report), plus rien en attente sur l\'appareil', (base.reports['#9001'] || []).length === 1 && bac.rptAttente().length === 0 && bac.RPT_COLONNE === true);
    // double validation (double clic, ou le livreur revalide la même chose) : aucune entrée en double
    bac.lvReporter('T12', 0, 'reporté'); els['report-date'].value = '2026-12-14'; bac.lvValiderReport(); await attendre(); await bac.rptEnvoyer(); await attendre();
    test('même report validé deux fois : toujours UNE entrée (même identifiant, la base ne double rien)', base.reports['#9001'].length === 1 && bac.rptTraces('#9001').length === 1);
    // report SANS date
    bac.lvReporter('T12', 1, 'reporté'); els['report-date'].value = ''; bac.lvValiderReport(); await attendre(); await bac.rptEnvoyer(); await attendre();
    const t2 = bac.rptTraces('#9002');
    test('report SANS date (facultative, comme avant) : entrée « report » avec nouvelle date = null (à fixer)', t2.length === 1 && t2[0].vers === null && t2[0].de === '2026-12-12', t2);
    test('sans date : instructions de la commande NON modifiées (comme avant)', bac.commandes[1].instr === '');
    // client absent
    bac.commandes.push(CMD({ id: '#9003' })); bac.tournees[0].stops.push(ARRET('#9003', { num: 3 }));
    bac.lvAbsent('T12', 2); els['report-date'].value = ''; bac.lvValiderReport(); await attendre(); await bac.rptEnvoyer(); await attendre();
    const t3 = bac.rptTraces('#9003');
    test('client absent : entrée « absent » (à replanifier comme un report)', t3.length === 1 && t3[0].type === 'absent' && t3[0].vers === null, t3);
    // date invalide : rien
    bac.lvReporter('T12', 1, 'reporté'); els['report-date'].value = '2026-12-10'; bac.lvValiderReport(); await bac.rptEnvoyer();
    test('date AVANT la tournée refusée (règle existante) : aucune trace ajoutée', bac.rptTraces('#9002').length === 1 && bac._toasts.some((x) => x[1] === 'err'));
  }

  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n3. TRACE DU BUREAU : statut « reporté » (admin / collaboratrice) et changement de la date de livraison');
  {
    const base = fausseBase(); base.etat = 'ok';
    const { bac } = nouveauBac({ role: 'collab', livNom: '', base });
    const c = CMD({ statut: 'en-attente' });
    bac.commandes = [c]; bac.tournees = [TOURNEE('T12', '2026-12-12', [ARRET('#9001', { statut: 'en-attente' })])];
    bac.rptApresStatutBureau(c, 'en-attente', 'reporté'); await bac.rptEnvoyer();
    let tr = bac.rptTraces('#9001');
    test('statut « reporté » posé au bureau : entrée « report », date à fixer, par la collaboratrice, tournée retrouvée', tr.length === 1 && tr[0].type === 'report' && tr[0].vers === null
      && tr[0].par.role === 'collab' && tr[0].tournee === 'T12' && tr[0].de === '2026-12-12', tr);
    bac.rptApresStatutBureau(c, 'reporté', 'reporté'); bac.rptApresStatutBureau(c, 'en-attente', 'en-route'); await bac.rptEnvoyer();
    test('déjà « reporté », ou autre statut : aucune trace de plus', bac.rptTraces('#9001').length === 1);
    bac.rptApresChangementDate('#9001', '2026-12-12', '2026-12-14'); await bac.rptEnvoyer();
    tr = bac.rptTraces('#9001');
    const d = tr.find((x) => x.type === 'date');
    test('date changée dans la fiche : entrée « date » 12/12 → 14/12, qui, quand', !!d && d.de === '2026-12-12' && d.vers === '2026-12-14' && d.par.role === 'collab' && !!d.quand, tr);
    bac.commandes.push(CMD({ id: '#9050', statut: 'en-attente', date: '' }));
    bac.rptApresChangementDate('#9001', '2026-12-14', '2026-12-14'); bac.rptApresChangementDate('#9050', '', '2026-12-14'); await attendre(); await bac.rptEnvoyer();
    test('date identique, ou première date d\'une commande jamais reportée (pas un changement) : rien', bac.rptTraces('#9001').length === 2 && bac.rptTraces('#9050').length === 0);
    bac.rptApresChangementDate('#9001', '2026-12-14', ''); await bac.rptEnvoyer();
    test('date effacée : consignée (14/12 → aucune)', bac.rptTraces('#9001').some((x) => x.type === 'date' && x.de === '2026-12-14' && x.vers === null));
  }

  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n4. COMPTEUR DE REPORTS');
  {
    const { bac: p } = nouveauBac();
    const R = (id, tournee, de, quand, type) => ({ id, type: type || 'report', de, vers: null, tournee, quand });
    test('aucun report : 0 ; une ancienne commande sans trace : 0', p.rptNbReports([]) === 0 && p.rptNbReports(undefined) === 0);
    test('même tournée, date corrigée par le livreur : 1 seul report', p.rptNbReports([R('a', 'T12', '2026-12-12', '1'), Object.assign(R('b', 'T12', '2026-12-12', '2'), { vers: '2026-12-14' })]) === 1);
    test('reporté le 12 puis le 14 : 2 reports (absent compté aussi) ; changements de date non comptés', p.rptNbReports([R('a', 'T12', '2026-12-12', '1'), R('b', 'T14', '2026-12-14', '2', 'absent'), { id: 'c', type: 'date', de: '2026-12-12', vers: '2026-12-14', quand: '3' }]) === 2);
  }

  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n5. ÉTAT ET ALERTES (dates simulées) : (a) sans date, (b) plus de 24 h, (c) date passée sans livraison');
  {
    const { bac: p } = nouveauBac();
    const rep = (quand, vers, de) => [{ id: 'r', type: 'report', de: de || '2026-12-12', vers: vers || null, tournee: 'T12', quand }];
    // retour 7 : une date n'est « fixée » que par une trace de changement placée APRÈS le report
    const repD = (quand, vers, de, nouvelle) => rep(quand, null, de).concat([{ id: 'dx', type: 'date', de: de || '2026-12-12', vers: nouvelle || vers, quand: quand.slice(0, 11) + '23:00:00Z' }]);
    const AUJ = '2026-12-12', MAINT = H('2026-12-12T20:00:00Z');
    let e = p.rptEtat(CMD({ statut: 'reporté' }), rep('2026-12-12T18:00:00Z'), AUJ, MAINT);
    test('(a) reportée il y a 2 h sans date : « à fixer »', e.niveau === 'a_fixer' && e.origine === '2026-12-12' && e.nb === 1, e);
    e = p.rptEtat(CMD({ statut: 'reporté' }), rep('2026-12-12T18:00:00Z'), '2026-12-13', H('2026-12-13T19:00:00Z'));
    test('(b) toujours sans date 25 h après : relance « plus de 24 h »', e.niveau === 'a_fixer_24h', e);
    e = p.rptEtat(CMD({ statut: 'reporté' }), rep('2026-12-12T18:00:00Z', '2026-12-14'), AUJ, MAINT);
    test('date PROPOSÉE par le client (livreur) mais commande encore au 12 : reste « à fixer », date proposée affichée', e.niveau === 'a_fixer' && e.proposee === '2026-12-14' && !e.dateRetenue, e);
    e = p.rptEtat(CMD({ statut: 'reporté', date: '2026-12-14' }), repD('2026-12-12T18:00:00Z', '2026-12-14'), '2026-12-13', H('2026-12-13T20:00:00Z'));
    test('date FIXÉE au 14 (futur) : plus d\'alerte, date retenue 14', e.niveau === null && e.dateRetenue === '2026-12-14', e);
    e = p.rptEtat(CMD({ statut: 'reporté', date: '2026-12-14' }), repD('2026-12-12T18:00:00Z', '2026-12-14'), '2026-12-14', H('2026-12-14T08:00:00Z'));
    test('jour J (14) : pas encore d\'alerte « date passée »', e.niveau === null);
    e = p.rptEtat(CMD({ statut: 'en-attente', date: '2026-12-14' }), repD('2026-12-12T18:00:00Z', '2026-12-14'), '2026-12-15', H('2026-12-15T08:00:00Z'));
    test('(c) date fixée au 14, le 15 toujours pas livrée : « date passée »', e.niveau === 'date_passee', e);
    for (const st of ['livré', 'annulé']) {
      e = p.rptEtat(CMD({ statut: st, date: '2026-12-14' }), rep('2026-12-12T18:00:00Z'), '2026-12-20', H('2026-12-20T08:00:00Z'));
      const e2 = p.rptEtat(CMD({ statut: st }), rep('2026-12-12T18:00:00Z'), '2026-12-20', H('2026-12-20T08:00:00Z'));
      test('commande ' + st + ' : l\'alerte disparaît (avec ou sans date fixée)', e.niveau === null && e2.niveau === null);
    }
    e = p.rptEtat(CMD({ statut: 'reporté', date: '2026-12-18' }), rep('2026-12-12T18:00:00Z', null, '2026-12-20').concat([{ id: 'd', type: 'date', de: '2026-12-20', vers: '2026-12-18', quand: '2026-12-12T19:00:00Z' }]), '2026-12-13', H('2026-12-13T08:00:00Z'));
    test('date fixée PLUS TÔT que l\'origine par le bureau (trace « date » après le report) : tenue pour fixée', e.niveau === null && e.dateRetenue === '2026-12-18', e);
    e = p.rptEtat(CMD({ statut: 'reporté', updatedAt: '2026-12-01T10:00:00Z' }), [], AUJ, MAINT);
    test('ANCIENNE commande « reporté » SANS trace, date passée : signalée à fixer (relance), marquée sans trace', e.niveau === 'a_fixer_24h' && e.sansTrace === true, e);
    e = p.rptEtat(CMD({ statut: 'absent', date: '', updatedAt: '' }), undefined, AUJ, MAINT);
    test('commande « absent » sans date ni trace ni heure : « à fixer », sans erreur', e.niveau === 'a_fixer');
    e = p.rptEtat(CMD({ statut: 'reporté', date: '2026-12-20' }), [], AUJ, MAINT, '2026-12-12');
    test('« reporté » sans trace, reporté le 12 (tournée), date de la commande au 20 : date fixée, rien à signaler', e.niveau === null && e.dateRetenue === '2026-12-20', e);
    e = p.rptEtat(CMD({ statut: 'en-attente' }), null, AUJ, MAINT);
    test('commande ordinaire sans trace : rien, sans erreur', e.niveau === null && e.nb === 0);
    test('état d\'une commande absente : null', p.rptEtat(null, [], AUJ, MAINT) === null);
    const cmds = [CMD({ id: '#A', statut: 'reporté' }), CMD({ id: '#B', statut: 'reporté' }), CMD({ id: '#C', statut: 'en-attente', date: '2026-12-10' }), CMD({ id: '#D', statut: 'livré' }), CMD({ id: '#TEST-R', statut: 'reporté' })];
    const traces = { '#A': rep('2026-12-12T18:00:00Z'), '#B': rep('2026-12-10T08:00:00Z'), '#C': repD('2026-12-08T08:00:00Z', null, '2026-12-08', '2026-12-10'), '#D': rep('2026-12-10T08:00:00Z') };
    const al = p.rptAlertes(cmds, (id) => traces[id] || [], AUJ, MAINT);
    test('alertes : (b) relance #B, (a) #A, (c) #C ; livrée et #TEST exclues', al.relance.map((x) => x.c.id).join() === '#B' && al.aFixer.map((x) => x.c.id).join() === '#A' && al.datePassee.map((x) => x.c.id).join() === '#C', { r: al.relance.length, a: al.aFixer.length, c: al.datePassee.length });
    const h = p.rptAlertesHtml(al, 'admin');
    test('bandeau : relance EN TÊTE, puis sans date, puis date passée ; nombre et libellés', h.indexOf('plus de 24 h') > -1 && h.indexOf('plus de 24 h') < h.indexOf('Commandes reportées sans date') && h.indexOf('Commandes reportées sans date') < h.indexOf('Reports dont la date est passée')
      && /Commandes reportées sans date<\/span><b>1<\/b>/.test(h), h.slice(0, 300));
    test('chaque ligne : bouton « Fixer la date » (ou « Replanifier ») et ouverture de la fiche', (h.match(/rptFixerDate\(/g) || []).length === 3 && /Replanifier/.test(h) && /ouvrirCmd\(/.test(h));
    test('v7.5.252 : trois lignes repliées, aucun fond rouge', (h.match(/<details><summary/g) || []).length === 3 && !/background:/.test(h), h.slice(0, 300));
    vm.runInContext('_trtOuverts.relance = true', p);
    test('… une ligne ouverte le reste quand la page se redessine, les autres non', (p.rptAlertesHtml(al, 'admin').match(/<details open>/g) || []).length === 1);
    vm.runInContext('_trtOuverts = {}', p);
    test('aucune alerte : bandeau vide', p.rptAlertesHtml({ relance: [], aFixer: [], datePassee: [] }, 'admin') === '');
    const hc = p.rptAlertesHtml(p.rptAlertes([CMD({ id: '#E', statut: 'reporté', client: '<b>X</b>', prix: 999 })], () => rep('2026-12-12T18:00:00Z'), AUJ, MAINT), 'collab');
    test('collaboratrice : même bandeau, aucun montant ; nom du client échappé', hc.indexOf('999') < 0 && hc.indexOf('€') < 0 && hc.indexOf('<b>X</b>') < 0 && hc.indexOf('&lt;b&gt;') > -1);
    // v7.5.252 (avis Codex sur cf730e1) : lignes GLS (échappement, bouton « Livré ») et affichage du cadre « À traiter »
    const gls = (role, cmds) => {
      const r = nouveauBac({ role }); r.bac.commandes = cmds;
      vm.runInContext(extraireFonction('function getGLSEnRetard()') + '\n' + extraireFonction('function renderDashGLSRetard()') + '\n' + extraireFonction('function tdbEur(n)'), r.bac);
      r.rendre = () => { r.bac.renderDashGLSRetard(); r.bac.renderDashReports(); return r.els['dash-a-traiter'].style.display; };
      return r;
    };
    const vieux = new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10);
    const G = (plus) => CMD(Object.assign({ id: '#G1', transporteur: 'GLS', trackingTransporteur: '00TEST', statut: 'en-attente', date: vieux, prix: 189.9 }, plus || {}));
    const R1 = CMD({ id: '#R1', statut: 'reporté', transporteur: 'RANOU', updatedAt: new Date().toISOString() });
    {
      const mal = '#G"1\'<img src=x onerror=alert(1)>&amp;';
      const r = gls('admin', [G({ id: mal, client: '<script>x</script>"\'&', trackingTransporteur: '"><b>T\'&1' })]); r.rendre();
      const hg = r.els['dash-gls-retard'].innerHTML;
      test('GLS : numéro, client et suivi piégés (balises, guillemets, apostrophe, &) : aucune balise injectée', !/<img|<script|<b>T/.test(hg) && /&lt;script&gt;x&lt;\/script&gt;&quot;&#39;&amp;/.test(hg) && /&quot;&gt;&lt;b&gt;T&#39;&amp;1/.test(hg), hg.slice(0, 900));
      const href = /href="([^"]*)"/.exec(hg);
      test('… lien de suivi : numéro encodé dans l\'adresse GLS', !!href && href[1] === 'https://gls-group.eu/FR/fr/suivi-colis.html?match=' + encodeURIComponent('"><b>T\'&1'), href && href[1]);
      const btn = /<button class="trt-b" data-id="([^"]*)" onclick="([^"]*)">Livré<\/button>/.exec(hg);
      const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
      r.bac._recu = []; r.bac.marquerLivreGLS = (id) => r.bac._recu.push(id); r.bac.alert = () => r.bac._recu.push('ALERTE');
      if (btn) { r.bac._bouton = { dataset: { id: decode(btn[1]) } }; vm.runInContext('(function(){' + decode(btn[2]) + '}).call(_bouton)', r.bac); }
      test('… bouton « Livré » : le numéro EXACT est transmis, une seule fois, rien d\'autre n\'est exécuté', JSON.stringify(r.bac._recu) === JSON.stringify([mal]), r.bac._recu);
    }
    {
      test('cadre « À traiter » : rien à traiter = masqué', gls('admin', []).rendre() === 'none');
      const g = gls('admin', [G()]);
      test('… colis GLS seuls : affiché, reports masqués', g.rendre() === 'block' && g.els['dash-gls-retard'].style.display === 'block' && g.els['dash-reports'].style.display === 'none');
      g.bac.commandes = [G({ statut: 'livré' })];
      test('… colis livré : le cadre disparaît et son contenu est vidé', g.rendre() === 'none' && g.els['dash-gls-retard'].innerHTML === '');
      const p2 = gls('admin', [R1]);
      test('… reports seuls : affiché, GLS masqué', p2.rendre() === 'block' && p2.els['dash-reports'].style.display === 'block' && p2.els['dash-gls-retard'].style.display === 'none');
      p2.bac.commandes = [G(), R1]; const deux = p2.rendre(); p2.bac.commandes = [R1]; const reste = p2.rendre(); p2.bac.commandes = [];
      test('… les deux, puis un seul, puis aucun : affiché, affiché, masqué', deux === 'block' && reste === 'block' && p2.rendre() === 'none');
      const c = gls('collab', [G(), R1]);
      test('… collaboratrice : reports seulement, aucun colis GLS', c.rendre() === 'block' && c.els['dash-gls-retard'].innerHTML === '' && c.els['dash-gls-retard'].style.display === 'none');
      const l = gls('livreur', [G(), R1]);
      test('… livreur : rien', l.rendre() === 'none' && l.els['dash-gls-retard'].innerHTML === '' && l.els['dash-reports'].innerHTML === '');
    }
    // page : bandeau du tableau de bord visible admin ET collaboratrice, jamais livreur
    for (const r of ['admin', 'collab', 'livreur']) {
      const { bac, els } = nouveauBac({ role: r });
      bac.commandes = [CMD({ id: '#A', statut: 'reporté', updatedAt: new Date().toISOString() })];
      bac.renderDashReports();
      test('tableau de bord, rôle ' + r + ' : ' + (r === 'livreur' ? 'masqué' : 'affiché (commande reportée sans trace = à fixer)'),
        r === 'livreur' ? els['dash-reports'].style.display === 'none' : (els['dash-reports'].style.display === 'block' && /sans date/.test(els['dash-reports'].innerHTML)));
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n6. AFFICHAGE : tournée d\'origine (12), tournée de la nouvelle date (14), fiche commande');
  {
    const { bac: p } = nouveauBac();
    const T12 = TOURNEE('T12', '2026-12-12'), T14 = TOURNEE('T14', '2026-12-14');
    const rep1 = [{ id: 'r1', type: 'report', de: '2026-12-12', vers: null, tournee: 'T12', quand: '2026-12-12T18:00:00Z', par: { role: 'livreur', nom: 'RANOU' } }];
    const rep1D = rep1.concat([{ id: 'd1', type: 'date', de: '2026-12-12', vers: '2026-12-14', quand: '2026-12-12T19:00:00Z', par: { role: 'admin', nom: '' } }]); // retour 7 : décision tracée
    let x = p.rptPastilleArret(T12, ARRET('#1', { statut: 'reporté' }), CMD({ statut: 'reporté', date: '2026-12-12' }), rep1);
    test('tournée du 12, date pas encore fixée : « Reporté — date à fixer » en ROUGE', x && x.classe === 'rouge' && /date à fixer/.test(x.texte), x);
    x = p.rptPastilleArret(T12, ARRET('#1', { statut: 'reporté', reportAu: '2026-12-14' }), CMD({ statut: 'reporté', date: '2026-12-12' }), rep1);
    test('date proposée par le client : affichée, « à confirmer par le bureau »', x && /14\/12/.test(x.texte) && /bureau/.test(x.texte) && x.classe !== 'rouge', x);
    x = p.rptPastilleArret(T12, ARRET('#1', { statut: 'reporté' }), CMD({ statut: 'reporté', date: '2026-12-14' }), rep1D);
    test('date retenue sur la commande (14) : « Reporté au 14/12 »', x && /Reporté au 14\/12/.test(x.texte) && x.classe !== 'rouge', x);
    x = p.rptPastilleArret(T12, ARRET('#1', { statut: 'absent' }), CMD({ statut: 'absent' }), []);
    test('client absent sans trace : « Client absent — date à fixer »', x && /absent/i.test(x.texte) && /date à fixer/.test(x.texte));
    x = p.rptPastilleArret(T14, ARRET('#1', { statut: 'en-attente' }), CMD({ statut: 'reporté', date: '2026-12-14' }), rep1D);
    test('tournée du 14 : pastille « Reporté du 12/12 »', x && /Reporté du 12\/12/.test(x.texte) && !/report ·|2e/.test(x.texte), x);
    const rep2 = rep1D.concat([{ id: 'r0', type: 'report', de: '2026-12-10', vers: null, tournee: 'T10', quand: '2026-12-10T18:00:00Z' }]);
    x = p.rptPastilleArret(T14, ARRET('#1', { statut: 'en-attente' }), CMD({ statut: 'reporté', date: '2026-12-14' }), rep2);
    test('reportée deux fois : « Reporté du 12/12 · 2e report »', x && /Reporté du 12\/12/.test(x.texte) && /2e report/.test(x.texte), x);
    test('arrêt ordinaire sans trace : aucune pastille', p.rptPastilleArret(T14, ARRET('#2', { statut: 'en-attente' }), CMD({ id: '#2' }), []) === null);
    test('pastille HTML échappée', p.rptPastilleHtml({ classe: 'rouge', texte: '<i>' }).indexOf('<i>') < 0);
    // fantômes : l'arrêt a quitté la tournée du 12 (date changée) → ligne « reporté au 14 »
    const cmds = [CMD({ id: '#1', statut: 'reporté', date: '2026-12-14', client: 'Client <b>fictif</b>' }), CMD({ id: '#2', statut: 'reporté', date: '2026-12-12' })];
    const trD = { '#1': rep1D, '#2': [{ id: 'r2', type: 'report', de: '2026-12-12', vers: null, tournee: 'T12', quand: '2026-12-12T18:00:00Z' }] };
    T12.stops = [ARRET('#2', { statut: 'reporté' })];
    const f = p.rptFantomes(T12, cmds, (id) => trD[id] || []);
    test('tournée du 12 : le client parti au 14 reste visible « reporté au 14/12 » (celui encore dans la tournée n\'est pas doublé)', f.length === 1 && f[0].cmdId === '#1' && f[0].vers === '2026-12-14', f);
    const fh = p.rptFantomesHtml(f);
    test('ligne HTML : « Reporté au 14/12 », nom échappé, ouvre la fiche', /Reporté au 14\/12/.test(fh) && fh.indexOf('<b>fictif') < 0 && /ouvrirCmd\(/.test(fh));
    test('tournée sans report : aucune ligne', p.rptFantomes(T14, cmds, () => []).length === 0 && p.rptFantomesHtml([]) === '');
    // fiche
    const fiche = p.rptFicheHtml(CMD({ statut: 'reporté', date: '2026-12-14' }), rep1.concat([{ id: 'd1', type: 'date', de: '2026-12-12', vers: '2026-12-14', quand: '2026-12-12T19:00:00Z', par: { role: 'admin', nom: '' } }]), '2026-12-13', H('2026-12-13T08:00:00Z'), { attente: {}, colonneAbsente: false });
    test('fiche : section « Suivi des reports », report du livreur RANOU et changement 12/12 → 14/12 par l\'admin, 1 report', /Suivi des reports/.test(fiche) && /RANOU/.test(fiche) && /12\/12/.test(fiche) && /14\/12/.test(fiche) && /admin/i.test(fiche) && /1 report/.test(fiche), fiche.slice(0, 500));
    const ficheAF = p.rptFicheHtml(CMD({ statut: 'reporté' }), rep1, '2026-12-12', H('2026-12-12T20:00:00Z'), { attente: { r1: true }, colonneAbsente: true });
    test('fiche : « date à fixer » + bouton, entrée en attente d\'envoi signalée, migration absente dite', /date à fixer/i.test(ficheAF) && /rptFixerDate\(/.test(ficheAF) && /attente/i.test(ficheAF) && /cet appareil/.test(ficheAF));
    test('fiche d\'une ANCIENNE commande sans trace ni report : section absente (rien d\'affiché, aucune erreur)', p.rptFicheHtml(CMD({ statut: 'livré' }), undefined, '2026-12-12', 0, {}) === '');
    test('fiche d\'une commande « reporté » sans trace : section avec « date à fixer »', /date à fixer/i.test(p.rptFicheHtml(CMD({ statut: 'reporté' }), [], '2026-12-12', H('2026-12-12T20:00:00Z'), {})));
    // « Fixer la date » ouvre la fiche en modification (le changement de date passe par l'enregistrement habituel : SMS, tournée, trace)
    const { bac } = nouveauBac(); bac.rptFixerDate('#1');
    test('« Fixer la date » : ouvre la modification de la commande (même chemin que la fiche)', bac._edition === '#1');
  }

  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n7. PERSISTANCE : migration 050 absente, hors ligne, rejeu sans doublon, temps réel');
  {
    const base = fausseBase(); // absente
    const { bac, mem, envois } = nouveauBac({ role: 'admin', base });
    bac.commandes = [CMD()];
    bac.rptApresChangementDate('#9001', '2026-12-12', '2026-12-14'); await bac.rptEnvoyer(); await attendre();
    test('fonction absente (migration non appliquée) : entrée GARDÉE sur l\'appareil, affichée, état « colonne absente »', bac.RPT_COLONNE === false && bac.rptAttente().length === 1 && bac.rptTraces('#9001').length === 1 && /mx_reports_attente/.test(Object.keys(mem).join()));
    const avant = envois.length; await bac.rptEnvoyer();
    test('migration absente : pas de renvoi en boucle à chaque appel', envois.length === avant);
    await bac.rptCharger(true);
    test('lecture des traces : colonne absente → aucune erreur, rien de cassé', bac.RPT_COLONNE === false && bac.rptTraces('#9001').length === 1);
    base.etat = 'panne'; await bac.rptCharger(true); await attendre();
    test('réseau coupé : entrée toujours gardée', bac.rptAttente().length === 1);
    base.etat = 'ok'; await bac.rptCharger(true); await attendre(); await bac.rptEnvoyer();
    test('migration appliquée ensuite : l\'entrée part, une seule fois, et la file est vidée', bac.RPT_COLONNE === true && (base.reports['#9001'] || []).length === 1 && bac.rptAttente().length === 0, base.reports);
    // rejeu : la même entrée remise en file (réponse perdue) n'est jamais doublée
    const e = base.reports['#9001'][0];
    bac.rptNoter('#9001', JSON.parse(JSON.stringify(e))); await bac.rptEnvoyer();
    test('rejeu de la même entrée : la base ne la double pas, l\'appareil non plus', base.reports['#9001'].length === 1 && bac.rptTraces('#9001').length === 1);
    bac.rptNoter('#9001', JSON.parse(JSON.stringify(e))); bac.rptNoter('#9001', JSON.parse(JSON.stringify(e)));
    test('même entrée notée deux fois hors ligne : une seule ligne dans la file', bac.rptAttente().length <= 1);
    await bac.rptEnvoyer();
    bac.offlineQueue.push({ type: 'commande', data: { id: '#9999' } }); // commande créée hors ligne, pas encore dans la base
    base.refus = 'commande_introuvable'; bac.rptNoter('#9999', bac.rptCreer('date', '2026-12-01', '2026-12-02', { role: 'admin' }, '2026-12-01T00:00:00Z')); await bac.rptEnvoyer();
    test('commande introuvable (peut-être pas encore synchronisée) : entrée GARDÉE pour renvoi (avis Codex sur 2710884, point 1)', bac.rptAttente().length === 1);
    bac.offlineQueue = []; bac.commandes.push(CMD({ id: '#9999' })); base.refus = null; await bac.rptEnvoyer();
    test('commande enfin connue de la base : l\'entrée gardée part, file vidée', bac.rptAttente().length === 0 && (base.reports['#9999'] || []).length === 1);
    base.refus = 'commande_introuvable'; bac.rptNoter('#9998', bac.rptCreer('date', '2026-12-01', '2026-12-02', { role: 'admin' }, '2026-12-01T00:00:00Z')); await bac.rptEnvoyer();
    test('commande inconnue de la base ET de l\'appareil, 1re réponse : trace GARDÉE (une réponse ne prouve pas la suppression ; avis Codex sur a4c4d3c, point 4)', bac.rptAttente().length === 1 && bac.rptAttente()[0].cmd === '#9998');
    base.refus = null; bac.rptAttenteEcrire([]);
    // lecture : traces des autres appareils
    base.reports['#9100'] = [{ id: 'z', type: 'report', de: '2026-12-12', vers: null, quand: '2026-12-12T18:00:00Z', par: { role: 'livreur', nom: 'RANOU' } }];
    await bac.rptCharger(true);
    test('lecture : les traces écrites par un autre appareil sont chargées', bac.rptTraces('#9100').length === 1);
    test('lecture : une seule requête légère (id, reports ; seulement les commandes qui ont une trace)', envois.some((x) => /select=id,reports&reports=neq\.%5B%5D/.test(x.url)));
    const nb = envois.length; await bac.rptCharger(false);
    test('lecture limitée (au plus toutes les 5 min hors demande explicite)', envois.length === nb);
    bac.rptDepuisLigne({ id: '#9200', reports: [{ id: 'y', type: 'absent', de: '2026-12-12', quand: 'q' }] });
    bac.rptDepuisLigne({ id: '#9100', statut: 'livré' }); // ligne sans colonne reports : rien effacé
    test('temps réel : ligne avec traces → prise en compte ; ligne sans la colonne → rien effacé', bac.rptTraces('#9200').length === 1 && bac.rptTraces('#9100').length === 1);
    bac.rptDepuisLigne(null); bac.rptDepuisLigne({ id: '#9300', reports: 'pas une liste' });
    test('temps réel : lignes invalides sans erreur', bac.rptTraces('#9300').length === 0);
  }

  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n8. RACCORDEMENTS DANS LA PAGE ET CE QUI NE CHANGE PAS');
  {
    const bloc = extraireBloc('// ── RPT-DEBUT', '// RPT-FIN');
    const code = bloc.split('\n').map((l) => l.replace(/^\s*\/\/.*$/, '')).join('\n'); // commentaires retirés
    test('aucune notification externe dans le bloc (ni SMS, ni mail, ni Telegram) : écran seulement', !/send-sms|sendCmdSms|brevo|telegram|notifAjout|functions\/v1/i.test(code));
    test('la commande n\'envoie JAMAIS la trace dans l\'enregistrement ordinaire (ajout seul par la fonction de la base)', !/reports/.test(extraireFonction('async function sbSaveCommande(cmd, oqCtx)')));
    test('chargement principal des commandes inchangé (colonne absente avant la migration : rien ne casse)', !/reports/.test((html.match(/var CMD_SELECT_COLS = '[^']*'/) || [''])[0]));
    const lv = extraireFonction('function lvValiderReport()');
    test('report du livreur : trace notée après setLvSt, protégée si le bloc manque', /setLvSt\(/.test(lv) && /typeof rptApresReportLivreur === 'function'/.test(lv) && lv.indexOf('setLvSt(') < lv.indexOf('rptApresReportLivreur('));
    const cs = extraireFonction('function chgStatut(id, st, _annOk)');
    test('statut du bureau : trace après l\'enregistrement accepté (jamais pour un statut refusé par la base)', /rptApresStatutBureau\(/.test(cs) && /_refus/.test(cs.slice(cs.indexOf('rptApresStatutBureau') - 200, cs.indexOf('rptApresStatutBureau'))));
    const sc = extraireFonction('function saveCmd()');
    test('fiche modifiée : changement de date tracé après un enregistrement accepté ; SMS de tournée toujours réinitialisés (inchangé)', /rptApresChangementDate\(cmdData\.id, _ancienneDateLiv, _rptNouvelle, r, _rptCtx\)/.test(sc) && /var _rptNouvelle = cmdData\.date;/.test(sc) && /resetSmsTourneeFlags\(cmdData\.id\)/.test(sc) && /r && r\.definitif\) return;[^\n]*rptApresChangementDate/.test(sc));
    test('ajout à une tournée depuis le Suivi (date alignée) : changement de date tracé', /rptApresChangementDate\(/.test(extraireFonction('async function suiviValiderAjoutTournee()')));
    test('tableau de bord : bloc « À traiter » en tête (GLS puis reports) et rendu dans renderDash', /id="p-dashboard">\s*<!--[^\n]*-->\s*<section class="trt" id="dash-a-traiter"[\s\S]{0,300}<div id="dash-gls-retard"[\s\S]{0,250}<div id="dash-reports"[^>]*><\/div>\s*<\/section>/.test(html) && /renderDashReports\(\)/.test(extraireFonction('function renderDash()')));
    test('tournée (bureau) : pastille par arrêt + clients reportés partis', /rptArretHtml\(t, s\)/.test(extraireFonction('function afficherTournee(id)')) && /rptFantomesTourneeHtml\(t\)/.test(extraireFonction('function afficherTournee(id)')));
    test('tournée (livreur) : pastille sur la carte de l\'arrêt', /rptArretHtml\(t, s\)/.test(extraireFonction('function renderLivreur()')));
    test('fiche commande : section « Suivi des reports » (tous les rôles qui ouvrent la fiche)', /rptFichePage\(c\)/.test(extraireFonction('function ouvrirCmd(id)')));
    test('temps réel et chargement : traces relues', /rptDepuisLigne\(r\)/.test(extraireFonction('function cmdAppliquerTempsReel(r)')) && /rptCharger\(/.test(extraireFonction('async function sbLoadAll()')));
    const rc = extraireFonction('function reconcilierTournees()');
    test('synchro des tournées inchangée (date changée = arrêt retiré, réajouté à la nouvelle date)', /if \(cmd\.date !== t\.date\) \{ change = true; return; \}/.test(rc) && !/rpt/.test(rc));
    const m = fs.readdirSync(path.join(racine, 'supabase', 'migrations')).filter((f) => /^050/.test(f));
    test('migration 050 : un seul fichier, 050_suivi_reports.sql (048 et 049 pris par la caisse)', m.length === 1 && m[0] === '050_suivi_reports.sql', m);
    test('ancien nom 048_commandes_reports.sql absent (aucun doublon de numéro)', !fs.existsSync(path.join(racine, 'supabase', 'migrations', '048_commandes_reports.sql')));
    const sql = m.length ? fs.readFileSync(path.join(racine, 'supabase', 'migrations', m[0]), 'utf8') : '';
    const tete = sql.slice(0, 5000);
    test('migration 050 : retour arrière écrit en tête, APPLIQUÉE le 15/12/2026 (version 20261215161503) dit en clair, appli v7.5.221 encore à mettre en ligne', /RETOUR ARRIÈRE/.test(tete) && /APPLIQUÉE le 15\/12\/2026/.test(tete) && /20261215161503/.test(tete) && !/NON APPLIQUÉE/.test(tete) && /PUIS l'appli v7\.5\.221/.test(tete));
    const fin = sql.slice(sql.lastIndexOf('create or replace'));
    test('migration 050 : rejouable (if not exists, create or replace, drop trigger if exists) et AUTO-CONTRÔLE de fin', /add column if not exists reports/.test(sql) && /create or replace function public\.ajouter_report/.test(sql)
      && /drop trigger if exists commandes_reports_garde/.test(sql) && /AUTO-CONTRÔLE/.test(fin) && /raise exception/.test(fin));
    const sansCommentaires = sql.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
    test('migration 050 : aucune suppression de données (ni delete, ni truncate, ni drop column, hors commentaires)', !/^\s*(delete|truncate)\b/im.test(sansCommentaires) && !/drop column/i.test(sansCommentaires));
    const blocRpt = extraireBloc('// ── RPT-DEBUT', '// RPT-FIN');
    test('bloc RPT : la migration citée est la 050 (plus aucune mention de la 048)', !/048/.test(blocRpt) && /050/.test(blocRpt));
  }

  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n9. LISTE DES COMMANDES, REPORTS MULTIPLES, ANNULATION, DEUX APPAREILS, DATE PASSÉE, HORS LIGNE, VERSION');
  {
    const { bac: p } = nouveauBac();
    const AUJ = '2026-12-12', MAINT = H('2026-12-12T20:00:00Z');
    const rep = (quand, vers) => [{ id: 'r', type: 'report', de: '2026-12-12', vers: vers || null, tournee: 'T12', quand }];
    const repD = (quand, vers) => rep(quand).concat([{ id: 'dx', type: 'date', de: '2026-12-12', vers, quand: quand.slice(0, 11) + '23:00:00Z' }]); // retour 7 : décision tracée
    test('liste : fonction pure rptListeBadge présente', typeof p.rptListeBadge === 'function');
    if (typeof p.rptListeBadge === 'function') {
      let b = p.rptListeBadge(CMD({ statut: 'reporté' }), rep('2026-12-12T18:00:00Z'), AUJ, MAINT);
      test('liste : commande reportée sans date → badge ROUGE « Date à fixer »', /Date à fixer/.test(b) && /rpt-liste-badge/.test(b) && /rpt-rouge/.test(b), b);
      b = p.rptListeBadge(CMD({ statut: 'reporté' }), rep('2026-12-12T18:00:00Z'), '2026-12-13', H('2026-12-13T19:00:00Z'));
      test('liste : plus de 24 h sans date → « Date à fixer » + « +24 h »', /Date à fixer/.test(b) && /24 h/.test(b), b);
      b = p.rptListeBadge(CMD({ statut: 'reporté' }), rep('2026-12-12T18:00:00Z', '2026-12-14'), AUJ, MAINT);
      test('liste : date proposée par le client, pas encore fixée → toujours « Date à fixer » (14/12 proposé en info)', /Date à fixer/.test(b) && /14\/12/.test(b), b);
      b = p.rptListeBadge(CMD({ statut: 'reporté', date: '2026-12-14' }), repD('2026-12-12T18:00:00Z', '2026-12-14'), '2026-12-13', H('2026-12-13T08:00:00Z'));
      test('liste : date fixée au 14 → « Reporté du 12/12 » (pas d\'alerte rouge)', /Reporté du 12\/12/.test(b) && !/Date à fixer/.test(b), b);
      b = p.rptListeBadge(CMD({ statut: 'en-attente', date: '2026-12-14' }), repD('2026-12-12T18:00:00Z', '2026-12-14'), '2026-12-15', H('2026-12-15T08:00:00Z'));
      test('liste : date de report passée sans livraison → « Date de report passée »', /Date de report passée/.test(b), b);
      test('liste : commande ordinaire → rien ; annulée ou livrée après report → aucune alerte rouge', p.rptListeBadge(CMD({ statut: 'en-attente' }), [], AUJ, MAINT) === ''
        && !/Date à fixer/.test(p.rptListeBadge(CMD({ statut: 'annulé' }), rep('2026-12-12T18:00:00Z'), AUJ, MAINT))
        && !/Date à fixer/.test(p.rptListeBadge(CMD({ statut: 'livré' }), rep('2026-12-12T18:00:00Z'), AUJ, MAINT)));
      test('liste : badge sans montant', p.rptListeBadge(CMD({ statut: 'reporté', prix: 777 }), rep('2026-12-12T18:00:00Z'), AUJ, MAINT).indexOf('777') < 0);
      test('liste : la page Commandes affiche le badge dans la colonne statut (protégé si le bloc manque)', /typeof rptListeBadgePage === 'function'/.test(extraireFonction('function renderCmds(list)')));
    }
    // reports multiples 12 → 14 → 17 (le livreur reporte deux fois, le bureau fixe deux fois)
    const tr = [
      { id: 'a', type: 'report', de: '2026-12-12', vers: null, tournee: 'T12', quand: '2026-12-12T18:00:00Z', par: { role: 'livreur', nom: 'RANOU' } },
      { id: 'b', type: 'date', de: '2026-12-12', vers: '2026-12-14', quand: '2026-12-12T19:00:00Z', par: { role: 'collab', nom: '' } },
      { id: 'c', type: 'absent', de: '2026-12-14', vers: null, tournee: 'T14', quand: '2026-12-14T15:00:00Z', par: { role: 'livreur', nom: 'RANOU' } },
      { id: 'd', type: 'date', de: '2026-12-14', vers: '2026-12-17', quand: '2026-12-14T16:00:00Z', par: { role: 'admin', nom: '' } }];
    const c17 = CMD({ statut: 'en-attente', date: '2026-12-17' });
    let e = p.rptEtat(c17, tr, '2026-12-15', H('2026-12-15T08:00:00Z'));
    test('12 → 14 → 17 : 2 reports, date retenue 17, aucune alerte', e.nb === 2 && e.dateRetenue === '2026-12-17' && e.niveau === null, e);
    const x = p.rptPastilleArret(TOURNEE('T17', '2026-12-17'), ARRET('#9001', { statut: 'en-attente' }), c17, tr);
    test('tournée du 17 : « Reporté du 14/12 · 2e report »', x && /Reporté du 14\/12/.test(x.texte) && /2e report/.test(x.texte), x);
    const fiche = p.rptFicheHtml(c17, tr, '2026-12-15', H('2026-12-15T08:00:00Z'), {});
    test('fiche : une ligne PAR changement de date (12/12 → 14/12 puis 14/12 → 17/12), qui et quand, « 2 reports »', /12\/12 → 14\/12/.test(fiche) && /14\/12 → 17\/12/.test(fiche) && /collaboratrice/.test(fiche) && /admin/.test(fiche) && /2 reports/.test(fiche) && (fiche.match(/Date de livraison changée/g) || []).length === 2, fiche.slice(0, 600));
    e = p.rptEtat(CMD({ statut: 'absent', date: '2026-12-14' }), tr.slice(0, 3), '2026-12-14', H('2026-12-14T17:00:00Z'));
    test('2e report (absent le 14) sans nouvelle date : de nouveau « à fixer »', e.niveau === 'a_fixer' && e.origine === '2026-12-14', e);
    e = p.rptEtat(CMD({ statut: 'annulé' }), tr.slice(0, 1), '2026-12-20', H('2026-12-20T08:00:00Z'));
    test('reportée puis annulée : plus d\'alerte, le report reste compté (historique)', e.niveau === null && e.nb === 1);
    const deux = [{ id: 'lv|#1|T12|report|2026-12-12|', type: 'report', de: '2026-12-12', vers: null, tournee: 'T12', quand: '2026-12-12T18:00:00Z' },
      { id: 'report|T12|2026-12-12||2026-12-12T18:00:01Z', type: 'report', de: '2026-12-12', vers: null, tournee: 'T12', quand: '2026-12-12T18:00:01Z' }];
    test('deux appareils (livreur + bureau) au même moment : deux lignes gardées, UN report compté', p.rptNettoyer(deux).length === 2 && p.rptNbReports(deux) === 1);
    const base = fausseBase(); base.etat = 'ok';
    const { bac } = nouveauBac({ role: 'admin', base });
    bac.rptNoter('#9001', bac.rptCreer('report', '2026-12-12', '2026-12-11', { role: 'admin' }, '2026-12-12T18:00:00Z', 'T12')); await bac.rptEnvoyer(); await attendre();
    test('report vers une date passée (avant l\'origine) : refusé par la base, jamais enregistré, file vidée', !(base.reports['#9001'] || []).length && bac.rptAttente().length === 0);
    const b2 = fausseBase(); b2.etat = 'panne';
    const L = bacLivreur(b2);
    L.bac.commandes = [CMD()]; L.bac.tournees = [TOURNEE('T12', '2026-12-12', [ARRET('#9001')])];
    L.bac.lvReporter('T12', 0, 'reporté'); L.els['report-date'].value = ''; L.bac.lvValiderReport(); await attendre();
    test('hors ligne : le report est gardé sur le téléphone (rien perdu)', L.bac.rptAttente().length === 1);
    b2.etat = 'ok'; await L.bac.rptCharger(true); await attendre();
    test('retour du réseau : la trace part une fois, file vidée', (b2.reports['#9001'] || []).length === 1 && L.bac.rptAttente().length === 0);
    const sw = fs.readFileSync(path.join(racine, 'service-worker.js'), 'utf8');
    // v7.5.222 (caisse négative) : versions suivantes admises ; la ligne v7.5.221 des reports reste dans l'historique du service worker
    test('version v7.5.221 ou suivante (CACHE_VERSION ; ligne v7.5.221 des reports dans l\'en-tête du service worker)', (() => { const m = sw.match(/const CACHE_VERSION = 'maxiconfort-v7-5-(\d+)';/); return !!m && +m[1] >= 221; })() && /^\/\/ v7.5.221 - [^\n]*report/im.test(sw));
    const doc = fs.readFileSync(path.join(racine, 'CLAUDE.md'), 'utf8');
    test('CLAUDE.md : section « Suivi des reports (v7.5.221 », migration 050 APPLIQUÉE le 15/12/2026 17h15', /## Suivi des reports \(v7.5.221[^\n]*migration 050 APPLIQUÉE le 15\/12\/2026 17h15\)/.test(doc) && /050_suivi_reports\.sql/.test(doc));
  }

  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n10. AVIS CODEX SUR 2710884 (5 réserves) : file gardée, report anticipé, lecture paginée, statut refusé, date réservée au bureau');
  {
    // ── point 1 : seuls les VRAIS refus définitifs retirent une entrée de la file ──
    const { bac: p } = nouveauBac();
    test('point 1 : classement des réponses (rptClasserRefus) présent', typeof p.rptClasserRefus === 'function');
    if (typeof p.rptClasserRefus === 'function') {
      test('point 1 : définitifs = entree_invalide, interdit, trop_d_entrees, date_passee', ['entree_invalide', 'interdit', 'trop_d_entrees', 'date_passee'].every((x) => p.rptClasserRefus(x) === 'definitif'));
      test('point 1 : à réessayer = session_requise, commande_introuvable, inconnu, vide', ['session_requise', 'commande_introuvable', 'autre_chose', '', undefined, null].every((x) => p.rptClasserRefus(x) === 'reessayer'));
    }
    const base = fausseBase(); base.etat = 'ok';
    const { bac, mem } = nouveauBac({ role: 'livreur', livNom: 'RANOU', base });
    bac.commandes = [CMD()];
    base.refus = 'session_requise';
    bac.rptNoter('#9001', bac.rptCreer('report', '2026-12-12', null, { role: 'livreur', nom: 'RANOU' }, '2026-12-12T18:00:00Z', 'T12')); await bac.rptEnvoyer(); await attendre();
    test('point 1 : session expirée (session_requise, HTTP 200) : entrée GARDÉE sur le téléphone', bac.rptAttente().length === 1);
    test('point 1 : échec SIGNALÉ (fiche : « non enregistrée », raison) et message à l\'écran', /session/i.test(JSON.stringify(bac.RPT_ECHECS || {})) && bac._toasts.some((t) => /report/i.test(t[0]) && /session|reconnect/i.test(t[0]))
      && /non enregistr/i.test(bac.rptFichePage(bac.commandes[0])), bac._toasts);
    base.refus = null; await bac.rptEnvoyer(); await attendre();
    test('point 1 : reconnexion : l\'entrée part, file vidée, signalement retiré', bac.rptAttente().length === 0 && (base.reports['#9001'] || []).length === 1 && !Object.keys(bac.RPT_ECHECS || {}).length);
    base.refus = 'interdit'; bac._toasts.length = 0;
    bac.rptNoter('#9001', bac.rptCreer('report', '2026-12-13', null, { role: 'livreur', nom: 'RANOU' }, '2026-12-13T18:00:00Z', 'T13')); await bac.rptEnvoyer(); await attendre();
    test('point 1 : refus DÉFINITIF (interdit) : entrée retirée ET signalée (message d\'erreur)', bac.rptAttente().length === 0 && bac._toasts.some((t) => t[1] === 'err' && /report/i.test(t[0])));
    base.refus = null;
    const b500 = fausseBase(); b500.etat = 'ok';
    const B5 = nouveauBac({ role: 'admin', base: b500 });
    B5.base.repondre = function(url) { this.appels++; return { ok: false, status: 500, text: async () => '{"message":"erreur"}', json: async () => ({}) }; };
    B5.bac.rptNoter('#9001', B5.bac.rptCreer('date', '2026-12-12', '2026-12-14', { role: 'admin' }, '2026-12-12T18:00:00Z')); await B5.bac.rptEnvoyer(); await attendre();
    test('point 1 : erreur du serveur (HTTP 500) : entrée gardée et signalée', B5.bac.rptAttente().length === 1 && Object.keys(B5.bac.RPT_ECHECS || {}).length === 1);

    // ── point 2 : report anticipé (date d'origine FUTURE) sans trace ──
    const AUJ = '2026-12-12', MAINT = H('2026-12-12T20:00:00Z');
    let e = p.rptEtat(CMD({ statut: 'reporté', date: '2026-12-20' }), [], AUJ, MAINT, '2026-12-20');
    test('point 2 : prévue le 20 (futur), reportée depuis la tournée du 20, sans nouvelle date : « à fixer »', e.niveau === 'a_fixer' && !e.dateRetenue && e.origine === '2026-12-20', e);
    e = p.rptEtat(CMD({ statut: 'absent', date: '2026-12-20' }), [], AUJ, MAINT);
    test('point 2 : reportée, date future, origine inconnue (ni trace ni tournée) : « à fixer » par prudence', e.niveau === 'a_fixer' && !e.dateRetenue, e);
    e = p.rptEtat(CMD({ statut: 'reporté', date: '2026-12-22' }), [{ id: 'd', type: 'date', de: '2026-12-20', vers: '2026-12-22', quand: '2026-12-12T19:00:00Z' }], AUJ, MAINT, '2026-12-20');
    test('point 2 : sans trace de report mais date CONFIRMÉE par le bureau (trace « date » = date de la commande) : fixée', e.niveau === null && e.dateRetenue === '2026-12-22', e);
    e = p.rptEtat(CMD({ statut: 'reporté', date: '2026-12-20' }), [{ id: 'r', type: 'report', de: '2026-12-20', vers: null, tournee: 'T20', quand: '2026-12-12T18:00:00Z' }], AUJ, MAINT);
    test('point 2 : avec trace, report anticipé (origine 20 = date de la commande) : « à fixer »', e.niveau === 'a_fixer', e);
    e = p.rptEtat(CMD({ statut: 'reporté', date: '2026-12-20' }), [{ id: 'r', type: 'report', de: null, vers: null, tournee: null, quand: '2026-12-12T18:00:00Z' }], AUJ, MAINT);
    test('point 2 : trace sans date d\'origine et aucune date confirmée : « à fixer » (jamais tenue pour fixée)', e.niveau === 'a_fixer', e);
    {
      const { bac: b, els } = nouveauBac({ role: 'collab' });
      b.commandes = [CMD({ id: '#F', statut: 'reporté', date: '2026-12-20', updatedAt: new Date().toISOString() })];
      b.tournees = [TOURNEE('T20', '2026-12-20', [ARRET('#F', { statut: 'reporté' })])];
      b.renderDashReports();
      test('point 2 : tableau de bord : report anticipé (tournée future) signalé « sans date »', els['dash-reports'].style.display === 'block' && /sans date/.test(els['dash-reports'].innerHTML));
      test('point 2 : date d\'origine lue dans les tournées (rptOrigineTournees)', typeof b.rptOrigineTournees === 'function' && b.rptOrigineTournees('#F') === '2026-12-20');
    }

    // ── point 3 : lecture paginée, remplacement seulement après lecture COMPLÈTE ──
    const bp = fausseBase(); bp.etat = 'ok'; bp.maxLignes = 2;
    for (let i = 1; i <= 5; i++) bp.reports['#P' + i] = [{ id: 'p' + i, type: 'report', de: '2026-12-12', vers: null, quand: '2026-12-12T18:00:00Z' }];
    const P3 = nouveauBac({ role: 'admin', base: bp });
    P3.bac.RPT_PAGE = 2;
    await P3.bac.rptCharger(true); await attendre();
    test('point 3 : au-delà de la limite de lignes du serveur, TOUTES les pages sont lues (5 commandes sur 3 pages)', [1, 2, 3, 4, 5].every((i) => P3.bac.rptTraces('#P' + i).length === 1) && bp.pagesLues >= 3, { pages: bp.pagesLues });
    test('point 3 : pages demandées triées par identifiant, suivantes par identifiant (retour 8 : id=gt, plus de décalage)', P3.envois.filter((x) => /select=id,reports/.test(x.url)).every((x, k) => /order=id\.asc/.test(x.url) && /limit=\d+/.test(x.url) && !/offset=/.test(x.url) && (k === 0 || /id=gt\./.test(x.url))));
    bp.reports['#P6'] = [{ id: 'p6', type: 'report', de: '2026-12-12', vers: null, quand: '2026-12-12T18:00:00Z' }]; bp.pannePage = 2;
    await P3.bac.rptCharger(true); await attendre();
    test('point 3 : panne au milieu de la lecture : ancienne mémoire GARDÉE entière (rien effacé, rien à moitié)', [1, 2, 3, 4, 5].every((i) => P3.bac.rptTraces('#P' + i).length === 1) && P3.bac.rptTraces('#P6').length === 0 && P3.bac.RPT_COLONNE === true);
    bp.pannePage = 0; await P3.bac.rptCharger(true); await attendre();
    test('point 3 : lecture suivante complète : la nouvelle trace arrive', P3.bac.rptTraces('#P6').length === 1);

    // ── point 4 : trace du livreur liée au statut ACCEPTÉ ──
    const b4 = fausseBase(); b4.etat = 'ok';
    const L4 = bacLivreur(b4);
    L4.bac.commandes = [CMD(), CMD({ id: '#9002' })]; L4.bac.tournees = [TOURNEE('T12', '2026-12-12', [ARRET('#9001'), ARRET('#9002', { num: 2 })])];
    L4.bac._resStatut = { ok: false, definitif: true, status: 400 };
    L4.bac.lvReporter('T12', 0, 'reporté'); L4.els['report-date'].value = ''; L4.bac.lvValiderReport(); await attendre(); await L4.bac.rptEnvoyer(); await attendre();
    const al4 = L4.bac.rptAlertes(L4.bac.commandes, L4.bac.rptTraces, '2026-12-12', H('2026-12-12T20:00:00Z'));
    test('point 4 : statut « reporté » REFUSÉ par la base : aucune trace, aucune alerte', L4.bac.rptTraces('#9001').length === 0 && L4.bac.rptAttente().length === 0 && !(b4.reports['#9001'] || []).length
      && !al4.relance.length && !al4.aFixer.length, { traces: L4.bac.rptTraces('#9001'), al: al4.aFixer.length });
    L4.bac._resStatut = { ok: false, definitif: false, reseau: true };
    L4.bac.lvReporter('T12', 1, 'reporté'); L4.els['report-date'].value = ''; L4.bac.lvValiderReport(); await attendre(); await L4.bac.rptEnvoyer(); await attendre();
    test('point 4 : statut gardé en attente (hors ligne, pas un refus) : la trace est notée', L4.bac.rptTraces('#9002').length === 1);
    test('point 4 : setLvSt rend le résultat de l\'enregistrement du statut (promesse de sbSaveCommande)', /return _pLv;/.test(extraireFonction('function setLvSt(tid, idx, st, _annOk)')));

    // ── point 5 (côté appli) : un livreur ne consigne jamais de changement de date ──
    const L5 = nouveauBac({ role: 'livreur', livNom: 'RANOU' });
    L5.bac.rptApresChangementDate('#9001', '2026-12-12', '2026-12-14');
    test('point 5 : appli : aucun changement de date consigné depuis une session livreur', L5.bac.rptAttente().length === 0);
  }

  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n11. AVIS CODEX SUR 6132f34 (retour 2, 7 points A → G)');
  {
    const AUJ = '2026-12-12', MAINT = H('2026-12-12T20:00:00Z');
    // ── A : entrée ajoutée PENDANT un envoi → envoyée sans attendre la lecture suivante ──
    {
      const base = fausseBase(); base.etat = 'ok';
      const { bac } = nouveauBac({ role: 'admin', base });
      base.pendantRpc = () => { bac.rptNoter('#A2', bac.rptCreer('date', '2026-12-12', '2026-12-14', { role: 'admin' }, '2026-12-12T18:00:01Z')); };
      bac.rptNoter('#A1', bac.rptCreer('date', '2026-12-12', '2026-12-15', { role: 'admin' }, '2026-12-12T18:00:00Z'));
      await attendre(20);
      test('A : entrée ajoutée pendant une requête : envoyée dans la foulée (relance), file vidée', (base.reports['#A2'] || []).length === 1 && (base.reports['#A1'] || []).length === 1 && bac.rptAttente().length === 0, { file: bac.rptAttente().length, rpc: base.rpcRecus });
      // pas de rafale : tout échoue (erreur 500) pendant qu'on ajoute → au plus une relance par ajout, borne claire
      const b2 = fausseBase(); b2.etat = 'ok';
      const X = nouveauBac({ role: 'admin', base: b2 });
      let n = 0;
      X.base.repondre = function(url, opt) { n++; if (n < 4) X.bac.rptNoter('#R' + n, X.bac.rptCreer('date', '2026-12-12', '2026-12-14', { role: 'admin' }, '2026-12-12T18:00:0' + n + 'Z')); return { ok: false, status: 500, text: async () => '{}', json: async () => ({}) }; };
      X.bac.rptNoter('#R0', X.bac.rptCreer('date', '2026-12-12', '2026-12-14', { role: 'admin' }, '2026-12-12T18:00:00Z'));
      await attendre(40);
      test('A : tout échoue (HTTP 500) : rien perdu, aucune rafale (au plus 1 envoi par entrée et par relance, relances bornées)', X.bac.rptAttente().length === 4 && n <= 4 + 4 && typeof X.bac.RPT_RELANCES_MAX === 'number', { n, file: X.bac.rptAttente().length });
    }
    // ── B : trace du livreur liée DURABLEMENT au statut (refus différé) ──
    {
      const b4 = fausseBase(); b4.etat = 'ok';
      const L = bacLivreur(b4);
      L.bac.commandes = [CMD(), CMD({ id: '#9002' })]; L.bac.tournees = [TOURNEE('T12', '2026-12-12', [ARRET('#9001'), ARRET('#9002', { num: 2 })])];
      L.bac._resStatut = { ok: false, definitif: false, status: 503 };
      const vraiSet = L.bac.setLvSt;
      L.bac.setLvSt = (tid, idx, st) => { const s = L.bac.tournees[0].stops[idx]; L.bac.offlineQueue.push({ type: 'commande', data: { id: s.cmdId, statut: st } }); return vraiSet(tid, idx, st); };
      L.bac.lvReporter('T12', 0, 'reporté'); L.els['report-date'].value = ''; L.bac.lvValiderReport(); await attendre(); await L.bac.rptEnvoyer(); await attendre();
      test('B : statut encore EN FILE (hors ligne / erreur passagère) : trace gardée sur le téléphone mais PAS envoyée', L.bac.rptAttente().length === 1 && !(b4.reports['#9001'] || []).length);
      test('B : fonction de refus différé présente (rptStatutRefuseDiffere)', typeof L.bac.rptStatutRefuseDiffere === 'function');
      L.bac.offlineQueue = []; L.bac.commandes[0]._syncRefus = { status: 400 };
      if (typeof L.bac.rptStatutRefuseDiffere === 'function') L.bac.rptStatutRefuseDiffere('#9001');
      await L.bac.rptEnvoyer(); await attendre();
      const al = L.bac.rptAlertes(L.bac.commandes, L.bac.rptTraces, AUJ, MAINT);
      test('B : statut refusé PLUS TARD (rejeu de la file) : trace retirée, jamais envoyée, aucune alerte', L.bac.rptAttente().length === 0 && !(b4.reports['#9001'] || []).length && !al.aFixer.length && !al.relance.length, { file: L.bac.rptAttente(), al: al.aFixer.length });
      L.bac.lvReporter('T12', 1, 'reporté'); L.els['report-date'].value = ''; L.bac.lvValiderReport(); await attendre(); await L.bac.rptEnvoyer(); await attendre();
      test('B : 2e report en file, statut pas encore parti : trace gardée, non envoyée', L.bac.rptAttente().length === 1 && !(b4.reports['#9002'] || []).length);
      L.bac.offlineQueue = []; await L.bac.rptEnvoyer(); await attendre();
      test('B : statut ACCEPTÉ ensuite (sorti de la file sans refus) : la trace part', (b4.reports['#9002'] || []).length === 1 && L.bac.rptAttente().length === 0);
      L.bac.commandes[0]._syncRefus = { status: 400 };
      L.bac.rptNoter('#9001', L.bac.rptCreer('report', '2026-12-12', null, { role: 'livreur' }, '2026-12-12T19:00:00Z', 'T12'), { lie: true }); await L.bac.rptEnvoyer(); await attendre();
      test('B : trace liée d\'une commande dont le statut est marqué refusé : retirée sans envoi', L.bac.rptAttente().length === 0 && !(b4.reports['#9001'] || []).length);
      const fl = extraireFonction('async function offlineQueueFlush()');
      test('B : rejeu de la file : refus définitif d\'une commande → rptStatutRefuseDiffere ; fin du rejeu → rptEnvoyer', /rptStatutRefuseDiffere\(/.test(fl) && /rptEnvoyer\(/.test(fl));
    }
    // ── C : 12 → 14 → 17 : chaque tournée d'origine affiche SA destination ──
    {
      const { bac: p } = nouveauBac();
      const tr = [
        { id: 'a', type: 'report', de: '2026-12-12', vers: null, tournee: 'T12', quand: '2026-12-12T18:00:00Z' },
        { id: 'b', type: 'date', de: '2026-12-12', vers: '2026-12-14', quand: '2026-12-12T19:00:00Z' },
        { id: 'c', type: 'absent', de: '2026-12-14', vers: null, tournee: 'T14', quand: '2026-12-14T15:00:00Z' },
        { id: 'd', type: 'date', de: '2026-12-14', vers: '2026-12-17', quand: '2026-12-14T16:00:00Z' }];
      const c = CMD({ statut: 'en-attente', date: '2026-12-17' });
      const f12 = p.rptFantomes(TOURNEE('T12', '2026-12-12'), [c], () => tr), f14 = p.rptFantomes(TOURNEE('T14', '2026-12-14'), [c], () => tr);
      test('C : tournée du 12 : « reporté au 14/12 » (sa destination), pas au 17', f12.length === 1 && f12[0].vers === '2026-12-14', f12);
      test('C : tournée du 14 : « reporté au 17/12 »', f14.length === 1 && f14[0].vers === '2026-12-17', f14);
      const x17 = p.rptPastilleArret(TOURNEE('T17', '2026-12-17'), ARRET('#9001', { statut: 'en-attente' }), c, tr);
      test('C : dernière tournée (17) : « Reporté du 14/12 · 2e report »', x17 && /Reporté du 14\/12/.test(x17.texte) && /2e report/.test(x17.texte), x17);
      const x14 = p.rptPastilleArret(TOURNEE('T14', '2026-12-14'), ARRET('#9001', { statut: 'absent' }), c, tr);
      test('C : arrêt resté dans la tournée du 14 : « reporté au 17/12 »', x14 && /17\/12/.test(x14.texte), x14);
      const x12 = p.rptPastilleArret(TOURNEE('T12', '2026-12-12'), ARRET('#9001', { statut: 'reporté' }), c, tr);
      test('C : arrêt resté dans la tournée du 12 : « Reporté au 14/12 »', x12 && /Reporté au 14\/12/.test(x12.texte), x12);
      const f12b = p.rptFantomes(TOURNEE('T12', '2026-12-12'), [CMD({ statut: 'reporté', date: '2026-12-12' })], () => tr.slice(0, 1));
      test('C : tournée du 12, date encore non fixée : « date à fixer » (aucune destination inventée)', f12b.length === 0 || f12b[0].vers === null, f12b);
    }
    // ── D : commande SANS date initiale, reportée, puis première date fixée ──
    {
      const base = fausseBase(); base.etat = 'ok';
      const { bac, els } = nouveauBac({ role: 'collab', base });
      const c = CMD({ id: '#D1', statut: 'reporté', date: '', updatedAt: '2026-12-12T18:00:00Z' });
      bac.commandes = [c];
      bac.rptApresStatutBureau(c, 'en-attente', 'reporté'); await attendre(); await bac.rptEnvoyer(); await attendre();
      test('D : report sans date initiale : trace « report » sans origine', bac.rptTraces('#D1').length === 1 && bac.rptTraces('#D1')[0].de === null);
      c.date = '2026-12-20';
      bac.rptApresChangementDate('#D1', '', '2026-12-20'); await attendre(); await bac.rptEnvoyer(); await attendre();
      const d = bac.rptTraces('#D1').find((x) => x.type === 'date');
      test('D : première date fixée sur une commande reportée : consignée (aucune → 20/12)', !!d && d.de === null && d.vers === '2026-12-20', bac.rptTraces('#D1'));
      bac.renderDashReports();
      test('D : elle disparaît du bandeau (date fixée)', !/D1/.test(els['dash-reports'].innerHTML), els['dash-reports'].innerHTML.slice(0, 200));
      const c2 = CMD({ id: '#D2', statut: 'en-attente', date: '' }); bac.commandes.push(c2);
      bac.rptApresChangementDate('#D2', '', '2026-12-20'); await attendre();
      test('D : première date d\'une commande ORDINAIRE (jamais reportée) : rien consigné (pas de bruit)', bac.rptTraces('#D2').length === 0);
    }
    // ── F : mise à jour reçue PENDANT la lecture paginée : jamais écrasée ──
    {
      const bp = fausseBase(); bp.etat = 'ok'; bp.maxLignes = 2;
      for (let i = 1; i <= 3; i++) bp.reports['#P' + i] = [{ id: 'p' + i, type: 'report', de: '2026-12-12', vers: null, quand: '2026-12-12T18:00:00Z' }];
      const F = nouveauBac({ role: 'admin', base: bp }); F.bac.RPT_PAGE = 2;
      bp.apresPage = (off) => {
        if (off !== 0) return; bp.apresPage = null;
        F.bac.rptDepuisLigne({ id: '#P1', reports: bp.reports['#P1'].concat([{ id: 'p1b', type: 'date', de: '2026-12-12', vers: '2026-12-15', quand: '2026-12-12T19:00:00Z' }]) });
        F.bac.rptDepuisLigne({ id: '#P9', reports: [{ id: 'p9', type: 'absent', de: '2026-12-12', vers: null, quand: '2026-12-12T19:00:00Z' }] });
      };
      await F.bac.rptCharger(true); await attendre();
      test('F : événement temps réel arrivé après la lecture de sa page : gardé (la version la plus récente gagne)', F.bac.rptTraces('#P1').length === 2 && F.bac.rptTraces('#P9').length === 1 && F.bac.rptTraces('#P3').length === 1, { p1: F.bac.rptTraces('#P1').length, p9: F.bac.rptTraces('#P9').length });
      // ajout accepté par rptEnvoyer pendant la lecture
      bp.apresPage = (off) => { if (off !== 0) return; bp.apresPage = null; F.bac.rptNoter('#P2', F.bac.rptCreer('date', '2026-12-12', '2026-12-16', { role: 'admin' }, '2026-12-12T20:00:00Z')); };
      await F.bac.rptCharger(true); await attendre(20);
      test('F : ajout accepté par la base pendant la lecture : pas effacé par l\'instantané plus ancien', F.bac.rptTraces('#P2').length === 2 && F.bac.rptAttente().length === 0, F.bac.rptTraces('#P2'));
      await F.bac.rptCharger(true); await attendre();
      test('F : lecture suivante (sans événement) : la base relue, rien de connu perdu (retour 8 : mémoire FUSIONNÉE, jamais remplacée)', F.bac.rptTraces('#P1').length === 2 && F.bac.rptTraces('#P2').length === 2 && F.bac.rptTraces('#P9').length === 1);
    }
    // ── G : prévue le 20, reportée à l'avance, replanifiée par le bureau au 19 (date ANTÉRIEURE à l'origine) ──
    {
      const { bac: p } = nouveauBac();
      const tr = [
        { id: 'r', type: 'report', de: '2026-12-20', vers: null, tournee: 'T20', quand: '2026-12-12T10:00:00Z' },
        { id: 'd', type: 'date', de: '2026-12-20', vers: '2026-12-19', quand: '2026-12-12T11:00:00Z' }];
      const c = CMD({ statut: 'reporté', date: '2026-12-19' });
      const e = p.rptEtat(c, tr, AUJ, MAINT);
      test('G : état : date confirmée au 19 (antérieure à l\'origine 20) = fixée, aucune alerte', e.niveau === null && e.dateRetenue === '2026-12-19', e);
      const x20 = p.rptPastilleArret(TOURNEE('T20', '2026-12-20'), ARRET('#9001', { statut: 'reporté' }), c, tr);
      test('G : tournée d\'origine (20) : « Reporté au 19/12 », plus « date à fixer »', x20 && /Reporté au 19\/12/.test(x20.texte) && x20.classe !== 'rouge', x20);
      const x19 = p.rptPastilleArret(TOURNEE('T19', '2026-12-19'), ARRET('#9001', { statut: 'en-attente' }), c, tr);
      test('G : tournée du 19 : pastille « Reporté du 20/12 »', x19 && /Reporté du 20\/12/.test(x19.texte), x19);
      const f20 = p.rptFantomes(TOURNEE('T20', '2026-12-20'), [c], () => tr);
      test('G : tournée du 20 (client parti) : « reporté au 19/12 »', f20.length === 1 && f20[0].vers === '2026-12-19', f20);
      test('G : liste : « Reporté du 20/12 », pas « Date à fixer »', /Reporté du 20\/12/.test(p.rptListeBadge(c, tr, AUJ, MAINT)) && !/Date à fixer/.test(p.rptListeBadge(c, tr, AUJ, MAINT)));
      // date égale à l'origine confirmée par le bureau (client finalement d'accord pour le même jour) : fixée, pas de faux lien
      const trEg = [tr[0], { id: 'd2', type: 'date', de: '2026-12-20', vers: '2026-12-20', quand: '2026-12-12T11:00:00Z' }];
      const eEg = p.rptEtat(CMD({ statut: 'reporté', date: '2026-12-20' }), trEg, AUJ, MAINT);
      test('G : date confirmée ÉGALE à l\'origine : fixée (aucune alerte)', eEg.niveau === null && eEg.dateRetenue === '2026-12-20', eEg);
      const xEg = p.rptPastilleArret(TOURNEE('T20', '2026-12-20'), ARRET('#9001', { statut: 'reporté' }), CMD({ statut: 'reporté', date: '2026-12-20' }), trEg);
      test('G : même date confirmée : la tournée du 20 dit « date confirmée au 20/12 », jamais « date à fixer » (signaux cohérents)', xEg && /confirmée au 20\/12/.test(xEg.texte) && xEg.classe !== 'rouge', xEg);
    }
  }
  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n12. AVIS CODEX SUR 2867452 (retour 3, 7 points)');
  {
    const AUJ = '2026-12-12', MAINT = H('2026-12-12T20:00:00Z');
    const enFile = (bac, id) => { bac.offlineQueue.push({ type: 'commande', data: { id } }); };
    // ── 1 : enregistrement qui LÈVE une erreur (ajout à une tournée) : trace liée au résultat réel ──
    {
      const base = fausseBase(); base.etat = 'ok';
      const { bac } = nouveauBac({ role: 'admin', base });
      bac.commandes = [CMD({ id: '#E1', statut: 'en-attente' }), CMD({ id: '#E2', statut: 'en-attente' })];
      bac.rptApresChangementDate('#E1', '2026-12-12', '2026-12-14', { leve: true }); await attendre(); await bac.rptEnvoyer();
      test('1 : erreur levée, commande PAS en file (rien enregistré) : aucune trace inscrite', bac.rptTraces('#E1').length === 0 && !(base.reports['#E1'] || []).length, bac.rptTraces('#E1'));
      enFile(bac, '#E2');
      bac.rptApresChangementDate('#E2', '2026-12-12', '2026-12-14', { leve: true }); await attendre(); await bac.rptEnvoyer();
      test('1 : erreur levée, commande en file : trace gardée, NON envoyée', bac.rptAttente().length === 1 && bac.rptAttente()[0].lie === true && !(base.reports['#E2'] || []).length);
      bac.offlineQueue = []; bac.commandes[1]._syncRefus = { status: 400 }; bac.rptStatutRefuseDiffere('#E2'); await bac.rptEnvoyer();
      test('1 : refus différé au rejeu : trace retirée, jamais envoyée', bac.rptAttente().length === 0 && !(base.reports['#E2'] || []).length);
      const aj = extraireFonction('async function suiviValiderAjoutTournee()');
      test('1 : ajout à une tournée : erreur levée transmise ({ leve: true }) et résultat passé à rptApresChangementDate', /_rptRes = \{ leve: true \}/.test(aj) && /rptApresChangementDate\([^;]*_rptRes, _rptDates\[k\]\[2\]\)/.test(aj));
    }
    // ── 2 : date saisie au bureau, enregistrement EN FILE puis refusé plus tard ──
    {
      const base = fausseBase(); base.etat = 'ok';
      const { bac } = nouveauBac({ role: 'collab', base });
      bac.commandes = [CMD({ id: '#F1', statut: 'en-attente' }), CMD({ id: '#F2', statut: 'en-attente' }), CMD({ id: '#F3', statut: 'en-attente' })];
      enFile(bac, '#F1');
      bac.rptApresChangementDate('#F1', '2026-12-12', '2026-12-14', { ok: false, definitif: false, status: 503 }); await attendre(); await bac.rptEnvoyer();
      test('2 : enregistrement de la commande en file : trace de date retenue (liée), pas envoyée', bac.rptAttente().length === 1 && bac.rptAttente()[0].lie === true && !(base.reports['#F1'] || []).length);
      bac.offlineQueue = []; bac.commandes[0]._syncRefus = { status: 400 }; bac.rptStatutRefuseDiffere('#F1'); await bac.rptEnvoyer();
      test('2 : enregistrement refusé plus tard : trace de date retirée sans envoi', bac.rptAttente().length === 0 && !(base.reports['#F1'] || []).length);
      enFile(bac, '#F2');
      bac.rptApresStatutBureau(bac.commandes[1], 'en-attente', 'reporté', { ok: false, definitif: false, reseau: true }); await attendre(); await bac.rptEnvoyer();
      test('2 : statut « reporté » du bureau hors ligne : trace retenue tant que la commande attend', bac.rptAttente().length === 1 && !(base.reports['#F2'] || []).length);
      bac.offlineQueue = []; await bac.rptEnvoyer();
      test('2 : commande acceptée au rejeu : la trace part', (base.reports['#F2'] || []).length === 1 && bac.rptAttente().length === 0);
      bac.commandes[2]._syncRefus = { status: 400 }; delete bac.commandes[2]._syncRefus;
      bac.rptApresChangementDate('#F3', '2026-12-12', '2026-12-15', { ok: true }); await attendre(); await bac.rptEnvoyer();
      test('2 : enregistrement accepté tout de suite : trace envoyée (non liée)', (base.reports['#F3'] || []).length === 1);
      const fiche = html.slice(html.indexOf('sbSaveCommande(cmdData).then(function(r){'), html.indexOf('sbSaveCommande(cmdData).then(function(r){') + 900);
      test('2 : fiche commande : résultat passé à rptApresChangementDate, erreur levée aussi', /rptApresChangementDate\(cmdData\.id, _ancienneDateLiv, _rptNouvelle, r, _rptCtx\)/.test(fiche) && /leve: true/.test(fiche));
      const st = html.slice(html.indexOf('var _pSc = Promise.resolve(sbSaveCommande(c))'), html.indexOf('var _pSc = Promise.resolve(sbSaveCommande(c))') + 2500);
      test('2 : statut du bureau : résultat passé à rptApresStatutBureau', /rptApresStatutBureau\(c, ancienStatut, st, res, _rptCtx\)/.test(st));
    }
    // ── 3 : nouveau report identique après une confirmation = NOUVELLE action ──
    {
      const b = fausseBase(); b.etat = 'ok';
      const L = bacLivreur(b);
      const c = CMD({ statut: 'en-route' }); L.bac.commandes = [c];
      const t = TOURNEE('T12', '2026-12-12', [ARRET('#9001')]); L.bac.tournees = [t];
      L.bac.rptApresReportLivreur(t, t.stops[0], c, 'reporté', ''); L.bac.rptApresReportLivreur(t, t.stops[0], c, 'reporté', ''); await attendre(); await L.bac.rptEnvoyer();
      test('3 : double validation (répétition technique) : une seule entrée', L.bac.rptTraces('#9001').length === 1, L.bac.rptTraces('#9001'));
      // le bureau confirme une date (autre appareil, temps réel), puis le livreur signale de nouveau le même report
      b.reports['#9001'].push({ id: 'conf', type: 'date', de: '2026-12-12', vers: '2026-12-12', par: { role: 'admin' }, quand: '2026-12-12T19:00:00Z' }); // heure ANTÉRIEURE au report (horloges différentes) : sans effet sur l'identifiant
      L.bac.rptDepuisLigne({ id: '#9001', reports: b.reports['#9001'] });
      c.statut = 'reporté';
      L.bac.rptApresReportLivreur(t, t.stops[0], c, 'reporté', ''); await attendre(); await L.bac.rptEnvoyer();
      const reps = L.bac.rptTraces('#9001').filter((e) => e.type === 'report');
      test('3 : après une confirmation, le même report = NOUVELLE entrée (identifiant distinct)', reps.length === 2 && reps[0].id !== reps[1].id, L.bac.rptTraces('#9001'));
      L.bac.rptApresReportLivreur(t, t.stops[0], c, 'reporté', ''); await attendre(); await L.bac.rptEnvoyer();
      test('3 : revalidation juste après : toujours pas de doublon', L.bac.rptTraces('#9001').filter((e) => e.type === 'report').length === 2);
    }
    // ── 4 : date EFFACÉE après avoir été fixée ──
    {
      const { bac: p } = nouveauBac();
      const tr = [
        { id: 'r', type: 'report', de: '2026-12-12', vers: null, tournee: 'T12', quand: '2026-12-12T10:00:00Z' },
        { id: 'd1', type: 'date', de: '2026-12-12', vers: '2026-12-14', quand: '2026-12-12T11:00:00Z' },
        { id: 'd2', type: 'date', de: '2026-12-14', vers: null, quand: '2026-12-12T12:00:00Z' }];
      const c = CMD({ statut: 'reporté', date: '' });
      test('4 : destination après effacement : aucune (pas l\'ancienne 14/12)', p.rptDestination(tr, tr[0], c) === null, p.rptDestination(tr, tr[0], c));
      const x12 = p.rptPastilleArret(TOURNEE('T12', '2026-12-12'), ARRET('#9001', { statut: 'reporté' }), c, tr);
      test('4 : tournée du 12 : plus « Reporté au 14/12 »', x12 && !/14\/12/.test(x12.texte), x12);
      test('4 : tournée du 14 : pas de provenance', p.rptPastilleArret(TOURNEE('T14', '2026-12-14'), ARRET('#9001', { statut: 'en-attente' }), c, tr) === null);
      const f = p.rptFantomes(TOURNEE('T12', '2026-12-12'), [c], () => tr);
      test('4 : client parti de la tournée du 12 : « date à fixer » (vers vide)', f.length === 1 && f[0].vers === null, f);
      test('4 : état : date à fixer (alerte)', p.rptEtat(c, tr, AUJ, MAINT).niveau !== null);
    }
    // ── 5 : 12 → 14 puis CORRIGÉ au 15 sans nouveau signalement ──
    {
      const { bac: p } = nouveauBac();
      const tr = [
        { id: 'r', type: 'report', de: '2026-12-12', vers: null, tournee: 'T12', quand: '2026-12-12T10:00:00Z' },
        { id: 'd1', type: 'date', de: '2026-12-12', vers: '2026-12-14', quand: '2026-12-12T11:00:00Z' },
        { id: 'd2', type: 'date', de: '2026-12-14', vers: '2026-12-15', quand: '2026-12-12T12:00:00Z' }];
      const c = CMD({ statut: 'en-attente', date: '2026-12-15' });
      test('5 : destination = DERNIÈRE confirmation (15/12)', p.rptDestination(tr, tr[0], c) === '2026-12-15');
      const x12 = p.rptPastilleArret(TOURNEE('T12', '2026-12-12'), ARRET('#9001', { statut: 'reporté' }), c, tr);
      test('5 : tournée du 12 : « Reporté au 15/12 »', x12 && /Reporté au 15\/12/.test(x12.texte), x12);
      const x15 = p.rptPastilleArret(TOURNEE('T15', '2026-12-15'), ARRET('#9001', { statut: 'en-attente' }), c, tr);
      test('5 : tournée du 15 : « Reporté du 12/12 »', x15 && /Reporté du 12\/12/.test(x15.texte), x15);
      test('5 : tournée du 14 (date abandonnée) : pas de provenance', p.rptPastilleArret(TOURNEE('T14', '2026-12-14'), ARRET('#9001', { statut: 'en-attente' }), c, tr) === null);
      const f = p.rptFantomes(TOURNEE('T12', '2026-12-12'), [c], () => tr);
      test('5 : client parti de la tournée du 12 : « reporté au 15/12 »', f.length === 1 && f[0].vers === '2026-12-15', f);
      // reports successifs toujours justes : 12 → 14 (confirmé) puis report le 14 → 17
      const tr2 = tr.slice(0, 2).concat([{ id: 'r2', type: 'absent', de: '2026-12-14', vers: null, tournee: 'T14', quand: '2026-12-14T15:00:00Z' }, { id: 'd3', type: 'date', de: '2026-12-14', vers: '2026-12-17', quand: '2026-12-14T16:00:00Z' }]);
      test('5 : reports successifs : 12 → 14, 14 → 17', p.rptDestination(tr2, tr2[0], c) === '2026-12-14' && p.rptDestination(tr2, tr2[2], c) === '2026-12-17');
    }
    // ── 6 : réponse RPC retardée : jamais d'écrasement d'une trace reçue entre-temps ──
    {
      const base = fausseBase(); base.etat = 'ok';
      const { bac } = nouveauBac({ role: 'admin', base });
      const autre = { id: 'autre-appareil', type: 'absent', de: '2026-12-12', vers: null, par: { role: 'livreur', nom: 'RANOU' }, quand: '2026-12-12T18:30:00Z' };
      base.pendantRpc = () => { bac.rptDepuisLigne({ id: '#Q1', reports: [autre] }); };
      bac.rptNoter('#Q1', bac.rptCreer('date', '2026-12-12', '2026-12-14', { role: 'admin' }, '2026-12-12T18:00:00Z')); await attendre(20);
      test('6 : réponse retardée fusionnée : trace de l\'autre appareil gardée, la nôtre ajoutée, sans doublon', bac.rptTraces('#Q1').length === 2 && bac.rptTraces('#Q1').some((e) => e.id === 'autre-appareil'), bac.rptTraces('#Q1'));
      bac.rptDepuisLigne({ id: '#Q1', reports: [] });
      test('6 : ligne temps réel plus ancienne (vide) : n\'efface rien', bac.rptTraces('#Q1').length === 2);
    }
    // ── 7 : changement de date du bureau resté en file, puis un LIVREUR se connecte sur le même appareil ──
    {
      const base = fausseBase(); base.etat = 'ok';
      const { bac } = nouveauBac({ role: 'livreur', livNom: 'RANOU', base });
      bac.rptAttenteEcrire([{ cmd: '#Z1', e: bac.rptCreer('date', '2026-12-12', '2026-12-14', { role: 'admin', nom: 'Bureau' }, '2026-12-12T17:00:00Z') },
        { cmd: '#Z2', e: bac.rptCreer('report', '2026-12-12', null, { role: 'livreur', nom: 'AUTRE' }, '2026-12-12T17:00:00Z', 'T12', 'lv|#Z2|T12|report|2026-12-12|') }]);
      await bac.rptEnvoyer(); await attendre();
      test('7 : session livreur : entrée du bureau GARDÉE (différée), jamais supprimée ni envoyée', bac.rptAttente().some((x) => x.cmd === '#Z1') && !(base.reports['#Z1'] || []).length && !(base.rpcRecus || []).some((k) => k.indexOf('#Z1') === 0), { file: bac.rptAttente().length, rpc: base.rpcRecus });
      test('7 : session d\'un autre livreur : entrée de ce livreur GARDÉE, pas envoyée sous un autre nom', bac.rptAttente().some((x) => x.cmd === '#Z2') && !(base.rpcRecus || []).some((k) => k.indexOf('#Z2') === 0));
      test('7 : aucun message d\'erreur pour une entrée simplement différée', !bac._toasts.length, bac._toasts);
      bac.role = 'admin'; bac.livNom = '';
      await bac.rptEnvoyer(); await attendre();
      test('7 : prochaine session autorisée (bureau) : l\'entrée du bureau part', (base.reports['#Z1'] || []).length === 1 && !bac.rptAttente().some((x) => x.cmd === '#Z1'));
      test('7 : l\'entrée du livreur AUTRE attend toujours sa session', bac.rptAttente().some((x) => x.cmd === '#Z2'));
      bac.role = 'livreur'; bac.livNom = 'AUTRE'; await bac.rptEnvoyer(); await attendre();
      test('7 : session du livreur AUTRE : son entrée part', (base.reports['#Z2'] || []).length === 1 && bac.rptAttente().length === 0);
    }
  }
  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n13. REVUE D\'ANGLES MORTS (retour 3) : file mx_reports_attente et traces');
  {
    const { bac: p } = nouveauBac();
    const R = { id: 'r', type: 'report', de: '2026-12-12', vers: null, tournee: 'T12', quand: '2026-12-12T10:00:00Z' };
    const d = (id, de, vers, h) => ({ id, type: 'date', de, vers, quand: '2026-12-12T' + h + ':00:00Z' });
    test('date effacée puis FIXÉE de nouveau (16/12) : destination 16/12', p.rptDestination([R, d('a', '2026-12-12', '2026-12-14', '11'), d('b', '2026-12-14', null, '12'), d('c', null, '2026-12-16', '13')], R, CMD({ date: '2026-12-16' })) === '2026-12-16');
    test('date effacée puis report suivant (prouvé le 14) : destination 14/12', p.rptDestination([R, d('a', '2026-12-12', '2026-12-14', '11'), d('b', '2026-12-14', null, '12'), { id: 'r2', type: 'absent', de: '2026-12-14', vers: null, tournee: 'T14', quand: '2026-12-14T15:00:00Z' }], R, CMD({ date: '' })) === '2026-12-14');
    test('aucune date consignée (ancienne trace) : plus de destination tirée de la seule date de la commande (retour 7)', p.rptDestination([R], R, CMD({ date: '2026-12-13' })) === null && p.rptDestination([R], R, CMD({ date: '2026-12-12' })) === null);
    test('report absent de la liste : aucune destination (pas d\'erreur)', p.rptDestination([], R, CMD()) === null && p.rptDestination(null, null, null) === null);
    // déconnexion : plus de rôle → tout est différé, rien envoyé, rien supprimé
    const base = fausseBase(); base.etat = 'ok';
    const { bac } = nouveauBac({ base }); bac.role = ''; // session fermée
    bac.rptAttenteEcrire([{ cmd: '#X1', e: bac.rptCreer('date', '2026-12-12', '2026-12-14', { role: 'admin', nom: 'B' }, '2026-12-12T17:00:00Z') }, { cmd: '#X2', e: bac.rptCreer('report', '2026-12-12', null, { role: 'livreur', nom: 'RANOU' }, '2026-12-12T17:00:00Z', 'T12') }]);
    await bac.rptEnvoyer(); await attendre(20);
    test('déconnecté (aucun rôle) : rien envoyé, rien supprimé, aucune relance en boucle', bac.rptAttente().length === 2 && !(base.rpcRecus || []).length && !bac._toasts.length, { f: bac.rptAttente().length, rpc: base.rpcRecus, t: bac._toasts });
    // commande annulée / livrée après le report : la trace part quand même (historique), aucune alerte
    bac.role = 'admin'; bac.commandes = [CMD({ id: '#X1', statut: 'annulé' })]; await bac.rptEnvoyer(); await attendre();
    test('commande annulée entre-temps : la trace du bureau part (historique) ; aucune alerte', (base.reports['#X1'] || []).length === 1 && bac.rptEtat(bac.commandes[0], bac.rptTraces('#X1'), '2026-12-12', H('2026-12-12T20:00:00Z')).niveau === null);
  }
  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n14. AVIS CODEX SUR a4c4d3c (retour 4, 5 points) et angles morts « confirmation de date » / « commande jamais chargée »');
  {
    const AUJ = '2026-12-12', MAINT = H('2026-12-12T20:00:00Z');
    // ── 1 : second report anticipé, la date de la commande était DÉJÀ postérieure ──
    {
      const { bac: p } = nouveauBac();
      const R1 = { id: 'r1', type: 'report', de: '2026-12-12', vers: null, tournee: 'T12', quand: '2026-12-12T10:00:00Z' };
      const D1 = { id: 'd1', type: 'date', de: '2026-12-12', vers: '2026-12-20', quand: '2026-12-12T11:00:00Z' };
      const R2 = { id: 'r2', type: 'report', de: '2026-12-18', vers: null, tournee: 'T18', avant: '2026-12-20', quand: '2026-12-12T15:00:00Z' };
      const c = CMD({ statut: 'reporté', date: '2026-12-20' });
      test('1 : 2e report (tournée du 18), date de la commande DÉJÀ au 20 avant ce report : « à fixer » (pas d\'ancienne date prise pour une décision)', p.rptEtat(c, [R1, D1, R2], AUJ, MAINT).niveau !== null, p.rptEtat(c, [R1, D1, R2], AUJ, MAINT));
      const R2s = Object.assign({}, R2); delete R2s.avant;
      test('1 : même cas sans « avant » (date connue par la trace précédente 12 → 20) : « à fixer »', p.rptEtat(c, [R1, D1, R2s], AUJ, MAINT).niveau !== null);
      test('1 : seul report, date de la commande déjà au 20 (« avant » = 20) : « à fixer »', p.rptEtat(c, [R2], AUJ, MAINT).niveau !== null);
      const D2 = { id: 'd2', type: 'date', de: '2026-12-20', vers: '2026-12-22', quand: '2026-12-12T16:00:00Z' };
      test('1 : décision APRÈS le 2e report (20 → 22) : fixée', p.rptEtat(CMD({ statut: 'reporté', date: '2026-12-22' }), [R1, D1, R2, D2], AUJ, MAINT).niveau === null);
      test('1 : date changée après le report par un chemin sans trace (avant = 20, commande au 22) : PAS fixée, « Fixer la date » demandé (retour 7)', p.rptEtat(CMD({ statut: 'reporté', date: '2026-12-22' }), [R2], AUJ, MAINT).niveau !== null);
      test('1 : ancienne trace sans « avant » ni date consignée : PAS fixée (retour 7 : la date seule ne suffit jamais)', p.rptEtat(CMD({ statut: 'reporté', date: '2026-12-20' }), [R2s], AUJ, MAINT).niveau !== null);
      // le livreur note la date de la commande au moment du report
      const b = fausseBase(); b.etat = 'ok'; const L = bacLivreur(b);
      const cc = CMD({ date: '2026-12-20' }); L.bac.commandes = [cc]; const t = TOURNEE('T18', '2026-12-18', [ARRET('#9001')]); L.bac.tournees = [t];
      L.bac.rptApresReportLivreur(t, t.stops[0], cc, 'reporté', ''); await attendre(); await L.bac.rptEnvoyer();
      test('1 : report du livreur : date de la commande au moment du report consignée (avant)', L.bac.rptTraces('#9001')[0] && L.bac.rptTraces('#9001')[0].avant === '2026-12-20', L.bac.rptTraces('#9001'));
      const { bac: ab } = nouveauBac({ role: 'collab', base: b });
      ab.rptApresStatutBureau(CMD({ id: '#9002', date: '2026-12-20', statut: 'reporté' }), 'en-attente', 'reporté', { ok: true });
      test('1 : statut « reporté » du bureau : « avant » consigné aussi', ab.rptAttente().concat([]).length >= 0 && ab.rptTraces('#9002')[0] && ab.rptTraces('#9002')[0].avant === '2026-12-20');
    }
    // ── 2 : confirmation EXPLICITE de la même date (« Fixer la date » → fiche → enregistrer sans changer la date) ──
    {
      const base = fausseBase(); base.etat = 'ok';
      const { bac } = nouveauBac({ role: 'admin', base });
      const c = CMD({ id: '#K1', statut: 'reporté', date: '2026-12-20', updatedAt: '2026-12-12T09:00:00Z' }); bac.commandes = [c];
      base.reports['#K1'] = [{ id: 'rk', type: 'report', de: '2026-12-20', vers: null, tournee: 'T20', avant: '2026-12-20', quand: '2026-12-12T10:00:00Z', ordre: 1 }];
      await bac.rptCharger(true); await attendre();
      test('2 : avant : « à fixer »', bac.rptEtat(c, bac.rptTraces('#K1'), AUJ, MAINT).niveau !== null);
      bac.rptApresChangementDate('#K1', '2026-12-20', '2026-12-20', { ok: true }); await attendre(); await bac.rptEnvoyer();
      test('2 : simple enregistrement de la fiche sans « Fixer la date » : aucune trace (pas de confirmation implicite)', bac.rptTraces('#K1').length === 1);
      bac.rptFixerDate('#K1');
      test('2 : « Fixer la date » ouvre la fiche et arme la confirmation de CETTE commande', bac._edition === '#K1' && bac.RPT_FIXER === '#K1');
      bac.rptApresChangementDate('#K2', '2026-12-20', '2026-12-20', { ok: true }); await attendre();
      test('2 : autre commande enregistrée : pas de confirmation', bac.rptTraces('#K2').length === 0 && bac.RPT_FIXER === '#K1');
      bac.rptApresChangementDate('#K1', '2026-12-20', '2026-12-20', { ok: true }); await attendre(); await bac.rptEnvoyer();
      const conf = bac.rptTraces('#K1').find((e) => e.type === 'date');
      test('2 : enregistrement après « Fixer la date », date IDENTIQUE : trace « date confirmée » (20 → 20)', !!conf && conf.de === '2026-12-20' && conf.vers === '2026-12-20' && (base.reports['#K1'] || []).length === 2, bac.rptTraces('#K1'));
      test('2 : l\'alerte « date à fixer » disparaît', bac.rptEtat(c, bac.rptTraces('#K1'), AUJ, MAINT).niveau === null);
      test('2 : confirmation consommée (pas de 2e trace à l\'enregistrement suivant)', bac.RPT_FIXER === null && (bac.rptApresChangementDate('#K1', '2026-12-20', '2026-12-20', { ok: true }), bac.rptTraces('#K1').length === 2));
      bac.rptFixerDate('#K1'); bac.rptApresChangementDate('#K1', '2026-12-20', '2026-12-20', { ok: false, definitif: true });
      test('2 : confirmation refusée par la base : rien inscrit, confirmation consommée', bac.rptTraces('#K1').length === 2 && bac.RPT_FIXER === null);
      const oe = extraireFonction('function ouvrirEditionCommande(id)');
      test('2 : toute ouverture ordinaire de la fiche désarme la confirmation (« Fixer la date » la réarme ensuite)', /RPT_FIXER = null/.test(oe));
      const pf = bac.rptPastilleArret(TOURNEE('T20', '2026-12-20'), ARRET('#K1', { statut: 'reporté' }), c, bac.rptTraces('#K1'));
      test('2 : tournée du 20 : « date confirmée au 20/12 » (cohérent avec l\'état)', pf && /confirmée au 20\/12/.test(pf.texte), pf);
    }
    // ── 3 : promesse de setLvSt REJETÉE ──
    {
      const b = fausseBase(); b.etat = 'ok';
      const L = bacLivreur(b);
      L.bac.commandes = [CMD(), CMD({ id: '#9002' })]; L.bac.tournees = [TOURNEE('T12', '2026-12-12', [ARRET('#9001'), ARRET('#9002', { num: 2 })])];
      const vrai = L.bac.setLvSt;
      L.bac.setLvSt = (tid, idx, st) => { vrai(tid, idx, st); return Promise.reject(new Error('échec du statut')); };
      L.bac.lvReporter('T12', 0, 'reporté'); L.els['report-date'].value = ''; L.bac.lvValiderReport(); await attendre(); await L.bac.rptEnvoyer(); await attendre();
      test('3 : statut REJETÉ, commande pas en file : aucun report inscrit ni envoyé', L.bac.rptAttente().length === 0 && !(b.reports['#9001'] || []).length && L.bac.rptTraces('#9001').length === 0);
      L.bac.offlineQueue.push({ type: 'commande', data: { id: '#9002' } });
      L.bac.lvReporter('T12', 1, 'reporté'); L.els['report-date'].value = ''; L.bac.lvValiderReport(); await attendre(); await L.bac.rptEnvoyer(); await attendre();
      test('3 : statut REJETÉ mais commande en file : report retenu (lié), pas envoyé', L.bac.rptAttente().length === 1 && L.bac.rptAttente()[0].lie && !(b.reports['#9002'] || []).length);
    }
    // ── 4 : « commande introuvable » : jamais de suppression sans preuve fiable ──
    {
      const base = fausseBase(); base.etat = 'ok'; base.refus = 'commande_introuvable';
      const { bac } = nouveauBac({ role: 'admin', base });
      const e = bac.rptCreer('date', '2026-12-01', '2026-12-02', { role: 'admin' }, '2026-12-01T00:00:00Z');
      for (let i = 0; i < 4; i++) { await bac.rptEnvoyer(); if (i === 0) { bac.rptNoter('#J1', e); await attendre(); } await attendre(); }
      test('4 : AVANT tout chargement complet des commandes (liste vide) : trace gardée, même après plusieurs refus', bac.rptAttente().length === 1 && !(bac.rptAttente()[0].introuv || {}).misDeCote);
      const l = bac.rptAttente(); l[0].introuv = { n: 5, premier: Date.now() - 2 * 3600e3 }; bac.rptAttenteEcrire(l); bac._chargeToutLuA = Date.now();
      await bac.rptEnvoyer(); await attendre();
      test('4 : chargement complet fait, mais refus rapprochés (moins de 24 h) : gardée, renvoyée normalement', bac.rptAttente().length === 1 && !bac.rptAttente()[0].introuv.misDeCote);
      const l2 = bac.rptAttente(); l2[0].introuv = { n: 1, premier: Date.now() - 30 * 3600e3 }; bac.rptAttenteEcrire(l2);
      await bac.rptEnvoyer(); await attendre();
      test('4 : refus espacés de plus de 24 h mais seulement 2 : gardée', bac.rptAttente().length === 1 && !bac.rptAttente()[0].introuv.misDeCote, bac.rptAttente()[0] && bac.rptAttente()[0].introuv);
      bac._chargeToutLuA = Date.now() - 40 * 3600e3; const l3 = bac.rptAttente(); l3[0].introuv = { n: 5, premier: Date.now() - 30 * 3600e3 }; bac.rptAttenteEcrire(l3);
      await bac.rptEnvoyer(); await attendre();
      test('4 : dernier chargement complet ANTÉRIEUR au 1er refus : gardée', bac.rptAttente().length === 1 && !bac.rptAttente()[0].introuv.misDeCote);
      bac._chargeToutLuA = Date.now();
      await bac.rptEnvoyer(); await attendre();
      // retour 5 (avis chatgpt-review sur 3e1e014, point 1) : JAMAIS supprimée automatiquement
      test('4 : 3 réponses sur 24 h ET chargement complet : trace TOUJOURS là (jamais supprimée automatiquement), mise de côté', bac.rptAttente().length === 1 && bac.rptAttente()[0].introuv.misDeCote === true, bac.rptAttente()[0]);
      const avant = base.rpcRecus.length; await bac.rptEnvoyer(); await attendre(); await bac.rptEnvoyer(); await attendre();
      test('4 : mise de côté : plus de renvoi en boucle (au plus un essai par 24 h)', base.rpcRecus.length === avant, { avant, apres: base.rpcRecus.length });
      bac.renderDashReports();
      test('4 : SIGNALÉE au tableau de bord (bureau) : « report non enregistré : commande introuvable », pour décision humaine', /non enregistr/i.test(bac.document.getElementById('dash-reports').innerHTML) && /introuvable/i.test(bac.document.getElementById('dash-reports').innerHTML) && /J1/.test(bac.document.getElementById('dash-reports').innerHTML));
      test('4 : SIGNALÉE sur la fiche de la commande (raison de l\'échec)', /introuvable/i.test(JSON.stringify(bac.rptEchecsDe('#J1'))), bac.rptEchecsDe('#J1'));
      bac.commandes = [CMD({ id: '#J1' })]; const avant2 = base.rpcRecus.length; await bac.rptEnvoyer(); await attendre();
      test('4 : mise de côté mais la commande réapparaît sur l\'appareil : renvoi normal (pas de pause)', base.rpcRecus.length === avant2 + 1 && bac.rptAttente().length === 1);
      bac.commandes = [];
      const l5 = bac.rptAttente(); l5[0].introuv.dernier = Date.now() - 25 * 3600e3; bac.rptAttenteEcrire(l5); base.refus = null;
      await bac.rptEnvoyer(); await attendre();
      test('4 : essai espacé (après 24 h) : la commande existe finalement → la trace part, signalement retiré', bac.rptAttente().length === 0 && (base.reports['#J1'] || []).length === 1);
      bac.renderDashReports();
      test('4 : plus rien de signalé', !/introuvable/i.test(bac.document.getElementById('dash-reports').innerHTML));
      base.refus = 'commande_introuvable';
      bac.rptNoter('#J2', bac.rptCreer('date', '2026-12-01', '2026-12-03', { role: 'admin' }, '2026-12-01T00:00:00Z')); await attendre();
      const l4 = bac.rptAttente(); l4[0].introuv = { n: 5, premier: Date.now() - 30 * 3600e3 }; bac.rptAttenteEcrire(l4); bac.commandes = [CMD({ id: '#J2' })];
      await bac.rptEnvoyer(); await attendre();
      test('4 : commande présente sur l\'appareil : jamais mise de côté', bac.rptAttente().length === 1 && !bac.rptAttente()[0].introuv.misDeCote);
      base.refus = null; await bac.rptEnvoyer(); await attendre();
      test('4 : la commande arrive dans la base : la trace part, compteur oublié', bac.rptAttente().length === 0 && (base.reports['#J2'] || []).length === 1);
      const { bac: liv } = nouveauBac({ role: 'livreur', livNom: 'RANOU' }); liv.rptAttenteEcrire([{ cmd: '#J3', e: e, introuv: { n: 4, premier: 1, dernier: Date.now(), misDeCote: true } }]); liv.renderDashReports();
      test('4 : session livreur : aucun signalement au tableau de bord (réservé au bureau)', !/introuvable/i.test(liv.document.getElementById('dash-reports').innerHTML));
    }
  }
  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n15. AVIS CODEX SUR 3e1e014 (retour 5) : contexte CAPTURÉ au moment de l\'enregistrement (jamais relu après la réponse)');
  {
    const AUJ = '2026-12-12', MAINT = H('2026-12-12T20:00:00Z');
    test('rptContexte présent', (() => { const { bac } = nouveauBac(); return typeof bac.rptContexte === 'function'; })());
    // ── confirmation : Fixer la date → enregistrer → ouvrir une AUTRE fiche avant la réponse ──
    {
      const base = fausseBase(); base.etat = 'ok';
      const { bac } = nouveauBac({ role: 'admin', base });
      const c = CMD({ id: '#K1', statut: 'reporté', date: '2026-12-20' }); bac.commandes = [c, CMD({ id: '#K9', statut: 'en-attente', date: '2026-12-20' })];
      base.reports['#K1'] = [{ id: 'rk', type: 'report', de: '2026-12-20', vers: null, tournee: 'T20', avant: '2026-12-20', quand: '2026-12-12T10:00:00Z', ordre: 1 }];
      await bac.rptCharger(true); await attendre();
      bac.rptFixerDate('#K1');
      const ctx = bac.rptContexte ? bac.rptContexte('#K1', c, { confirmer: true }) : undefined;    // capturé à l'enregistrement
      test('confirmation PRISE au moment de l\'enregistrement (désarmée ensuite : plus utilisable par un autre enregistrement)', !!ctx && ctx.confirmer === true && bac.RPT_FIXER === null);
      bac.RPT_FIXER = null; bac.rptFixerDate('#K9'); bac.RPT_FIXER = null;                          // ouverture d'une AUTRE fiche avant la réponse
      bac.rptApresChangementDate('#K1', '2026-12-20', '2026-12-20', { ok: true }, ctx); await attendre(); await bac.rptEnvoyer();
      const conf = bac.rptTraces('#K1').filter((e) => e.type === 'date');
      test('réponse arrivée APRÈS l\'ouverture d\'une autre fiche : confirmation inscrite pour la bonne commande', conf.length === 1 && conf[0].vers === '2026-12-20' && bac.rptEtat(c, bac.rptTraces('#K1'), AUJ, MAINT).niveau === null, bac.rptTraces('#K1'));
      test('… et seulement pour elle', bac.rptTraces('#K9').length === 0);
      // deux enregistrements rapides de la même commande
      bac.rptFixerDate('#K1');
      const c1 = bac.rptContexte('#K1', c, { confirmer: true }), c2 = bac.rptContexte('#K1', c, { confirmer: true });
      bac.rptApresChangementDate('#K1', '2026-12-20', '2026-12-20', { ok: true }, c2); bac.rptApresChangementDate('#K1', '2026-12-20', '2026-12-20', { ok: true }, c1); await attendre(); await bac.rptEnvoyer();
      test('deux enregistrements rapides (réponses dans le désordre) : UNE seule confirmation de plus', bac.rptTraces('#K1').filter((e) => e.type === 'date').length === 2, bac.rptTraces('#K1').map((e) => e.id));
      // réponse refusée
      bac.rptFixerDate('#K1'); const c3 = bac.rptContexte('#K1', c, { confirmer: true });
      bac.rptApresChangementDate('#K1', '2026-12-20', '2026-12-20', { ok: false, definitif: true }, c3); await attendre();
      test('réponse refusée : rien inscrit, confirmation non réutilisable', bac.rptTraces('#K1').filter((e) => e.type === 'date').length === 2 && bac.RPT_FIXER === null);
      // changement d'utilisateur / de rôle avant la réponse
      bac.rptFixerDate('#K1'); const c4 = bac.rptContexte('#K1', c, { confirmer: true });
      bac.role = 'livreur'; bac.livNom = 'RANOU';
      bac.rptApresChangementDate('#K1', '2026-12-20', '2026-12-20', { ok: true }, c4); await attendre(); await bac.rptEnvoyer(); await attendre();
      const enAtt = bac.rptAttente().filter((x) => x.cmd === '#K1');
      test('réponse tardive APRÈS passage à une session livreur : trace inscrite au nom du BUREAU (capturé), gardée sur l\'appareil, pas envoyée sous la session livreur', enAtt.length === 1 && enAtt[0].e.par.role === 'admin' && !(base.rpcRecus || []).some((k) => k.indexOf('#K1|date|') === 0 && k.indexOf(enAtt[0].e.id) > 0), { enAtt, rpc: base.rpcRecus });
      bac.role = 'admin'; bac.livNom = ''; await bac.rptEnvoyer(); await attendre();
      test('… envoyée à la prochaine session du bureau', bac.rptAttente().filter((x) => x.cmd === '#K1').length === 0);
      // sans contexte (ancien appel) : comportement du retour 4 conservé
      bac.rptFixerDate('#K1'); bac.rptApresChangementDate('#K1', '2026-12-20', '2026-12-20', { ok: true }); await attendre();
      test('appel sans contexte : confirmation armée prise comme avant (retour 4)', bac.RPT_FIXER === null && bac.rptTraces('#K1').filter((e) => e.type === 'date').length === 4);
    }
    // ── statut du bureau : date et auteur capturés avant l'enregistrement ──
    {
      const base = fausseBase(); base.etat = 'ok';
      const { bac } = nouveauBac({ role: 'collab', livNom: '', base });
      const c = CMD({ id: '#S1', statut: 'reporté', date: '2026-12-20' }); bac.commandes = [c];
      const ctx = bac.rptContexte('#S1', c);
      c.date = '2026-12-22'; bac.role = 'admin';                                    // la date et la session changent avant la réponse
      bac.rptApresStatutBureau(c, 'en-attente', 'reporté', { ok: true }, ctx); await attendre(); await bac.rptEnvoyer();
      const e = bac.rptTraces('#S1')[0];
      test('statut « reporté » du bureau : origine, « avant » et auteur = ceux du moment de l\'enregistrement', !!e && e.de === '2026-12-20' && e.avant === '2026-12-20' && e.par.role === 'collab', e);
    }
    // ── report du livreur : auteur et date capturés avant setLvSt ──
    {
      const b = fausseBase(); b.etat = 'ok'; const L = bacLivreur(b);
      const c = CMD({ date: '2026-12-20' }); L.bac.commandes = [c]; const t = TOURNEE('T18', '2026-12-18', [ARRET('#9001')]); L.bac.tournees = [t];
      const ctx = L.bac.rptContexte('#9001', c);
      c.date = '2026-12-25'; L.bac.livNom = 'AUTRE';
      L.bac.rptApresReportLivreur(t, t.stops[0], c, 'reporté', '', { ok: true }, ctx); await attendre();
      const x = L.bac.rptAttente()[0];
      test('report du livreur : « avant » et livreur = ceux du moment du report (session changée ensuite : entrée gardée pour RANOU)', !!x && x.e.avant === '2026-12-20' && x.e.par.nom === 'RANOU', x);
    }
    // ── raccordements : contexte capturé AVANT l'appel asynchrone, transmis au rappel ──
    {
      const sc = extraireFonction('function saveCmd()');
      const iCtx = sc.indexOf("rptContexte(cmdData.id"), iSave = sc.indexOf('sbSaveCommande(cmdData).then(function(r){ _rptFait');
      test('fiche : contexte (confirmation comprise) capturé AVANT sbSaveCommande et transmis au rappel', iCtx > 0 && iCtx < iSave && /rptApresChangementDate\(cmdData\.id, _ancienneDateLiv, _rptNouvelle, r, _rptCtx\)/.test(sc) && /_rptNouvelle, \{ leve: true \}, _rptCtx\)/.test(sc));
      const aj = extraireFonction('async function suiviValiderAjoutTournee()');
      test('ajout à une tournée : contexte capturé pour chaque commande AVANT les enregistrements, transmis', /_rptDates\.push\(\[c\.id, c\.date \|\| '', \(typeof rptContexte/.test(aj) && /rptApresChangementDate\(_rptDates\[k\]\[0\], _rptDates\[k\]\[1\], date, _rptRes, _rptDates\[k\]\[2\]\)/.test(aj));
      const cs = extraireFonction('function chgStatut(id, st, _annOk)');
      test('statut du bureau : contexte capturé AVANT sbSaveCommande, transmis', cs.indexOf('rptContexte(') > 0 && cs.indexOf('rptContexte(') < cs.indexOf('var _pSc = Promise.resolve(sbSaveCommande(c))') && /rptApresStatutBureau\(c, ancienStatut, st, res, _rptCtx\)/.test(cs));
      const lv = extraireFonction('function lvValiderReport()');
      test('report du livreur : contexte capturé AVANT setLvSt, transmis', lv.indexOf('rptContexte(') > 0 && lv.indexOf('rptContexte(') < lv.indexOf('setLvSt(') && /rptApresReportLivreur\(t, s, c, statutRt, v\.date, res, _rptCtx\)/.test(lv));
    }
  }
  // ═══════════════════════════════════════════════════════════════════════════════════════
  console.log('\n16. AVIS chatgpt-review SUR 3e1e014 (retour 5, point 2) : ORDRE fiable, indépendant des horloges des appareils');
  {
    const AUJ = '2026-12-12', MAINT = H('2026-12-12T20:00:00Z');
    const { bac: p } = nouveauBac();
    const R1 = { id: 'r1', type: 'report', de: '2026-12-12', vers: null, tournee: 'T12', quand: '2026-12-12T10:00:00Z', ordre: 1 };
    const CONF = { id: 'c', type: 'date', de: '2026-12-14', vers: '2026-12-14', quand: '2026-12-12T19:00:00Z', ordre: 2 };
    const R2 = { id: 'r2', type: 'report', de: '2026-12-12', vers: null, tournee: 'T12', quand: '2026-12-12T18:00:00Z', ordre: 3 }; // livreur en RETARD d'horloge
    const c = CMD({ statut: 'reporté', date: '2026-12-14' });
    const n = p.rptNettoyer([R2, CONF, R1]);
    test('tri : ordre de la base (attribué à l\'insertion) prioritaire sur l\'heure des appareils', n.map((x) => x.id).join() === 'r1,c,r2', n.map((x) => x.id));
    test('report fait APRÈS la confirmation mais daté AVANT (horloge en retard) : l\'alerte « date à fixer » RESTE', p.rptEtat(c, [R1, CONF, R2], AUJ, MAINT).niveau !== null, p.rptEtat(c, [R1, CONF, R2], AUJ, MAINT));
    const sans = [R1, CONF, R2].map((x) => { const y = Object.assign({}, x); delete y.ordre; return y; });
    test('traces sans ordre de la base (appli sans la 050, anciennes) : comportement d\'avant (heure de l\'appareil)', p.rptNettoyer(sans).map((x) => x.id).join() === 'r1,r2,c' && p.rptEtat(c, sans, AUJ, MAINT).niveau === null);
    const enAttente = Object.assign({}, R2); delete enAttente.ordre;
    test('entrée de l\'appareil pas encore envoyée (sans ordre) : placée APRÈS les entrées de la base (elle y sera ajoutée à la fin)', p.rptFusion([R1, CONF], [enAttente]).map((x) => x.id).join() === 'r1,c,r2' && p.rptEtat(c, p.rptFusion([R1, CONF], [enAttente]), AUJ, MAINT).niveau !== null);
    test('ordre invalide (texte, négatif, absent) : traité comme « sans ordre », sans erreur', p.rptNettoyer([Object.assign({}, R1, { ordre: 'x' }), Object.assign({}, CONF, { ordre: -1 })]).length === 2);
    const egal = [{ id: 'a', type: 'report', de: '2026-12-12', vers: null, quand: '2026-12-12T10:00:00Z' }, { id: 'b', type: 'date', de: '2026-12-12', vers: '2026-12-14', quand: '2026-12-12T10:00:00Z' }];
    test('ex-aequo d\'heure sans ordre : ordre d\'arrivée gardé', p.rptNettoyer(egal).map((x) => x.id).join() === 'a,b' && p.rptNettoyer(egal.slice().reverse()).map((x) => x.id).join() === 'b,a');
    // deux appareils réels avec la fausse base (même règle que la 050 : ordre = numéro suivant de la commande)
    const base = fausseBase(); base.etat = 'ok';
    const { bac: bureau } = nouveauBac({ role: 'admin', base });
    const L = bacLivreur(base);
    const cc = CMD({ statut: 'reporté', date: '2026-12-14' }); bureau.commandes = [cc]; L.bac.commandes = [CMD({ statut: 'reporté', date: '2026-12-14' })];
    const session = (r) => { base.roleSession = () => r; }; // une seule fausse base, deux appareils : rôle de la session qui envoie
    session('livreur'); L.bac.rptNoter('#9001', L.bac.rptCreer('report', '2026-12-12', null, { role: 'livreur', nom: 'RANOU' }, '2026-12-12T10:00:00Z', 'T12', 'lv1')); await attendre(); await L.bac.rptEnvoyer();
    session('admin'); bureau.rptNoter('#9001', bureau.rptCreer('date', '2026-12-12', '2026-12-14', { role: 'admin' }, '2026-12-12T19:00:00Z')); await attendre(); await bureau.rptEnvoyer();
    session('livreur'); L.bac.rptNoter('#9001', L.bac.rptCreer('absent', '2026-12-12', null, { role: 'livreur', nom: 'RANOU' }, '2026-12-12T18:00:00Z', 'T12', 'lv2')); await attendre(); await L.bac.rptEnvoyer();
    session('admin'); await bureau.rptCharger(true); await attendre();
    test('deux appareils, horloge du livreur en retard : la base numérote dans l\'ordre réel (1, 2, 3)', (base.reports['#9001'] || []).map((x) => x.ordre).join() === '1,2,3', base.reports['#9001']);
    test('… et le bureau garde l\'alerte « date à fixer » après le nouveau signalement', bureau.rptEtat(cc, bureau.rptTraces('#9001'), AUJ, MAINT).niveau !== null);
  }
  // ═════════════════════════════════════════════════════════════════════════════════
  console.log('\n17. AVIS chatgpt-review SUR b76ba69 (retour 6) : date « fixée » seulement APRÈS le report établi ; refus d\'UNE écriture en file');
  {
    const AUJ = '2026-12-12', MAINT = H('2026-12-12T20:00:00Z');
    // ── point 1 : report en attente sur l'appareil A, ancien changement de date de l'appareil B arrivé AVANT, AVEC numéros d'ordre ──
    {
      const base = fausseBase(); base.etat = 'ok';
      const { bac: A } = nouveauBac({ role: 'admin', base });
      const c = CMD({ statut: 'reporté', date: '2026-12-12' }); A.commandes = [c];
      base.etat = 'panne'; // A hors ligne : son report attend sur l'appareil
      const R = A.rptCreer('report', '2026-12-12', null, { role: 'admin', nom: '' }, '2026-12-12T10:00:00Z', 'T12', 'rA'); R.avant = '2026-12-12';
      A.rptNoter('#9001', R); await attendre();
      test('point 1 : report de A gardé sur l\'appareil (hors ligne)', A.rptAttente().length === 1);
      // l'ancien changement de date de B (fait AVANT le report, resté en file chez B) arrive dans la base le premier : ordre 1
      base.reports['#9001'] = [{ id: 'dB', type: 'date', de: '2026-12-12', vers: '2026-12-16', par: { role: 'admin', nom: '' }, quand: '2026-12-11T09:00:00Z', ordre: 1, recu: 'x' }];
      A.rptMemoriser('#9001', base.reports['#9001']); c.date = '2026-12-16'; // la ligne de la commande porte la date de B (temps réel)
      const e1 = A.rptEtat(c, A.rptTraces('#9001'), AUJ, MAINT);
      test('point 1, avec ordres : date de B arrivée AVANT le report en attente → PAS « fixée », l\'alerte « date à fixer » RESTE', e1.niveau === 'a_fixer' && e1.dateRetenue === null, e1);
      base.etat = 'ok'; await A.rptEnvoyer(); await attendre();
      test('… le report part : la base le numérote APRÈS la date de B (1, 2)', (base.reports['#9001'] || []).map((x) => x.id + ':' + x.ordre).join() === 'dB:1,rA:2', base.reports['#9001']);
      const e2 = A.rptEtat(c, A.rptTraces('#9001'), AUJ, MAINT);
      test('… report enregistré : la date de B (décidée AVANT lui dans l\'ordre de la base) ne le « fixe » toujours pas', e2.niveau === 'a_fixer', e2);
      // vraie décision APRÈS le report (« Fixer la date » : trace de confirmation) → fixée
      A.rptNoter('#9001', A.rptCreer('date', '2026-12-16', '2026-12-16', { role: 'admin', nom: '' }, null, null)); await attendre(); await A.rptEnvoyer(); await attendre();
      const e3 = A.rptEtat(c, A.rptTraces('#9001'), AUJ, MAINT);
      test('… confirmation de la date APRÈS le report (ordre 3) : date fixée, plus d\'alerte', e3.niveau === null && e3.dateRetenue === '2026-12-16', e3);
    }
    // ── point 1, SANS numéros d'ordre (traces anciennes / base sans ordre), horloge de B en AVANCE ──
    {
      const { bac: A } = nouveauBac({ role: 'admin' });
      const c = CMD({ statut: 'reporté', date: '2026-12-16' }); A.commandes = [c];
      const R = A.rptCreer('report', '2026-12-12', null, { role: 'admin', nom: '' }, '2026-12-12T10:00:00Z', 'T12', 'rA'); R.avant = '2026-12-12';
      A.rptAttenteEcrire([{ cmd: '#9001', e: R }]);
      A.rptMemoriser('#9001', [{ id: 'dB', type: 'date', de: '2026-12-12', vers: '2026-12-16', par: { role: 'admin', nom: '' }, quand: '2026-12-12T23:00:00Z' }]);
      const tr = A.rptTraces('#9001');
      test('sans ordres : l\'entrée en attente sur l\'appareil passe APRÈS les entrées déjà dans la base (quelle que soit l\'heure)', tr.map((x) => x.id).join() === 'dB,rA', tr.map((x) => x.id));
      const e1 = A.rptEtat(c, tr, AUJ, MAINT);
      test('sans ordres : date de B (heure en avance) arrivée avant le report en attente → PAS « fixée », alerte gardée', e1.niveau === 'a_fixer', e1);
      A.rptMemoriser('#9001', [{ id: 'dB', type: 'date', de: '2026-12-12', vers: '2026-12-16', par: { role: 'admin', nom: '' }, quand: '2026-12-11T09:00:00Z' }]);
      test('sans ordres : même chose avec l\'heure de B en retard (plus de « date postérieure à l\'origine » qui suffise)', A.rptEtat(c, A.rptTraces('#9001'), AUJ, MAINT).niveau === 'a_fixer');
      // décision explicite mise en file APRÈS le report sur le même appareil → fixée
      A.rptAttenteEcrire(A.rptAttente().concat([{ cmd: '#9001', e: A.rptCreer('date', '2026-12-16', '2026-12-16', { role: 'admin', nom: '' }, '2026-12-12T09:00:00Z', null, 'cA') }]));
      const e2 = A.rptEtat(c, A.rptTraces('#9001'), AUJ, MAINT);
      test('sans ordres : confirmation mise en file APRÈS le report sur le même appareil (même avec une heure plus ancienne) → fixée', e2.niveau === null && e2.dateRetenue === '2026-12-16', e2);
    }
    // ── point 1 : date changée hors trace (ancienne appli, JARVIS) : jamais « fixée » tant que le report attend ; règle d'avant une fois enregistré ──
    {
      const { bac: A } = nouveauBac({ role: 'admin' });
      const c = CMD({ statut: 'reporté', date: '2026-12-16' }); A.commandes = [c];
      const R = A.rptCreer('report', '2026-12-12', null, { role: 'admin', nom: '' }, '2026-12-12T10:00:00Z', 'T12', 'rA'); R.avant = '2026-12-12';
      A.rptAttenteEcrire([{ cmd: '#9001', e: R }]);
      test('report en attente, date postérieure sans aucune trace : pas « fixée » tant que le report n\'est pas enregistré', A.rptEtat(c, A.rptTraces('#9001'), AUJ, MAINT).niveau === 'a_fixer');
      A.rptAttenteEcrire([]); A.rptMemoriser('#9001', [Object.assign({}, R, { ordre: 1 })]);
      test('… report enregistré (ordre de la base), date postérieure SANS trace de changement : toujours PAS fixée (retour 7 : une date seule ne suffit jamais)', A.rptEtat(c, A.rptTraces('#9001'), AUJ, MAINT).niveau === 'a_fixer');
      // destination affichée sur la tournée d'origine : même règle
      A.RPT_TRACES = {}; A.rptAttenteEcrire([{ cmd: '#9001', e: R }]);
      test('destination du report (tournée d\'origine) : pas de « Reporté au 16/12 » tant que le report attend et que rien ne prouve la décision', A.rptDestination(A.rptTraces('#9001'), A.rptTraces('#9001')[0], c) === null);
      A.rptAttenteEcrire([]); A.rptMemoriser('#9001', [{ id: 'dB', type: 'date', de: '2026-12-12', vers: '2026-12-16', quand: '2026-12-11T09:00:00Z', ordre: 1 }, Object.assign({}, R, { ordre: 2 })]);
      const trD = A.rptTraces('#9001');
      test('destination : date décidée AVANT le report (ordre de la base) = pas la destination de ce report', A.rptDestination(trD, trD[1], c) === null);
    }
    // ── point 2 : chaque trace liée suit SA propre écriture de la file (vraies fonctions de file de la page) ──
    const avecFile = (bac) => {
      vm.runInContext('var _oqDernierSucces = {}; var _oqFlushEnCours = false; function oqEcrire() { return true; }', bac);
      for (const f of ['function oqRoleCourant()', 'function oqGenreProduit(r)', 'function oqCle(it)', 'function oqDedoublonner(file)', 'function offlineQueueAdd(type, data, oqCtx)', 'function oqIndicateur()', 'function oqSucces(type, data, tsV, r)']) vm.runInContext(extraireFonction(f), bac);
    };
    {
      const base = fausseBase(); base.etat = 'ok';
      const { bac } = nouveauBac({ role: 'admin', base }); avecFile(bac);
      const c = CMD({ id: '#W1', statut: 'en-attente', date: '2026-12-14' }); bac.commandes = [c];
      test('point 2 : offlineQueueAdd renvoie l\'identifiant (date de version) de l\'écriture mise en file', bac.offlineQueueAdd('commande', { id: '#W1' }, { ts: 1000 }) === 1000);
      bac._oqFlushEnCours = true; base.etat = 'panne'; // rejeu en cours, envoi des traces impossible : rien n'est envoyé entre les étapes
      bac.rptApresStatutBureau(Object.assign({}, c), 'en-attente', 'reporté', { ok: false, definitif: false, ecr: 1000 }, bac.rptContexte('#W1', c)); await attendre();
      const t1 = bac.rptAttente().find((x) => x.cmd === '#W1');
      test('trace liée à SON écriture (ecr = 1000)', !!t1 && t1.lie === true && t1.ecr === 1000, t1);
      // écriture 1000 rejouée et ACCEPTÉE ; une 2e écriture (2000) est mise en file pendant le rejeu, avec sa trace
      bac.oqSucces('commande', { id: '#W1' }, 1000, null);
      const t1b = bac.rptAttente().find((x) => x.e.id === t1.e.id);
      test('écriture 1000 acceptée : sa trace n\'attend plus aucune écriture (libérée)', !!t1b && !t1b.lie, t1b);
      bac.offlineQueueAdd('commande', { id: '#W1' }, { ts: 2000 });
      bac.rptApresChangementDate('#W1', '2026-12-14', '2026-12-18', { ok: false, definitif: false, ecr: 2000 }, bac.rptContexte('#W1', c)); await attendre();
      const t2 = bac.rptAttente().find((x) => x.e.type === 'date');
      test('2e écriture : sa trace porte ecr = 2000', !!t2 && t2.lie && t2.ecr === 2000, t2);
      // 2e écriture REFUSÉE définitivement au rejeu : SEULE sa trace part
      bac.offlineQueue = bac.offlineQueue.filter((it) => it.ts !== 2000);
      bac.rptStatutRefuseDiffere('#W1', 2000);
      const reste = bac.rptAttente().filter((x) => x.cmd === '#W1');
      test('refus PARTIEL : la trace de l\'écriture refusée est retirée, celle de l\'écriture acceptée est GARDÉE', reste.length === 1 && reste[0].e.id === t1.e.id, reste.map((x) => x.e.id));
      bac._oqFlushEnCours = false; base.etat = 'ok'; await bac.rptEnvoyer(); await attendre();
      test('… et envoyée à la base (la date refusée, elle, ne l\'est pas)', (base.reports['#W1'] || []).length === 1 && base.reports['#W1'][0].type === 'report' && bac.rptAttente().length === 0, base.reports['#W1']);
    }
    {
      // plusieurs écritures en attente : la plus récente REMPLACE les anciennes dans la file (commande entière) → les traces suivent l'écriture qui les porte
      const base = fausseBase(); base.etat = 'ok';
      const { bac } = nouveauBac({ role: 'admin', base }); avecFile(bac);
      const c = CMD({ id: '#W2', statut: 'en-attente', date: '2026-12-14' }); bac.commandes = [c];
      bac.offlineQueueAdd('commande', { id: '#W2' }, { ts: 1000 });
      bac.rptApresStatutBureau(Object.assign({}, c), 'en-attente', 'reporté', { ok: false, definitif: false, ecr: 1000 }, bac.rptContexte('#W2', c));
      bac.offlineQueueAdd('commande', { id: '#W2' }, { ts: 2000 });
      bac.rptApresChangementDate('#W2', '2026-12-14', '2026-12-18', { ok: false, definitif: false }, bac.rptContexte('#W2', c)); await attendre(); // sans ecr : écriture en file
      const tt = bac.rptAttente().filter((x) => x.cmd === '#W2');
      test('trace sans identifiant fourni : rattachée à l\'écriture en file (2000)', tt.length === 2 && tt.find((x) => x.e.type === 'date').ecr === 2000, tt);
      await bac.rptEnvoyer(); await attendre();
      test('tant que l\'écriture qui les porte attend : rien n\'est envoyé', !(base.rpcRecus || []).length && bac.rptAttente().length === 2);
      bac.rptStatutRefuseDiffere('#W2', 2000); bac.offlineQueue = [];
      test('TOUT refusé (l\'écriture 2000, qui portait aussi la 1000, refusée) : les deux traces retirées', bac.rptAttente().length === 0);
    }
    {
      // refus de l'écriture rejouée alors qu'une écriture PLUS RÉCENTE de la commande attend encore : ses traces suivent la plus récente
      const base = fausseBase(); base.etat = 'ok';
      const { bac } = nouveauBac({ role: 'admin', base }); avecFile(bac);
      const c = CMD({ id: '#W3', statut: 'en-attente', date: '2026-12-14' }); bac.commandes = [c];
      bac.offlineQueueAdd('commande', { id: '#W3' }, { ts: 1000 });
      bac.rptApresStatutBureau(Object.assign({}, c), 'en-attente', 'reporté', { ok: false, definitif: false, ecr: 1000 }, bac.rptContexte('#W3', c)); await attendre();
      bac.offlineQueueAdd('commande', { id: '#W3' }, { ts: 3000 }); // mise en file PENDANT le rejeu de la 1000 (commande entière, plus récente)
      bac.rptStatutRefuseDiffere('#W3', 1000);
      const t = bac.rptAttente().find((x) => x.cmd === '#W3');
      test('refus de 1000 avec une écriture 3000 encore en file : trace GARDÉE, rattachée à 3000 (elle partira si 3000 est acceptée)', !!t && t.lie && t.ecr === 3000, t);
      await bac.rptEnvoyer(); await attendre();
      test('… pas envoyée tant que 3000 attend', !(base.rpcRecus || []).length);
      bac.oqSucces('commande', { id: '#W3' }, 3000, null); await bac.rptEnvoyer(); await attendre();
      test('… 3000 acceptée : trace envoyée', (base.reports['#W3'] || []).length === 1 && bac.rptAttente().length === 0);
    }
    {
      // refus puis rejeu : une nouvelle écriture de la même commande, après un refus, a sa propre trace, envoyée si elle est acceptée
      const base = fausseBase(); base.etat = 'ok';
      const { bac } = nouveauBac({ role: 'admin', base }); avecFile(bac);
      const c = CMD({ id: '#W4', statut: 'en-attente', date: '2026-12-14' }); bac.commandes = [c];
      bac.offlineQueueAdd('commande', { id: '#W4' }, { ts: 1000 });
      bac.rptApresChangementDate('#W4', '2026-12-14', '2026-12-18', { ok: false, definitif: false, ecr: 1000 }, bac.rptContexte('#W4', c)); await attendre();
      bac.offlineQueue = []; bac.rptStatutRefuseDiffere('#W4', 1000);
      test('refus : trace retirée', bac.rptAttente().length === 0);
      bac.offlineQueueAdd('commande', { id: '#W4' }, { ts: 4000 });
      bac.rptApresChangementDate('#W4', '2026-12-14', '2026-12-19', { ok: false, definitif: false, ecr: 4000 }, bac.rptContexte('#W4', c)); await attendre();
      bac.oqSucces('commande', { id: '#W4' }, 4000, null); await bac.rptEnvoyer(); await attendre();
      test('… rejeu d\'une nouvelle écriture acceptée : SA trace envoyée (rien de l\'ancienne)', (base.reports['#W4'] || []).length === 1 && base.reports['#W4'][0].vers === '2026-12-19');
      // réponse acceptée AVANT que la trace soit inscrite (rappel tardif) : mémoire des écritures acceptées → envoyée
      bac.offlineQueueAdd('commande', { id: '#W4' }, { ts: 5000 }); bac.oqSucces('commande', { id: '#W4' }, 5000, null);
      bac.rptApresChangementDate('#W4', '2026-12-19', '2026-12-21', { ok: false, definitif: false, ecr: 5000 }, bac.rptContexte('#W4', c)); await attendre(); await bac.rptEnvoyer(); await attendre();
      test('écriture déjà acceptée avant l\'inscription de sa trace : trace envoyée', (base.reports['#W4'] || []).length === 2);
      // refusée AVANT que la trace soit inscrite : jamais envoyée
      bac.offlineQueueAdd('commande', { id: '#W4' }, { ts: 6000 }); bac.offlineQueue = []; bac.rptStatutRefuseDiffere('#W4', 6000);
      bac.rptApresChangementDate('#W4', '2026-12-21', '2026-12-23', { ok: false, definitif: false, ecr: 6000 }, bac.rptContexte('#W4', c)); await attendre(); await bac.rptEnvoyer(); await attendre();
      test('écriture refusée avant l\'inscription de sa trace : trace retirée, jamais envoyée', (base.reports['#W4'] || []).length === 2 && bac.rptAttente().length === 0);
      // statut refusé d'un AUTRE enregistrement (direct) alors qu'une écriture plus ancienne attend : la trace de celle-ci attend toujours
      bac.offlineQueueAdd('commande', { id: '#W4' }, { ts: 7000 });
      bac.rptApresChangementDate('#W4', '2026-12-21', '2026-12-24', { ok: false, definitif: false, ecr: 7000 }, bac.rptContexte('#W4', c)); await attendre();
      c._syncRefus = { status: 400 }; await bac.rptEnvoyer(); await attendre();
      test('refus d\'un autre enregistrement direct : la trace de l\'écriture encore en file n\'est PAS retirée', bac.rptAttente().length === 1 && bac.rptAttente()[0].ecr === 7000);
      delete c._syncRefus;
    }
    {
      // ancienne trace liée (sans ecr) et trace d'une écriture précise, même commande, statut marqué refusé : seule l'ancienne suit l'ancienne règle
      const base = fausseBase(); base.etat = 'ok';
      const { bac } = nouveauBac({ role: 'admin', base }); avecFile(bac);
      const c = CMD({ id: '#W5', statut: 'reporté', date: '2026-12-14' }); bac.commandes = [c];
      bac.offlineQueueAdd('commande', { id: '#W5' }, { ts: 8000 });
      bac.rptAttenteEcrire([{ cmd: '#W5', e: bac.rptCreer('report', '2026-12-12', null, { role: 'admin', nom: '' }, null, null), lie: true },
        { cmd: '#W5', e: bac.rptCreer('date', '2026-12-14', '2026-12-18', { role: 'admin', nom: '' }, null, null), lie: true, ecr: 8000 }]);
      c._syncRefus = { status: 400 }; await bac.rptEnvoyer(); await attendre();
      const r5 = bac.rptAttente();
      test('mélange ancienne trace liée / trace d\'écriture : le refus marqué retire l\'ancienne, JAMAIS celle de l\'écriture encore en file', r5.length === 1 && r5[0].ecr === 8000, r5);
      delete c._syncRefus;
    }
    // ── raccordements de la page ──
    {
      const sv = extraireFonction('async function sbSaveCommande(cmd, oqCtx)');
      test('sbSaveCommande : l\'identifiant de l\'écriture mise en file est rendu (ecr), hors ligne et erreur passagère', (sv.match(/ecr: _ecr/g) || []).length >= 2 && /var _ecr = offlineQueueAdd\('commande', cmd, oqCtx\)/.test(sv));
      const fl = extraireFonction('async function offlineQueueFlush()');
      test('rejeu de la file : refus définitif → rptStatutRefuseDiffere(commande, date de version de CETTE écriture)', /rptStatutRefuseDiffere\(item\.data\.id, _ctx\.ts\)/.test(fl));
      const os = extraireFonction('function oqSucces(type, data, tsV, r)');
      test('oqSucces : écriture de commande acceptée → traces de cette écriture (et des plus anciennes qu\'elle remplace) libérées', /rptEcritureAcceptee\(/.test(os));
    }
  }
  // ═════════════════════════════════════════════════════════════════════════════════
  console.log('\n18. AVIS chatgpt-review SUR 849c41d (retour 7) : PREUVE d\'ordre exigée ; écriture au résultat INCERTAIN gardée et signalée');
  {
    const AUJ = '2026-12-12', MAINT = H('2026-12-12T20:00:00Z');
    const { bac: p } = nouveauBac({ role: 'admin' });
    const R = (o) => Object.assign({ id: 'r1', type: 'report', de: '2026-12-12', vers: null, tournee: 'T12', quand: '2026-12-12T10:00:00Z', avant: '2026-12-12' }, o || {});
    const D = (id, de, vers, o) => Object.assign({ id, type: 'date', de, vers, quand: '2026-12-12T11:00:00Z' }, o || {});
    const c16 = CMD({ statut: 'reporté', date: '2026-12-16' });
    // ── point 1 : une date seule (sans trace de changement) ne suffit jamais ──
    test('point 1 : ancienne date arrivée tard (≠ avant), SANS trace, report AVEC ordre de la base → l\'alerte RESTE', p.rptEtat(c16, [R({ ordre: 1 })], AUJ, MAINT).niveau === 'a_fixer');
    test('point 1 : même chose SANS ordre de la base (ancienne trace) → l\'alerte RESTE', p.rptEtat(c16, [R()], AUJ, MAINT).niveau === 'a_fixer');
    test('point 1 : même chose avec un report en attente sur l\'appareil → l\'alerte RESTE', p.rptEtat(c16, [R({ __attente: 1 })], AUJ, MAINT).niveau === 'a_fixer');
    test('point 1 : « Fixer la date » (confirmation tracée, ordonnée après le report) → fixée', p.rptEtat(c16, [R({ ordre: 1 }), D('c', '2026-12-16', '2026-12-16', { ordre: 2 })], AUJ, MAINT).niveau === null);
    test('point 1 : changement de date tracé APRÈS le report (12 → 16) → fixée', p.rptEtat(c16, [R({ ordre: 1 }), D('d', '2026-12-12', '2026-12-16', { ordre: 2 })], AUJ, MAINT).niveau === null);
    test('point 1 : changement tracé AVANT le report (ordre 1, report ordre 2) → PAS fixée', p.rptEtat(c16, [D('d', '2026-12-12', '2026-12-16', { ordre: 1 }), R({ ordre: 2 })], AUJ, MAINT).niveau === 'a_fixer');
    test('point 1 : sans ordres, changement mis en file APRÈS le report sur le même appareil → fixée', p.rptEtat(c16, [R({ __attente: 1 }), D('d', '2026-12-12', '2026-12-16', { __attente: 2 })], AUJ, MAINT).niveau === null);
    test('point 1 : date tracée après le report mais la commande porte une AUTRE date → PAS fixée', p.rptEtat(c16, [R({ ordre: 1 }), D('d', '2026-12-12', '2026-12-15', { ordre: 2 })], AUJ, MAINT).niveau === 'a_fixer');
    // reports successifs 12 → 14 → 17
    const succ = [R({ ordre: 1 }), D('d1', '2026-12-12', '2026-12-14', { ordre: 2 }), R({ id: 'r2', de: '2026-12-14', avant: '2026-12-14', tournee: 'T14', ordre: 3 })];
    const c14 = CMD({ statut: 'reporté', date: '2026-12-14' });
    test('reports successifs : 2e report (depuis le 14) sans nouvelle décision → alerte « date à fixer »', p.rptEtat(c14, succ, AUJ, MAINT).niveau === 'a_fixer');
    test('reports successifs : destination du 1er report = 14 (changement tracé)', p.rptDestination(succ, succ[0], c14) === '2026-12-14');
    const succ2 = succ.concat([D('d2', '2026-12-14', '2026-12-17', { ordre: 4 })]);
    const c17 = CMD({ statut: 'reporté', date: '2026-12-17' });
    test('reports successifs : nouvelle date tracée après le 2e report (14 → 17) → fixée, destination du 2e = 17', p.rptEtat(c17, succ2, AUJ, MAINT).niveau === null && p.rptDestination(succ2, succ2[2], c17) === '2026-12-17');
    const sansDate = [R({ ordre: 1 }), R({ id: 'r2', de: '2026-12-14', avant: '2026-12-12', tournee: 'T14', ordre: 2 })];
    test('reports successifs sans trace de date : destination du 1er = jour du report suivant (preuve tracée)', p.rptDestination(sansDate, sansDate[0], c14) === '2026-12-14');
    test('rptDestination : date de la commande SANS trace → pas de destination (avec ordre)', p.rptDestination([R({ ordre: 1 })], R({ ordre: 1 }), c16) === null);
    test('rptDestination : date de la commande SANS trace → pas de destination (sans ordre)', p.rptDestination([R()], R(), c16) === null);
    test('rptDateDecideeApres : plus jamais vrai sans trace (fonction gardée, toujours fausse)', typeof p.rptDateDecideeApres !== 'function' || p.rptDateDecideeApres([R({ ordre: 1 })], R({ ordre: 1 }), c16) === false);

    // ── point 2 : écriture perdue, résultat inconnu (rechargement) ──
    const avecFile = (bac) => {
      vm.runInContext('var _oqDernierSucces = {}; var _oqFlushEnCours = false; function oqEcrire() { return true; }', bac);
      for (const f of ['function oqRoleCourant()', 'function oqGenreProduit(r)', 'function oqCle(it)', 'function oqDedoublonner(file)', 'function offlineQueueAdd(type, data, oqCtx)', 'function oqIndicateur()', 'function oqSucces(type, data, tsV, r)']) vm.runInContext(extraireFonction(f), bac);
    };
    const scenario = async (id, plus) => {
      const base = fausseBase(); base.etat = 'ok'; base.lignes = {};
      const L = nouveauBac({ role: 'admin', base }); avecFile(L.bac);
      const c = CMD(Object.assign({ id, statut: 'en-attente', date: '2026-12-14' }, plus || {})); L.bac.commandes = [c];
      L.bac.offlineQueueAdd('commande', { id }, { ts: 1000 });
      L.bac.rptApresChangementDate(id, '2026-12-14', '2026-12-18', { ok: false, definitif: false, ecr: 1000 }, L.bac.rptContexte(id, c)); await attendre();
      // rechargement : la file de la commande est perdue, la mémoire de la page aussi (RPT_ECR) ; la trace reste sur l'appareil
      L.bac.offlineQueue = []; L.bac.RPT_ECR = {};
      return Object.assign(L, { c });
    };
    {
      const { bac, base, els } = await scenario('#U1');
      base.lignes['#U1'] = { id: '#U1', statut: 'en-attente', date_livraison: '2026-12-14' }; // la base ne reflète PAS l'écriture
      await bac.rptEnvoyer(); await attendre();
      const x = bac.rptAttente();
      test('point 2 : écriture inconnue, commande NON marquée refusée, base sans la nouvelle date → trace GARDÉE, NON envoyée', x.length === 1 && !(base.reports['#U1'] || []).length && (base.rpcRecus || []).length === 0, x);
      test('… signalée sur la fiche (raison « résultat incertain »)', /incertain/i.test(Object.values(bac.rptEchecsDe('#U1')).join(' ')), bac.rptEchecsDe('#U1'));
      test('… marque durable sur l\'entrée de l\'appareil (survit au rechargement)', !!x[0].incertain);
      bac.renderDashReports(); const h = els['dash-reports'].innerHTML;
      test('… signalée au tableau de bord du bureau (encadré)', /résultat incertain/i.test(h) && /#U1/.test(h), h);
      bac.role = 'livreur'; bac.livNom = 'RANOU'; bac.renderDashReports();
      test('… rien en session livreur', els['dash-reports'].innerHTML === '');
      bac.role = 'admin'; bac.livNom = '';
      // la base reflète maintenant l'écriture (date de la commande = nouvelle date de la trace) → envoyée
      base.lignes['#U1'].date_livraison = '2026-12-18';
      await bac.rptEnvoyer(); await attendre();
      test('point 2 : la base reflète l\'écriture (date = nouvelle date de la trace) → trace ENVOYÉE, signalement retiré', (base.reports['#U1'] || []).length === 1 && bac.rptAttente().length === 0 && Object.keys(bac.rptEchecsDe('#U1')).length === 0);
    }
    {
      const { bac, base } = await scenario('#U2');
      base.lignes['#U2'] = { id: '#U2', statut: 'en-attente', date_livraison: '2026-12-14' };
      bac.commandes[0]._syncRefus = { status: 400 }; // commande marquée refusée sur l'appareil (un AUTRE enregistrement) : pas une preuve
      await bac.rptEnvoyer(); await attendre();
      test('point 2 : commande marquée refusée mais refus de CETTE écriture non établi → trace GARDÉE et signalée (jamais supprimée)', bac.rptAttente().length === 1 && !!bac.rptAttente()[0].incertain);
      delete bac.commandes[0]._syncRefus;
      bac.rptStatutRefuseDiffere('#U2', 1000); // refus établi de cette écriture (rejeu)
      test('point 2 : refus ÉTABLI de cette écriture → trace retirée', bac.rptAttente().length === 0);
    }
    {
      const { bac, base } = await scenario('#U3');
      base.etat = 'panne';
      await bac.rptEnvoyer(); await attendre();
      test('point 2 : vérification impossible (coupure) → trace gardée', bac.rptAttente().length === 1);
      base.etat = 'ok'; // ligne absente de la base (commande inconnue) : rien d'établi
      await bac.rptEnvoyer(); await attendre();
      test('point 2 : ligne absente de la base → trace gardée et signalée', bac.rptAttente().length === 1 && !!bac.rptAttente()[0].incertain);
      bac.oqSucces('commande', { id: '#U3' }, 1000, null); await bac.rptEnvoyer(); await attendre(); // acceptation établie (mémoire)
      test('point 2 : acceptation établie ensuite → envoyée', (base.reports['#U3'] || []).length === 1 && bac.rptAttente().length === 0);
    }
    {
      // report du bureau (statut « reporté ») : la base reflète l'écriture si la commande y est « reporté »
      const base = fausseBase(); base.etat = 'ok'; base.lignes = {};
      const { bac } = nouveauBac({ role: 'admin', base }); avecFile(bac);
      const c = CMD({ id: '#U4', statut: 'en-attente', date: '2026-12-14' }); bac.commandes = [c];
      bac.offlineQueueAdd('commande', { id: '#U4' }, { ts: 1000 });
      bac.rptApresStatutBureau(Object.assign({}, c), 'en-attente', 'reporté', { ok: false, definitif: false, ecr: 1000 }, bac.rptContexte('#U4', c)); await attendre();
      bac.offlineQueue = []; bac.RPT_ECR = {};
      base.lignes['#U4'] = { id: '#U4', statut: 'en-attente', date_livraison: '2026-12-14' };
      await bac.rptEnvoyer(); await attendre();
      test('point 2 : report du bureau, statut pas « reporté » dans la base → gardé', bac.rptAttente().length === 1);
      base.lignes['#U4'].statut = 'reporté';
      await bac.rptEnvoyer(); await attendre();
      test('point 2 : statut « reporté » dans la base → envoyé', (base.reports['#U4'] || []).length === 1 && bac.rptAttente().length === 0);
    }
  }
  // ═════════════════════════════════════════════════════════════════════════════════
  console.log('\n19. AVIS chatgpt-review SUR e057417 (retour 8, point 2) : lecture des traces par IDENTIFIANT, mémoire jamais appauvrie');
  {
    const T = (id) => [{ id: 't' + id, type: 'report', de: '2026-12-12', vers: null, quand: '2026-12-12T18:00:00Z', ordre: 1 }];
    const prep = (n) => { const bp = fausseBase(); bp.etat = 'ok'; bp.maxLignes = 2; for (let i = 1; i <= n; i++) bp.reports['#Q' + i] = T(i); const B = nouveauBac({ role: 'admin', base: bp }); B.bac.RPT_PAGE = 2; return { bp, B }; };
    {
      // commande AVANT le curseur supprimée pendant la lecture (avec un décalage, la ligne suivante était sautée)
      const { bp, B } = prep(5);
      bp.apresPage = (off) => { if (off !== 0) return; bp.apresPage = null; delete bp.reports['#Q1']; };
      await B.bac.rptCharger(true); await attendre();
      test('ligne AVANT le curseur retirée pendant la lecture : aucune ligne suivante sautée (#Q3 lue)', [2, 3, 4, 5].every((i) => B.bac.rptTraces('#Q' + i).length === 1), [2, 3, 4, 5].map((i) => B.bac.rptTraces('#Q' + i).length));
    }
    {
      // commande AVANT le curseur qui reçoit sa PREMIÈRE trace pendant la lecture : rien sauté, rien en double, mémoire non appauvrie
      const { bp, B } = prep(5);
      bp.apresPage = (off) => { if (off !== 0) return; bp.apresPage = null; bp.reports['#Q0'] = T(0); B.bac.rptDepuisLigne({ id: '#Q0', reports: T(0) }); };
      await B.bac.rptCharger(true); await attendre();
      test('1re trace d\'une commande AVANT le curseur pendant la lecture : les 5 lignes lues une fois, la nouvelle (temps réel) gardée', [0, 1, 2, 3, 4, 5].every((i) => B.bac.rptTraces('#Q' + i).length === 1));
      test('… les pages suivantes partent du dernier identifiant lu (id=gt)', (bp.urlsPages || []).slice(1).every((u) => /id=gt\./.test(u)) && (bp.urlsPages || []).length >= 3);
    }
    {
      // mémoire connue (trace d'une commande lue avant) + lecture interrompue : rien remplacé, rien perdu ; pages lues fusionnées
      const { bp, B } = prep(5);
      await B.bac.rptCharger(true); await attendre();
      bp.reports['#Q1'] = T(1).concat([{ id: 'n1', type: 'date', de: '2026-12-12', vers: '2026-12-15', quand: '2026-12-12T19:00:00Z', ordre: 2 }]);
      delete bp.reports['#Q5']; bp.pannePage = 2;
      await B.bac.rptCharger(true); await attendre();
      test('erreur réseau à mi-lecture : mémoire NON remplacée (#Q5 gardée), page déjà lue fusionnée (#Q1 : 2 entrées)', B.bac.rptTraces('#Q5').length === 1 && B.bac.rptTraces('#Q1').length === 2 && B.bac.RPT_COLONNE === true);
      bp.pannePage = 0; await B.bac.rptCharger(true); await attendre();
      test('lecture relancée complète : mémoire FUSIONNÉE (rien de connu perdu, traces en ajout seul)', B.bac.rptTraces('#Q1').length === 2 && B.bac.rptTraces('#Q5').length === 1);
    }
    {
      const { bp, B } = prep(0);
      B.bac.RPT_TRACES = { '#Z': T('z') };
      await B.bac.rptCharger(true); await attendre();
      test('base sans aucune trace (page vide) : lecture complète, colonne présente, mémoire gardée', B.bac.RPT_COLONNE === true && B.bac.rptTraces('#Z').length === 1 && bp.pagesLues === 1);
    }
    {
      const { bp, B } = prep(1); bp.maxLignes = 0; B.bac.RPT_PAGE = 1000;
      await B.bac.rptCharger(true); await attendre();
      test('une seule page : lue, puis page vide = fin', B.bac.rptTraces('#Q1').length === 1 && bp.pagesLues === 2);
    }
    {
      // serveur qui ignorerait le filtre id=gt : la même page revient → identifiant déjà lu → lecture arrêtée (pas de boucle), mémoire gardée
      const { bp, B } = prep(4);
      B.bac.RPT_TRACES = { '#Z': T('z') }; bp.ignorerGt = true;
      await B.bac.rptCharger(true); await attendre();
      test('identifiant déjà lu (doublon) : lecture arrêtée sans boucle, mémoire non remplacée', bp.pagesLues <= 3 && B.bac.rptTraces('#Z').length === 1 && B.bac.rptTraces('#Q1').length === 1);
    }
    {
      const { bac } = nouveauBac();
      const src = String(bac.rptLireToutesLesTraces);
      test('plus aucune lecture par décalage dans le module (offset)', !/offset=/.test(src) && /id=gt\./.test(src) && /order=id\.asc/.test(src));
    }
  }
  console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + ko + ' échec(s)');
  process.exit(ko ? 1 : 0);
})().catch((e) => { console.error('ERREUR DU BANC :', e && e.stack || e); console.log('\nRÉSULTAT : ' + ok + ' réussis, ' + (ko + 1) + ' échec(s)'); process.exit(1); });
