# dash — Console DOCSIA (dash.montaigne.contact)

Console interne UBM : pilotage récolte + ingestion IA, journal d'opérations, et
(phase 2) stats Metabase.

## Contenu

```
dash/
├── docker-compose.yml   nginx (page + proxy) + postgrest (lecteur du journal)
├── nginx.conf           statique + /api/ -> n8n, /api/log -> postgrest
├── html/index.html      page autonome (thème auto, sans dépendance externe)
├── ops_log.sql          table ops_log + vue api.ops_log + rôles (à jouer sur ubm_postgres)
├── pilotage.sql         inventaire par couches : schéma pilotage, vues api.pilotage_*, rôle pilotage_writer
├── .env.example         PGRST_AUTH_PASSWORD (copier en .env)
└── .gitignore
```

## Principe

Le navigateur ne parle qu'à `dash.montaigne.contact` (même origine). nginx relaie
en interne :

- `/api/<nom>`  -> `http://n8n:5678/webhook/<nom>` (actions ; webhooks n8n).
- `/api/log`    -> PostgREST -> vue `api.ops_log` (journal, lecture seule).
- `/api/dash-albert?vue=...` -> webhook n8n « Explorateur Albert » (`n8n/explorateur-albert.js`),
  relais en lecture seule vers l'API Albert : la clé reste dans le credential n8n.
  Vues : `collections`, `collection`, `documents`, `document`, `passages`.

Aucun webhook n8n ni base exposés au navigateur, aucun secret dans le JS, une
seule policy Cloudflare Access devant.

## Journal central (ops_log)

Magasin neutre dans `ubm_postgres` (base `ubm_datas`), lisible par PostgREST et
par Metabase. N'importe quel producteur y écrit sa ligne (n8n via un nœud Postgres
rôle `ops_writer` ; plus tard Paperless, docsia, récolte). Le dashboard lit les 50
dernières lignes au chargement, puis empile les actions en direct.

Rôles (voir `ops_log.sql`) : `web_anon` (SELECT via PostgREST), `authenticator`
(connexion PostgREST), `ops_writer` (INSERT pour les producteurs).

## Déploiement serveur

Prérequis : réseaux docker `docker_default` et `metabase_metabase_network`,
conteneurs `n8n` et `ubm_postgres` joignables, port `8088` libre.

```
git clone https://github.com/protazelbaze/dash.git /opt/stacks/dash
cd /opt/stacks/dash
cp .env.example .env         # renseigner PGRST_AUTH_PASSWORD (= mot de passe du rôle authenticator)
# jouer une fois le schéma (après avoir mis les mots de passe dans ops_log.sql) :
docker exec -i ubm_postgres psql -U ubm_user -d ubm_datas < ops_log.sql
docker compose up -d
```

Exposition via cloudflared (`dash.montaigne.contact` -> `127.0.0.1:8088`) + Access
« Équipe UBM ».

Mise à jour : `cd /opt/stacks/dash && git pull && docker compose up -d`
(un simple `git pull` suffit si seul `html/` change ; nginx sert le statique à chaud).

## Inventaire par couches (pilotage.sql)

Voir `docs/inventaire-par-couches.md`. Installation ou mise à jour, idempotente :

```
cd /opt/stacks/dash && git pull
# mot de passe du rôle des sondes : remplacer CHANGE_ME_WRITER_PILOTAGE hors dépôt,
# ou l'ignorer ici et le poser ensuite avec ALTER ROLE pilotage_writer PASSWORD '...'
docker exec -i ubm_postgres psql -v ON_ERROR_STOP=1 -U ubm_user -d ubm_datas < pilotage.sql
docker restart dash_postgrest                         # cache de schéma PostgREST
docker compose up -d --force-recreate dash            # nginx.conf est monté en fichier unique
curl -s http://127.0.0.1:8088/api/pilotage | head -c 600
```

Une ré-exécution n'écrase pas les données déjà présentes (`on conflict do nothing`) :
corriger un élément se fait par `UPDATE` sur `pilotage.element`.


## Sondes (phase 3)

Workflow n8n « Sonde pilotage » (source : `n8n/sonde-pilotage.js`, SDK n8n), toutes les
15 minutes. Il lit `pilotage.element` où `sonde` est renseigné, mesure chaque élément et
écrit `derniere_execution` et `dernier_statut`. Une sonde qui ne peut pas mesurer écrit
une ligne `source = 'pilotage'` dans `ops_log`. Configuration des sondes : `pilotage_sondes.sql`.

```
docker exec -i ubm_postgres psql -v ON_ERROR_STOP=1 -U ubm_user -d ubm_datas < pilotage_sondes.sql
# pas de redémarrage PostgREST : aucune structure ne change
```

Credentials n8n nécessaires : « UBM Postgres (pilotage_writer) » (rôle `pilotage_writer`,
base `ubm_datas`, hôte `ubm_postgres`), « n8n API (sonde pilotage) » (Header Auth,
`X-N8N-API-KEY`), plus les existants « UBM Postgres (ops_writer) », « PISTE Légifrance UBM »
et « Albert API Bearer Token ».

## Vues détaillées (phase 4)

Seule la page change : un `git pull` dans `/opt/stacks/dash` suffit. Aucun SQL, aucun redémarrage.

| Vue | Données lues |
|---|---|
| Ingestion · Calendrier | `rythme_attendu_minutes` et `derniere_execution` des processus |
| Ingestion · Erreurs | éléments à l'état erreur, et `/api/log?status=eq.error` (200 dernières lignes de ops_log) |
| Stocks · Fraîcheur | âge de la dernière intégration rapporté au rythme attendu |
| Sources · Doublons | liens `alimente` et `interroge` de l'inventaire |
| Sources · Accès et propriétaires | clés de `attributs` : `acces`, `proprietaire`, `compte`, `expiration` (AAAA-MM-JJ), `licence` |
| Services · Quotas | clé `attributs.quota`, et erreurs de sonde qui évoquent un quota (HTTP 429, rate limit) |

Volumes et Qualité des réponses restent des cartes « Fonctionnalités prévues » : aucune donnée ne les alimente encore.

Saisir un attribut sans toucher aux autres (jamais de clé ni de mot de passe, seulement le nom du compte) :

```sql
update pilotage.element
set attributs = attributs || '{"proprietaire":"DSI UBM","expiration":"2027-06-30"}'
where couche = 'source' and nom = 'Codes et décrets (Légifrance)';
```
