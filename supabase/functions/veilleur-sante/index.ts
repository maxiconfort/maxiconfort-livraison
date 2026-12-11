// ══════════════════════════════════════════════════════════════════════════
// veilleur-sante (11/12/2026, audit) — LECTURE SEULE + alerte Telegram.
// Prévient Borhen sur Telegram (canal indépendant des SMS OVH) quand :
//   · au moins 8 SMS échouent sur la dernière heure (panne du service de SMS, comme le 10/12) ;
//   · la synchro Shopify ou TikTok n'a pas tourné depuis 45 min, ou gls-sync depuis 150 min.
// Anti-doublon : une alerte par type et par bloc de 3 heures (table gls_alertes). N'écrit RIEN d'autre, ne modifie aucune commande.
// Appelant : interne uniquement (x-cron-secret ou clé secrète). Aucune valeur de secret dans ce fichier (dépôt public).
// Corps : {} (normal) ou { dryRun: true } (liste ce qui serait envoyé, sans rien envoyer ni enregistrer).
// ══════════════════════════════════════════════════════════════════════════
// deno-lint-ignore-file no-explicit-any
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { appelInterne, refus } from '../_shared/controle-appelant.ts';
import { ageMinutes, creneauParis, decider } from '../_shared/veilleur-regles.ts';

const sb = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '', { auth: { autoRefreshToken: false, persistSession: false } });
const json = (o: any, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

async function envoyerTelegram(texte: string): Promise<boolean> {
  const token = Deno.env.get('TELEGRAM_TOKEN') || '', chat = Deno.env.get('TELEGRAM_CHAT_ID') || '';
  if (!token || !chat) return false;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: texte.slice(0, 4000), disable_web_page_preview: true }),
    });
    return r.ok;
  } catch { return false; }
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'OPTIONS' && !appelInterne(req)) return refus();
  let body: any = {};
  if (req.method === 'POST') { try { body = await req.json(); } catch { /* corps vide */ } }
  const dryRun = !!body.dryRun;
  const maintenant = new Date();
  const { jour, bloc } = creneauParis(maintenant);

  const depuis = new Date(maintenant.getTime() - 60 * 60000).toISOString();
  const { count: echecs, error: e1 } = await sb.from('sms_historique').select('id', { count: 'exact', head: true }).eq('statut', 'échec').gte('created_at', depuis);
  const { data: params, error: e2 } = await sb.from('parametres').select('cle, valeur').in('cle', ['last_shopify_sync', 'last_tiktok_sync']);
  const { data: gls, error: e3 } = await sb.from('gls_sync_logs').select('run_at').order('run_at', { ascending: false }).limit(1);
  if (e1 || e2 || e3) {
    // la lecture elle-même échoue : on le dit (une seule fois par bloc), c'est déjà une alerte
    const texte = `⚠️ Veilleur de santé : lecture de la base impossible (${(e1 || e2 || e3)?.message || 'erreur'}).`;
    if (dryRun) return json({ ok: false, dryRun: true, texte });
    const { error } = await sb.from('gls_alertes').insert({ type: 'veilleur_lecture', cle: `lecture-b${bloc}`, jour, message: texte, envoye: false });
    const envoye = !error ? await envoyerTelegram(texte) : false;
    return json({ ok: false, erreur: 'lecture', telegram: envoye });
  }
  const val = (c: string) => (params || []).find((p: any) => p.cle === c)?.valeur;
  const alertes = decider({
    echecsSms: echecs || 0,
    ageShopifyMin: ageMinutes(val('last_shopify_sync'), maintenant),
    ageTiktokMin: ageMinutes(val('last_tiktok_sync'), maintenant),
    ageGlsMin: ageMinutes(gls?.[0]?.run_at, maintenant),
  }, bloc);

  if (dryRun) return json({ ok: true, dryRun: true, jour, bloc, alertes });
  const envoyees: string[] = [], deja: string[] = [];
  for (const a of alertes) {
    const { error } = await sb.from('gls_alertes').insert({ type: 'veilleur_' + a.type, cle: a.cle, jour, message: a.texte, envoye: false });
    if (error) { deja.push(a.type); continue; }           // déjà alerté dans ce bloc de 3 h
    const ok = await envoyerTelegram(a.texte);
    await sb.from('gls_alertes').update({ envoye: ok }).eq('type', 'veilleur_' + a.type).eq('cle', a.cle).eq('jour', jour);
    envoyees.push(a.type + (ok ? '' : ' (Telegram a échoué)'));
  }
  return json({ ok: true, jour, bloc, alertes: alertes.length, envoyees, deja });
});
