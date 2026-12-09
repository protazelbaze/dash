-- pilotage_sondes : configuration des sondes du workflow n8n « Sonde pilotage » (phase 3)
-- À exécuter sur ubm_postgres, base ubm_datas, APRÈS pilotage.sql.
-- Idempotent. Ce script est la référence de la colonne sonde : une ré-exécution
-- remet chaque sonde listée ici à sa valeur. Pour retirer une sonde : sonde = null.
--
-- Types reconnus par le workflow (n8n/sonde-pilotage.js) :
--   n8n_self       n8n répond, puisque le workflow tourne. Mesure : maintenant, ok.
--   piste          ping Légifrance avec le credential « PISTE Légifrance UBM ».
--   albert         GET /v1/collections?limit=1 avec le credential « Albert API Bearer Token ».
--   http           GET {"url": "..."} ; ok si 2xx, ou si le code est dans "codes_ok": [..].
--   recolte_stats  date de la dernière récolte de {"source_key": "..."} lue sur http://dash/api/recolte.
--   n8n_execution  dernière exécution du workflow {"workflow_id": "..."} via l'API publique de n8n.
-- Pour les quatre premiers (services), derniere_execution = heure du contrôle.
-- Pour les deux derniers (processus), derniere_execution = heure de la dernière exécution réelle.

begin;

update pilotage.element e
set sonde = x.sonde::jsonb
from (values
  ('service',   'n8n',                            '{"type":"n8n_self"}'),
  ('service',   'API PISTE (Légifrance)',         '{"type":"piste"}'),
  ('service',   'API Albert',                     '{"type":"albert"}'),
  ('service',   'Metabase',                       '{"type":"http","url":"https://metabase.montaigne.contact/api/health"}'),
  ('ingestion', 'Récolte des PV du CA',           '{"type":"recolte_stats","source_key":"pv-ca"}'),
  ('ingestion', 'Dépôt de documents vers Albert', '{"type":"n8n_execution","workflow_id":"EQwVtiapYVjqhU5F"}'),
  ('service',   'Open WebUI (essaim-webui)',      '{"type":"http","url":"http://essaim_openwebui:8080/health"}'),
  ('service',   'Paperless',                      '{"type":"http","url":"http://paperless_app:8000/api/","codes_ok":[200,400,401,403]}')
) as x(couche, nom, sonde)
where e.couche = x.couche and e.nom = x.nom
  and e.sonde is distinct from x.sonde::jsonb;

-- Open WebUI et Paperless sont appelés par leur nom de conteneur : le conteneur n8n
-- doit partager un réseau Docker avec essaim_openwebui et paperless_app.
-- Paperless n'a pas de route de santé publique. Appelé par son nom de conteneur, Django
-- répond 400 (hôte hors PAPERLESS_ALLOWED_HOSTS) ; avec un hôte autorisé, /api/ sans
-- jeton répond 401 ou 403. Ces codes prouvent que l'application répond. Un 5xx ou
-- l'absence de réponse donne erreur.

commit;
