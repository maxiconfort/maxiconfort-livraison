-- 061 — SAV à plusieurs produits : liste des articles À REPRENDRE et retour en stock décidé par le bureau (30/12/2026)
-- NON APPLIQUÉE : sur GO de Borhen. Additive : deux tables et des fonctions nouvelles ; aucune table, fonction ou donnée existante modifiée.
-- Dépend de la 040 (mouvement_stock_produit) et de la 041 (commande_pieces, l041_decomposer).
--
-- Problème : l'article repris au client n'était qu'un texte libre, jamais remis en stock ; deux articles = deux fiches SAV.
-- 1. liv_sav_reprenables(origine) : articles réels livrés au client (pièces confirmées ; sinon lignes décomposées d'une commande « livré »), y compris par un SAV
--    précédent, et quantité encore reprenable. Un SAV annulé ou supprimé libère sa quantité, sauf ce qui a réellement été repris.
-- 2. liv_sav_reprises_enregistrer(sav, origine, lignes) : la liste d'UN SAV, une seule fois (rejouable à l'identique), plafonnée ci-dessus.
--    Article sans lien catalogue : accepté (texte libre), jamais compté en stock.
-- 3. liv_sav_reprise_decider(reprise, etat, quantité, clé) : SAV LIVRÉ seulement ; « bon » (retour en stock par mouvement_stock_produit),
--    « abime » (trace, aucun stock) ou « non_repris ». En plusieurs fois possible, jamais plus que la quantité prévue. Une clé = une décision.
-- 4. liv_sav_reprise_annuler(décision, motif) : erreur de clic ; « bon » : le stock est repris (refus s'il n'y en a plus assez).
-- 5. liv_sav_reprises(sav) : lecture. Toutes : administrateur ou collaboratrice, jamais le livreur. Rien n'est automatique.
--
-- RETOUR ARRIÈRE (le stock déjà rendu reste rendu, tracé dans stock_operations) :
--   begin;
--   drop function if exists public.liv_sav_reprises(text), public.liv_sav_reprise_annuler(bigint, text),
--     public.liv_sav_reprise_decider(bigint, text, integer, text), public.liv_sav_reprises_enregistrer(text, text, jsonb),
--     public.liv_sav_reprenables(text), interne.l061_reprenables(text, text), interne.l061_bureau();
--   drop table if exists public.sav_reprises_decisions, public.sav_reprises;
--   commit;

create table if not exists public.sav_reprises (
  id bigint generated always as identity primary key,
  cmd_sav text not null,
  rang integer not null,
  cmd_origine text not null,
  produit_id text,                       -- null : texte libre, sans lien catalogue
  libelle text not null check (length(libelle) between 1 and 300),
  qte integer not null check (qte between 1 and 100),
  cree_at timestamptz not null default now(),
  cree_par text,
  unique (cmd_sav, rang)
);
create index if not exists sav_reprises_origine_idx on public.sav_reprises (cmd_origine);
create table if not exists public.sav_reprises_decisions (
  id bigint generated always as identity primary key,
  reprise_id bigint not null references public.sav_reprises (id),
  etat text not null check (etat in ('bon', 'abime', 'non_repris')),
  qte integer not null check (qte between 1 and 100),
  cle text not null unique,
  operation_id bigint,                   -- mouvement de stock (« bon » et article relié seulement)
  at timestamptz not null default now(),
  par text,
  annulee_at timestamptz, annulee_par text, annulee_motif text
);
create index if not exists sav_reprises_decisions_idx on public.sav_reprises_decisions (reprise_id);
alter table public.sav_reprises enable row level security;
alter table public.sav_reprises_decisions enable row level security;
revoke all on public.sav_reprises, public.sav_reprises_decisions from public, anon, authenticated;

create or replace function interne.l061_bureau() returns text
language sql stable security definer set search_path = public, pg_catalog as $$
  select case when public.session_role() is null then 'session_requise' when public.session_role() not in ('admin', 'collab') then 'droits_insuffisants' end $$;
revoke all on function interne.l061_bureau() from public, anon, authenticated;

