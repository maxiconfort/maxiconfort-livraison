-- 054 (20/12/2026) : LIER LES PRODUITS DÈS L'ENTRÉE DE LA COMMANDE (solution durable, demande de Borhen : « il faut relier les produits,
-- le but c'est que ça ne se reproduise plus »).
-- Problème : une ligne de commande sans produit relié au catalogue (site, saisie manuelle, GLS, SAV…) n'était découverte qu'APRÈS COUP, le
-- jour de la livraison : coût figé « inconnu », ligne « incomplet » (orange) dans le tableau des marges, stock parfois non sorti.
--
-- Cette migration agit au niveau de la BASE, donc pour TOUS les canaux d'entrée à la fois :
--   * déclencheur AVANT écriture sur public.commandes (nouvelle commande, ou lignes modifiées) : pour chaque ligne sans produit relié valide,
--     il relie la ligne à sa fiche SI ET SEULEMENT SI la correspondance est SÛRE (libellé de vente déjà relié par l'administrateur dans
--     produits_alias, OU nom EXACT d'une seule fiche active : interne.l045_produit_sur). Aucun rapprochement approché, aucune devinette.
--   * une commande dont des PIÈCES sont déjà déclarées n'est jamais modifiée (sinon "decoupage_perime" à la livraison) ;
--   * un échec interne ne bloque pas la commande mais crée une alerte « echec-liaison » ;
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
  -- LISTE EXACTE de libellés de frais / remises (plus de préfixe : « Transport de meubles… » est un produit) ; « frais … » n'est jamais un produit
  select coalesce(interne.l045_norm(p_nom) ~ '^(frais( .*)?|livraison|livraison (gratuite|offerte|express|standard)|transport|port|remise|remise globale|reduction|code promo|promo|acompte)$', false) $$;
revoke all on function interne.l054_pas_un_produit(text) from public, anon, authenticated;

-- lignes → { lignes: tableau relié, reliees: n, non_reliees: [libellés distincts] }. Ne touche QUE les lignes sans fiche valide.
create or replace function interne.l054_relier(p_lignes jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, interne, pg_catalog as $$
declare l jsonb; v_out jsonb := '[]'::jsonb; v_non jsonb := '[]'::jsonb; v_rec jsonb := '[]'::jsonb; v_nom text; v_pid text; v_n integer := 0;
begin
  if jsonb_typeof(p_lignes) is distinct from 'array' then
    return jsonb_build_object('lignes', p_lignes, 'reliees', 0, 'non_reliees', '[]'::jsonb, 'reconnues', '[]'::jsonb);
  end if;
  for l in select x.value from jsonb_array_elements(p_lignes) with ordinality as x(value, o) order by x.o loop
    if jsonb_typeof(l) <> 'object' then v_out := v_out || jsonb_build_array(l); continue; end if;
    v_nom := coalesce(nullif(l ->> 'nom', ''), l ->> 'produit');
    if interne.l045_norm(v_nom) is null then v_out := v_out || jsonb_build_array(l); continue; end if;
    if coalesce(l ->> 'produitId', '') <> '' and exists (select 1 from public.produits where id = l ->> 'produitId') then
      v_out := v_out || jsonb_build_array(l); continue;       -- déjà reliée à une fiche qui existe : jamais modifiée
    end if;
    v_pid := interne.l045_produit_sur(null, v_nom);            -- libellé relié par l'administrateur, ou nom EXACT d'une seule fiche
    -- fiche NON VENDABLE (garde de la migration 039) : jamais reliée ici (la commande serait refusée) ; la ligne reste sans liaison et SIGNALÉE
    if v_pid is not null and interne.produit_non_vendable(v_pid) then v_pid := null; end if;
    if v_pid is not null then
      v_out := v_out || jsonb_build_array(l || jsonb_build_object('produitId', v_pid)); v_n := v_n + 1;
      if not v_rec @> to_jsonb(v_nom) then v_rec := v_rec || jsonb_build_array(to_jsonb(v_nom)); end if;
    elsif interne.l054_pas_un_produit(v_nom) then
      v_out := v_out || jsonb_build_array(l);                  -- frais, remise… : seulement APRÈS avoir cherché une fiche du même nom
    else
      v_out := v_out || jsonb_build_array(l);
      if not v_non @> to_jsonb(v_nom) then v_non := v_non || jsonb_build_array(to_jsonb(v_nom)); end if;
    end if;
  end loop;
  return jsonb_build_object('lignes', v_out, 'reliees', v_n, 'non_reliees', v_non, 'reconnues', v_rec);
end $$;
revoke all on function interne.l054_relier(jsonb) from public, anon, authenticated;

-- ce libellé est-il ENCORE sans liaison enregistrée dans une AUTRE commande en cours ? (clé = libellé normalisé)
create or replace function interne.l054_libelle_ouvert(p_norm text, p_sauf text) returns boolean
language sql stable security definer set search_path = public, interne, pg_catalog as $$
  select exists (
    select 1 from public.commandes c
     where c.id is distinct from p_sauf and not coalesce(c.stock_deduit, false) and coalesce(c.statut, '') not in ('livré', 'livre', 'annulé', 'annule')
       and (
         (case when jsonb_typeof(c.lignes) = 'array' then jsonb_array_length(c.lignes) > 0 else false end
          and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(c.lignes) = 'array' then c.lignes else '[]'::jsonb end) l
                       where jsonb_typeof(l) = 'object' and interne.l045_norm(coalesce(nullif(l ->> 'nom', ''), l ->> 'produit')) = p_norm
                         and not exists (select 1 from public.produits p where p.id = l ->> 'produitId')))
         or (not (case when jsonb_typeof(c.lignes) = 'array' then jsonb_array_length(c.lignes) > 0 else false end) and interne.l045_norm(c.produit) = p_norm)
       )) $$;
