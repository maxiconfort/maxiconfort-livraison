// GÉNÉRÉ par outils/generer-ordre-tournee.js depuis maxiconfort-v7.html — NE PAS MODIFIER À LA MAIN.
// Fonctions d'ordonnancement de tournée (créneaux horaires, 2-opt, or-opt) identiques à celles de l'appli.

export function optimCoutCreneaux(ordre, matriceScore, matriceDuree, depotIdx, endpointIdx, infos, startMin, dureeStop) {
  var LAMBDA = 1000;
  if (!ordre.length) return 0;
  var echelle = optimEchelleScore(matriceScore, matriceDuree); // v7.5.225 : unité du score par minute (1 si le score est en minutes)
  var trajet = matriceScore[depotIdx][ordre[0]] || 0;
  var penalite = 0;
  var courant = startMin + (matriceDuree[depotIdx][ordre[0]] || 0);
  for (var i = 0; i < ordre.length; i++) {
    var inf = infos[ordre[i]] || {};
    if (inf.ready != null && courant < inf.ready) {   // attendre l'ouverture du créneau
      // v7.5.225 : quand score et durée sont en MINUTES (même matrice), l'attente compte comme du trajet perdu : un client « à partir de 13h » n'est plus servi en premier pour attendre devant sa porte
      trajet += (inf.ready - courant) * echelle;
      courant = inf.ready;
    }
    if (inf.due != null && courant > inf.due) penalite += (courant - inf.due); // retard = arrivée après la fin
    courant += dureeStop;
    if (i < ordre.length - 1) {
      trajet  += matriceScore[ordre[i]][ordre[i+1]] || 0;
      courant += matriceDuree[ordre[i]][ordre[i+1]] || 0;
    }
  }
  if (endpointIdx != null) trajet += matriceScore[ordre[ordre.length-1]][endpointIdx] || 0;
  return trajet + LAMBDA * penalite;
}
// Unité du score par minute de trajet : 1 si score = durée (même matrice), sinon rapport moyen score/durée (km par minute en mode « distance »,
// minutes pondérées en mode « trafic »). Mise en mémoire sur la matrice de score. Repli 1 si inexploitable.
export function optimEchelleScore(matriceScore, matriceDuree) {
  if (matriceScore === matriceDuree) return 1;
  if (matriceScore.__echelle != null) return matriceScore.__echelle;
  var s = 0, d = 0;
  for (var i = 0; i < matriceScore.length; i++) for (var j = 0; j < matriceScore[i].length; j++) {
    if (i !== j) { s += matriceScore[i][j] || 0; d += (matriceDuree[i] && matriceDuree[i][j]) || 0; }
  }
  var e = (d > 0 && s > 0 && isFinite(s / d)) ? s / d : 1;
  try { Object.defineProperty(matriceScore, '__echelle', { value: e, enumerable: false }); } catch (err) {}
  return e;
}

// Amélioration locale respectant les créneaux : 2-opt (inversion de segment) + or-opt
// (relocalisation d'un client), en minimisant optimCoutCreneaux.
export function optimAmeliorerCreneaux(ordre, ms, md, depotIdx, endpointIdx, infos, startMin, dureeStop) {
  if (!ordre || ordre.length < 2) return ordre ? ordre.slice() : [];
  ordre = ordre.slice();
  function cout(o){ return optimCoutCreneaux(o, ms, md, depotIdx, endpointIdx, infos, startMin, dureeStop); }
  var best = cout(ordre);
  var ameliorable = true, iter = 0, maxIter = 80;
  while (ameliorable && iter < maxIter) {
    ameliorable = false; iter++;
    // 2-opt : inverser un segment [i..j]
    for (var i = 0; i < ordre.length - 1; i++) {
      for (var j = i + 1; j < ordre.length; j++) {
        var n2 = ordre.slice(0,i).concat(ordre.slice(i,j+1).reverse()).concat(ordre.slice(j+1));
        var c2 = cout(n2);
        if (c2 < best - 0.01) { ordre = n2; best = c2; ameliorable = true; }
      }
    }
    // or-opt : déplacer un client à une autre position
    for (var a = 0; a < ordre.length; a++) {
      for (var b = 0; b <= ordre.length; b++) {
        if (b === a || b === a + 1) continue;
        var tmp = ordre.slice();
        var x = tmp.splice(a, 1)[0];
        var pos = (b > a) ? b - 1 : b;
        tmp.splice(pos, 0, x);
        var c3 = cout(tmp);
        if (c3 < best - 0.01) { ordre = tmp; best = c3; ameliorable = true; }
      }
    }
  }
  return ordre;
}

