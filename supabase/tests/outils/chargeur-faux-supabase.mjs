// Crochet de chargement Node (tests seulement) : l'import distant de supabase-js est remplacé par le faux client en mémoire.
const FAUX = new URL('./faux-supabase.mjs', import.meta.url).href;
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('https://esm.sh/@supabase/supabase-js')) return { url: FAUX, shortCircuit: true };
  return next(specifier, context);
}