revoke all on function interne.l054_libelle_ouvert(text, text) from public, anon, authenticated;

-- verrou (jusqu'à la fin de la transaction) posé AVANT de vérifier si d'autres commandes portent encore le libellé : deux écritures simultanées se suivent
create or replace function interne.l054_verrou(p_norm text) returns boolean
language plpgsql volatile security definer set search_path = pg_catalog as $$
begin perform pg_advisory_xact_lock(hashtext('l054:ligne:' || p_norm)); return true; end $$;
revoke all on function interne.l054_verrou(text) from public, anon, authenticated;

-- alerte unique par libellé (message stable : pas de n° de commande dedans, sinon chaque commande la ferait réapparaître).
-- Une alerte fermée AUTOMATIQUEMENT puis de nouveau nécessaire est ROUVERTE (l041_alerte conserve vue_at si le message ne change pas).
create or replace function interne.l054_alerter(p_libelle text, p_cmd text, p_detail text default null) returns void
language plpgsql volatile security definer set search_path = public, interne, pg_catalog as $$
declare v_cle text := 'ligne:' || interne.l045_norm(p_libelle);
begin
  perform pg_advisory_xact_lock(hashtext('l054:' || v_cle));   -- sérialise avec la fermeture d'une alerte commune (écritures simultanées)
  perform interne.l041_alerte('a_regulariser', v_cle, p_cmd, null, null,
    coalesce(p_detail, 'Produit non relié au catalogue : « ' || left(p_libelle, 120) || ' ». À relier (écran « libellés à relier ») ou à créer dans le catalogue, AVANT la livraison.'), null);
  update public.drop_alertes set vue_par = null, vue_at = null, cmd_id = p_cmd   -- rattachée à la commande ENCORE concernée (le bouton « Voir » ouvre celle-ci)
   where type = 'a_regulariser' and cle = v_cle and vue_at is not null;   -- tout nouveau besoin rouvre l'alerte, fermée par la machine ou par une personne
end $$;
revoke all on function interne.l054_alerter(text, text, text) from public, anon, authenticated;
drop function if exists interne.l054_alerter(text, text);

create or replace function interne.l054_commandes_relier() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare r jsonb; v_lib text; v_pseudo jsonb; v_x jsonb; v_nom text; v_pieces boolean; v_msg text;
begin
  begin
    if tg_op = 'UPDATE' and new.lignes is not distinct from old.lignes and new.produit is not distinct from old.produit then return new; end if;
    if coalesce(new.stock_deduit, false) or coalesce(new.statut, '') in ('livré', 'livre', 'annulé', 'annule') then return new; end if;
    -- upsert de l'appli (INSERT ... ON CONFLICT) : le déclencheur INSERT voit la ligne proposée AVANT la détection du conflit ; si la commande existe
    -- déjà et est livrée / annulée / au stock déduit, elle n'est jamais reliée (son ancien état est lu dans la table)
    if tg_op = 'INSERT' and exists (select 1 from public.commandes e where e.id = new.id
         and (coalesce(e.stock_deduit, false) or coalesce(e.statut, '') in ('livré', 'livre', 'annulé', 'annule'))) then return new; end if;
    -- l'ANCIEN état compte aussi : une commande déjà livrée / annulée / au stock déduit n'est jamais reliée, même si le statut change dans la même écriture
    if tg_op = 'UPDATE' and (coalesce(old.stock_deduit, false) or coalesce(old.statut, '') in ('livré', 'livre', 'annulé', 'annule')) then return new; end if;
    v_pieces := exists (select 1 from public.commande_pieces where cmd_id = new.id);
    if jsonb_typeof(new.lignes) = 'array' and jsonb_array_length(new.lignes) > 0 then
      r := interne.l054_relier(new.lignes);
      -- une commande dont des pièces sont DÉJÀ déclarées garde ses lignes telles quelles (sinon « decoupage_perime » à la livraison) :
      -- les liaisons calculées NE SONT PAS enregistrées, donc chaque libellé reconnu est SIGNALÉ « lien non enregistré » (alerte gardée ouverte)
      if (r ->> 'reliees')::integer > 0 and not v_pieces then new.lignes := r -> 'lignes'; end if;
      if v_pieces then
        for v_lib in select jsonb_array_elements_text(r -> 'reconnues') loop
          perform interne.l054_alerter(v_lib, new.id, 'Commande avec pièces déjà déclarées : produit « ' || left(v_lib, 120) || ' » reconnu mais lien NON enregistré (pièces à reprendre). À régulariser avant la livraison.');
        end loop;
      end if;
    else
      -- commande à une seule ligne « produit / quantité » : aucun tableau où ENREGISTRER la liaison → toujours SIGNALÉE
      v_pseudo := jsonb_build_array(jsonb_build_object('produit', new.produit));
      r := interne.l054_relier(v_pseudo);
      if (r ->> 'reliees')::integer > 0 and interne.l045_norm(new.produit) is not null then
        perform interne.l054_alerter(new.produit, new.id, 'Commande à une seule ligne « ' || left(new.produit, 120) || ' » : produit reconnu mais lien NON enregistré (pas de lignes détaillées). À ouvrir et enregistrer avec ses lignes, avant la livraison.');
      end if;
    end if;
    for v_lib in select jsonb_array_elements_text(r -> 'non_reliees') loop
      perform interne.l054_alerter(v_lib, new.id);
    end loop;
    -- une alerte n'est fermée automatiquement QUE si le libellé est SÛREMENT relié au niveau du catalogue (alias ou nom exact d'une seule fiche)
    -- ET qu'AUCUNE autre commande en cours ne porte encore ce libellé sans liaison enregistrée (sans lignes détaillées comprises) ;
    -- la commande courante n'est jamais fermée si ses liaisons ne sont pas enregistrées (pièces déclarées, pas de lignes détaillées).
    if jsonb_typeof(new.lignes) = 'array' and not v_pieces then
      for v_x in select value from jsonb_array_elements(new.lignes) loop
        if jsonb_typeof(v_x) <> 'object' then continue; end if;
        v_nom := coalesce(nullif(v_x ->> 'nom', ''), v_x ->> 'produit');
        if interne.l045_norm(v_nom) is not null and interne.l045_produit_sur(null, v_nom) is not null and not interne.produit_non_vendable(interne.l045_produit_sur(null, v_nom))
           and interne.l054_verrou(interne.l045_norm(v_nom))
           and not interne.l054_libelle_ouvert(interne.l045_norm(v_nom), new.id) then
          update public.drop_alertes set vue_par = 'liaison-automatique', vue_at = now()
           where type = 'a_regulariser' and cle = 'ligne:' || interne.l045_norm(v_nom) and vue_at is null;
        end if;
      end loop;
    end if;
  exception when others then
    -- jamais de blocage de la commande, mais l'ÉCHEC est SIGNALÉ (code d'erreur seulement : aucune donnée de la commande dans le message)
    begin
      perform interne.l041_alerte('a_regulariser', 'echec-liaison:' || new.id, new.id, null, null,
        'La liaison automatique des produits a ÉCHOUÉ pour cette commande (code ' || sqlstate || ') : relier les lignes à la main avant la livraison.', null);
    exception when others then
      -- double panne : repli sur le journal (ajout seul), puis avertissement du serveur ; jamais d'échec silencieux
      begin
        perform interne.l041_journal('echec_liaison', new.id, null, null, null, jsonb_build_object('code', sqlstate));
      exception when others then
        raise warning 'l054 : liaison ET signalement en échec pour la commande % (code %)', new.id, sqlstate;
      end;
    end;
    return new;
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
              and case when jsonb_typeof(lignes) = 'array' then jsonb_array_length(lignes) > 0 else false end
              and not exists (select 1 from public.commande_pieces q where q.cmd_id = commandes.id) order by id for update loop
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