// v7.5.77 : ordonnancement avec créneaux + RÈGLE « l'impératif le plus serré d'abord ».
// Règle Borhen : l'impératif dont la FIN de créneau est la plus tôt (le plus urgent) est
// TOUJOURS placé en 1er (sécurité), puis on optimise le reste autour (en respectant leurs
// propres créneaux). S'il n'y a aucun impératif à échéance, optimisation normale (2 départs
// -> meilleur). allIdx = indices matrice des stops (1..N). depotIdx=départ, endpointIdx=arrivée.
export function optimOrdonnerCreneaux(allIdx, depotIdx, endpointIdx, ms, md, infos, startMin, dureeStop) {
  function cout(o, dep, st){ return optimCoutCreneaux(o, ms, md, dep, endpointIdx, infos, st, dureeStop); }
  function meilleur(cand, dep, st){
    if (!cand.length) return [];
    var nn  = optimNearestNeighbor(cand, dep, ms);
    var ech = cand.slice().sort(function(a, b){
      var da = (infos[a] && infos[a].due != null) ? infos[a].due : 99999;
      var db = (infos[b] && infos[b].due != null) ? infos[b].due : 99999;
      return da - db;
    });
    var o1 = optimAmeliorerCreneaux(nn,  ms, md, dep, endpointIdx, infos, st, dureeStop);
    var o2 = optimAmeliorerCreneaux(ech, ms, md, dep, endpointIdx, infos, st, dureeStop);
    return cout(o1, dep, st) <= cout(o2, dep, st) ? o1 : o2;
  }
  // Impératif le plus serré = plus petite FIN de créneau (tie-break : début le plus tôt)
  var forced = null, bestDue = Infinity, bestReady = Infinity;
  allIdx.forEach(function(mi){
    var inf = infos[mi];
    if (inf && inf.due != null) {
      var rd = inf.ready != null ? inf.ready : 0;
      if (inf.due < bestDue || (inf.due === bestDue && rd < bestReady)) { bestDue = inf.due; bestReady = rd; forced = mi; }
    }
  });
  // v7.5.93 : on n'EPINGLE l'impératif en 1ère position QUE s'il est MATINAL (créneau qui
  // se termine avant ~midi). Pour un créneau d'APRES-MIDI (ex 13h-16h), l'épingler en 1er
  // gâchait la matinée et créait un zigzag (la tournée démarrait l'après-midi par ce client).
  // Dans ce cas on laisse l'optimisation par fenêtres horaires (optimAmeliorerCreneaux gère
  // le respect du créneau + l'attente si on arrive trop tôt) placer l'impératif à la bonne heure.
  var SEUIL_EPINGLE_MATIN = 12 * 60; // 12:00 — au-delà, pas d'épinglage forcé en 1er
  if (forced == null || bestDue > SEUIL_EPINGLE_MATIN) return meilleur(allIdx, depotIdx, startMin);
  // v7.5.233 (18/12/2026, demande de Borhen, tournée T-199) : l'impératif n'est forcé en 1er QUE s'il est réellement MENACÉ. Avant, une
  // simple note « avant midi » (client de Joinville) passait avant un client voisin du dépôt (Noisy) : aller-retour inutile. On calcule
  // d'abord le meilleur ordre LIBRE avec l'heure de départ la plus tardive possible (dépôt à 10 h au plus tard, ou l'heure donnée si elle
  // est plus tardive) ; s'il livre chaque impératif au moins MARGE_ECHEANCE minutes avant sa limite, on le garde.
  var DEPART_LE_PLUS_TARD = 10 * 60, MARGE_ECHEANCE = 30;
  var departPire = Math.max(startMin, DEPART_LE_PLUS_TARD);
  var libre = meilleur(allIdx, depotIdx, departPire);
  var menace = false, courantL = departPire, precL = depotIdx;
  libre.forEach(function(mi){
    courantL += (md[precL][mi] || 0);
    var infL = infos[mi] || {};
    if (infL.ready != null && courantL < infL.ready) courantL = infL.ready;
    if (infL.due != null && courantL > infL.due - MARGE_ECHEANCE) menace = true;
    courantL += dureeStop; precL = mi;
  });
  if (!menace) return libre;
  // Servir le plus urgent en 1er : heure de départ APRÈS l'avoir livré
  var rest = allIdx.filter(function(x){ return x !== forced; });
  var startApres = startMin + (md[depotIdx][forced] || 0);
  if (infos[forced] && infos[forced].ready != null && startApres < infos[forced].ready) startApres = infos[forced].ready;
  startApres += dureeStop;
  // Optimiser le reste avec « départ » = le stop forcé
  var restOpt = meilleur(rest, forced, startApres);
  return [forced].concat(restOpt);
}

