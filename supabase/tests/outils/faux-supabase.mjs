// Faux client Supabase EN MÉMOIRE pour les tests de bout en bout de jarvis-action (aucune base, aucun réseau).
// Reproduit la sémantique PostgREST / SQL des filtres utilisés par la fonction : un filtre sur une valeur NULL est faux
// (eq, neq, in, not in, like…), sauf « is.null ». Les lignes viennent de globalThis.__FAUSSE_BASE[table] ; chaque requête
// est notée dans globalThis.__REQUETES (table, colonnes, head) pour vérifier la charge.
// 07/12/2026 (facture automatique) : écritures simulées insert / update / upsert, appliquées à la fausse base et notées dans
// globalThis.__ECRITURES (table, op, valeurs) ; globalThis.__PANNES = ['table:op', …] fait échouer une opération (op = select,
// insert, update, upsert ; « recherche » = lecture filtrée par ilike) avec { error }. LIKE / ILIKE couvrent aussi les retours à
// la ligne, comme en SQL.
const motif = (p, i) => new RegExp('^' + String(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$', i ? 'is' : 's');
const vide = (v) => v === null || v === undefined;
function cond(col, op, val) {
  return (r) => {
    const v = r[col];
    if (op === 'is') return val === 'null' || val === null ? vide(v) : false;
    if (vide(v)) return false;
    const s = String(v);
    switch (op) {
      case 'eq': return s === String(val);
      case 'neq': return s !== String(val);
      case 'gte': return s >= String(val);
      case 'gt': return typeof v === 'number' ? v > Number(val) : s > String(val);   // 07/12/2026 : curseur de lecture-complete (clé numérique comparée en nombre)
      case 'lte': return s <= String(val);
      case 'like': return motif(val, false).test(s);
      case 'ilike': return motif(val, true).test(s);
      case 'imatch': return new RegExp(String(val).split(String.fromCharCode(92)+'D').join('[^0-9]'), 'i').test(s);
      case 'in': return String(val).replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"|"$/g, '')).includes(s);
      default: throw new Error('opérateur non simulé : ' + op);
    }
  };
}
const nonSql = (f) => (r) => { const x = f(r); return x === null ? false : !x; };
function ouLogique(chaine) { // « a.is.null,a.eq. » → OU ; 07/12/2026 : virgules entre parenthèses gardées (« a.not.in.(x,y) »)
  const morceaux = []; let prof = 0, cur = ''; for (const ch of chaine) { if (ch === '(') prof++; if (ch === ')') prof--; if (ch === ',' && prof === 0) { morceaux.push(cur); cur = ''; } else cur += ch; } morceaux.push(cur);
  const parts = morceaux.map((p) => { const [col, op, ...reste] = p.split('.');
    if (op === 'not') { const [op2, ...r2] = reste; const f = cond(col, op2, r2.join('.')); return (r) => (vide(r[col]) && op2 !== 'is' ? false : !f(r)); }
    return cond(col, op, reste.join('.')); });
  return (r) => parts.some((f) => f(r));
}
class Requete {
  constructor(table) { this.table = table; this.filtres = []; this.tris = []; this.de = 0; this.a = null; this.lim = null; this.cols = '*'; this.opts = {}; }
  select(cols, opts = {}) { this.cols = cols; this.opts = opts; return this; }
  eq(c, v) { this.filtres.push(cond(c, 'eq', v)); return this; }
  neq(c, v) { this.filtres.push(cond(c, 'neq', v)); return this; }
  gte(c, v) { this.filtres.push(cond(c, 'gte', v)); return this; }
  gt(c, v) { this.filtres.push(cond(c, 'gt', v)); return this; }
  lte(c, v) { this.filtres.push(cond(c, 'lte', v)); return this; }
  like(c, v) { this.filtres.push(cond(c, 'like', v)); return this; }
  ilike(c, v) { this.filtres.push(cond(c, 'ilike', v)); this.recherche = true; return this; }
  in(c, l) { this.filtres.push((r) => !vide(r[c]) && l.map(String).includes(String(r[c]))); return this; }
  not(c, op, v) { const f = cond(c, op, v); this.filtres.push((r) => (vide(r[c]) && op !== 'is' ? false : !f(r))); return this; }
  or(ch) { this.filtres.push(ouLogique(ch)); return this; }
  filter(c, op, v) { this.filtres.push(cond(c, op, v)); return this; }
  order(c, { ascending = true, nullsFirst } = {}) { this.tris.push({ c, ascending, nullsFirst: nullsFirst ?? !ascending }); return this; }
  range(de, a) { this.de = de; this.a = a; return this; }
  limit(n) { this.lim = n; return this; }
  maybeSingle() { this.unique = true; return this; }
  insert(v) { this.op = 'insert'; this.valeurs = v; return this; }
  update(v) { this.op = 'update'; this.valeurs = v; return this; }
  upsert(v, o = {}) { this.op = 'upsert'; this.valeurs = v; this.conflit = o.onConflict || 'id'; return this; }
  ecrire() {
    const base = ((globalThis.__FAUSSE_BASE ||= {})[this.table] ||= []);
    (globalThis.__ECRITURES ||= []).push({ table: this.table, op: this.op, valeurs: JSON.parse(JSON.stringify(this.valeurs)) });
    const lignes = Array.isArray(this.valeurs) ? this.valeurs : [this.valeurs];
    if (this.op === 'insert') for (const l of lignes) base.push({ ...l });
    else if (this.op === 'update') for (const r of base.filter((x) => this.filtres.every((f) => f(x)))) Object.assign(r, JSON.parse(JSON.stringify(this.valeurs)));
    else for (const l of lignes) { const r = base.find((x) => String(x[this.conflit]) === String(l[this.conflit])); if (r) Object.assign(r, l); else base.push({ ...l }); }
    return { data: null, error: null };
  }
  executer() {
    const pannes = globalThis.__PANNES || [];
    if (this.recherche && !this.op && pannes.includes(this.table + ':recherche')) return { data: null, error: { message: 'panne simulée ' + this.table + ':recherche' } };
    if (pannes.includes(this.table + ':' + (this.op || 'select'))) return { data: null, error: { message: 'panne simulée ' + this.table + ':' + (this.op || 'select') } };
    if (this.op) return this.ecrire();
    if (typeof globalThis.__AVANT_LECTURE === 'function') globalThis.__AVANT_LECTURE(this.table);   // 07/12/2026 : modifie la base entre deux pages
    (globalThis.__REQUETES ||= []).push({ table: this.table, cols: this.cols, head: !!this.opts.head });
    let l = (globalThis.__FAUSSE_BASE?.[this.table] || []).filter((r) => this.filtres.every((f) => f(r)));
    const count = this.opts.count === 'exact' && !globalThis.__SANS_COMPTE ? l.length : null; // __SANS_COMPTE : la base ne rend pas le nombre exact
    if (this.opts.head) return { data: null, error: null, count };
    l = [...l].sort((x, y) => { for (const t of this.tris) { const a = x[t.c], b = y[t.c];
      if (vide(a) && vide(b)) continue; if (vide(a)) return t.nullsFirst ? -1 : 1; if (vide(b)) return t.nullsFirst ? 1 : -1;
      if (a < b) return t.ascending ? -1 : 1; if (a > b) return t.ascending ? 1 : -1; } return 0; });
    if (this.a !== null) l = l.slice(this.de, this.a + 1);
    const max = globalThis.__LIGNES_MAX_PAR_REPONSE || 1000; // plafond du service (max_rows)
    l = l.slice(0, Math.min(this.lim ?? max, max));
    const cols = this.cols === '*' ? null : this.cols.split(',').map((x) => x.trim());
    const data = l.map((r) => (cols ? Object.fromEntries(cols.map((k) => [k, r[k] ?? null])) : { ...r }));
    return this.unique ? { data: data[0] || null, error: null } : { data, error: null, count };
  }
  then(ok, ko) { try { return Promise.resolve(this.executer()).then(ok, ko); } catch (e) { return Promise.reject(e).then(ok, ko); } }
}
// 07/12/2026 (revue Codex #36) : fonctions RPC de la migration 047, simulées sur la table sms_avis_envoi de la fausse base.
// Table ABSENTE (globalThis.__FAUSSE_BASE.sms_avis_envoi non défini) = migration non appliquée : erreur « fonction introuvable »
// (PGRST202). __PANNES 'rpc:<nom>' = erreur de la base. L'insertion unique est faite d'un seul tenant (aucun await entre la
// vérification et l'écriture), comme l'insertion sur clé primaire en SQL. Toute autre RPC : exception (comme avant, sans rpc).
const RPC = {
  reserver_avis_sms(t, { p_cmd, p_facture }) {
    if (t.some((r) => r.cmd_id === p_cmd)) return { reserve: false };
    t.push({ cmd_id: p_cmd, facture: p_facture === true, cree_at: new Date().toISOString() }); return { reserve: true };
  },
  liberer_avis_sms(t, { p_cmd }) {
    const i = t.findIndex((r) => r.cmd_id === p_cmd); if (i < 0) return false;
    t.splice(i, 1); return true;
  },
};
function rpc(nom, args = {}) {
  if (!RPC[nom]) throw new Error('rpc non simulée : ' + nom);
  (globalThis.__RPC_APPELS ||= []).push({ nom, args: { ...args } });
  const res = (() => {
    if ((globalThis.__PANNES || []).includes('rpc:' + nom)) return { data: null, error: { message: 'panne simulée rpc:' + nom } };
    const t = globalThis.__FAUSSE_BASE?.sms_avis_envoi;
    if (!Array.isArray(t)) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.' + nom } };
    return { data: RPC[nom](t, args), error: null };
  })();
  return { then: (ok, ko) => Promise.resolve(res).then(ok, ko) };
}
export function createClient() { return { from: (t) => new Requete(t), rpc }; }
