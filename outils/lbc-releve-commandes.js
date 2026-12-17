#!/usr/bin/env node
// Relevé de la page Leboncoin « Commandes », onglet « En cours » (https://www.leboncoin.fr/compte/pro/commandes), pour le bloc
// « Argent dehors » de l'appli (v7.5.231, décision de Borhen du 17/12/2026).
// Entrée : le TEXTE de la page (copié depuis le navigateur, lecture seule). Sortie : un JSON SANS nom d'acheteur NI titre d'annonce
// (la table parametres est lisible par l'appli : on n'y met que n° de transaction, dates, montant et état), à ranger dans
// parametres.lbc_commandes_en_cours. Ce script n'écrit rien nulle part : il lit un fichier et affiche le résultat.
//   node outils/lbc-releve-commandes.js page.txt --onglet-en-cours --lu-le 2026-12-17T21:05+01:00          → JSON du relevé
//   node outils/lbc-releve-commandes.js page.txt --onglet-en-cours --lu-le 2026-12-17T21:05+01:00 --sql    → la requête SQL (upsert dans parametres)
// --lu-le (OBLIGATOIRE, avis chatgpt-review sur d5682b1, point 1) : date et heure où la page a été copiée, avec son fuseau
// (+01:00 l'hiver à Paris) ou Z. Le relevé est daté de ce moment, jamais du lancement du script : une vieille copie traitée plus
// tard reste vieille, et l'appli la marque « périmée ». Absente, mal formée ou dans le futur : le script refuse, sans rien produire.
// --onglet-en-cours : la personne qui a copié la page atteste qu'elle était sur l'onglet « En cours » (le texte de la page ne dit
// pas quel onglet est actif). Sans cette attestation, le relevé est INCOMPLET. (avis chatgpt-review sur 562d03f, point 2)
// Aucun texte libre de la page n'est recopié : l'état n'est gardé que s'il est connu (sinon « inconnu »), une date de versement
// illisible devient « illisible » (point 1).
// « complet » n'est vrai que si le nombre de commandes lues = le nombre « En cours (N) » affiché par Leboncoin : une page lue
// à moitié, ou un autre onglet, donne un relevé incomplet que l'appli refuse d'afficher comme un chiffre.
'use strict';
const fs = require('fs');

const MOIS = { janvier: 1, 'février': 2, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, 'août': 8, aout: 8, septembre: 9, octobre: 10, novembre: 11, 'décembre': 12, decembre: 12 };
const pad = (n) => String(n).padStart(2, '0');
/** « 2026-12-17T21:05+01:00 » (ou …Z, secondes facultatives) → Date ; null si absente, mal formée, impossible ou à plus de 10 min dans le futur. */
function dateLecture(s, maintenant = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})$/.exec(String(s || '').trim());
  if (!m || !dateExiste(+m[1], +m[2], +m[3]) || +m[4] > 23 || +m[5] > 59 || (m[6] && +m[6] > 59)) return null;
  const d = new Date(String(s).trim());
  return isNaN(d.getTime()) || d.getTime() - maintenant.getTime() > 10 * 60 * 1000 ? null : d;
}
// États de l'onglet « En cours » (relevés sur la page réelle du 17/12/2026). Un autre état = « inconnu » et relevé incomplet :
// c'est aussi le signe d'un autre onglet (« Terminées ») ou d'un changement de la page.
const ETATS = ['Paiement en attente', 'Paiement déclenché', 'Colis envoyé', 'Colis à envoyer', 'Disponibilité à confirmer', 'Colis non reçu', 'Retour demandé'];
function dateExiste(a, m, j) { const d = new Date(Date.UTC(a, m - 1, j)); return d.getUTCFullYear() === a && d.getUTCMonth() === m - 1 && d.getUTCDate() === j; }
/** « 28 décembre 2026 » → « 2026-12-28 » ; sinon ''. */
function dateLongue(s) {
  const m = /^(\d{1,2})\s+([a-zéû]+)\s+(\d{4})$/i.exec(String(s || '').trim());
  if (!m) return '';
  const mo = MOIS[m[2].toLowerCase()], j = +m[1], a = +m[3];
  return mo && dateExiste(a, mo, j) ? a + '-' + pad(mo) + '-' + pad(j) : '';
}
/** « 17/12/2026 » → « 2026-12-17 » ; sinon ''. */
function dateCourte(s) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(s || '').trim());
  return m && dateExiste(+m[3], +m[2], +m[1]) ? m[3] + '-' + m[2] + '-' + m[1] : '';
}
/** « Total : 1 189,50 € » → 1189.5 ; sinon null. */
function montant(s) {
  const m = /^Total\s*:\s*([\d\s  ]+(?:[.,]\d{1,2})?)\s*€$/.exec(String(s || '').trim());
  if (!m) return null;
  const v = parseFloat(m[1].replace(/[\s  ]/g, '').replace(',', '.'));
  return isFinite(v) ? v : null;
}

/** Texte de la page → relevé { releve_at, source, attendu, complet, commandes:[{transaction, date_commande, total, etat, versement}] }.
 *  luLe = le moment où la page a été copiée (voir --lu-le) : c'est la date du relevé. */
