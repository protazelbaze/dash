# dash : consignes pour Claude Code

Console de pilotage UBM (dash.montaigne.contact). Lire `docs/inventaire-par-couches.md` avant de coder : il décrit l'objectif, le modèle de données, le plan de travail et les critères de vérification.

## Règles
- Écrire en français, de façon directe. Pas de tiret long « — » dans les textes produits.
- Commits : aucune attribution à Claude. Pas de ligne `Co-Authored-By`, pas de mention de Claude dans les messages. Le propriétaire du dépôt est le seul crédité.
- Secrets : jamais dans git, jamais dans le JavaScript de la page. `.env` n'est pas versionné. Dans les scripts SQL, les mots de passe restent `CHANGE_ME_*`.
- Ne pas modifier les objets existants (`ops_log`, `api.recolte_stats`) sans script idempotent et sans prévenir.
- La page n'a aucune dépendance externe (ni police, ni bibliothèque), sauf l'iframe Metabase déjà présente.
- Ne déclarer une tâche terminée qu'après l'avoir testée contre les vraies routes (`curl`, voir le document).

## Déploiement (leçons du 28/08, deux incidents)
- Toujours vérifier la présence du `.env` du stack avant tout `up`.
- Garde-fou : `docker compose config 2>&1 | grep -q "is not set" && echo "STOP" || docker compose up -d`. La commande `docker compose config >/dev/null && echo OK` est fausse : elle renvoie 0 même avec des variables vides.
- `nginx.conf` est monté en fichier unique. Après un changement, `nginx -s reload` ne suffit pas : `docker compose up -d --force-recreate dash`.
- Le dossier `html/` est monté en répertoire : un `git pull` suffit pour la page.
- Après un changement de structure d'une vue SQL, redémarrer le conteneur PostgREST concerné (cache de schéma).
- Chemin serveur : `/opt/stacks/dash`.
