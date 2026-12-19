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
console.log('\n' + ok + ' OK, ' + ko + ' échec(s)'); process.exit(ko ? 1 : 0);
