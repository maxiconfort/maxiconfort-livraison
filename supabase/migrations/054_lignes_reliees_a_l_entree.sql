-- 054 (20/12/2026) : LIER LES PRODUITS DÈS L'ENTRÉE DE LA COMMANDE (solution durable, demande de Borhen : « il faut relier les produits,
-- le but c'est que ça ne se reproduise plus »).
-- Problème : une ligne de commande sans produit relié au catalogue (site, saisie manuelle, GLS, SAV…) n'était découverte qu'APRÈS COUP, le
-- jour de la livraison : coût figé « inconnu », ligne « incomplet » (orange) dans le tableau des marges, stock parfois non sorti.
--
-- Cette migration agit au niveau de la BASE, donc pour TOUS les canaux d'entrée à la fois :
--   * déclencheur AVANT écriture sur public.commandes (nouvelle commande, ou lignes modifiées) : pour chaque ligne sans produit relié valide,
--     il relie la ligne à sa fiche SI ET SEULEMENT SI la correspondance est SÛRE (libellé de vente déjà relié par l'administrateur dans
--     produits_alias, OU nom EXACT d'une seule fiche active : interne.l045_produit_sur). Aucun rapprochement approché, aucune devinette.
--   * toute ligne qui reste sans fiche déclenche, DÈS L'ENTRÉE, une alerte « à régulariser » (drop_alertes, type a_regulariser, une par
--     libellé, sans donnée client) visible dans la vue « À régulariser » : plus de surprise le jour de la livraison.
--   * JAMAIS de blocage : une commande payée par un client ne doit pas être refusée à cause d'un libellé inconnu ; le déclencheur ne
--     lève aucune erreur (toute anomalie interne est avalée : la commande passe, l'alerte est la preuve).
--   * JAMAIS d'écriture sur une commande livrée, annulée, ou dont le stock est déjà traité (stock_deduit) : le passé reste figé.
--   * public.liv_relier_lignes_en_attente(p_appliquer boolean default false) (administrateur) : même liaison SÛRE appliquée UNE FOIS aux
--     commandes ENCORE EN COURS (non livrées, non annulées, stock non traité) ; aperçu par défaut, n'écrit rien ; journalisé.
-- Les commandes DÉJÀ livrées restent traitées par la régularisation des coûts (053) et le tableau de rattrapage, jamais par cette migration.
--
-- Aucune donnée n'est modifiée à l'installation. RETOUR ARRIÈRE : supabase/retours/054_lignes_reliees_a_l_entree_retour.sql.

do $$ begin
  if to_regprocedure('interne.l045_produit_sur(text, text)') is null or to_regprocedure('interne.l045_norm(text)') is null
     or to_regprocedure('interne.l041_alerte(text, text, text, bigint, bigint, text, numeric)') is null
     or to_regprocedure('interne.l041_journal(text, text, bigint, bigint, numeric, jsonb)') is null or to_regclass('public.drop_alertes') is null then
    raise exception '054 : la 041 et la 045 doivent être appliquées d''abord';
  end if;
end $$;

-- ligne qui n'est pas un produit (frais, remise, acompte…) : jamais reliée, jamais signalée
create or replace function interne.l054_pas_un_produit(p_nom text) returns boolean
language sql immutable set search_path = pg_catalog as $$
  select coalesce(interne.l045_norm(p_nom) ~ '^(frais|livraison|remise|reduction|code promo|promo|acompte|transport|port)( |$)', false) $$;
revoke all on function interne.l054_pas_un_produit(text) from public, anon, authenticated;

-- lignes → { lignes: tableau relié, reliees: n, non_reliees: [libellés distincts] }. Ne touche QUE les lignes sans fiche valide.
create or replace function interne.l054_relier(p_lignes jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare l jsonb; v_out jsonb := '[]'::jsonb; v_non jsonb := '[]'::jsonb; v_nom text; v_pid text; v_n integer := 0;
begin
  if jsonb_typeof(p_lignes) is distinct from 'array' then
    return jsonb_build_object('lignes', p_lignes, 'reliees', 0, 'non_reliees', '[]'::jsonb);
  end if;
  for l in select x.value from jsonb_array_elements(p_lignes) with ordinality as x(value, o) order by x.o loop
    if jsonb_typeof(l) <> 'object' then v_out := v_out || jsonb_build_array(l); continue; end if;
    v_nom := coalesce(nullif(l ->> 'nom', ''), l ->> 'produit');
    if interne.l045_norm(v_nom) is null or interne.l054_pas_un_produit(v_nom) then v_out := v_out || jsonb_build_array(l); continue; end if;
    if coalesce(l ->> 'produitId', '') <> '' and exists (select 1 from public.produits where id = l ->> 'produitId') then
      v_out := v_out || jsonb_build_array(l); continue;       -- déjà reliée à une fiche qui existe : jamais modifiée
    end if;
    v_pid := interne.l045_produit_sur(null, v_nom);            -- libellé relié par l'administrateur, ou nom EXACT d'une seule fiche
    if v_pid is not null then
      v_out := v_out || jsonb_build_array(l || jsonb_build_object('produitId', v_pid)); v_n := v_n + 1;
    else
      v_out := v_out || jsonb_build_array(l);
      if not v_non @> to_jsonb(v_nom) then v_non := v_non || jsonb_build_array(to_jsonb(v_nom)); end if;
    end if;
  end loop;
  return jsonb_build_object('lignes', v_out, 'reliees', v_n, 'non_reliees', v_non);
end $$;
revoke all on function interne.l054_relier(jsonb) from public, anon, authenticated;

-- alerte unique par libellé (message stable : pas de n° de commande dedans, sinon chaque commande la ferait réapparaître)
create or replace function interne.l054_alerter(p_libelle text, p_cmd text) returns void
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
begin
  perform interne.l041_alerte('a_regulariser', 'ligne:' || interne.l045_norm(p_libelle), p_cmd, null, null,
    'Produit non relié au catalogue : « ' || left(p_libelle, 120) || ' ». À relier (écran « libellés à relier ») ou à créer dans le catalogue, AVANT la livraison.', null);
end $$;
revoke all on function interne.l054_alerter(text, text) from public, anon, authenticated;

create or replace function interne.l054_commandes_relier() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare r jsonb; v_lib text; v_pseudo jsonb;
begin
  begin
    if tg_op = 'UPDATE' and new.lignes is not distinct from old.lignes and new.produit is not distinct from old.produit then return new; end if;
    if coalesce(new.stock_deduit, false) or coalesce(new.statut, '') in ('livré', 'livre', 'annulé', 'annule') then return new; end if;
    if jsonb_typeof(new.lignes) = 'array' and jsonb_array_length(new.lignes) > 0 then
      r := interne.l054_relier(new.lignes);
      if (r ->> 'reliees')::integer > 0 then new.lignes := r -> 'lignes'; end if;
    else
      -- commande à une seule ligne « produit / quantité » : signalée seulement (pas de liaison sans tableau de lignes)
      v_pseudo := jsonb_build_array(jsonb_build_object('produit', new.produit));
      r := interne.l054_relier(v_pseudo);
    end if;
    for v_lib in select jsonb_array_elements_text(r -> 'non_reliees') loop
      perform interne.l054_alerter(v_lib, new.id);
    end loop;
    -- une alerte devenue sans objet (le libellé est relié maintenant) est marquée vue automatiquement
    update public.drop_alertes set vue_par = 'liaison-automatique', vue_at = now()
     where type = 'a_regulariser' and cle like 'ligne:%' and vue_at is null
       and not exists (select 1 from jsonb_array_elements_text(r -> 'non_reliees') n where interne.l045_norm(n) = substr(drop_alertes.cle, 7))
       and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(new.lignes) = 'array' then new.lignes else v_pseudo end) x
                    where interne.l045_norm(coalesce(nullif(x ->> 'nom', ''), x ->> 'produit')) = substr(drop_alertes.cle, 7));
  exception when others then
    return new;                      -- jamais de blocage de la commande : l'alerte manquante se voit dans « libellés à relier »
  end;
  return new;
