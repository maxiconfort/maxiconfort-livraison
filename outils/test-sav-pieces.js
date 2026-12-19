// SAV « Pièces / dépannage » (v7.5.237) : les pièces entrent dans le chargement du livreur, sans aucune ligne de commande (aucun stock déduit).
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' ' + JSON.stringify(d) : '')); } };
const i = html.indexOf('function calculerProgressionChargement(t) {'), j = html.indexOf('\n}\n', i) + 3;
const src = html.slice(i, j);
function prog(cmds, chargements) {
  const f = new Function('commandes', 'chargements', 'findCmdForStop', 'dropActif', src + '\nreturn calculerProgressionChargement;');
  return f(cmds, chargements || {}, (s) => cmds.find((c) => c.id === s.cmdId), false)({ stops: cmds.map((c) => ({ cmdId: c.id })) });
}
let p = prog([{ id: '#SAV1000001', origine: 'SAV - Pièces / dépannage', produit: 'PIÈCES SAV — Lattes sommier 90x190 ×2', lignes: [], client: 'Client fictif' }]);
test('SAV Pièces sans lignes : compté « à charger » (1 produit, 0 chargé)', p.total === 1 && p.charges === 0 && p.manquants.length === 1 && /Lattes/.test(p.manquants[0].produit), p);
p = prog([{ id: '#SAV1000001', origine: 'SAV - Pièces / dépannage', produit: 'PIÈCES SAV — Lattes', lignes: [], client: 'X' }], { '#SAV1000001': { 0: { charge: true } } });
test('… une fois coché : chargé', p.total === 1 && p.charges === 1, p);
p = prog([{ id: '#SAV1000002', origine: 'SAV - Reprise', produit: 'Reprise — LATTES SOMMIER', lignes: [], client: 'X' }]);
test('SAV Reprise sans lignes (rien à charger : on reprend) : comportement d\'avant, NON compté', p.total === 0, p);
p = prog([{ id: '#2001', produit: 'Matelas', qte: 1, client: 'X' }]);
test('commande sans champ lignes : ligne de repli comme avant', p.total === 1, p);
p = prog([{ id: '#2002', lignes: [{ produit: 'Matelas', qte: 1 }, { produit: 'Sommier', qte: 1 }], client: 'X' }]);
test('commande à lignes : inchangée (2 lignes)', p.total === 2, p);
test('écran : 5e type, champ des pièces, lignes de commande vides (aucune déduction de stock)', /data-type="pieces"/.test(html) && /id="sav-pieces-liste"/.test(html) && /type === 'pieces' \? 'Pièces \/ dépannage'/.test(html) && !/type === 'pieces'[^\n]*lignes\.push/.test(html));
test('libellé « PIÈCES SAV — … » et origine « SAV - Pièces / dépannage »', /'PIÈCES SAV — ' \+ produitLabel/.test(html) && /origineLabel = 'SAV - ' \+ typeLabel/.test(html));
test('alerte rouge « NOUVEAU À CHARGER » quand le chargement du matin est déjà validé', /NOUVEAU À CHARGER/.test(html) && /sasEstDeverrouille\(t\.id\) && prog\.manquants\.length/.test(html));
test('la liste se rouvre sans blocage (bouton « Fermer »), seulement pour un livreur hors aperçu', /sasAfficher\(t, true\)/.test(html) && /id="sas-btn-fermer"/.test(html) && /LV_APERCU_ACTIF && typeof sasEstDeverrouille/.test(html));
test('masquage de l\'adresse du client suivant : aucun code d\'affichage d\'adresse touché par ce changement', !/NOUVEAU À CHARGER[^\n]*adresse/.test(html));
// ── Parcours exécutés pour de bon (fonctions extraites du fichier de l'appli, DOM simulé) ──
function extraire(nom) { const a = html.indexOf('function ' + nom + '('); const s = html.lastIndexOf('async function ' + nom + '(', a + 20) === a - 6 ? a - 6 : a; const b = html.indexOf('\n}\n', a) + 3; return html.slice(s, b); }
function el(extra) { return Object.assign({ style: {}, innerHTML: '', value: '' }, extra || {}); }
// 1) le produit à reprendre n'entre jamais dans une livraison de pièces / un oubli
const savReprisPourType = new Function(extraire('savReprisPourType') + '\nreturn savReprisPourType;')();
test('changement de type : produit à reprendre saisi puis « Pièces » → ignoré', savReprisPourType('pieces', 'Matelas HS') === '' && savReprisPourType('oubli', 'Matelas HS') === '');
test('… mais conservé pour échange / reprise / remboursement', savReprisPourType('echange', ' Matelas HS ') === 'Matelas HS' && savReprisPourType('reprise', 'X') === 'X' && savReprisPourType('remboursement', 'X') === 'X');
// 2) savSelectType('pieces') : champ pièces visible, produit à reprendre et produit livré masqués
{ const els = { 'sav-livre-wrap': el(), 'sav-repris-wrap': el(), 'sav-frais-wrap': el(), 'sav-rembourse-wrap': el(), 'sav-pieces-wrap': el(), 'sav-echange-wrap': el() };
  const doc = { getElementById: (id) => els[id] || null, querySelectorAll: () => [] };
  const f = new Function('document', '_savTypeSelected', extraire('savSelectType') + '\nreturn savSelectType;');
  const sel = f(doc, null); sel('echange'); const apresEchange = els['sav-pieces-wrap'].style.display; sel('pieces');
  test('type « Pièces » : champ des pièces affiché, produit à reprendre et produit livré masqués', apresEchange === 'none' && els['sav-pieces-wrap'].style.display === 'block' && els['sav-repris-wrap'].style.display === 'none' && els['sav-livre-wrap'].style.display === 'none', Object.fromEntries(Object.entries(els).map(([k, v]) => [k, v.style.display])));
  sel('reprise'); test('retour à « Reprise » : champ des pièces recaché', els['sav-pieces-wrap'].style.display === 'none' && els['sav-repris-wrap'].style.display === 'block'); }
