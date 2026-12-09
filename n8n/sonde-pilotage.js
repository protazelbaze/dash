import { workflow, node, trigger, sticky, newCredential, ifElse, switchCase, expr } from '@n8n/workflow-sdk';

const PG_PILOTAGE = newCredential('UBM Postgres (pilotage_writer)');
const PG_OPS = { id: 'uNyegghDkuAcdVYw', name: 'UBM Postgres (ops_writer)' };
const PISTE = { id: '93tMgfIr9iZdKCxa', name: 'PISTE Légifrance UBM' };
const ALBERT = { id: 'jWadyeawS2RjtL8V', name: 'Albert API Bearer Token' };
const N8N_API = newCredential('n8n API (sonde pilotage)');

const HTTP_OPTIONS = { timeout: 10000, response: { response: { fullResponse: true, neverError: true } } };
const HTTP_OPTIONS_LENT = { timeout: 30000, response: { response: { fullResponse: true, neverError: true } } };

const toutesLes15Minutes = trigger({
  type: 'n8n-nodes-base.scheduleTrigger',
  version: 1.3,
  config: {
    name: 'Toutes les 15 minutes',
    parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: 15 }] } },
    position: [0, 300]
  },
  output: [{}]
});

const lireSondes = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Lire les sondes',
    parameters: {
      operation: 'executeQuery',
      query: "select id, nom, sonde from pilotage.element where sonde->>'type' is not null order by id"
    },
    credentials: { postgres: PG_PILOTAGE },
    position: [220, 300]
  },
  output: [{ id: 22, nom: 'n8n', sonde: { type: 'n8n_self' } }]
});

const parType = switchCase({
  version: 3.2,
  config: {
    name: 'Aiguiller par type',
    parameters: {
      rules: {
        values: [
          { outputKey: 'http', conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' }, conditions: [{ leftValue: expr('{{ $json.sonde.type }}'), operator: { type: 'string', operation: 'equals' }, rightValue: 'http' }], combinator: 'and' } },
          { outputKey: 'piste', conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' }, conditions: [{ leftValue: expr('{{ $json.sonde.type }}'), operator: { type: 'string', operation: 'equals' }, rightValue: 'piste' }], combinator: 'and' } },
          { outputKey: 'albert', conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' }, conditions: [{ leftValue: expr('{{ $json.sonde.type }}'), operator: { type: 'string', operation: 'equals' }, rightValue: 'albert' }], combinator: 'and' } },
          { outputKey: 'recolte_stats', conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' }, conditions: [{ leftValue: expr('{{ $json.sonde.type }}'), operator: { type: 'string', operation: 'equals' }, rightValue: 'recolte_stats' }], combinator: 'and' } },
          { outputKey: 'n8n_execution', conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' }, conditions: [{ leftValue: expr('{{ $json.sonde.type }}'), operator: { type: 'string', operation: 'equals' }, rightValue: 'n8n_execution' }], combinator: 'and' } },
          { outputKey: 'n8n_self', conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' }, conditions: [{ leftValue: expr('{{ $json.sonde.type }}'), operator: { type: 'string', operation: 'equals' }, rightValue: 'n8n_self' }], combinator: 'and' } }
        ]
      },
      options: { fallbackOutput: 'extra', renameFallbackOutput: 'Type inconnu' }
    },
    position: [440, 300]
  }
});

const appelHttp = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Appel de santé',
    parameters: { method: 'GET', url: expr('{{ $json.sonde.url }}'), options: HTTP_OPTIONS },
    onError: 'continueRegularOutput',
    position: [700, 0]
  },
  output: [{ statusCode: 200, body: 'ok' }]
});

const pingPiste = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Ping PISTE',
    parameters: {
      method: 'GET',
      url: 'https://api.piste.gouv.fr/dila/legifrance/lf-engine-app/search/ping',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'oAuth2Api',
      options: HTTP_OPTIONS
    },
    credentials: { oAuth2Api: PISTE },
    onError: 'continueRegularOutput',
    position: [700, 150]
  },
  output: [{ statusCode: 200, body: 'pong' }]
});

const pingAlbert = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Collections Albert',
    parameters: {
      method: 'GET',
      url: 'https://albert.api.etalab.gouv.fr/v1/collections?limit=1',
      authentication: 'genericCredentialType',
      genericAuthType: 'httpBearerAuth',
      options: HTTP_OPTIONS_LENT
    },
    credentials: { httpBearerAuth: ALBERT },
    onError: 'continueRegularOutput',
    position: [700, 300]
  },
  output: [{ statusCode: 200, body: { data: [] } }]
});

