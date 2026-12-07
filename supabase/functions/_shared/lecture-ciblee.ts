// Lectures CIBLÉES des garde-fous d'avis (revue Codex #36, 6e retour) — remplace la lecture paginée de lecture-complete.ts.
// Principe, plus simple et plus sûr : pour UNE commande, chaque contrôle est lu en UN SEUL appel (une seule instruction SQL, donc
// un instantané cohérent de la base), filtré en base sur cette commande ou sur son numéro de téléphone, avec le nombre total
// exact. Réponse en erreur, nombre total inconnu ou liste tronquée (moins de lignes que le total) = { erreur } : l'appelant
// n'envoie rien. Aucune pagination, donc aucune ligne sautée ou répétée entre deux pages.
// Aucune donnée client n'est écrite ; le numéro sert seulement de filtre de lecture.
// deno-lint-ignore-file no-explicit-any
import { ajouterJours, DELAI_ANTI_DOUBLON_JOURS, indexerSav, type LigneHisto, type SavInfo, telCle } from './avis-garde.ts';

/** Plafond de lignes d'une lecture ciblée (une commande ou un numéro n'en a jamais autant ; au-delà : refus, jamais de troncature). */
export const LIMITE_CIBLEE = 200;
export const TYPES_SMS_AVIS = ['avis', 'avis-relance', 'avis-relance2'];

/** Exécute UNE requête (select(..., { count: 'exact' }) + filtres) en un seul appel ; lignes, ou { erreur } si la réponse n'est pas
 *  prouvée complète. Jamais d'exception. */
export async function lireEnUneFois(q: any, limite = LIMITE_CIBLEE): Promise<{ lignes: any[] } | { erreur: string }> {
  try {
    const { data, error, count } = await q.limit(limite);
    if (error) return { erreur: String(error.message || error.code || 'erreur base').slice(0, 160) };
    const l = Array.isArray(data) ? data : [];
    if (typeof count !== 'number') return { erreur: 'nombre total de lignes inconnu' };
    if (count !== l.length) return { erreur: 'liste tronquée (' + l.length + ' lignes sur ' + count + ')' };
    return { lignes: l };
  } catch (e) { return { erreur: String((e as Error)?.message || e).slice(0, 160) }; }
}

/** Motif ILIKE des notes de SAV qui PEUVENT citer cette commande (revue Codex #36, 8e retour). indexerSav ne rattache un SAV à la
 *  commande « #X » que si commandesCitees trouve « #<espace facultatif>X » dans sa note (X comparé sans tenir compte de la casse) :
 *  toute note rattachée CONTIENT donc X, sans le « # ». Le motif « %X% » (insensible à la casse, jokers échappés) est un SUR-ENSEMBLE
 *  exact de ces notes, quelle que soit la forme (« #1234 », « # 1234 », « CMD ORIGINE #1234. ») ; indexerSav refait ensuite la
 *  correspondance exacte. Identifiant vide : '' (aucun filtre). Pur. */
export function motifSavCommande(cmdId: unknown): string {
  const x = String(cmdId ?? '').trim().replace(/^#\s*/, '');
  return x ? '%' + x.replace(/[\\%_]/g, (m) => '\\' + m) + '%' : '';
}

/** SAV non annulés qui peuvent citer CETTE commande (motifSavCommande), indexés « commande → SAV liés » (correspondance exacte faite
 *  par indexerSav, la même fonction que partout ailleurs). Une seule lecture. */
export async function savDeCommande(sb: any, cmdId: string): Promise<{ idx: Map<string, SavInfo[]> } | { erreur: string }> {
  const motif = motifSavCommande(cmdId);
  let q = sb.from('commandes').select('id,statut,instr,date_livraison,updated_at', { count: 'exact' }).ilike('id', '%sav%').neq('statut', 'annulé');
  if (motif) q = q.ilike('instr', motif);
  const r = await lireEnUneFois(q);
  return 'erreur' in r ? r : { idx: indexerSav(r.lignes) };
}

/** Motif d'expression régulière qui retrouve un numéro par ses 9 DERNIERS chiffres, quelle que soit sa mise en forme (espaces,
 *  +33, points) : même clé que telCle. Vide si le numéro n'a pas 9 chiffres. Pur. */
export function motifNumero(tel: unknown): string {
  const cle = telCle(String(tel ?? ''));
  return cle ? cle.split('').join('\\D*') + '\\D*$' : '';
}

/** Historique des SMS d'avis (avis, relances) envoyés à CE numéro depuis DELAI_ANTI_DOUBLON_JOURS. Une seule lecture. Numéro sans
 *  9 chiffres : liste vide (gardeHistorique ne bloque pas non plus sans clé). */
export async function histoDuNumero(sb: any, tel: string, aujourdhui: string): Promise<{ lignes: LigneHisto[] } | { erreur: string }> {
  const motif = motifNumero(tel);
  if (!motif) return { lignes: [] };
  const r = await lireEnUneFois(sb.from('sms_historique').select('tel,type_sms,statut,date_sms', { count: 'exact' })
    .in('type_sms', TYPES_SMS_AVIS).gte('date_sms', ajouterJours(aujourdhui, -DELAI_ANTI_DOUBLON_JOURS)).filter('tel', 'imatch', motif));
  return 'erreur' in r ? r : { lignes: r.lignes as LigneHisto[] };
}

/** Avis Google déjà rapprochés de CETTE commande ou de CE numéro (clé tel_cle). Deux lectures ciblées, chacune complète. */
export async function avisRecusDe(sb: any, c: { id?: unknown; tel?: unknown }): Promise<{ lignes: any[] } | { erreur: string }> {
  const cols = 'cmd_id,tel_cle,nom_google,note,date_avis,type_match';
  const parCmd = await lireEnUneFois(sb.from('avis_google_recus').select(cols, { count: 'exact' }).eq('cmd_id', String(c.id ?? '')));
  if ('erreur' in parCmd) return parCmd;
  const cle = telCle(String(c.tel ?? ''));
  if (!cle) return parCmd;
  const parTel = await lireEnUneFois(sb.from('avis_google_recus').select(cols, { count: 'exact' }).eq('tel_cle', cle));
  if ('erreur' in parTel) return parTel;
  return { lignes: [...parCmd.lignes, ...parTel.lignes] };
}
