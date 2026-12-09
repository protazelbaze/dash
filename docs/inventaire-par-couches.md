# Dashboard de pilotage : inventaire par couches

Brief de développement. Rédigé le 2026-12-09. Maquette interactive validée : https://claude.ai/artifact/V1U5wL9rWr6BAGUcb6ehtP (ouverte par le propriétaire du compte). Fiche de suivi dans le vault TazBrain : `UBM/UBM Lab/Dashboard pilotage/Dashboard pilotage.md`.

## 1. Objectif

Un point unique de pilotage et de suivi des données UBM, pour tous les projets (Réglementaire, DOCSIA, ESSAIM, et les suivants). Il doit montrer :
- ce que sont les sources de données ;
- ce que sont les stocks de données ;
- ce que sont les processus d'actualisation de ces données.

But final : faciliter la convergence (repérer les doublons, les stocks que rien n'actualise, les éléments que personne ne mesure).

## 2. Diagnostic de l'existant (09/12/2026)

Constaté dans `html/index.html` :
- Aucun rafraîchissement automatique. `loadLog()` et `loadRecolte()` ne s'exécutent qu'au chargement, plus `loadRecolte()` 3 s après une action.
- Les erreurs sont invisibles : si `/api/log` ou `/api/recolte` répond en erreur ou vide, la fonction fait `return` sans rien afficher. Les anciens chiffres restent à l'écran.
- Aucune date de dernière lecture affichée.
- La source `pv-ca` est écrite en dur : la page ne connaît que DOCSIA.

Non confirmé (vu seulement dans la doc du projet, à vérifier sur le serveur) :
- `ops_log` n'est alimenté que par les workflows n8n qui y écrivent. Un workflow qui échoue en cours de chaîne n'y laisse aucune trace.
- La vue `api.recolte_stats` exige un redémarrage de `dash_postgrest_recolte` après un changement de structure.
- La source Paperless de Metabase avait une adresse IP dérivée en août.

Vérification rapide sur le serveur :
```
curl -s http://127.0.0.1:8088/api/recolte | head -c 600
docker logs dash_postgrest_recolte --tail 20
```

## 3. Structure retenue : logique par couches

Menu à gauche, sous-menus dessous, bloc actif à droite. Adresses de la forme `#/couche/vue`.

| Couche | Vues (la première est la vue principale) |
|---|---|
| Vue d'ensemble | compteurs, à traiter en priorité, pistes de convergence |
| Sources | Inventaire, Accès et propriétaires, Doublons |
| Ingestion | Processus, Calendrier, Erreurs |
| Stocks | Collections, Fraîcheur, Volumes |
| Restitution | Chatbots et outils, Qualité des réponses |
| Services | État, Quotas |

- Filtre transversal par projet en haut : Tous, Réglementaire, DOCSIA, ESSAIM (liste extensible). Il s'applique à toutes les pages.
- Les vues autres que la première affichent d'abord une carte « Fonctionnalités prévues » (voir la maquette), puis seront réalisées en phase 4.
- États : `ok`, `retard`, `erreur`, `inconnu`, `a_construire`. Libellé écrit et couleur ensemble, jamais la couleur seule.
- Vue d'ensemble : compteurs par couche (avec le nombre à traiter), liste des éléments en retard ou en erreur, trois indicateurs de convergence : sources sans stock, stocks sans processus de mise à jour, éléments sans mesure.
- Garder dans l'interface les fonctions actuelles : boutons d'action DOCSIA (`dash-status`, `dash-ingestion`, `dash-recolte-current`, `dash-recolte-archives`, `dash-confirm`, `dash-retry`) dans Ingestion, journal `ops_log` dans Ingestion, carte Statistiques Metabase (iframe) dans Restitution. Conserver le thème clair et sombre actuel.

## 4. Modèle de données

Base `ubm_datas`, nouveau schéma `pilotage`, lecture par le PostgREST existant (`dash_postgrest`, schéma `api`).

`pilotage.element`
- `id` bigint identité, `couche` (`source`, `ingestion`, `stock`, `restitution`, `service`)
- `projets` text[] (`reglementaire`, `docsia`, `essaim`, ...)
- `nom`, `attributs` jsonb (colonnes propres à la couche, voir plus bas)
- `rythme_attendu_minutes` integer, nul si « à la demande »
- `derniere_execution` timestamptz, `dernier_statut` text (`ok`, `erreur`), `note` text
- `etat_force` text, nul sauf pour `a_construire`
- `sonde` jsonb, nul tant qu'aucune sonde n'est branchée

`pilotage.lien` : `de` bigint, `vers` bigint, `type` (`alimente`, `actualise`, `interroge`). Sert aux indicateurs de convergence.

Vue `api.pilotage_elements` : toutes les colonnes, plus `age_secondes` et `etat` calculé dans cet ordre :
1. `etat_force` non nul, alors cette valeur ;
2. `dernier_statut = 'erreur'`, alors `erreur` ;
3. `derniere_execution` nulle, alors `inconnu` ;
4. `rythme_attendu_minutes` non nul et âge supérieur à 1,5 fois le rythme, alors `retard` ;
5. sinon `ok`.

Vue `api.pilotage_liens`. Rôles : `web_anon` en lecture sur `api` ; nouveau rôle `pilotage_writer` (écriture sur `pilotage.element` uniquement) pour les sondes. Mot de passe `CHANGE_ME_WRITER_PILOTAGE` dans le script, à remplacer hors dépôt.

`attributs` par couche :
- source : `nature`, `acces`
- ingestion : `outil`, `rythme_libelle`
- stock : `contenu`, `processus_libelle`
- restitution : `outil`, `interroge`, `acces`
- service : `role`

### Données de départ (état connu au 09/12/2026)

Tout ce qui concerne DOCSIA et ESSAIM est une supposition à confirmer par le propriétaire.

| Couche | Nom | Projet | Dernière exécution | Rythme | Remarque |
|---|---|---|---|---|---|
| source | Statuts et règlement intérieur (PDF du site) | reglementaire | 2026-11-30 | aucun | alimente Albert 379121 |
| source | Documents de l'ENT (PDF) | reglementaire | | | `a_construire`, aucun stock défini |
| source | Codes et décrets (Légifrance, API PISTE) | reglementaire | 2026-03-25 | 43200 (30 j, proposé) | alimente Albert 139226 |
| source | Circulaires du MESR (API PISTE ou base DILA) | reglementaire | | | `a_construire` |
| source | PV et délibérations du CA | docsia | | | à confirmer, alimente Paperless |
| source | Site public de l'UBM | essaim | | | à confirmer |
| ingestion | Dépôt de documents vers Albert (n8n, workflow `EQwVtiapYVjqhU5F`) | reglementaire | 2026-11-30 | aucun | à la demande |
| ingestion | Mise à jour des codes Légifrance | reglementaire | | 43200 (proposé) | `a_construire` |
| ingestion | Collecte des circulaires du MESR | reglementaire | | 10080 (7 j, proposé) | `a_construire` |
| ingestion | Récolte des PV du CA | docsia | | | à brancher sur `recolte_stats` |
| ingestion | Synchronisation vers l'IA (`sync-ia`) | docsia | | | |
| ingestion | Collecte du site public | essaim | | | à confirmer |
| stock | Albert 139226, codes Légifrance | reglementaire | 2026-03-25 | 43200 (proposé) | aucun processus de mise à jour |
| stock | Albert 379121, Statuts et RI (2 documents, 71 articles) | reglementaire | 2026-11-30 | aucun | dépôt manuel |
| stock | Albert, circulaires du MESR | reglementaire | | | `a_construire`, aucun processus |
| stock | Paperless, PV du CA | docsia | | | |
| stock | Index du chatbot du site public | essaim | | | à confirmer |
| restitution | Modèle « Réglementaire UBM » (Open WebUI) | reglementaire | | | `dernier_statut = erreur`, note « limite par minute d'Albert au dernier essai, à retester » |
| restitution | Chatbot DOCSIA | docsia | | | à confirmer |
| restitution | Statistiques Metabase | docsia | | | |
| restitution | Chatbot du site public | essaim | | | à confirmer |
| service | n8n | reglementaire, docsia | 2026-12-09 | 60 | |
| service | API Albert | reglementaire | | 60 | quota à vérifier |
| service | API PISTE (Légifrance) | reglementaire | 2026-12-09 | 60 | ping « pong » le 09/12/2026 |
| service | Open WebUI (essaim-webui) | reglementaire, essaim | | 60 | |
| service | Paperless | docsia | | 60 | |
| service | Metabase | docsia | | 60 | |

Liens à créer : source vers stock (`alimente`), processus vers stock (`actualise`), stock vers restitution (`interroge`). Exemple : Statuts et RI, alimente Albert 379121, interrogé par le modèle « Réglementaire UBM » ; les codes Légifrance, alimentent Albert 139226, sans lien `actualise`.

Les services passeront vite en `retard` tant que la sonde n'est pas en place : c'est le comportement voulu, l'âge de la donnée se voit.

## 5. Sondes : workflow n8n « Sonde pilotage »

Planifié toutes les 15 minutes. Pour chaque élément dont `sonde` est renseigné, met à jour `derniere_execution` et `dernier_statut` via un nœud Postgres (credential n8n dédié, rôle `pilotage_writer`). Les erreurs de la sonde elle-même vont dans `ops_log` (`source = 'pilotage'`).

Types de sonde envisagés :
- `n8n_execution` : dernière exécution d'un workflow, par son identifiant ;
- `http` : appel de santé (ping PISTE avec le credential « PISTE Légifrance UBM », Open WebUI, Paperless) ;
- `ops_log` : dernier événement d'une source et d'une action ;
- `albert` : liste des collections et des documents.

Établi : le ping PISTE répond 200 (09/12/2026) ; le workflow de dépôt a une exécution réussie le 30/11/2026 ; le serveur MCP n8n d'Albert expose trois outils (rechercher, lister les collections, lister les documents).
Non vérifié : si l'API Albert fournit une date de création ou de modification des documents. À contrôler avant de promettre une fraîcheur calculée côté Albert.

## 6. Plan de travail

Phase 1, correctifs sur la page actuelle (livrable seul, déployable sans SQL) :
- rafraîchissement automatique toutes les 60 s, en pause quand l'onglet est masqué ;
- erreurs visibles : bandeau si une lecture échoue, ligne en erreur dans le journal ;
- affichage « Mis à jour à HH:MM:SS » ;
- ne plus supposer `pv-ca` : afficher toutes les sources de `api.recolte_stats`.

Phase 2, inventaire et nouvelle page :
- script `pilotage.sql` idempotent (schéma, tables, vues, rôle, données de départ, mots de passe `CHANGE_ME_*`) ;
- route nginx `/api/pilotage` vers `dash_postgrest:3000/pilotage_elements`, et `/api/pilotage-liens` ;
- page par couches (menu, sous-menus, filtre projet, vue d'ensemble), sans dépendance externe, police système.

Phase 3 : workflow de sondes.

Phase 4 : vues prévues (accès et propriétaires, doublons, calendrier, fraîcheur, volumes, qualité des réponses, quotas).

Une branche et une demande de fusion par phase.

## 7. Critères de vérification

```
curl -s http://127.0.0.1:8088/api/pilotage | head -c 600      # lignes avec etat et age_secondes
curl -s "http://127.0.0.1:8088/api/pilotage?couche=eq.stock"   # filtre PostgREST
```
- Couper volontairement PostgREST : la page doit afficher le bandeau d'erreur et la date de la dernière lecture réussie, pas des chiffres sans signe d'alerte.
- Laisser l'onglet ouvert 2 minutes : l'heure « Mis à jour » avance.
- Un élément à `rythme_attendu_minutes = 60` sans exécution depuis plus de 90 minutes passe en `retard`.

## 8. Hors périmètre, à ne pas traiter ici

- Rotation du `DOCSIA_AUTH_TOKEN` et sauvegarde hors serveur de `N8N_ENCRYPTION_KEY` (déjà suivis dans Plane).
- Convergence GitOps entre `/opt/stacks` et le checkout git de l'infrastructure.
- Corriger les sources Metabase en vestige (labosi, Registre Délibérations CA).