export function optimDetecterCreneau(texte) {
  if (!texte) return null;
  var t = (' ' + texte + ' ').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  function parseH(s){ var m = s.match(/(\d{1,2})\s*[h:]\s*(\d{2})?/); if(!m) return null; var hh=parseInt(m[1],10), mm=m[2]?parseInt(m[2],10):0; if(hh>23||mm>59) return null; return hh*60+mm; }
  function fmt(min){ return String(Math.floor(min/60)).padStart(2,'0')+':'+String(min%60).padStart(2,'0'); }
  // « entre 14h-16h », « de 9h a 11h », « 9h/11h »
  var mE = t.match(/(?:entre|de)\s*(\d{1,2}\s*[h:]\s*\d{0,2})\s*(?:et|a|au|-|\/)\s*(\d{1,2}\s*[h:]\s*\d{0,2})/);
  if (mE) { var d=parseH(mE[1]), f=parseH(mE[2]); if(d!=null&&f!=null&&f>d) return {imperatif:true, creneauDebut:fmt(d), creneauFin:fmt(f)}; }
  // « avant midi » / « avant 9h30 »
  if (/avant\s+midi/.test(t)) return {imperatif:true, creneauDebut:null, creneauFin:'12:00'};
  var mA = t.match(/avant\s+(\d{1,2}\s*[h:]\s*\d{0,2})/);
  if (mA) { var fa=parseH(mA[1]); if(fa!=null) return {imperatif:true, creneauDebut:null, creneauFin:fmt(fa)}; }
  // « apres midi » / « apres 14h » / « a partir de 15h30 »
  if (/apres\s+midi/.test(t)) return {imperatif:true, creneauDebut:'12:00', creneauFin:null};
  var mP = t.match(/(?:apres|a\s*partir\s*de|des)\s+(\d{1,2}\s*[h:]\s*\d{0,2})/);
  if (mP) { var da=parseH(mP[1]); if(da!=null) return {imperatif:true, creneauDebut:fmt(da), creneauFin:null}; }
  // « imperatif … 9h30 » / « creneau 10h » / « RDV 17h » (mot-clé + une heure -> deadline)
  if (/imperatif|creneau|rendez\s*-?\s*vous|\brdv\b/.test(t)) {
    var mh = t.match(/(\d{1,2}\s*[h:]\s*\d{0,2})/);
    if (mh) { var hd=parseH(mh[1]); if(hd!=null) return {imperatif:true, creneauDebut:null, creneauFin:fmt(hd)}; }
  }
  // v7.5.91 : « 14h-16h », « 14h / 16h », « 9h a 11h » -> PLAGE écrite SANS "entre/de".
  var mR = t.match(/(\d{1,2}\s*[h:]\s*\d{0,2})\s*(?:-|\/|a|au|et)\s*(\d{1,2}\s*[h:]\s*\d{0,2})/);
  if (mR) { var dr2=parseH(mR[1]), fr2=parseH(mR[2]); if(dr2!=null&&fr2!=null&&fr2>dr2) return {imperatif:true, creneauDebut:fmt(dr2), creneauFin:fmt(fr2)}; }
  // v7.5.91 : heure CIBLE explicite « a 8h45 », « pour 9h », « vers 10h », « livraison 8h45 »
  // -> traitée comme une échéance (servir AVANT cette heure) => passe en début de tournée.
  var mC = t.match(/(?:^|\s)(?:a|pour|vers|livr\w*)\s+(?:de\s+)?(\d{1,2}\s*[h:]\s*\d{0,2})/);
  if (mC) { var hc=parseH(mC[1]); if(hc!=null) return {imperatif:true, creneauDebut:null, creneauFin:fmt(hc)}; }
  // v7.5.91 : une SEULE heure isolée dans la note (ex « 8h45 ») et plausible pour une
  // livraison (06:00-21:00) -> échéance. La borne évite « 1h avant » (=01:00), « 2h » etc.
  var allH = t.match(/\d{1,2}\s*[h:]\s*\d{0,2}/g) || [];
  if (allH.length === 1) { var hs=parseH(allH[0]); if(hs!=null && hs>=360 && hs<=1260) return {imperatif:true, creneauDebut:null, creneauFin:fmt(hs)}; }
  return null;
}