create or replace function interne.l061_reprenables(p_origine text, p_exclure text)
returns table (produit_id text, libelle text, livre integer, deja integer)
language sql stable security definer set search_path = public, interne, pg_catalog as $$
  with cmds as (
    select c.id, c.lignes, c.produit, c.qte, exists (select 1 from public.commande_pieces q where q.cmd_id = c.id and q.livraison in ('livree', 'non_livree')) as confirmee
      from public.commandes c
     where (c.id = p_origine and (coalesce(c.statut, '') in ('livré', 'livre')   -- jamais un article que le client n'a pas reçu
              or exists (select 1 from public.commande_pieces q where q.cmd_id = c.id and q.livraison = 'livree')))
        or (c.ref_marketplace = p_origine and c.id like '#SAV%' and c.id is distinct from p_exclure and coalesce(c.statut, '') in ('livré', 'livre')
            and jsonb_typeof(c.lignes) = 'array' and jsonb_array_length(c.lignes) > 0)
  ), unites as (
    select q.produit_id, q.libelle from cmds c join public.commande_pieces q on q.cmd_id = c.id and q.livraison = 'livree' where c.confirmee
    union all
    select d.produit_id, d.libelle from cmds c cross join lateral interne.l041_decomposer(c.lignes, c.produit, to_jsonb(c.qte)) d where not c.confirmee
  ), livres as (
    select u.produit_id, case when u.produit_id is null then u.libelle end as texte, min(u.libelle) as libelle, count(*)::integer as n from unites u group by 1, 2
  ), engages as (
    select r.produit_id, case when r.produit_id is null then r.libelle end as texte,
           sum(x.pris + case when c.id is not null and coalesce(c.statut, '') not in ('annulé', 'annule') then r.qte - x.pris - x.non_repris else 0 end)::integer as n
      from public.sav_reprises r left join public.commandes c on c.id = r.cmd_sav
      cross join lateral (select coalesce(sum(d.qte) filter (where d.etat <> 'non_repris'), 0) as pris, coalesce(sum(d.qte) filter (where d.etat = 'non_repris'), 0) as non_repris
                            from public.sav_reprises_decisions d where d.reprise_id = r.id and d.annulee_at is null) x
     where r.cmd_origine = p_origine and r.cmd_sav is distinct from p_exclure group by 1, 2
  )
  select l.produit_id, l.libelle, l.n, coalesce(e.n, 0) from livres l
    left join engages e on e.produit_id is not distinct from l.produit_id and e.texte is not distinct from l.texte order by l.libelle, l.produit_id $$;
revoke all on function interne.l061_reprenables(text, text) from public, anon, authenticated;

create or replace function public.liv_sav_reprenables(p_origine text) returns json
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
begin
  if interne.l061_bureau() is not null then return json_build_object('ok', false, 'erreur', interne.l061_bureau()); end if;
  if not exists (select 1 from public.commandes where id = p_origine) then return json_build_object('ok', false, 'erreur', 'origine_introuvable'); end if;
  return json_build_object('ok', true, 'articles', coalesce((select json_agg(json_build_object('produit_id', r.produit_id, 'libelle', r.libelle, 'livre', r.livre,
    'reste', greatest(0, r.livre - r.deja))) from interne.l061_reprenables(p_origine, null) r), '[]'::json));
end $$;
revoke all on function public.liv_sav_reprenables(text) from public, anon, authenticated;
grant execute on function public.liv_sav_reprenables(text) to anon;   -- session vérifiée DANS la fonction

create or replace function public.liv_sav_reprises_enregistrer(p_sav text, p_origine text, p_lignes jsonb) returns json
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare s record; v jsonb; x record; v_avant jsonb;
begin
  if interne.l061_bureau() is not null then return json_build_object('ok', false, 'erreur', interne.l061_bureau()); end if;
  if jsonb_typeof(p_lignes) is distinct from 'array' then return json_build_object('ok', false, 'erreur', 'liste_invalide'); end if;
  if jsonb_array_length(p_lignes) not between 1 and 30 then return json_build_object('ok', false, 'erreur', 'liste_invalide'); end if;
  if exists (select 1 from jsonb_array_elements(p_lignes) l where jsonb_typeof(l.value) <> 'object' or coalesce(l.value ->> 'qte', '') !~ '^[1-9][0-9]?$|^100$'
               or length(btrim(coalesce(l.value ->> 'libelle', ''))) not between 1 and 300) then
    return json_build_object('ok', false, 'erreur', 'liste_invalide'); end if;
  select jsonb_agg(jsonb_build_object('produit_id', nullif(btrim(l.value ->> 'produit_id'), ''), 'libelle', btrim(l.value ->> 'libelle'), 'qte', (l.value ->> 'qte')::integer) order by l.n)
    into v from jsonb_array_elements(p_lignes) with ordinality as l(value, n);
  perform pg_advisory_xact_lock(hashtextextended('l061|' || coalesce(p_origine, ''), 0));   -- deux SAV de la même commande : l'un après l'autre
  select id, statut, ref_marketplace, origine into s from public.commandes where id = p_sav and id like '#SAV%' and origine like 'SAV%';
  if not found then return json_build_object('ok', false, 'erreur', 'sav_introuvable'); end if;
  if s.ref_marketplace is distinct from p_origine then return json_build_object('ok', false, 'erreur', 'origine_differente'); end if;
  select jsonb_agg(jsonb_build_object('produit_id', r.produit_id, 'libelle', r.libelle, 'qte', r.qte) order by r.rang) into v_avant from public.sav_reprises r where r.cmd_sav = p_sav;
  if v_avant is not null then
    if v_avant = v then return json_build_object('ok', true, 'deja', true); end if;
    return json_build_object('ok', false, 'erreur', 'liste_deja_enregistree');
  end if;
  if coalesce(s.statut, '') in ('annulé', 'annule') then return json_build_object('ok', false, 'erreur', 'sav_annule'); end if;
  -- quantité par article relié : jamais plus que ce que le client a encore ; un article relié absent de la commande est refusé
  for x in select l.value ->> 'produit_id' as pid, sum((l.value ->> 'qte')::integer) as n, min(l.value ->> 'libelle') as lib from jsonb_array_elements(v) l
            where l.value ->> 'produit_id' is not null group by 1 loop
    if x.n > coalesce((select r.livre - r.deja from interne.l061_reprenables(p_origine, p_sav) r where r.produit_id = x.pid), 0) then
      return json_build_object('ok', false, 'erreur', 'quantite_superieure_livree', 'libelle', x.lib); end if;
  end loop;
  insert into public.sav_reprises (cmd_sav, rang, cmd_origine, produit_id, libelle, qte, cree_par)
  select p_sav, l.n, p_origine, l.value ->> 'produit_id', l.value ->> 'libelle', (l.value ->> 'qte')::integer, interne.l041_acteur() from jsonb_array_elements(v) with ordinality as l(value, n);
  return json_build_object('ok', true, 'deja', false);
