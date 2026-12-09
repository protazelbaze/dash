-- pilotage : inventaire par couches du dashboard (base ubm_datas)
-- À exécuter sur ubm_postgres, base ubm_datas, APRÈS ops_log.sql (rôles web_anon et authenticator).
-- Idempotent : ré-exécutable sans perte. Les données de départ ne sont insérées que si
-- l'élément (couche, nom) ou le lien n'existe pas encore : une ré-exécution n'écrase
-- jamais ce que les sondes ou une correction à la main ont écrit.
-- Remplace CHANGE_ME_WRITER_PILOTAGE hors dépôt, ou pose le mot de passe ensuite :
--   alter role pilotage_writer password '...';
-- Après exécution : docker restart dash_postgrest (cache de schéma PostgREST).

begin;

create schema if not exists pilotage;
create schema if not exists api;

-- 1. Éléments : sources, processus d'ingestion, stocks, restitutions, services
create table if not exists pilotage.element (
  id                     bigint generated always as identity primary key,
  couche                 text        not null
                         check (couche in ('source', 'ingestion', 'stock', 'restitution', 'service')),
  projets                text[]      not null default '{}',
  nom                    text        not null,
  attributs              jsonb       not null default '{}'::jsonb,
  rythme_attendu_minutes integer     check (rythme_attendu_minutes is null or rythme_attendu_minutes > 0),
  derniere_execution     timestamptz,
  dernier_statut         text        check (dernier_statut is null or dernier_statut in ('ok', 'erreur')),
  note                   text,
  etat_force             text        check (etat_force is null or etat_force in ('ok', 'retard', 'erreur', 'inconnu', 'a_construire')),
  sonde                  jsonb,
  unique (couche, nom)
);

-- 2. Liens entre éléments (indicateurs de convergence)
create table if not exists pilotage.lien (
  de    bigint not null references pilotage.element (id) on delete cascade,
  vers  bigint not null references pilotage.element (id) on delete cascade,
  type  text   not null check (type in ('alimente', 'actualise', 'interroge')),
  primary key (de, vers, type)
);

-- 3. Vues exposées par PostgREST (schéma api)
-- DROP puis CREATE : CREATE OR REPLACE VIEW refuse de retirer ou renommer des colonnes.
drop view if exists api.pilotage_elements;
create view api.pilotage_elements as
select
  e.id,
  e.couche,
  e.projets,
  e.nom,
  e.attributs,
  e.rythme_attendu_minutes,
  e.derniere_execution,
  e.dernier_statut,
  e.note,
  e.etat_force,
  e.sonde,
  floor(extract(epoch from now() - e.derniere_execution))::bigint as age_secondes,
  case
    when e.etat_force is not null then e.etat_force
    when e.dernier_statut = 'erreur' then 'erreur'
    when e.derniere_execution is null then 'inconnu'
    when e.rythme_attendu_minutes is not null
         and now() - e.derniere_execution > make_interval(mins => e.rythme_attendu_minutes) * 1.5
      then 'retard'
    else 'ok'
  end as etat
from pilotage.element e;

drop view if exists api.pilotage_liens;
create view api.pilotage_liens as
select l.de, d.nom as de_nom, d.couche as de_couche,
       l.vers, v.nom as vers_nom, v.couche as vers_couche,
       l.type
from pilotage.lien l
join pilotage.element d on d.id = l.de
join pilotage.element v on v.id = l.vers;

-- 4. Droits
-- web_anon lit les deux vues ; les vues s'exécutent avec les droits de leur propriétaire,
-- donc aucun droit direct sur le schéma pilotage n'est nécessaire.
grant usage on schema api to web_anon;
grant select on api.pilotage_elements, api.pilotage_liens to web_anon;

-- pilotage_writer : rôle des sondes (workflow n8n « Sonde pilotage »).
-- Lit les éléments, ne modifie que les colonnes de mesure. Aucun autre droit.
do $$
begin
  if not exists (select from pg_roles where rolname = 'pilotage_writer') then
    create role pilotage_writer login password 'CHANGE_ME_WRITER_PILOTAGE';
  end if;
end $$;
grant connect on database ubm_datas to pilotage_writer;
grant usage on schema pilotage to pilotage_writer;
grant select on pilotage.element to pilotage_writer;
grant update (derniere_execution, dernier_statut, note) on pilotage.element to pilotage_writer;