// v7.5.77b : résout le créneau horaire d'un stop de façon UNIFORME pour les DEUX optimiseurs
// (page « Optimiser tournée » ET bouton « Optimiser » de la fiche tournée). Priorité aux
// champs structurés (s.imperatif/creneauDebut/creneauFin) ; sinon détection dans la note
// (s.instr). Renvoie ready/due en minutes (null = pas de contrainte). CORRIGE le bug : avant,
// la page exigeait un creneauDebut -> les créneaux « avant 9h30 »/« avant midi » (sans heure
// de début) étaient ignorés et le client était traité comme flexible -> ordre incohérent
// entre les 2 optimiseurs.
export function optimResoudreCreneau(s) {
  var imp = !!(s && s.imperatif && (s.creneauDebut || s.creneauFin));
  var cd = imp ? s.creneauDebut : null;
  var cf = imp ? s.creneauFin : null;
  if (!imp) {
    var det = (typeof optimDetecterCreneau === 'function') ? optimDetecterCreneau((s && s.instr) || '') : null;
    if (det) { imp = true; cd = det.creneauDebut || null; cf = det.creneauFin || null; }
  }
  var ready = null, due = null;
  if (cd) { var p = String(cd).split(':'); ready = (+p[0]) * 60 + (+p[1] || 0); }
  if (cf) { var q = String(cf).split(':'); due = (+q[0]) * 60 + (+q[1] || 0); }
  return { imperatif: imp, creneauDebut: cd, creneauFin: cf, ready: ready, due: due };
}

export function optimNearestNeighbor(candidats, depotIdx, matrice) {
  if (!candidats.length) return [];
  var restants = candidats.slice();
  var ordre = [];
  var current = depotIdx;
  while (restants.length > 0) {
    var bestPos = 0;
    var bestCout = Infinity;
    for (var i = 0; i < restants.length; i++) {
      var c = matrice[current] && matrice[current][restants[i]] != null ? matrice[current][restants[i]] : Infinity;
      if (c < bestCout) { bestCout = c; bestPos = i; }
    }
    var pick = restants.splice(bestPos, 1)[0];
    ordre.push(pick);
    current = pick;
  }
  return ordre;
}
