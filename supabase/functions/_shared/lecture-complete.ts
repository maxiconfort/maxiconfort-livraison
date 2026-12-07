// Lecture COMPLÈTE d'une requête PostgREST (revue Codex #36, 4e retour) — aucune donnée client ici, module sans accès propre.
// Problème : le service plafonne le nombre de lignes rendues par réponse (max_rows) SANS erreur ; une liste de SAV, un historique
// SMS ou une liste d'avis Google tronqués en silence laissaient partir une demande d'avis qui aurait dû être bloquée.
// Solution : pages successives (range) triées sur une clé UNIQUE, nombre total demandé à la base (count: 'exact') et vérifié :
// nombre total inconnu, page vide avant la fin ou total différent = ERREUR (l'appelant n'envoie rien). Fonctionne même si le
// plafond du service est plus petit que la taille de page demandée.
// deno-lint-ignore-file no-explicit-any

export const TAILLE_PAGE = 1000;
const MAX_PAGES = 200;

/** `page(de, a)` doit renvoyer la requête COMPLÈTE (select(..., { count: 'exact' }), filtres, .order(<clé unique>), .range(de, a)).
 *  Renvoie toutes les lignes, ou { erreur } si la lecture n'est pas prouvée complète. Jamais d'exception. */
export async function lireComplet(page: (de: number, a: number) => any, taille = TAILLE_PAGE): Promise<{ lignes: any[] } | { erreur: string }> {
  const lignes: any[] = [];
  let total: number | null = null;
  try {
    for (let tour = 0; tour < MAX_PAGES; tour++) {
      const { data, error, count } = await page(lignes.length, lignes.length + taille - 1);
      if (error) return { erreur: String(error.message || error.code || 'erreur base').slice(0, 160) };
      if (total === null) {
        if (typeof count !== 'number' || count < 0) return { erreur: 'nombre total de lignes inconnu : lecture complète non vérifiable' };
        total = count;
      }
      const l = Array.isArray(data) ? data : [];
      lignes.push(...l);
      if (lignes.length >= total) break;
      if (l.length === 0) return { erreur: 'lecture interrompue (' + lignes.length + ' lignes sur ' + total + ')' };
    }
  } catch (e) { return { erreur: String((e as Error)?.message || e).slice(0, 160) }; }
  if (total === null || lignes.length !== total) return { erreur: 'lecture incomplète (' + lignes.length + ' lignes sur ' + total + ')' };
  return { lignes };
}