// 3) bandeau rouge, réouverture sans blocage, fermeture
{ const banner = el(); const cmd = { id: '#SAV1000001', origine: 'SAV - Pièces / dépannage', produit: 'PIÈCES SAV — Lattes sommier ×2', lignes: [], client: 'X' };
  const T = { id: 'T1', statut: 'en-cours', stops: [{ cmdId: cmd.id }] };
  const base = { document: { getElementById: (id) => id === 'lv-chargement-banner' ? banner : null }, tournees: [T], currentLvTourneeId: 'T1', arrEsc: (s) => String(s), mxe: null };
  const prog = new Function('commandes', 'chargements', 'findCmdForStop', 'dropActif', extraire('calculerProgressionChargement') + '\nreturn calculerProgressionChargement;')([cmd], {}, (s) => cmd, false);
  const maj = (deverrouille) => new Function('document', 'tournees', 'currentLvTourneeId', 'calculerProgressionChargement', 'sasEstDeverrouille', 'arrEsc', extraire('mettreAJourCompteurGlobalChargement') + '\nreturn mettreAJourCompteurGlobalChargement;')(base.document, [T], 'T1', prog, () => deverrouille, base.arrEsc);
  maj(true)(); test('chargement déjà validé + pièce non cochée : bandeau ROUGE nommant la pièce', /NOUVEAU À CHARGER/.test(banner.innerHTML) && /Lattes sommier/.test(banner.innerHTML) && /A32D2D/.test(banner.style.border), banner.innerHTML);
  maj(false)(); test('chargement pas encore validé : bandeau orange habituel (pas d\'alerte rouge)', !/NOUVEAU À CHARGER/.test(banner.innerHTML) && /restant/.test(banner.innerHTML), banner.innerHTML);
  // réouverture
  let ouvert = null; const alerts = [];
  const detail = new Function('tournees', 'currentLvTourneeId', 'calculerProgressionChargement', 'role', 'LV_APERCU_ACTIF', 'sasEstDeverrouille', 'sasAfficher', 'toast', 'alert', extraire('afficherDetailChargement') + '\nreturn afficherDetailChargement;');
  detail([T], 'T1', prog, 'livreur', false, () => true, (t, r) => { ouvert = r; }, () => {}, (m) => alerts.push(m))();
  test('livreur, chargement validé : le toucher ROUVRE la liste (mode réouvert)', ouvert === true && alerts.length === 0, { ouvert, alerts });
  ouvert = null; detail([T], 'T1', prog, 'livreur', true, () => true, (t, r) => { ouvert = r; }, () => {}, (m) => alerts.push(m))();
  test('aperçu d\'une autre journée : jamais la liste plein écran (simple alerte)', ouvert === null && alerts.length === 1, { ouvert, alerts });
  // fermeture sans blocage : bouton « Fermer » visible seulement en réouverture ; sasCacher le ferme
  const sas = el(), fer = el(); const els = { 'lv-sas-chargement': sas, 'sas-btn-fermer': fer };
  const doc = { getElementById: (id) => els[id] || null, body: { style: {} } };
  const afficher = new Function('document', 'sasGenererListe', extraire('sasAfficher') + '\nreturn sasAfficher;')(doc, () => {});
  afficher(T, true); const reouvert = fer.style.display + '|' + sas.style.display; afficher(T, false); const normal = fer.style.display;
  test('réouverture : bouton « Fermer » affiché ; ouverture du matin : bouton caché (le sas reste obligatoire)', reouvert === 'block|block' && normal === 'none', { reouvert, normal });
  const cacher = new Function('document', extraire('sasCacher') + '\nreturn sasCacher;')(doc); cacher();
  test('« Fermer » : la liste se ferme (pas de blocage en pleine tournée)', sas.style.display === 'none' && doc.body.style.overflow === ''); }
console.log('\n' + ok + ' OK, ' + ko + ' échec(s)'); process.exit(ko ? 1 : 0);
