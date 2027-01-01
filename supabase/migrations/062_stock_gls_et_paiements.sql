-- 062 — Stock des livraisons GLS, encaissement jamais effacé, arrêts invisibles du livreur (01/01/2027)
-- Trois défauts constatés en base, une seule migration. NON appliquée par la fusion : sur GO de Borhen, après la 061.
-- A. Une commande GLS passe « livré » par le SERVEUR (gls-sync, sans session d'application). La déduction du stock exigeait une session :
--    aucun retrait, aucune alerte. Désormais la base déduit elle-même, une seule fois (stock_deduit), et signale ce qu'elle n'a pas pu retirer.
--    Les livraisons d'AVANT la migration ne sont pas reprises : elles se corrigent à part, après comptage au dépôt.
-- B. L'appli enregistre par « insérer ou mettre à jour ». Le contrôle « création d'une commande déjà payée » s'appliquait donc aussi à une
--    commande EXISTANTE : rouverte par le bureau après sa livraison, son encaissement était remis à « Non payé / 0 € ». Ce contrôle ne
--    vaut plus que pour une vraie création ; une commande existante garde les contrôles de mise à jour (029), inchangés.
-- C. Une commande mise dans une tournée sans livreur attribué est invisible sur le téléphone : livraison notée dans la tournée seulement, et
--    encaissement possible sur une commande payée en ligne. La base attribue le livreur de la tournée, et alerte le bureau dans les cas restants.
-- Rien ne se perd : une alerte impossible à créer est gardée dans interne.l062_signalements, une commande verrouillée au moment de
-- l'attribution est laissée, et la tâche « reprise-062 » (toutes les 5 minutes) reprend les deux sans attendre un nouvel enregistrement.
-- Dépendances : 027, 029, 041, 042, 044 et pg_cron. Rejouable. Retour arrière : supabase/retours/062_stock_gls_et_paiements_retour.sql

-- ── A et B : retouches d'UNE condition dans deux fonctions en service, vérifiées (texte introuvable = migration refusée en entier)
do $mig$
declare d text; v_avant text;
begin
  if to_regprocedure('cron.schedule(text,text,text)') is null then raise exception '062 : pg_cron absent, la reprise automatique ne peut pas être installée'; end if;
  d := replace(pg_get_functiondef('interne.l041_deduire_040(text)'::regprocedure), chr(13), '');
  if position('l062.serveur' in d) = 0 then
    v_avant := d;
    d := replace(d, '  v_role text := public.session_role();',
      '  v_role text := coalesce(public.session_role(), case when current_setting(''l062.serveur'', true) = ''1'' then ''serveur'' end);   -- 062 : livraison GLS confirmée par le serveur');
    if d = v_avant then raise exception '062 : rôle introuvable dans l041_deduire_040'; end if;
    v_avant := d;
    d := replace(d, 'if v_role is null or v_role not in (''admin'', ''collab'', ''livreur'') then', 'if v_role is null or v_role not in (''admin'', ''collab'', ''livreur'', ''serveur'') then');
    if d = v_avant then raise exception '062 : contrôle du rôle introuvable dans l041_deduire_040'; end if;
    execute d;
  end if;

  d := replace(pg_get_functiondef('public._paiement_verrou()'::regprocedure), chr(13), '');
  if position('-- 062' in d) = 0 then
    v_avant := d;
    d := replace(d, '    if not fin_ok and bureau and new.payment_source is distinct from ''SHOPIFY_ONLINE''',
      '    if not exists (select 1 from public.commandes x where x.id = new.id)   -- 062 : vraie création seulement (jamais « insérer ou mettre à jour »)'
      || chr(10) || '       and not fin_ok and bureau and new.payment_source is distinct from ''SHOPIFY_ONLINE''');
    if d = v_avant then raise exception '062 : contrôle de création introuvable dans _paiement_verrou'; end if;
    execute d;
  end if;
end $mig$;

-- ── Signalement au bureau : alerte, sinon trace de secours reprise par la tâche planifiée
create table if not exists interne.l062_signalements (cle text primary key, cmd_id text, message text not null, montant numeric,
  cree_at timestamptz not null default now(), essais integer not null default 0, erreur text);
alter table interne.l062_signalements enable row level security;
revoke all on table interne.l062_signalements from public, anon, authenticated;

create or replace function interne.l062_signaler(p_cle text, p_cmd text, p_message text, p_montant numeric) returns void
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
begin
  perform interne.l041_alerte('a_regulariser', p_cle, p_cmd, null, null, p_message, p_montant);
  delete from interne.l062_signalements where cle = p_cle;   -- une trace plus ancienne ne doit pas remplacer cette alerte
exception when others then
  insert into interne.l062_signalements (cle, cmd_id, message, montant, erreur) values (p_cle, p_cmd, p_message, p_montant, left(sqlerrm, 200))
  on conflict (cle) do update set message = excluded.message, montant = excluded.montant, erreur = excluded.erreur;
end $$;
revoke all on function interne.l062_signaler(text, text, text, numeric) from public, anon, authenticated;

-- ── A : déduction à la confirmation GLS
create or replace function interne.l062_gls_livre() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare v jsonb; v_manques text; v_msg text;
begin
  -- session d'application (bureau) : l'appli demande elle-même la déduction, comme avant
  if coalesce(new.statut, '') not in ('livré', 'livre') or coalesce(old.statut, '') in ('livré', 'livre')
     or upper(coalesce(btrim(new.transporteur), '')) <> 'GLS' or public.session_role() is not null or coalesce(new.stock_deduit, false) then
    return null;
  end if;
  begin
    if exists (select 1 from public.commande_pieces where cmd_id = new.id) and not interne.l042_pieces_jamais_declarees(new.id) then
      v := jsonb_build_object('ok', false, 'erreur', 'pièces déjà déclarées par le livreur');   -- achat, camion… : au bureau de trancher
    else
      perform set_config('l062.serveur', '1', true);
      v := interne.l041_deduire_040(new.id)::jsonb;
      perform set_config('l062.serveur', '', true);
    end if;
  exception when others then
    perform set_config('l062.serveur', '', true);
    v := jsonb_build_object('ok', false, 'erreur', left(sqlerrm, 200));
  end;
  if not coalesce((v ->> 'ok')::boolean, false) then
    v_msg := 'À régulariser : ' || new.id || ' livrée par GLS, stock NON retiré (' || coalesce(v ->> 'erreur', 'refus') || ')';
    begin perform interne.l041_journal('auto_deduction_refusee', new.id, null, null, null, v);
    exception when others then raise warning '062 : journal de % impossible (%)', new.id, left(sqlerrm, 200); end;   -- l'alerte part quand même
  else
    begin
      -- article vendu sans stock (dropshipping actif) : un stock à 0 est normal, rien à signaler
      select string_agg(coalesce(m ->> 'nom', m ->> 'produit_id', 'article') || ' (' || coalesce(m ->> 'manque', '?') || ')', ', ') into v_manques
        from jsonb_array_elements(coalesce(v -> 'manques', '[]'::jsonb)) m
       where not exists (select 1 from public.drop_produits dp where dp.produit_id = m ->> 'produit_id' and dp.actif);
    exception when others then v_manques := 'liste illisible, stock à vérifier'; end;
    if v_manques is not null then v_msg := 'À régulariser : ' || new.id || ' livrée par GLS, article(s) NON retiré(s) du stock : ' || left(v_manques, 300); end if;
  end if;
  if v_msg is not null then
    begin perform interne.l062_signaler('deduction:' || new.id, new.id, v_msg, null);
    exception when others then raise warning '062 : % (%)', v_msg, left(sqlerrm, 200); end;   -- alerte ET trace de secours refusées : base en panne
  end if;
  return null;
end $$;
revoke all on function interne.l062_gls_livre() from public, anon, authenticated;
drop trigger if exists commandes_gls_stock_062 on public.commandes;
create trigger commandes_gls_stock_062 after update of statut on public.commandes for each row execute function interne.l062_gls_livre();

-- ── C : tournées
create or replace function interne.l062_montant(p jsonb) returns numeric language sql immutable set search_path = pg_catalog as $$
  select case when (p #>> '{}') ~ '^[0-9]{1,7}([.][0-9]+)?$' then (p #>> '{}')::numeric else 0 end $$;
revoke all on function interne.l062_montant(jsonb) from public, anon, authenticated;

-- Livreur d'UNE commande d'après les tournées où elle figure : d'abord celles à sa date de livraison, sinon les autres. Plusieurs livreurs
-- possibles = aucun choix (v_nb > 1). Tournée terminée ou ancienne, arrêt livré, annulé, reporté ou absent : ne comptent pas.
create or replace function interne.l062_livreur_de(p_cmd text, out v_liv text, out v_nb integer)
language sql stable security definer set search_path = public, pg_catalog as $$
  with possibles as (
    select btrim(t.livreur) as livreur, t.date_tournee is not distinct from c.date_livraison as a_sa_date
      from public.tournees t join public.commandes c on c.id = p_cmd
     where jsonb_typeof(t.stops) = 'array' and t.date_tournee >= to_char(current_date - 2, 'YYYY-MM-DD') and coalesce(t.statut, '') <> 'terminée'
       and btrim(coalesce(t.livreur, '')) <> '' and upper(btrim(t.livreur)) <> 'GLS'
       and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(t.stops) = 'array' then t.stops else '[]'::jsonb end) s
                    where s ->> 'cmdId' = p_cmd and coalesce(s ->> 'statut', '') not in ('livré', 'annulé', 'reporté', 'absent')))
  select min(livreur), count(distinct upper(livreur))::integer from possibles where a_sa_date or not exists (select 1 from possibles where a_sa_date) $$;