end $$;
revoke all on function public.liv_sav_reprises_enregistrer(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.liv_sav_reprises_enregistrer(text, text, jsonb) to anon;

create or replace function public.liv_sav_reprise_decider(p_reprise bigint, p_etat text, p_qte integer, p_cle text) returns json
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare r record; d record; m jsonb; v_reste integer; v_op bigint; v_id bigint; v_statut text;
begin
  if interne.l061_bureau() is not null then return json_build_object('ok', false, 'erreur', interne.l061_bureau()); end if;
  if coalesce(p_etat, '') not in ('bon', 'abime', 'non_repris') then return json_build_object('ok', false, 'erreur', 'etat_invalide'); end if;
  if coalesce(p_cle, '') !~ '^[A-Za-z0-9_-]{8,80}$' then return json_build_object('ok', false, 'erreur', 'cle_invalide'); end if;
  if p_qte is null or p_qte < 1 then return json_build_object('ok', false, 'erreur', 'quantite_invalide'); end if;
  select * into r from public.sav_reprises where id = p_reprise for update;
  if not found then return json_build_object('ok', false, 'erreur', 'reprise_introuvable'); end if;
  select * into d from public.sav_reprises_decisions where cle = p_cle;
  if found then
    if d.annulee_at is not null then return json_build_object('ok', false, 'erreur', 'decision_annulee'); end if;
    if d.reprise_id <> p_reprise or d.etat <> p_etat or d.qte <> p_qte then return json_build_object('ok', false, 'erreur', 'cle_deja_utilisee'); end if;
    return json_build_object('ok', true, 'deja', true, 'en_stock', d.operation_id is not null);
  end if;
  select statut into v_statut from public.commandes where id = r.cmd_sav for share;
  if not found or coalesce(v_statut, '') not in ('livré', 'livre') then return json_build_object('ok', false, 'erreur', 'sav_pas_livre'); end if;
  v_reste := r.qte - coalesce((select sum(x.qte) from public.sav_reprises_decisions x where x.reprise_id = r.id and x.annulee_at is null), 0);
  if p_qte > v_reste then return json_build_object('ok', false, 'erreur', 'quantite_superieure_reste', 'reste', v_reste); end if;
  if p_etat <> 'non_repris' and r.produit_id is not null then
    -- SAV annulé (quantité libérée pour un autre SAV) puis rouvert et livré : jamais plus d'articles repris que d'articles
    -- livrés au client (commande d'origine et tous ses SAV livrés, celui-ci compris : l'ordre des décisions ne change rien)
    perform pg_advisory_xact_lock(hashtextextended('l061|' || r.cmd_origine, 0));
    if p_qte + coalesce((select sum(x.qte) from public.sav_reprises_decisions x join public.sav_reprises q on q.id = x.reprise_id
                          where q.cmd_origine = r.cmd_origine and q.produit_id = r.produit_id and x.etat <> 'non_repris' and x.annulee_at is null), 0)
       > coalesce((select l.livre from interne.l061_reprenables(r.cmd_origine, null) l where l.produit_id = r.produit_id), 0) then
      return json_build_object('ok', false, 'erreur', 'quantite_superieure_livree'); end if;
  end if;
  if p_etat = 'bon' and r.produit_id is not null then
    if exists (select 1 from public.produits p where p.id = r.produit_id and jsonb_typeof(p.composants) = 'array' and jsonb_array_length(p.composants) > 0) then
      return json_build_object('ok', false, 'erreur', 'produit_compose'); end if;
    m := public.mouvement_stock_produit(r.produit_id, 'retour', p_qte, 'SAV ' || r.cmd_sav || ' : article repris en bon état', 'sav061-' || p_cle)::jsonb;
    if not coalesce((m ->> 'ok')::boolean, false) then return json_build_object('ok', false, 'erreur', coalesce(m ->> 'erreur', 'mouvement_refuse')); end if;
    v_op := (m ->> 'operation_id')::bigint;
  end if;
  insert into public.sav_reprises_decisions (reprise_id, etat, qte, cle, operation_id, par) values (r.id, p_etat, p_qte, p_cle, v_op, interne.l041_acteur()) returning id into v_id;
  return json_build_object('ok', true, 'deja', false, 'decision', v_id, 'en_stock', v_op is not null, 'reste', v_reste - p_qte);
end $$;
revoke all on function public.liv_sav_reprise_decider(bigint, text, integer, text) from public, anon, authenticated;
grant execute on function public.liv_sav_reprise_decider(bigint, text, integer, text) to anon;

create or replace function public.liv_sav_reprise_annuler(p_decision bigint, p_motif text) returns json
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare d record; r record; m jsonb; v_motif text := btrim(coalesce(p_motif, ''));
begin
  if interne.l061_bureau() is not null then return json_build_object('ok', false, 'erreur', interne.l061_bureau()); end if;
  if length(v_motif) not between 5 and 300 then return json_build_object('ok', false, 'erreur', 'motif_requis'); end if;
  select q.* into r from public.sav_reprises q join public.sav_reprises_decisions x on x.reprise_id = q.id where x.id = p_decision for update of q;
  if not found then return json_build_object('ok', false, 'erreur', 'decision_introuvable'); end if;
  select * into d from public.sav_reprises_decisions where id = p_decision for update;
  if d.annulee_at is not null then return json_build_object('ok', true, 'deja', true); end if;
  if d.operation_id is not null then
    -- verrou de la fiche AVANT le contrôle : une sortie simultanée ne peut pas laisser un retrait partiel
    perform 1 from public.produits p where p.id = r.produit_id and coalesce(p.stock, 0) >= d.qte for update;
    if not found then return json_build_object('ok', false, 'erreur', 'stock_insuffisant'); end if;
    m := public.mouvement_stock_produit(r.produit_id, 'sortie', d.qte, 'SAV ' || r.cmd_sav || ' : retour annulé (' || v_motif || ')', 'sav061-annule-' || d.id)::jsonb;
    if not coalesce((m ->> 'ok')::boolean, false) or (m ->> 'delta')::integer <> -d.qte then raise exception 'SAV_RETOUR_ANNULATION_REFUSEE'; end if;
  end if;
  update public.sav_reprises_decisions set annulee_at = now(), annulee_par = interne.l041_acteur(), annulee_motif = v_motif where id = d.id;
  return json_build_object('ok', true, 'deja', false);
end $$;
revoke all on function public.liv_sav_reprise_annuler(bigint, text) from public, anon, authenticated;
grant execute on function public.liv_sav_reprise_annuler(bigint, text) to anon;

create or replace function public.liv_sav_reprises(p_sav text) returns json
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
begin
  if interne.l061_bureau() is not null then return json_build_object('ok', false, 'erreur', interne.l061_bureau()); end if;
  return json_build_object('ok', true, 'livre', exists (select 1 from public.commandes c where c.id = p_sav and c.statut in ('livré', 'livre')),
    'reprises', coalesce((select json_agg(json_build_object('id', r.id, 'libelle', r.libelle, 'qte', r.qte, 'relie', r.produit_id is not null,
      'reste', r.qte - coalesce((select sum(d.qte) from public.sav_reprises_decisions d where d.reprise_id = r.id and d.annulee_at is null), 0),
      'decisions', coalesce((select json_agg(json_build_object('id', d.id, 'etat', d.etat, 'qte', d.qte, 'at', d.at, 'par', d.par, 'en_stock', d.operation_id is not null, 'annulee', d.annulee_at is not null) order by d.id)
                               from public.sav_reprises_decisions d where d.reprise_id = r.id), '[]'::json)) order by r.rang)
      from public.sav_reprises r where r.cmd_sav = p_sav), '[]'::json));
end $$;
revoke all on function public.liv_sav_reprises(text) from public, anon, authenticated;
grant execute on function public.liv_sav_reprises(text) to anon;
