// Aperçu HORS LIGNE des 4 écrans du suivi des reports (tournée du 12, tournée du 14, fiche commande, alerte du tableau de bord).
// Usage : node outils/apercu-reports/generer-apercu.js  →  écrit outils/apercu-reports/apercu-reports.html
// Les morceaux propres au suivi (pastilles, lignes « reporté au … », section de la fiche, bandeau d'alertes) sont produits par le
// VRAI code du bloc RPT de maxiconfort-v7.html ; l'habillage autour (cartes, couleurs) est une imitation simplifiée de l'appli.
// Données FICTIVES uniquement (dépôt public). Aucune connexion.
const fs = require('fs'), path = require('path'), vm = require('vm');
const racine = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(racine, 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
const i = html.indexOf('// ── RPT-DEBUT'), j = html.indexOf('// RPT-FIN', i);
if (i < 0 || j < 0) throw new Error('bloc RPT introuvable');
const bac = { console, Math, Date, JSON, String, Array, Object, Number, isNaN, parseInt, parseFloat, Promise };
vm.createContext(bac); vm.runInContext(html.slice(i, j), bac);

const T12 = { id: 'T-12', date: '2026-12-12', livreur: 'RANOU' }, T14 = { id: 'T-14', date: '2026-12-14', livreur: 'RANOU' };
const par = (role, nom) => ({ role, nom });
const cmds = {
  '#5001': { id: '#5001', client: 'Client Alpha', statut: 'reporté', date: '2026-12-12' },
  '#5002': { id: '#5002', client: 'Client Bravo', statut: 'reporté', date: '2026-12-12' },
  '#5003': { id: '#5003', client: 'Client Charlie', statut: 'livré', date: '2026-12-12' },
  '#5004': { id: '#5004', client: 'Client Delta', statut: 'reporté', date: '2026-12-14' },
  '#5005': { id: '#5005', client: 'Client Écho', statut: 'en-attente', date: '2026-12-14' },
  '#5006': { id: '#5006', client: 'Client Fox', statut: 'en-attente', date: '2026-12-11' },
};
const traces = {
  '#5001': [{ id: 'a', type: 'report', de: '2026-12-12', vers: null, tournee: 'T-12', quand: '2026-12-12T16:40:00', par: par('livreur', 'RANOU') }],
  '#5002': [{ id: 'b', type: 'report', de: '2026-12-12', vers: '2026-12-16', tournee: 'T-12', quand: '2026-12-12T17:05:00', par: par('livreur', 'RANOU') }],
  '#5004': [{ id: 'd1', type: 'report', de: '2026-12-12', vers: null, tournee: 'T-12', quand: '2026-12-12T15:10:00', par: par('livreur', 'RANOU') },
            { id: 'd2', type: 'date', de: '2026-12-12', vers: '2026-12-14', quand: '2026-12-12T18:22:00', par: par('collab', '') }],
  '#5005': [{ id: 'e0', type: 'report', de: '2026-12-09', vers: null, tournee: 'T-09', quand: '2026-12-09T15:00:00', par: par('admin', '') },
            { id: 'e1', type: 'date', de: '2026-12-09', vers: '2026-12-12', quand: '2026-12-09T18:00:00', par: par('admin', '') },
            { id: 'e2', type: 'absent', de: '2026-12-12', vers: null, tournee: 'T-12b', quand: '2026-12-12T14:00:00', par: par('livreur', 'RANOU') },
            { id: 'e3', type: 'date', de: '2026-12-12', vers: '2026-12-14', quand: '2026-12-12T19:00:00', par: par('admin', '') }],
  '#5006': [{ id: 'f0', type: 'report', de: '2026-12-08', vers: null, tournee: 'T-08', quand: '2026-12-08T15:00:00', par: par('livreur', 'RANOU') },
            { id: 'f1', type: 'date', de: '2026-12-08', vers: '2026-12-11', quand: '2026-12-08T18:00:00', par: par('admin', '') }],
};
const tr = (id) => traces[id] || [];
// Le 12 au soir (fiche, tournées) et le 13 à 19 h (tableau de bord : relance 24 h, date passée)
const AUJ12 = '2026-12-12', MAINT12 = Date.parse('2026-12-12T21:00:00');
const AUJ13 = '2026-12-13', MAINT13 = Date.parse('2026-12-13T19:00:00');

const carte = (t, s) => {
  const c = cmds[s.cmdId];
  const coul = { 'reporté': '#7F77DD', 'absent': '#E53E3E', 'livré': '#2F9E5B', 'en-attente': '#888' }[s.statut] || '#888';
  return '<div class="stop"><div class="l1"><strong>' + bac.rptEsc(s.client) + '</strong><span class="bdg" style="background:' + coul + '">' + s.statut + '</span></div>' +
    bac.rptPastilleHtml(bac.rptPastilleArret(t, s, c, tr(s.cmdId))) + '<div class="iline">' + bac.rptEsc(s.cmdId) + ' · Matelas fictif</div></div>';
};
// Tournée du 12 : Alpha (reporté, sans date), Bravo (reporté, le client propose le 16), Charlie (livré) ; Delta est parti au 14 (fantôme)
const stops12 = [{ cmdId: '#5001', client: 'Client Alpha', statut: 'reporté' }, { cmdId: '#5002', client: 'Client Bravo', statut: 'reporté', reportAu: '2026-12-16' }, { cmdId: '#5003', client: 'Client Charlie', statut: 'livré' }];
T12.stops = stops12;
const ecran1 = stops12.map((s) => carte(T12, s)).join('') + bac.rptFantomesHtml(bac.rptFantomes(T12, Object.values(cmds), tr));
// Tournée du 14 : Delta (vient du 12), Écho (2e report)
const stops14 = [{ cmdId: '#5004', client: 'Client Delta', statut: 'en-attente' }, { cmdId: '#5005', client: 'Client Écho', statut: 'en-attente' }];
T14.stops = stops14;
const ecran2 = stops14.map((s) => carte(T14, s)).join('');
const ecran3 = bac.rptFicheHtml(cmds['#5004'], tr('#5004'), AUJ12, MAINT12, {}) + bac.rptFicheHtml(cmds['#5001'], tr('#5001'), AUJ12, MAINT12, { attente: { a: true } });
const ecran4 = bac.rptAlertesHtml(bac.rptAlertes(Object.values(cmds), tr, AUJ13, MAINT13), 'admin');

const page = '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Aperçu — suivi des reports</title><style>' +
  ':root{--bg:#F4F5F7;--brd:#E3E5EA;--brd2:#D0D4DC;--t2:#555;--t3:#888;--vd:#3C3489;--rd:#9B2C2C;--r:10px;--font:system-ui,sans-serif}' +
  'body{font-family:var(--font);background:#fff;color:#222;margin:20px;max-width:1100px}h2{margin:26px 0 8px;font-size:17px}' +
  '.grille{display:grid;grid-template-columns:1fr 1fr;gap:18px}.cadre{border:1px solid var(--brd2);border-radius:14px;padding:14px;background:#fff}' +
  '.stop{border:1px solid var(--brd);border-radius:10px;padding:10px 12px;margin-bottom:8px;background:#FAFAFB}.l1{display:flex;justify-content:space-between;align-items:center}' +
  '.bdg{color:#fff;border-radius:12px;padding:2px 8px;font-size:11px;font-weight:700}.iline{font-size:12px;color:var(--t2)}.psec{font-weight:800;font-size:13px;margin:10px 0 6px}' +
  '.btn{border:1px solid var(--brd2);border-radius:8px;padding:4px 8px;cursor:pointer}' +
  '</style></head><body><h1 style="font-size:20px">Aperçu — suivi des reports (données fictives)</h1>' +
  '<p style="color:#666;font-size:13px">Pastilles, lignes « reporté au … », fiche et bandeau produits par le vrai code du bloc RPT ; habillage simplifié. Tournées et fiche : le 12/12 au soir ; tableau de bord : le 13/12 à 19 h.</p>' +
  '<div class="grille"><div class="cadre"><h2>1. Tournée du 12/12 (T-12)</h2>' + ecran1 + '</div><div class="cadre"><h2>2. Tournée du 14/12 (T-14)</h2>' + ecran2 + '</div></div>' +
  '<div class="grille"><div class="cadre"><h2>3. Fiche commande (#5004 puis #5001)</h2>' + ecran3 + '</div><div class="cadre"><h2>4. Tableau de bord — alertes</h2>' + ecran4 + '</div></div>' +
  '</body></html>';
const sortie = path.join(__dirname, 'apercu-reports.html');
fs.writeFileSync(sortie, page);
console.log('Aperçu écrit : ' + sortie);