function analyserPage(texte, luLe = new Date(), { ongletEnCours = false } = {}) {
  const L = String(texte || '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim());
  const e = /^En cours \((\d+)\)$/.exec(L.find((l) => /^En cours \(\d+\)$/.test(l)) || '');
  const attendu = e ? +e[1] : null;
  const commandes = [];
  const estTransaction = (l) => /^N° de transaction\s*:/.test(l);
  L.forEach((l, i) => {
    const t = /^N° de transaction\s*:\s*(\d+)$/.exec(l);
    if (!t) return;
    // (avis chatgpt-review sur 42e96b7) limite de la commande : jamais au-delà de la transaction suivante, ni de la ligne
    // « par … » de la commande suivante (le titre qui la précède est exclu aussi) : un total ou un état absent reste absent
    let fin = L.length;
    for (let k = i + 1; k < L.length; k++) {
      if (estTransaction(L[k])) { fin = k; break; }
      if (/^par\s/.test(L[k])) { fin = k - 1; break; }
    }
    const c = { transaction: t[1], date_commande: '', total: null, etat: '', versement: '' };
    // en arrière : la date courte de la commande, jusqu'à « par … » (ni le nom de l'acheteur ni le titre ne sont gardés)
    // (avis chatgpt-review sur d5682b1, point 2) jamais au-delà de la transaction précédente : une date absente reste absente
    for (let k = i - 1; k >= 0 && k >= i - 12; k--) {
      if (estTransaction(L[k])) break;
      if (!c.date_commande && dateCourte(L[k])) c.date_commande = dateCourte(L[k]);
      if (/^par\s/.test(L[k])) break;
    }
    // en avant : Total, puis l'état (première ligne non vide après le total), puis un éventuel « Versement : … »
    let k = i + 1;
    while (k < fin && !/^Total\s*:/.test(L[k])) k++;
    if (k < fin) {
      c.total = montant(L[k]);
      for (k++; k < fin; k++) if (L[k]) { c.etat = ETATS.includes(L[k]) ? L[k] : 'inconnu'; break; }
      for (let v = k + 1; v < fin; v++) {
        const m = /^Versement\s*:\s*(.+)$/.exec(L[v]);
        if (m) { c.versement = dateLongue(m[1]); if (!c.versement) c.versement = 'illisible'; break; }
      }
    }
    commandes.push(c);
  });
  return {
    releve_at: luLe.toISOString(),
    source: 'leboncoin.fr/compte/pro/commandes — onglet En cours',
    attendu,
    onglet: ongletEnCours ? 'En cours (attesté)' : 'non attesté',
    // (avis chatgpt-review sur 695d783, point 1) un n° de transaction en double peut cacher une commande manquante : incomplet
    complet: ongletEnCours === true && attendu !== null && attendu === commandes.length &&
      new Set(commandes.map((c) => c.transaction)).size === commandes.length &&
      // (avis chatgpt-review sur 34d62d8) chaque ligne doit avoir sa date de commande, et une date de versement valide si
      // Leboncoin a programmé le paiement : une date vide ou impossible rend le relevé incomplet (« ? » dans l'appli)
      commandes.every((c) => ETATS.includes(c.etat) && c.total !== null && /^\d{4}-\d{2}-\d{2}$/.test(c.date_commande) &&
        (c.etat === 'Paiement en attente' ? /^\d{4}-\d{2}-\d{2}$/.test(c.versement) : c.versement !== 'illisible')),
    commandes,
  };
}
/** Requête SQL (upsert) : le JSON passe en littéral dollar-quoted, jamais concaténé tel quel dans des guillemets simples. */
function requeteSql(releve) {
  const j = JSON.stringify(releve);
  let tag = 'releve';
  while (j.includes('$' + tag + '$')) tag += 'x';
  return "insert into public.parametres (cle, valeur, updated_at) values ('lbc_commandes_en_cours', $" + tag + '$' + j + '$' + tag +
    "$, now()) on conflict (cle) do update set valeur = excluded.valeur, updated_at = excluded.updated_at;";
}
module.exports = { analyserPage, requeteSql, dateLongue, dateCourte, dateLecture, montant, ETATS };

if (require.main === module) {
  const f = process.argv[2];
  const USAGE = 'usage : node outils/lbc-releve-commandes.js page.txt --onglet-en-cours --lu-le AAAA-MM-JJTHH:MM+01:00 [--sql]';
  if (!f || f.startsWith('--')) { console.error(USAGE); process.exit(2); }
  const iLu = process.argv.indexOf('--lu-le');
  const luLe = iLu > 0 ? dateLecture(process.argv[iLu + 1]) : null;
  if (!luLe) { console.error('REFUS : --lu-le absente, mal formée ou dans le futur. Indiquer la date et l\'heure où la page a été copiée, avec le fuseau (ex. 2026-12-17T21:05+01:00). Rien n\'est produit.\n' + USAGE); process.exit(2); }
  const r = analyserPage(fs.readFileSync(f, 'utf8'), luLe, { ongletEnCours: process.argv.includes('--onglet-en-cours') });
  if (!r.complet) console.error('ATTENTION : relevé INCOMPLET (' + r.commandes.length + ' lues, ' + (r.attendu === null ? 'nombre « En cours » introuvable' : r.attendu + ' annoncées') + (r.onglet === 'non attesté' ? ', onglet « En cours » non attesté' : '') + ', état, montant ou date illisible possible) : l\'appli affichera « ? ».');
  console.log(process.argv.includes('--sql') ? requeteSql(r) : JSON.stringify(r, null, 2));
}