revoke all on function interne.l062_livreur_de(text) from public, anon, authenticated;

-- Livreur attribué, commande par commande, à celles qui n'en ont AUCUN (jamais remplacé ; jamais GLS, livrée ou annulée). « skip locked » :
-- une commande en cours d'écriture n'est pas attendue (pas d'interblocage), la tâche planifiée la reprend. p_signaler : doute entre
-- plusieurs livreurs signalé au bureau (par la tâche seulement : pendant un changement de tournée, le doute ne dure qu'un instant).
create or replace function interne.l062_attribuer(p_cmds text[], p_signaler boolean) returns integer
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare r record; l record; n integer := 0;
begin
  for r in select x.id from public.commandes x
            where x.id = any(p_cmds) and btrim(coalesce(x.livreur, '')) = '' and upper(coalesce(nullif(btrim(x.transporteur), ''), 'RANOU')) <> 'GLS'
              and coalesce(x.statut, '') not in ('livré', 'livre', 'annulé', 'annule')
            order by x.id for update skip locked loop
    begin   -- une commande en échec n'empêche pas les suivantes
      select * into l from interne.l062_livreur_de(r.id);
      if l.v_nb = 1 then
        update public.commandes set livreur = l.v_liv, updated_at = now() where id = r.id;
        n := n + 1;
      elsif l.v_nb > 1 and p_signaler then
        perform interne.l062_signaler('livreur_a_choisir:' || r.id, r.id,
          'À régulariser : ' || r.id || ' figure dans les tournées de plusieurs livreurs et n''est attribuée à personne : choisir le livreur', null);
      end if;
    exception when others then raise warning '062 : livreur non attribué pour % (%)', r.id, left(sqlerrm, 200);
    end;
  end loop;
  return n;
end $$;
revoke all on function interne.l062_attribuer(text[], boolean) from public, anon, authenticated;

create or replace function interne.l062_tournee() returns trigger
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare v_role text := public.session_role(); a record; v_enc numeric; v_raison text;
begin
  if jsonb_typeof(new.stops) is distinct from 'array' or coalesce(new.date_tournee, '') < to_char(current_date - 2, 'YYYY-MM-DD') then return null; end if;
  if v_role is distinct from 'livreur' then
    begin perform interne.l062_attribuer(array(select s ->> 'cmdId' from jsonb_array_elements(new.stops) s), false);
    exception when others then raise warning '062 : livreur non attribué pour % (%), repris par la tâche planifiée', new.id, left(sqlerrm, 200); end;
  end if;
  begin
    for a in select s.value as s, c.id, c.statut, c.livreur, c.date_livraison, c.payment_source, c.stpaie
               from jsonb_array_elements(new.stops) s join public.commandes c on c.id = s.value ->> 'cmdId'
              where s.value ->> 'statut' = 'livré' loop
      begin   -- chaque contrôle est isolé : un signalement impossible n'empêche ni le suivant, ni les autres arrêts
        -- livraison notée sur un téléphone qui ne voit PAS la commande (mêmes règles que son droit de lecture) : elle n'y sera jamais enregistrée
        if v_role = 'livreur' and coalesce(a.statut, '') not in ('livré', 'livre', 'annulé', 'annule') then
          v_raison := case when upper(coalesce(a.livreur, '')) is distinct from upper(public.session_livreur()) then 'commande attribuée à un autre livreur ou à personne'
                           when coalesce(a.date_livraison, '') not between to_char(current_date - 2, 'YYYY-MM-DD') and to_char(current_date + 2, 'YYYY-MM-DD') then 'date de livraison de la commande à corriger' end;
          if v_raison is not null then
            perform interne.l062_signaler('tournee_livre:' || a.id, a.id,
              'À régulariser : ' || a.id || ' livrée dans la tournée ' || new.id || ' mais PAS enregistrée livrée (' || v_raison || ') : statut, paiement et stock à vérifier', null);
          end if;
        end if;
      exception when others then raise warning '062 : contrôle de % impossible (%)', a.id, left(sqlerrm, 200);
      end;
      begin
        if a.payment_source = 'SHOPIFY_ONLINE' and a.stpaie = 'Payé' then
          v_enc := interne.l062_montant(a.s #> '{encTournee,esp}') + interne.l062_montant(a.s #> '{encTournee,cb}');
          if v_enc > 0 then
            perform interne.l062_signaler('double_encaissement:' || a.id, a.id,
              'À vérifier : ' || a.id || ' déjà payée en ligne, mais ' || v_enc || ' € notés encaissés dans la tournée ' || new.id || ' (erreur de saisie ou double paiement)', v_enc);
          end if;
        end if;
      exception when others then raise warning '062 : contrôle de % impossible (%)', a.id, left(sqlerrm, 200);
      end;
    end loop;
  exception when others then raise warning '062 : contrôle de la tournée % impossible (%)', new.id, left(sqlerrm, 200);
  end;
  return null;
end $$;
revoke all on function interne.l062_tournee() from public, anon, authenticated;
drop trigger if exists tournees_062_controle on public.tournees;
create trigger tournees_062_controle after insert or update on public.tournees for each row execute function interne.l062_tournee();

-- ── Reprise automatique (toutes les 5 minutes) : alertes non créées, puis commandes de tournée restées sans livreur
create or replace function interne.l062_reprendre() returns jsonb
language plpgsql security definer set search_path = public, interne, pg_catalog as $$
declare r record; n_al integer := 0; n_liv integer := 0;
begin
  for r in select * from interne.l062_signalements order by cree_at for update skip locked loop
    begin
      perform interne.l041_alerte('a_regulariser', r.cle, r.cmd_id, null, null, r.message, r.montant);
      delete from interne.l062_signalements where cle = r.cle;
      n_al := n_al + 1;
    exception when others then update interne.l062_signalements set essais = essais + 1, erreur = left(sqlerrm, 200) where cle = r.cle;
    end;
  end loop;
  begin n_liv := interne.l062_attribuer(array(select distinct s ->> 'cmdId' from public.tournees t
          cross join lateral jsonb_array_elements(case when jsonb_typeof(t.stops) = 'array' then t.stops else '[]'::jsonb end) s
         where t.date_tournee >= to_char(current_date - 2, 'YYYY-MM-DD') and s ->> 'cmdId' is not null), true);
  exception when others then raise warning '062 : reprise des livreurs impossible (%)', left(sqlerrm, 200);
  end;
  return jsonb_build_object('alertes', n_al, 'livreurs', n_liv);
end $$;
revoke all on function interne.l062_reprendre() from public, anon, authenticated;
select cron.schedule('reprise-062', '*/5 * * * *', 'select interne.l062_reprendre();');