-- 5. Données de départ (état connu au 09/12/2026)
-- Tout ce qui concerne DOCSIA et ESSAIM est une supposition à confirmer.
-- Les rythmes marqués « proposé » dans attributs restent à valider.
insert into pilotage.element
  (couche, projets, nom, attributs, rythme_attendu_minutes, derniere_execution, dernier_statut, note, etat_force, sonde)
values
  -- Sources
  ('source', '{reglementaire}', 'Statuts et règlement intérieur',
   '{"nature":"PDF du site UBM","acces":"Public"}', null, '2026-11-30', 'ok', null, null, null),
  ('source', '{reglementaire}', 'Documents de l''ENT',
   '{"nature":"PDF de l''ENT","acces":"Sans session pour les PDF"}', null, null, null, 'Aucun stock défini', 'a_construire', null),
  ('source', '{reglementaire}', 'Codes et décrets (Légifrance)',
   '{"nature":"API PISTE","acces":"Compte PISTE","rythme_propose":true}', 43200, '2026-03-25', 'ok', 'Le stock alimenté est figé au 25/03/2026', null, null),
  ('source', '{reglementaire}', 'Circulaires du MESR',
   '{"nature":"API PISTE ou base DILA","acces":"Compte PISTE, ou public"}', null, null, null, null, 'a_construire', null),
  ('source', '{docsia}', 'PV et délibérations du CA',
   '{"nature":"Récolte automatisée","acces":"À renseigner"}', null, null, null, 'À confirmer', null, null),
  ('source', '{essaim}', 'Site public de l''UBM',
   '{"nature":"Pages web","acces":"Public"}', null, null, null, 'À confirmer', null, null),
  -- Ingestion
  ('ingestion', '{reglementaire}', 'Dépôt de documents vers Albert',
   '{"outil":"n8n (workflow EQwVtiapYVjqhU5F)","rythme_libelle":"À la demande"}', null, '2026-11-30', 'ok', null, null, null),
  ('ingestion', '{reglementaire}', 'Mise à jour des codes Légifrance',
   '{"outil":"n8n + PISTE","rythme_libelle":"Mensuel (proposé)","rythme_propose":true}', 43200, null, null, null, 'a_construire', null),
  ('ingestion', '{reglementaire}', 'Collecte des circulaires du MESR',
   '{"outil":"n8n + PISTE","rythme_libelle":"Hebdomadaire (proposé)","rythme_propose":true}', 10080, null, null, null, 'a_construire', null),
  ('ingestion', '{docsia}', 'Récolte des PV du CA',
   '{"outil":"n8n + serveur","rythme_libelle":"Mensuel (proposé)","rythme_propose":true}', 43200, '2026-08-28 15:39:49+02', 'ok',
   null, null,
   '{"type":"recolte_stats","source_key":"pv-ca"}'),
  ('ingestion', '{docsia}', 'Synchronisation vers l''IA (sync-ia)',
   '{"outil":"n8n + serveur","rythme_libelle":"À renseigner"}', null, null, null, null, null, null),
  ('ingestion', '{essaim}', 'Collecte du site public',
   '{"outil":"À confirmer","rythme_libelle":"À renseigner"}', null, null, null, 'À confirmer', null, null),
  -- Stocks
  ('stock', '{reglementaire}', 'Albert 139226, codes Légifrance',
   '{"contenu":"Codes en collection","processus_libelle":"Aucun","rythme_propose":true}', 43200, '2026-03-25', 'ok',
   'Version du Code de l''éducation côté API : 27/11/2026', null, null),
  ('stock', '{reglementaire}', 'Albert 379121, Statuts et RI',
   '{"contenu":"2 documents, 71 articles","processus_libelle":"Dépôt manuel"}', null, '2026-11-30', 'ok', null, null, null),
  ('stock', '{reglementaire}', 'Albert, circulaires du MESR',
   '{"contenu":"À créer","processus_libelle":"Aucun"}', null, null, null, null, 'a_construire', null),
  ('stock', '{docsia}', 'Paperless, PV du CA',
   '{"contenu":"Documents des séances","processus_libelle":"Récolte des PV du CA"}', null, null, null, null, null, null),
  ('stock', '{essaim}', 'Index du chatbot du site public',
   '{"contenu":"À confirmer","processus_libelle":"À confirmer"}', null, null, null, 'À confirmer', null, null),
  -- Restitution
  ('restitution', '{reglementaire}', 'Modèle « Réglementaire UBM »',
   '{"outil":"Open WebUI","interroge":"Albert 139226 et 379121","acces":"Privé"}', null, null, 'erreur',
   'Limite par minute d''Albert au dernier essai, à retester', null, null),
  ('restitution', '{docsia}', 'Chatbot DOCSIA',
   '{"outil":"À confirmer","interroge":"Paperless","acces":"À renseigner"}', null, null, null, 'À confirmer', null, null),
  ('restitution', '{docsia}', 'Statistiques Metabase',
   '{"outil":"Metabase","interroge":"Bases ubm_datas et paperless","acces":"À renseigner"}', null, null, null, null, null, null),
  ('restitution', '{essaim}', 'Chatbot du site public',
   '{"outil":"À confirmer","interroge":"À confirmer","acces":"Public"}', null, null, null, 'À confirmer', null, null),
  -- Services
  ('service', '{reglementaire,docsia}', 'n8n',
   '{"role":"Orchestration des flux"}', 60, '2026-12-09', 'ok', null, null, null),
  ('service', '{reglementaire}', 'API Albert',
   '{"role":"Stockage et recherche"}', 60, null, null, 'Quota à vérifier', null, null),
  ('service', '{reglementaire}', 'API PISTE (Légifrance)',
   '{"role":"Droit national"}', 60, '2026-12-09', 'ok', 'Ping « pong » le 09/12/2026', null, null),
  ('service', '{reglementaire,essaim}', 'Open WebUI (essaim-webui)',
   '{"role":"Interface de chat"}', 60, null, null, null, null, null),
  ('service', '{docsia}', 'Paperless',
   '{"role":"Stock documentaire"}', 60, null, null, null, null, null),
  ('service', '{docsia}', 'Metabase',
   '{"role":"Statistiques"}', 60, null, null, null, null, null)