end $$;
revoke all on function interne.l054_commandes_relier() from public, anon, authenticated;

drop trigger if exists commandes_l054_relier on public.commandes;
create trigger commandes_l054_relier before insert or update of lignes, produit on public.commandes
  for each row
  execute function interne.l054_commandes_relier();

-- Liaison SÛRE des commandes ENCORE EN COURS (une fois) : aperçu par défaut, n'écrit rien ; appliquer = liaison + journal
create or replace function public.liv_relier_lignes_en_attente(p_appliquer boolean default false) returns json
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare c record; r jsonb; v_liste jsonb := '[]'::jsonb; v_n integer := 0;
begin
  if public.session_role() is distinct from 'admin' then return json_build_object('ok', false, 'erreur', 'admin_requis'); end if;
  for c in select id, lignes, statut from public.commandes
            where not coalesce(stock_deduit, false) and coalesce(statut, '') not in ('livré', 'livre', 'annulé', 'annule')
              and case when jsonb_typeof(lignes) = 'array' then jsonb_array_length(lignes) > 0 else false end order by id for update loop
    r := interne.l054_relier(c.lignes);
    if (r ->> 'reliees')::integer > 0 then
      v_n := v_n + (r ->> 'reliees')::integer;
      v_liste := v_liste || jsonb_build_array(jsonb_build_object('cmd_id', c.id, 'reliees', (r ->> 'reliees')::integer, 'non_reliees', r -> 'non_reliees'));
      if p_appliquer then
        update public.commandes set lignes = r -> 'lignes' where id = c.id;
        perform interne.l041_journal('liaison_lignes', c.id, null, null, null, jsonb_build_object('avant', c.lignes, 'apres', r -> 'lignes'));
      end if;
    end if;
  end loop;
  return json_build_object('ok', true, 'mode', case when p_appliquer then 'applique' else 'apercu' end, 'lignes_reliees', v_n, 'commandes', v_liste);
end $$;
revoke all on function public.liv_relier_lignes_en_attente(boolean) from public, anon, authenticated;
grant execute on function public.liv_relier_lignes_en_attente(boolean) to anon;   -- rôle administrateur vérifié DANS la fonction
