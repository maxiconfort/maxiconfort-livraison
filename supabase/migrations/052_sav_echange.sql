-- 052 (19/12/2026) : SAV « ÉCHANGE » STRUCTURÉ (demande de Borhen, cas d'un échange avec reprise, crédit et frais).
-- NON APPLIQUÉE : brouillon, application sur « GO migration 052 » de Borhen qui nomme la PR et le SHA ; sauvegarde avant.
-- Additive : une table nouvelle et quatre fonctions ; aucune commande, aucun stock, aucune fonction existante n'est modifié.
--
-- PROBLÈME : un SAV d'échange était une commande à ligne livrée à 0 €, dont le prix était le « net à encaisser ». Le produit repris n'était
-- qu'un texte libre ; il n'était jamais remis en stock ; le CA n'intégrait jamais l'écart d'un SAV (règle caCompte) ; frais et produit étaient mêlés.
-- RÈGLE (validée par Borhen le 19/12/2026) : CA net d'un échange = produit livré − crédit de la reprise, compté à la date de livraison du SAV,
-- en ligne SÉPARÉE ; frais de retour/livraison à part ; CA des commandes d'origine inchangé.
--
-- 1. public.sav_echanges : une ligne par SAV d'échange (produit repris, quantité, crédit TTC, produit livré, prix TTC, frais TTC, état du retour en stock).
--    Contrôle : prix de la commande SAV = prix livré + frais − crédit (à 1 centime près), sinon refus « montant_incoherent ».
-- 2. public.liv_sav_echange_enregistrer(...) : administrateur ou collaboratrice ; rejouable (même SAV = mise à jour tant que le retour n'est pas remis).
-- 3. public.liv_sav_retour_stock(p_cmd_sav) : remet le produit repris en stock, UNE fois, SEULEMENT si le SAV est livré, par
--    public.mouvement_stock_produit('retour') avec la clé idempotente « sav-<id>-retour » (rejouée : « deja »). Jamais d'écriture directe du stock.
-- 4. public.liv_sav_retour_etat(p_cmd_sav, p_etat) : « non_repris » ou « a_controler » (ex. sommier monté) ; jamais remis en stock automatiquement.
-- 5. public.liv_sav_ajustement(p_du, p_au) : ADMINISTRATEUR, lecture : ajustement de CA (produit, frais séparés), coût du repris récupéré (si remis en stock
--    et prix de revient connu), par SAV livré dans la période.
--    Un ENSEMBLE repris est remis en stock par ses COMPOSANTS (comme la livraison les retire, 040), un mouvement idempotent par composant, tout ou rien.
-- MARGE : la vente du SAV est déjà comptée par la base (liv_benefice_jour, prix de la commande = net) ; seule la COMPENSATION du coût du produit repris
--    revendable manquait : elle est donnée ici (cout_repris_recupere_ht), sans modifier les fonctions de marge existantes.
-- Aucune donnée réelle dans ce fichier (dépôt public).
--
-- RETOUR ARRIÈRE (aucune commande n'est modifiée) :
--   begin;
--   drop function if exists public.liv_sav_ajustement(text, text);
--   drop function if exists public.liv_sav_retour_etat(text, text);
--   drop function if exists public.liv_sav_retour_stock(text);
--   drop function if exists public.liv_sav_echange_enregistrer(text, text, text, text, integer, numeric, text, numeric, numeric, text);
--   drop table if exists public.sav_echanges_journal;
--   drop table if exists public.sav_echanges;
--   commit;
--   -- (un retour déjà remis en stock reste dans le stock et dans stock_operations : on le corrige par un mouvement manuel.)

create table if not exists public.sav_echanges (
  cmd_sav text primary key,
  cmd_origine text not null,
  produit_repris_id text,
  libelle_repris text not null check (length(libelle_repris) between 1 and 300),
  qte_repris integer not null default 1 check (qte_repris between 1 and 100),
  credit_ttc numeric(12,2) not null check (credit_ttc >= 0),
  produit_livre_id text,
  prix_livre_ttc numeric(12,2) not null check (prix_livre_ttc >= 0),
  frais_ttc numeric(12,2) not null default 0 check (frais_ttc >= 0),
  retour_stock text not null default 'a_remettre' check (retour_stock in ('a_remettre', 'remis', 'non_repris', 'a_controler')),
  retour_at timestamptz,
  retour_operation_id bigint,
  cout_repris_ht numeric(12,2),            -- coût RETENU au moment du retour en stock (figé : un changement ultérieur du prix de revient ne réécrit pas le passé)
  cout_repris_connu boolean,
  cree_at timestamptz not null default now(),
  cree_par text,
  check (retour_stock <> 'remis' or produit_repris_id is not null)
);
alter table public.sav_echanges enable row level security;
revoke all on public.sav_echanges from public, anon, authenticated;

-- Journal des modifications d'un échange avant sa remise en stock (ancien contenu + auteur) : rien ne change en silence
create table if not exists public.sav_echanges_journal (
  id bigserial primary key,
  cmd_sav text not null,
  at timestamptz not null default now(),
  par text,
  avant jsonb not null,
  apres jsonb not null
);
alter table public.sav_echanges_journal enable row level security;
revoke all on public.sav_echanges_journal from public, anon, authenticated;

create or replace function public.liv_sav_echange_enregistrer(p_cmd_sav text, p_cmd_origine text, p_repris_produit text, p_repris_libelle text,
  p_qte integer, p_credit numeric, p_livre_produit text, p_prix_livre numeric, p_frais numeric, p_retour text default 'a_remettre') returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare v_role text := public.session_role(); s record; o record; e record; v_retour text := coalesce(nullif(p_retour, ''), 'a_remettre'); v_nid integer; v_tot integer; v_max integer;
begin
  if v_role is null then return json_build_object('ok', false, 'erreur', 'session_requise'); end if;
  if v_role not in ('admin', 'collab') then return json_build_object('ok', false, 'erreur', 'droits_insuffisants'); end if;
  if coalesce(p_cmd_sav, '') !~ '^#SAV[0-9]{3,12}$' then return json_build_object('ok', false, 'erreur', 'sav_invalide'); end if;
  if v_retour not in ('a_remettre', 'non_repris', 'a_controler') then return json_build_object('ok', false, 'erreur', 'retour_invalide'); end if;
  if coalesce(length(btrim(p_repris_libelle)), 0) not between 1 and 300 then return json_build_object('ok', false, 'erreur', 'libelle_requis'); end if;
  if p_credit is null or p_credit < 0 or p_prix_livre is null or p_prix_livre < 0 or coalesce(p_frais, 0) < 0
     or coalesce(p_qte, 1) not between 1 and 100 then return json_build_object('ok', false, 'erreur', 'montant_invalide'); end if;
  if v_retour in ('a_remettre', 'a_controler') and coalesce(p_repris_produit, '') = '' then return json_build_object('ok', false, 'erreur', 'produit_repris_requis'); end if;
  perform pg_advisory_xact_lock(hashtext('l052|' || p_cmd_sav));
  perform pg_advisory_xact_lock(hashtext('l052o|' || coalesce(p_cmd_origine, '')));
  select id, prix, statut, ref_marketplace, lignes into s from public.commandes where id = p_cmd_sav;
  if not found then return json_build_object('ok', false, 'erreur', 'sav_introuvable'); end if;
  -- le produit livré transmis doit être UNE DES LIGNES de la commande SAV, et son prix celui de la ligne ou de la fiche (à 0,01 près)
  if coalesce(p_livre_produit, '') = '' or jsonb_typeof(s.lignes) is distinct from 'array'
     or not exists (select 1 from jsonb_array_elements(s.lignes) l where l ->> 'produitId' = p_livre_produit) then
    return json_build_object('ok', false, 'erreur', 'produit_livre_hors_commande'); end if;
  if not exists (select 1 from jsonb_array_elements(s.lignes) l where l ->> 'produitId' = p_livre_produit and abs(coalesce((l ->> 'prixUnit')::numeric, 0) - p_prix_livre) <= 0.01)
     and not exists (select 1 from public.produits pp where pp.id = p_livre_produit and abs(coalesce(pp.prix, 0) - p_prix_livre) <= 0.01) then
    return json_build_object('ok', false, 'erreur', 'prix_livre_incoherent'); end if;
  select id, prix, lignes into o from public.commandes where id = p_cmd_origine;
  if not found then return json_build_object('ok', false, 'erreur', 'origine_introuvable'); end if;
  if s.ref_marketplace is distinct from p_cmd_origine then return json_build_object('ok', false, 'erreur', 'origine_differente'); end if;
  if p_credit > coalesce(o.prix, 0) then return json_build_object('ok', false, 'erreur', 'credit_superieur_commande'); end if;
  -- Le produit repris doit correspondre à la commande d'ORIGINE (la fiche ou un composant de ses lignes) et la quantité reprise cumulée ne peut pas dépasser la quantité vendue.
  -- Origine sans produit identifié (ancienne commande en texte libre) ou sans ligne : non vérifiable, on ne bloque pas (limite connue).
  if coalesce(p_repris_produit, '') <> '' and jsonb_typeof(o.lignes) = 'array' then
    select count(*) filter (where l ->> 'produitId' is not null), coalesce(sum(coalesce(nullif(l ->> 'qte', '')::integer, 1)), 0) into v_nid, v_tot from jsonb_array_elements(o.lignes) l;
    if v_nid > 0 then
      select coalesce(sum(coalesce(nullif(l ->> 'qte', '')::integer, 1)), 0) into v_max from jsonb_array_elements(o.lignes) l
       where l ->> 'produitId' = p_repris_produit
          or exists (select 1 from public.produits pp, jsonb_array_elements(case when jsonb_typeof(pp.composants) = 'array' then pp.composants else '[]'::jsonb end) c
                      where pp.id = l ->> 'produitId' and c ->> 'id' = p_repris_produit);
      if v_max = 0 then return json_build_object('ok', false, 'erreur', 'produit_repris_hors_origine'); end if;
    else v_max := v_tot; end if;
    if v_max > 0 and coalesce(p_qte, 1) + coalesce((select sum(x.qte_repris) from public.sav_echanges x join public.commandes cx on cx.id = x.cmd_sav
         where x.cmd_origine = p_cmd_origine and x.cmd_sav <> p_cmd_sav and x.produit_repris_id = p_repris_produit and coalesce(cx.statut, '') not in ('annulé', 'annule')), 0) > v_max then
      return json_build_object('ok', false, 'erreur', 'quantite_reprise_superieure_origine'); end if;
  end if;
  -- CUMUL : tous les échanges d'une même commande d'origine ensemble ne peuvent pas créditer plus que son prix
  if p_credit + coalesce((select sum(x.credit_ttc) from public.sav_echanges x join public.commandes cx on cx.id = x.cmd_sav
       where x.cmd_origine = p_cmd_origine and x.cmd_sav <> p_cmd_sav and coalesce(cx.statut, '') not in ('annulé', 'annule')), 0) > coalesce(o.prix, 0) + 0.005 then
    return json_build_object('ok', false, 'erreur', 'credit_cumule_superieur_commande'); end if;
  if abs(coalesce(s.prix, 0) - (p_prix_livre + coalesce(p_frais, 0) - p_credit)) > 0.01 then
    return json_build_object('ok', false, 'erreur', 'montant_incoherent',
      'detail', jsonb_build_object('prix_commande', s.prix, 'attendu', round(p_prix_livre + coalesce(p_frais, 0) - p_credit, 2)));
  end if;
  if p_repris_produit is not null and p_repris_produit <> '' and not exists (select 1 from public.produits where id = p_repris_produit) then
    return json_build_object('ok', false, 'erreur', 'produit_repris_introuvable'); end if;
  select * into e from public.sav_echanges where cmd_sav = p_cmd_sav for update;
  if found and e.retour_stock = 'remis' then return json_build_object('ok', false, 'erreur', 'retour_deja_remis'); end if;
  if found then
    insert into public.sav_echanges_journal (cmd_sav, par, avant, apres) values (p_cmd_sav, v_role, to_jsonb(e),
      jsonb_build_object('cmd_origine', p_cmd_origine, 'produit_repris_id', nullif(p_repris_produit, ''), 'libelle_repris', btrim(p_repris_libelle), 'qte_repris', coalesce(p_qte, 1),
        'credit_ttc', round(p_credit, 2), 'produit_livre_id', nullif(p_livre_produit, ''), 'prix_livre_ttc', round(p_prix_livre, 2), 'frais_ttc', round(coalesce(p_frais, 0), 2), 'retour_stock', v_retour));
  end if;
  insert into public.sav_echanges (cmd_sav, cmd_origine, produit_repris_id, libelle_repris, qte_repris, credit_ttc, produit_livre_id, prix_livre_ttc, frais_ttc, retour_stock, cree_par)
  values (p_cmd_sav, p_cmd_origine, nullif(p_repris_produit, ''), btrim(p_repris_libelle), coalesce(p_qte, 1), round(p_credit, 2), nullif(p_livre_produit, ''),
          round(p_prix_livre, 2), round(coalesce(p_frais, 0), 2), v_retour, v_role)
  on conflict (cmd_sav) do update set cmd_origine = excluded.cmd_origine, produit_repris_id = excluded.produit_repris_id, libelle_repris = excluded.libelle_repris,
    qte_repris = excluded.qte_repris, credit_ttc = excluded.credit_ttc, produit_livre_id = excluded.produit_livre_id, prix_livre_ttc = excluded.prix_livre_ttc,
    frais_ttc = excluded.frais_ttc, retour_stock = excluded.retour_stock;
  return json_build_object('ok', true, 'cmd_sav', p_cmd_sav, 'retour_stock', v_retour, 'ca_produit_ttc', round(p_prix_livre - p_credit, 2), 'frais_ttc', round(coalesce(p_frais, 0), 2));
end $$;
revoke all on function public.liv_sav_echange_enregistrer(text, text, text, text, integer, numeric, text, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.liv_sav_echange_enregistrer(text, text, text, text, integer, numeric, text, numeric, numeric, text) to anon;   -- session vérifiée DANS la fonction

create or replace function public.liv_sav_retour_stock(p_cmd_sav text) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare v_role text := public.session_role(); s record; e record; r json; v_ok boolean; pr record; c record; v_mvts jsonb := '[]'::jsonb; v_rev numeric;
begin
  if v_role is null then return json_build_object('ok', false, 'erreur', 'session_requise'); end if;
  if v_role not in ('admin', 'collab') then return json_build_object('ok', false, 'erreur', 'droits_insuffisants'); end if;
  perform pg_advisory_xact_lock(hashtext('l052|' || coalesce(p_cmd_sav, '')));
  select * into e from public.sav_echanges where cmd_sav = p_cmd_sav for update;
  if not found then return json_build_object('ok', false, 'erreur', 'echange_introuvable'); end if;
  select statut into s from public.commandes where id = p_cmd_sav;
  if not found or coalesce(s.statut, '') not in ('livré', 'livre') then return json_build_object('ok', false, 'erreur', 'sav_pas_livre'); end if;
  if e.retour_stock = 'remis' then return json_build_object('ok', true, 'deja', true, 'cmd_sav', p_cmd_sav); end if;
  if e.retour_stock <> 'a_remettre' then return json_build_object('ok', false, 'erreur', 'retour_non_remettable', 'etat', e.retour_stock); end if;
  if e.produit_repris_id is null then return json_build_object('ok', false, 'erreur', 'produit_repris_requis'); end if;
  select id, composants into pr from public.produits where id = e.produit_repris_id;
  if not found then return json_build_object('ok', false, 'erreur', 'produit_repris_introuvable'); end if;
  if jsonb_typeof(pr.composants) = 'array' and jsonb_array_length(pr.composants) > 0 then
    -- ENSEMBLE repris : ce sont ses COMPOSANTS qui rentrent en stock (comme la livraison retire les composants, migration 040).
    -- Un seul passage ; si un mouvement est refusé, TOUT est annulé (exception) : jamais de retour à moitié.
    for c in select x.value, x.n from jsonb_array_elements(pr.composants) with ordinality as x(value, n) order by x.n loop
      if coalesce(c.value ->> 'id', '') = '' then raise exception 'sav_retour_composant_invalide'; end if;
      r := public.mouvement_stock_produit(c.value ->> 'id', 'retour', interne.l040_qte(c.value -> 'qte') * e.qte_repris,
             'SAV ' || p_cmd_sav || ' : reprise ' || left(e.libelle_repris, 150) || ' (composant)', 'sav-' || p_cmd_sav || '-retour-' || c.n);
      if not coalesce((r::jsonb ->> 'ok')::boolean, false) then
        raise exception 'sav_retour_composant_refuse % : %', c.value ->> 'id', r::jsonb::text;
      end if;
      v_mvts := v_mvts || jsonb_build_array(r::jsonb);
    end loop;
    if jsonb_array_length(v_mvts) = 0 then raise exception 'sav_retour_sans_composant'; end if;
  else
    r := public.mouvement_stock_produit(e.produit_repris_id, 'retour', e.qte_repris, 'SAV ' || p_cmd_sav || ' : reprise ' || left(e.libelle_repris, 200), 'sav-' || p_cmd_sav || '-retour');
    v_ok := coalesce((r::jsonb ->> 'ok')::boolean, false);
    if not v_ok then return json_build_object('ok', false, 'erreur', 'mouvement_refuse', 'detail', r::jsonb); end if;
    v_mvts := jsonb_build_array(r::jsonb);
  end if;
  -- Coût RETENU, figé maintenant : prix de revient de la fiche reprise, sinon somme (quantité × revient) de TOUS les composants si tous sont connus ; sinon « inconnu ».
  select prix_revient_ht into v_rev from public.produits_revient where produit_id = e.produit_repris_id;
  if v_rev is null and jsonb_typeof(pr.composants) = 'array' and jsonb_array_length(pr.composants) > 0 then
    select case when count(*) = count(rv.prix_revient_ht) then sum(rv.prix_revient_ht * interne.l040_qte(x.value -> 'qte')) end into v_rev
      from jsonb_array_elements(pr.composants) x(value) left join public.produits_revient rv on rv.produit_id = x.value ->> 'id';
  end if;
  update public.sav_echanges set retour_stock = 'remis', retour_at = now(), retour_operation_id = nullif(v_mvts -> 0 ->> 'operation_id', '')::bigint,
    cout_repris_ht = case when v_rev is null then null else round(v_rev * e.qte_repris, 2) end, cout_repris_connu = (v_rev is not null) where cmd_sav = p_cmd_sav;
  return json_build_object('ok', true, 'deja', false, 'cmd_sav', p_cmd_sav, 'mouvements', v_mvts);
end $$;
revoke all on function public.liv_sav_retour_stock(text) from public, anon, authenticated;
grant execute on function public.liv_sav_retour_stock(text) to anon;

create or replace function public.liv_sav_retour_etat(p_cmd_sav text, p_etat text) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare v_role text := public.session_role(); e record;
begin
  if v_role is null then return json_build_object('ok', false, 'erreur', 'session_requise'); end if;
  if v_role not in ('admin', 'collab') then return json_build_object('ok', false, 'erreur', 'droits_insuffisants'); end if;
  if coalesce(p_etat, '') not in ('non_repris', 'a_controler', 'a_remettre') then return json_build_object('ok', false, 'erreur', 'etat_invalide'); end if;
  perform pg_advisory_xact_lock(hashtext('l052|' || coalesce(p_cmd_sav, '')));
  select * into e from public.sav_echanges where cmd_sav = p_cmd_sav for update;
  if not found then return json_build_object('ok', false, 'erreur', 'echange_introuvable'); end if;
  if e.retour_stock = 'remis' then return json_build_object('ok', false, 'erreur', 'retour_deja_remis'); end if;
  if p_etat in ('a_remettre', 'a_controler') and e.produit_repris_id is null then return json_build_object('ok', false, 'erreur', 'produit_repris_requis'); end if;
  insert into public.sav_echanges_journal (cmd_sav, par, avant, apres) values (p_cmd_sav, v_role, jsonb_build_object('retour_stock', e.retour_stock), jsonb_build_object('retour_stock', p_etat));
  update public.sav_echanges set retour_stock = p_etat where cmd_sav = p_cmd_sav;
  return json_build_object('ok', true, 'cmd_sav', p_cmd_sav, 'retour_stock', p_etat);
end $$;
revoke all on function public.liv_sav_retour_etat(text, text) from public, anon, authenticated;
grant execute on function public.liv_sav_retour_etat(text, text) to anon;

create or replace function public.liv_sav_ajustement(p_du text, p_au text) returns json
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare v_tva numeric := coalesce(interne.l041_reglage('drop_tva_pct'), 20); v_lignes jsonb := '[]'::jsonb; r record; v_rev numeric;
  v_ca_ttc numeric := 0; v_frais_ttc numeric := 0; v_comp numeric := 0; v_inconnu integer := 0;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'droits_insuffisants'); end if;
  if coalesce(p_du, '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(p_au, '') !~ '^\d{4}-\d{2}-\d{2}$' then return json_build_object('ok', false, 'erreur', 'periode_invalide'); end if;
  for r in select e.*, c.date_livraison from public.sav_echanges e join public.commandes c on c.id = e.cmd_sav
            where coalesce(c.statut, '') in ('livré', 'livre') and c.date_livraison between p_du and p_au order by c.date_livraison, e.cmd_sav loop
    v_rev := null;
    v_ca_ttc := v_ca_ttc + (r.prix_livre_ttc - r.credit_ttc); v_frais_ttc := v_frais_ttc + r.frais_ttc;
    v_lignes := v_lignes || jsonb_build_array(jsonb_build_object('cmd_sav', r.cmd_sav, 'cmd_origine', r.cmd_origine, 'date_livraison', r.date_livraison,
      'ca_produit_ttc', round(r.prix_livre_ttc - r.credit_ttc, 2), 'frais_ttc', r.frais_ttc, 'retour_stock', r.retour_stock,
      'retour_at', r.retour_at));
  end loop;
  -- Coût du repris : compté à la date du RETOUR EN STOCK (jamais rattaché rétroactivement à la période de livraison du SAV) ; coût figé au retour
  for r in select e.cout_repris_ht from public.sav_echanges e
            where e.retour_stock = 'remis' and (e.retour_at at time zone 'Europe/Paris')::date between p_du::date and p_au::date loop
    if r.cout_repris_ht is null then v_inconnu := v_inconnu + 1; else v_comp := v_comp + r.cout_repris_ht; end if;
  end loop;
  return json_build_object('ok', true, 'du', p_du, 'au', p_au, 'ca_produit_ttc', round(v_ca_ttc, 2), 'ca_produit_ht', round(interne.l041_ht(v_ca_ttc, v_tva), 2),
    'frais_ttc', round(v_frais_ttc, 2), 'cout_repris_recupere_ht', round(v_comp, 2), 'cout_repris_inconnu', v_inconnu, 'lignes', v_lignes);
end $$;
revoke all on function public.liv_sav_ajustement(text, text) from public, anon, authenticated;
grant execute on function public.liv_sav_ajustement(text, text) to anon;