const lireRecolte = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Lire la récolte',
    parameters: { method: 'GET', url: 'http://dash/api/recolte', options: HTTP_OPTIONS },
    onError: 'continueRegularOutput',
    position: [700, 450]
  },
  output: [{ statusCode: 200, body: [{ source_key: 'pv-ca', derniere_recolte: '2026-08-28T13:39:49Z', dernier_run_status: 'OK' }] }]
});

const derniereExecution = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Dernière exécution n8n',
    parameters: {
      method: 'GET',
      url: expr('http://n8n:5678/api/v1/executions?limit=1&workflowId={{ $json.sonde.workflow_id }}'),
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      options: HTTP_OPTIONS
    },
    credentials: { httpHeaderAuth: N8N_API },
    onError: 'continueRegularOutput',
    position: [700, 600]
  },
  output: [{ statusCode: 200, body: { data: [{ status: 'success', startedAt: '2026-11-30T09:50:00Z', stoppedAt: '2026-11-30T09:51:00Z' }] } }]
});

const CODE_SANTE = "const s = $('Lire les sondes').item.json;\nconst r = $json;\nconst codes = Array.isArray(s.sonde.codes_ok) ? s.sonde.codes_ok : null;\nconst code = r.statusCode;\nconst ok = codes ? codes.includes(code) : (code >= 200 && code < 300);\nconst raison = code ? 'HTTP ' + code : ((r.error && r.error.message) || 'pas de réponse');\nreturn { json: { id: s.id, nom: s.nom, type: s.sonde.type, action: 'maj',\n  derniere_execution: new Date().toISOString(), dernier_statut: ok ? 'ok' : 'erreur',\n  message: ok ? '' : raison } };";

const evaluerSante = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Évaluer la santé',
    parameters: { mode: 'runOnceForEachItem', jsCode: CODE_SANTE },
    position: [960, 150]
  },
  output: [{ id: 24, nom: 'API PISTE (Légifrance)', type: 'piste', action: 'maj', derniere_execution: '2026-12-09T16:00:00Z', dernier_statut: 'ok', message: '' }]
});

const CODE_RECOLTE = "const s = $('Lire les sondes').item.json;\nconst r = $json;\nconst base = { id: s.id, nom: s.nom, type: s.sonde.type };\nif (r.statusCode !== 200 || !Array.isArray(r.body)) {\n  return { json: { ...base, action: 'journal', message: 'Lecture de /api/recolte impossible : ' + (r.statusCode ? 'HTTP ' + r.statusCode : ((r.error && r.error.message) || 'pas de réponse')) } };\n}\nconst row = r.body.find((x) => x.source_key === s.sonde.source_key);\nif (!row || !row.derniere_recolte) {\n  return { json: { ...base, action: 'journal', message: 'Source ' + s.sonde.source_key + ' absente de recolte_stats ou jamais récoltée' } };\n}\nconst erreur = /err|fail|echec|échec/i.test(row.dernier_run_status || '');\nreturn { json: { ...base, action: 'maj', derniere_execution: row.derniere_recolte, dernier_statut: erreur ? 'erreur' : 'ok', message: erreur ? 'Dernier run en erreur : ' + row.dernier_run_status : '' } };";

const evaluerRecolte = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Évaluer la récolte',
    parameters: { mode: 'runOnceForEachItem', jsCode: CODE_RECOLTE },
    position: [960, 450]
  },
  output: [{ id: 10, nom: 'Récolte des PV du CA', type: 'recolte_stats', action: 'maj', derniere_execution: '2026-08-28T13:39:49Z', dernier_statut: 'ok', message: '' }]
});

const CODE_EXECUTION = "const s = $('Lire les sondes').item.json;\nconst r = $json;\nconst base = { id: s.id, nom: s.nom, type: s.sonde.type };\nif (r.statusCode !== 200 || !r.body || !Array.isArray(r.body.data)) {\n  return { json: { ...base, action: 'journal', message: 'API n8n illisible : ' + (r.statusCode ? 'HTTP ' + r.statusCode : ((r.error && r.error.message) || 'pas de réponse')) } };\n}\nconst e = r.body.data[0];\nif (!e) return { json: { ...base, action: 'rien', message: 'Aucune exécution conservée par n8n' } };\nconst enCours = e.status === 'running' || e.status === 'waiting' || e.status === 'new';\nconst ok = e.status === 'success' || enCours;\nreturn { json: { ...base, action: 'maj', derniere_execution: e.stoppedAt || e.startedAt, dernier_statut: ok ? 'ok' : 'erreur', message: ok ? '' : 'Dernière exécution n8n au statut ' + e.status } };";

const evaluerExecution = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: "Évaluer l'exécution",
    parameters: { mode: 'runOnceForEachItem', jsCode: CODE_EXECUTION },
    position: [960, 600]
  },
  output: [{ id: 7, nom: 'Dépôt de documents vers Albert', type: 'n8n_execution', action: 'maj', derniere_execution: '2026-11-30T09:51:00Z', dernier_statut: 'ok', message: '' }]
});

