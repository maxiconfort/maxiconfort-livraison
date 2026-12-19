// Événement « livré » vers Shopify (shopify-fulfill) : fonctions pures + garde-fous du code de la fonction.
const fs = require('fs'), path = require('path');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' ' + JSON.stringify(d) : '')); } };
(async () => {
  const m = await import(require('url').pathToFileURL(path.join(__dirname, '..', 'supabase', 'functions', '_shared', 'shopify-livre.ts')).href);
  test('éteint par défaut (secret absent, vide, « non »)', !m.evenementLivreActif(undefined) && !m.evenementLivreActif('') && !m.evenementLivreActif('non') && !m.evenementLivreActif('1'));
  test('allumé seulement par « oui »', m.evenementLivreActif('oui') && m.evenementLivreActif(' OUI '));
  test('expédition réussie non livrée : à marquer', JSON.stringify(m.expeditionsAMarquerLivrees([{ id: 11, status: 'success', shipment_status: null }])) === '["11"]');
  test('expédition en transit : à marquer', m.expeditionsAMarquerLivrees([{ id: 12, status: 'success', shipment_status: 'in_transit' }]).length === 1);
  test('déjà « delivered » : jamais deux fois (pas de doublon de mail)', m.expeditionsAMarquerLivrees([{ id: 13, status: 'success', shipment_status: 'delivered' }]).length === 0);
  test('expédition annulée ou en échec : jamais touchée', m.expeditionsAMarquerLivrees([{ id: 14, status: 'cancelled' }, { id: 15, status: 'failure' }]).length === 0);
  test('entrées illisibles : aucune expédition, pas d\'erreur', m.expeditionsAMarquerLivrees(undefined).length === 0 && m.expeditionsAMarquerLivrees('x').length === 0 && m.expeditionsAMarquerLivrees([null, {}]).length === 0);
  test('plusieurs expéditions : seules les non livrées', JSON.stringify(m.expeditionsAMarquerLivrees([{ id: 1, status: 'success', shipment_status: 'delivered' }, { id: 2, status: 'success' }])) === '["2"]');
  const src = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', 'shopify-fulfill', 'index.ts'), 'utf8').replace(/\r\n/g, '\n');
  test('la fonction ne poste l\'événement que si le secret l\'autorise', /if \(!EVENEMENT_LIVRE\) return \{[^}]*skip: 'evenement livre eteint'/.test(src));
  test('la fonction ne marque « livré » que pour une commande livrée dans l\'appli', /if \(cmd\?\.statut !== 'livré'\) return/.test(src));
  test('RANOU : toujours notify_customer faux (le SMS suffit), pas de mail doublon à la création', /notify = false;/.test(src));
  test('GLS : événement seulement si le suivi GLS confirme « livre »', /gls_livraison_etat !== 'livre'\) return/.test(src));
  test('événement posté via fulfillments/{id}/events.json avec status delivered', /fulfillments\/\$\{fid\}\/events\.json/.test(src) && /status: 'delivered'/.test(src));
  console.log('\n' + ok + ' OK, ' + ko + ' échec(s)'); process.exit(ko ? 1 : 0);
})();