on conflict (couche, nom) do nothing;

-- 6. Liens de départ : source alimente stock, processus actualise stock, stock interrogé par restitution.
-- Les processus « à construire » n'actualisent encore rien : pas de lien, pour que leurs stocks
-- restent comptés dans « stocks sans processus de mise à jour ».
insert into pilotage.lien (de, vers, type)
select d.id, v.id, x.type
from (values
  ('source', 'Statuts et règlement intérieur',   'stock', 'Albert 379121, Statuts et RI',        'alimente'),
  ('source', 'Codes et décrets (Légifrance)',    'stock', 'Albert 139226, codes Légifrance',     'alimente'),
  ('source', 'Circulaires du MESR',              'stock', 'Albert, circulaires du MESR',         'alimente'),
  ('source', 'PV et délibérations du CA',        'stock', 'Paperless, PV du CA',                 'alimente'),
  ('source', 'Site public de l''UBM',            'stock', 'Index du chatbot du site public',     'alimente'),
  ('ingestion', 'Dépôt de documents vers Albert', 'stock', 'Albert 379121, Statuts et RI',       'actualise'),
  ('ingestion', 'Récolte des PV du CA',          'stock', 'Paperless, PV du CA',                 'actualise'),
  ('ingestion', 'Collecte du site public',       'stock', 'Index du chatbot du site public',     'actualise'),
  ('stock', 'Albert 139226, codes Légifrance',   'restitution', 'Modèle « Réglementaire UBM »',  'interroge'),
  ('stock', 'Albert 379121, Statuts et RI',      'restitution', 'Modèle « Réglementaire UBM »',  'interroge'),
  ('stock', 'Paperless, PV du CA',               'restitution', 'Chatbot DOCSIA',                'interroge'),
  ('stock', 'Paperless, PV du CA',               'restitution', 'Statistiques Metabase',         'interroge'),
  ('stock', 'Index du chatbot du site public',   'restitution', 'Chatbot du site public',        'interroge')
) as x(de_couche, de_nom, vers_couche, vers_nom, type)
join pilotage.element d on d.couche = x.de_couche and d.nom = x.de_nom
join pilotage.element v on v.couche = x.vers_couche and v.nom = x.vers_nom
on conflict do nothing;

commit;