const n8nRepond = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'n8n répond',
    parameters: {
      mode: 'runOnceForEachItem',
      jsCode: "return { json: { id: $json.id, nom: $json.nom, type: 'n8n_self', action: 'maj', derniere_execution: new Date().toISOString(), dernier_statut: 'ok', message: '' } };"
    },
    position: [960, 750]
  },
  output: [{ id: 22, nom: 'n8n', type: 'n8n_self', action: 'maj', derniere_execution: '2026-12-09T16:00:00Z', dernier_statut: 'ok', message: '' }]
});

const typeInconnu = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Type de sonde inconnu',
    parameters: {
      mode: 'runOnceForEachItem',
      jsCode: "return { json: { id: $json.id, nom: $json.nom, type: String($json.sonde && $json.sonde.type), action: 'journal', message: 'Type de sonde inconnu' } };"
    },
    position: [960, 900]
  },
  output: [{ id: 99, nom: 'x', type: 'inconnu', action: 'journal', message: 'Type de sonde inconnu' }]
});

const mesureObtenue = ifElse({
  version: 2.2,
  config: {
    name: 'Mesure obtenue ?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
        conditions: [{ leftValue: expr('{{ $json.action }}'), operator: { type: 'string', operation: 'equals' }, rightValue: 'maj' }],
        combinator: 'and'
      }
    },
    position: [1220, 450]
  }
});

const ecrireMesure = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Écrire la mesure',
    parameters: {
      operation: 'executeQuery',
      query: 'update pilotage.element set derniere_execution = $2::timestamptz, dernier_statut = $3 where id = $1::bigint',
      options: { queryReplacement: expr('{{ [$json.id, $json.derniere_execution, $json.dernier_statut] }}') }
    },
    credentials: { postgres: PG_PILOTAGE },
    position: [1480, 350]
  },
  output: [{ success: true }]
});

const aJournaliser = ifElse({
  version: 2.2,
  config: {
    name: 'Erreur de sonde ?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
        conditions: [
          { leftValue: expr('{{ $json.action }}'), operator: { type: 'string', operation: 'equals' }, rightValue: 'journal' },
          { leftValue: expr("{{ $json.dernier_statut || '' }}"), operator: { type: 'string', operation: 'equals' }, rightValue: 'erreur' }
        ],
        combinator: 'or'
      }
    },
    position: [1480, 550]
  }
});

const journaliser = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Journaliser dans ops_log',
    parameters: {
      operation: 'executeQuery',
      query: "insert into public.ops_log (source, action, status, detail) values ('pilotage', 'sonde', 'error', $1::jsonb)",
      options: { queryReplacement: expr('{{ [JSON.stringify({ message: $json.message, element_id: $json.id, element: $json.nom, type: $json.type, execution: $execution.id })] }}') }
    },
    credentials: { postgres: PG_OPS },
    position: [1740, 550]
  },
  output: [{ success: true }]
});

const note = sticky(
  "## Sonde pilotage\nLit les éléments de pilotage.element dont la colonne sonde est renseignée, mesure chacun selon son type et écrit derniere_execution et dernier_statut. Une sonde qui ne peut pas mesurer (API injoignable, source absente) n'écrit rien sur l'élément et laisse une ligne source = 'pilotage' dans ops_log. Une mesure en erreur est écrite sur l'élément et sa raison va aussi dans ops_log.\nConfiguration des sondes : pilotage_sondes.sql (dépôt protazelbaze/dash).",
  [lireSondes, parType],
  { color: 4 }
);

export default workflow('sonde-pilotage', 'Sonde pilotage')
  .add(toutesLes15Minutes)
  .to(lireSondes)
  .to(parType
    .onCase(0, appelHttp.to(evaluerSante))
    .onCase(1, pingPiste.to(evaluerSante))
    .onCase(2, pingAlbert.to(evaluerSante))
    .onCase(3, lireRecolte.to(evaluerRecolte))
    .onCase(4, derniereExecution.to(evaluerExecution))
    .onCase(5, n8nRepond)
    .onCase(6, typeInconnu))
  .add(evaluerSante).to(mesureObtenue)
  .add(evaluerRecolte).to(mesureObtenue)
  .add(evaluerExecution).to(mesureObtenue)
  .add(n8nRepond).to(mesureObtenue)
  .add(typeInconnu).to(mesureObtenue)
  .add(mesureObtenue
    .onTrue([ecrireMesure, aJournaliser])
    .onFalse(aJournaliser))
  .add(aJournaliser.onTrue(journaliser))
  .add(note);
