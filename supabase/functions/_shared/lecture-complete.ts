// Lecture COMPLÈTE et COHÉRENTE d'une requête PostgREST (revue Codex #36, 4e et 5e retours) — aucune donnée client ici.
// Problème : le service plafonne le nombre de lignes rendues par réponse (max_rows) SANS erreur ; une liste de SAV, un historique
// SMS ou une liste d'avis Google tronqués en silence laissaient partir une demande d'avis qui aurait dû être bloquée. Une pagination
// par décalage (range) peut en plus sauter une ligne et en répéter une autre si la table change entre deux pages.
// Solution :
//   - pagination par CURSEUR sur une clé UNIQUE (cle > dernière clé lue, trié sur la clé) : aucune ligne répétée par décalage ;
//   - à CHAQUE page, le nombre restant annoncé par la base (count: 'exact', filtré par le curseur) doit être égal au total initial
//     moins les lignes déjà lues : une insertion ou une suppression APRÈS le curseur est détectée ;
//   - à la fin, le total de toute la requête est relu : une insertion ou une suppression AVANT le curseur est détectée ;
//   - clé absente ou ligne dupliquée = refus ;
//   - tout changement détecté : la lecture est REPRISE depuis le début (3 essais), puis refusée ({ erreur }) : l'appelant n'envoie rien.
// Limite assumée : une ligne déjà lue qui est MODIFIÉE sans changer le nombre de lignes est vue dans son état au moment de sa lecture.
// deno-lint-ignore-file no-explicit-any

export const TAILLE_PAGE = 1000;
const MAX_PAGES = 500;
export const ESSAIS_LECTURE = 3;

class Changement extends Error {}

/** `base()` renvoie une requête NEUVE avec select(..., { count: 'exact' }) et les filtres, SANS tri ni limite. `cle` = colonne unique
 *  (sélectionnée). Renvoie toutes les lignes, ou { erreur } si la lecture n'est pas prouvée complète et cohérente. Jamais d'exception. */
export async function lireComplet(base: () => any, cle = 'id', taille = TAILLE_PAGE): Promise<{ lignes: any[] } | { erreur: string }> {
  let dernier = '';
  for (let essai = 1; essai <= ESSAIS_LECTURE; essai++) {
    try { return { lignes: await unePasse(base, cle, taille) }; } catch (e) {
      dernier = String((e as Error)?.message || e).slice(0, 160);
      if (!(e instanceof Changement)) return { erreur: dernier };   // panne : pas de nouvel essai
    }
  }
  return { erreur: 'la liste a changé pendant la lecture (' + ESSAIS_LECTURE + ' essais) : ' + dernier };
}

async function unePasse(base: () => any, cle: string, taille: number): Promise<any[]> {
  const lignes: any[] = []; const vues = new Set<string>();
  let total: number | null = null; let curseur: unknown = undefined;
  for (let tour = 0; tour < MAX_PAGES; tour++) {
    let q = base();
    if (curseur !== undefined) q = q.gt(cle, curseur);
    const { data, error, count } = await q.order(cle, { ascending: true }).limit(taille);
    if (error) throw new Error(String(error.message || error.code || 'erreur base'));
    if (typeof count !== 'number' || count < 0) throw new Error('nombre total de lignes inconnu : lecture complète non vérifiable');
    if (total === null) total = count;
    else if (count !== total - lignes.length) throw new Changement('nombre de lignes restantes ' + count + ' au lieu de ' + (total - lignes.length));
    const l = Array.isArray(data) ? data : [];
    for (const r of l) {
      const k = r?.[cle];
      if (k === null || k === undefined) throw new Error('clé ' + cle + ' absente d’une ligne');
      const ks = typeof k + ':' + String(k);
      if (vues.has(ks)) throw new Changement('ligne répétée');
      // (pas de comparaison des clés ici : l'ordre du texte dépend de la collation de la base ; le curseur est appliqué PAR la base)
      vues.add(ks); curseur = k; lignes.push(r);
    }
    if (lignes.length >= total) break;
    if (l.length === 0) throw new Changement('lecture interrompue (' + lignes.length + ' lignes sur ' + total + ')');
  }
  if (total === null || lignes.length !== total) throw new Changement('lecture incomplète (' + lignes.length + ' lignes sur ' + total + ')');
  // relecture du total de TOUTE la requête : une insertion ou une suppression avant le curseur change ce nombre
  const fin = await base().order(cle, { ascending: true }).limit(1);
  if (fin.error) throw new Error(String(fin.error.message || fin.error.code || 'erreur base'));
  if (fin.count !== total) throw new Changement('total ' + fin.count + ' au lieu de ' + total + ' à la fin de la lecture');
  return lignes;
}
