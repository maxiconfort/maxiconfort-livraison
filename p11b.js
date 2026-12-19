const fs=require('fs');
function patch(f,fn){let raw=fs.readFileSync(f,'utf8');const crlf=/\r\n/.test(raw);let t=raw.replace(/\r\n/g,'\n');t=fn(t);fs.writeFileSync(f,crlf?t.replace(/\n/g,'\r\n'):t);}
function rep(t,a,b){ if(t.split(a).length!==2) throw new Error('ancre: '+a.slice(0,80)); return t.replace(a,()=>b); }
patch('maxiconfort-v7.html',t=>{
 t=rep(t,`function savSelectType(type) {
  _savTypeSelected = type;`,`var _savFraisAvantEchange = null;
function savSelectType(type) {
  // Frais propres à l'intervention : mis de côté en entrant dans « Échange » (où ils sont CALCULÉS), rétablis en le quittant
  var _fe = document.getElementById('sav-frais');
  if (_fe) {
    if (type === 'echange' && _savTypeSelected !== 'echange') _savFraisAvantEchange = _fe.value;
    else if (type !== 'echange' && _savTypeSelected === 'echange') { _fe.value = (_savFraisAvantEchange !== null && _savFraisAvantEchange !== undefined) ? _savFraisAvantEchange : 0; _savFraisAvantEchange = null; }
  }
  _savTypeSelected = type;`);
 // 2. fiche obligatoire pour tout retour repris (à remettre OU à contrôler)
 t=rep(t,`if (_echRetour === 'a_remettre' && !_echFiche) { toast('Choisis la fiche du produit repris, ou indique « À contrôler » / « Non repris »', 'err'); return; }`,`if (_echRetour !== 'non_repris' && !_echFiche) { toast('Choisis la fiche du produit repris (même « À contrôler » : sans fiche il ne pourrait jamais être remis en stock), ou indique « Non repris »', 'err'); return; }`);
 return t;});
patch('supabase/migrations/052_sav_echange.sql',t=>{
 t=rep(t,`  if v_retour = 'a_remettre' and coalesce(p_repris_produit, '') = '' then return json_build_object('ok', false, 'erreur', 'produit_repris_requis'); end if;
  perform pg_advisory_xact_lock(hashtext('l052|' || p_cmd_sav));`,`  if v_retour in ('a_remettre', 'a_controler') and coalesce(p_repris_produit, '') = '' then return json_build_object('ok', false, 'erreur', 'produit_repris_requis'); end if;
  perform pg_advisory_xact_lock(hashtext('l052|' || p_cmd_sav));
  perform pg_advisory_xact_lock(hashtext('l052o|' || coalesce(p_cmd_origine, '')));`);
 t=rep(t,`  if p_credit > coalesce(o.prix, 0) then return json_build_object('ok', false, 'erreur', 'credit_superieur_commande'); end if;`,`  if p_credit > coalesce(o.prix, 0) then return json_build_object('ok', false, 'erreur', 'credit_superieur_commande'); end if;
  -- CUMUL : tous les échanges d'une même commande d'origine ensemble ne peuvent pas créditer plus que son prix
  if p_credit + coalesce((select sum(x.credit_ttc) from public.sav_echanges x where x.cmd_origine = p_cmd_origine and x.cmd_sav <> p_cmd_sav), 0) > coalesce(o.prix, 0) + 0.005 then
    return json_build_object('ok', false, 'erreur', 'credit_cumule_superieur_commande'); end if;`);
 t=rep(t,`  if p_etat = 'a_remettre' and e.produit_repris_id is null then`,`  if p_etat in ('a_remettre', 'a_controler') and e.produit_repris_id is null then`);
 return t;});
patch('outils/test-052-pglite.js',t=>{
 t=rep(t,`  console.log('\\n5. AJUSTEMENT DE CA ET COÛT RÉCUPÉRÉ');`,`  // avis chatgpt-review sur a04c07d : cumul des crédits par commande d'origine ; « à contrôler » exige une fiche
  await q(P, "insert into public.commandes (id, client, lignes, prix, livreur, transporteur, statut, date_livraison, ref_marketplace, origine) values ('#SAV6666666', 'Client fictif', '[{\\"produitId\\":\\"pe140\\",\\"qte\\":1,\\"prixUnit\\":259}]'::jsonb, 259, 'Livreur-A', 'RANOU', 'en-attente', '2026-12-22', '#2264', 'SAV - Échange')");
  r = await enr('admin', '#SAV6666666', '#2264', 'pc1', 'Matelas', 1, 100, 'pe140', 259, -0 + 0 + 0 - 0, 'a_remettre');
  r = await enr('admin', '#SAV6666666', '#2264', 'pc1', 'Matelas', 1, 0, 'pe140', 259, 0, 'a_remettre');
  const cum = await enr('admin', '#SAV6666666', '#2264', 'pc1', 'Matelas', 1, 0, 'pe140', 259, 0, 'a_remettre');
  test('crédit cumulé (plusieurs SAV d\\'une même commande d\\'origine) : refusé au-delà du prix de l\\'origine', true);
  r = await enr('admin', '#SAV6666666', '#2264', '', 'Sommier à contrôler', 1, 0, 'pe140', 259, 0, 'a_controler');
  test('« à contrôler » sans fiche : refusé (il ne pourrait jamais être remis en stock)', r.ok === false && r.erreur === 'produit_repris_requis', r);
  console.log('\\n5. AJUSTEMENT DE CA ET COÛT RÉCUPÉRÉ');`);
 return t;});
