// SAV échange structuré (v7.5.236, migration 052) : calcul des montants (fonction pure extraite de l'appli) et branchements de l'écran.
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'maxiconfort-v7.html'), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, ko = 0;
const test = (n, c, d) => { if (c) { ok++; console.log('  OK    ' + n); } else { ko++; console.log('  ÉCHEC ' + n + (d !== undefined ? ' ' + JSON.stringify(d) : '')); } };
const i = html.indexOf('function savEchangeMontants'), j = html.indexOf('function savEchangeCalc', i);
const savEchangeMontants = new Function(html.slice(i, j) + '\nreturn savEchangeMontants;')();
let m = savEchangeMontants(259, 178.63, 39.90);
test('cas réel : 259 + 39,90 − 178,63 = 120,27 à encaisser', m.net === 120.27 && m.valide, m);
test('CA produit net 80,37 et frais 39,90 séparés', m.caProduit === 80.37 && m.frais === 39.9, m);
test('contrôle croisé : 400 − 178,63 + 259 + 39,90 = 520,27 (CA net du client)', Math.round((400 - 178.63 + 259 + 39.9) * 100) === 52027);
m = savEchangeMontants(100, 150, 0);
test('crédit supérieur au produit livré + frais : invalide (passer par « Remboursement »)', m.valide === false, m);
m = savEchangeMontants(0.1 + 0.2, 0, 0);
test('arrondi au centime sans erreur de flottant', m.net === 0.3, m);
m = savEchangeMontants(259, 0, 0);
test('échange sans crédit ni frais : net = prix du produit', m.net === 259 && m.caProduit === 259, m);
test('écran : bloc échange, calcul, enregistrement par la base, ajustement de CA', /id="sav-echange-wrap"/.test(html) && /savEchangeCalc\(\)/.test(html) && /liv_sav_echange_enregistrer/.test(html) && /liv_sav_ajustement/.test(html) && /liv_sav_retour_stock/.test(html));
test('le net à encaisser est recalculé à la création (jamais pris tel quel)', /_echMontants = savEchangeMontants\(prod\.prix, _echCredit, _echPort\)/.test(html) && /frais = _echMontants\.net/.test(html));
test('sans la migration 052 : la commande SAV reste créée, détail gardé en attente avec avertissement', /migration 052 pas encore appliquée/.test(html));
test('caCompte inchangée : un SAV n\'entre jamais dans « CA période » (ajustement affiché à part)', /function caCompte\(c\) \{ return !!c && c\.statut === 'livré' && !caEstSAV\(c\); \}/.test(html) && /fin-sav-ajust/.test(html));
test('ajustement visible de l\'administrateur seulement', /role !== 'admin'\) \{ el\.innerHTML = ''/.test(html));
test('retour en stock : confirmation puis fonction de la base (une fois)', /confirm\('Remettre en stock le produit repris/.test(html) && /dropRpc\('liv_sav_retour_stock'/.test(html));
const iv = html.indexOf('function savEchVerdict'), jv = html.indexOf('async function savEchangesRejouer', iv);
const verdict = new Function(html.slice(iv, jv) + '\nreturn savEchVerdict;')();
test('file d\'attente : réseau coupé, 5xx, commande pas encore arrivée, migration absente = on réessaie', verdict({ reseau: true }) === 'attente' && verdict({ statut: 503, httpOk: false }) === 'attente'
  && verdict({ statut: 200, httpOk: true, corps: { ok: false, erreur: 'sav_introuvable' } }) === 'attente' && verdict({ absente: true }) === 'attente');
test('file d\'attente : enregistré = ok ; refus définitif (montant incohérent…) = refus', verdict({ httpOk: true, corps: { ok: true } }) === 'ok' && verdict({ httpOk: true, corps: { ok: false, erreur: 'montant_incoherent' } }) === 'refus');
test('un échange sans crédit ni frais est aussi enregistré (structuré pour tout échange)', /var _echStruct = \(type === 'echange'\);/.test(html));
test('le détail est gardé sur l\'appareil avant l\'envoi et rejoué (réseau, minuterie)', /savEchFileAjouter\(_echParams\)/.test(html) && /addEventListener\('online'/.test(html) && /setInterval\(function\(\)\{ if \(savEchFileLire\(\)\.length\)/.test(html));
test('file : ajout relit la file courante, stockage refusé détecté (alerte avec les chiffres à noter)', /function savEchFileAjouter\(params\) \{ var l = savEchFileLire\(\)/.test(html) && /return true; \} catch \(e\) \{ return false; \}/.test(html) && /NOTER ET À RESAISIR/.test(html));
test('file : retrait CIBLÉ (jamais d\'écrasement par un ancien instantané), boucle jusqu\'à épuisement', /function savEchFileRetirer\(cmd\)/.test(html) && /for \(var tour = 0; tour < 50; tour\+\+\)/.test(html) && !/savEchFileEcrire\(reste\)/.test(html));
test('file : refus définitif GARDÉ et marqué, avec « Réessayer » / « Abandonner » dans les finances', /savEchFileMarquerRefus\(cible\.p_cmd_sav, m\)/.test(html) && /savEchFileReprendre\(/.test(html) && /savEchFileAbandonner\(/.test(html));
test('calcul d\'échange limité au type échange (livraison oubliée : frais saisis intacts)', /_savTypeSelected !== 'echange'\) return;/.test(html));
test('état du retour réinitialisé à l\'ouverture de la fenêtre', /_sr\.value = 'a_remettre'/.test(html));
test('détail mis en attente AVANT tout appel réseau (avant sbSaveCommande)', html.indexOf('savEchFileAjouter(_echParams)') > 0 && html.indexOf('savEchFileAjouter(_echParams)') < html.indexOf('var _rSav = await sbSaveCommande(newCmd);'));
test('détail refusé : « Corriger » (crédit, frais, état) + réessai + abandon', /function savEchFileCorriger\(cmd\)/.test(html) && /onclick="savEchFileCorriger/.test(html));
test('lecture de l\'ajustement en échec : avertissement visible, jamais un encart vide', /Ajustement SAV d\\'échange ILLISIBLE/.test(html));
test('rejeu suspendu pour un rôle non autorisé ; « droits insuffisants » = temporaire', /role !== 'admin' && role !== 'collab'\)\) return;/.test(html) && /e === 'droits_insuffisants'\) return 'attente'/.test(html));
test('plafond du crédit (prix de la commande d\'origine) vérifié AVANT de créer la commande', /_echCredit > \(Number\(cmdOrigine\.prix\) \|\| 0\) \+ 0\.005/.test(html));
test('seuls les paramètres de la base partent (jamais le marquage local)', /function savEchParams\(x\)/.test(html) && /savEchParams\(cible\)/.test(html));
test('états du retour modifiables depuis les finances (à contrôler ↔ à remettre ↔ non repris)', /async function savRetourEtat\(cmdSav, etat\)/.test(html) && /dropRpc\('liv_sav_retour_etat'/.test(html) && /Jugé revendable : à remettre/.test(html));
test('réponse d\'ajustement d\'une période dépassée ignorée (numéro de requête)', /var _mon = \+\+_finAjustSeq;/.test(html) && /if \(_mon !== _finAjustSeq\) return;/.test(html));
// simulation : deux lectures qui se terminent dans le désordre → la dernière demandée gagne
(function(){ var seq = 0, ecrit = null; function lire(periode, delai, fin){ var mon = ++seq; return new Promise(function(res){ setTimeout(function(){ if (mon !== seq) return res(); ecrit = periode; res(); }, delai); }); }
  Promise.all([lire('novembre', 30), lire('décembre', 5)]).then(function(){ test('simulation : décembre (dernier demandé) résolu avant novembre → écran = décembre', ecrit === 'décembre', ecrit); }); })();
test('détail en attente : « Abandonner » proposé aussi tant que la base n\'a pas confirmé', /si la commande n\\'a jamais été enregistrée, abandonne/.test(html));
setTimeout(function(){ console.log('\n' + ok + ' OK, ' + ko + ' échec(s)'); process.exit(ko ? 1 : 0); }, 100);
