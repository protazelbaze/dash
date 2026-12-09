import { workflow, node, trigger, sticky, ifElse, expr } from '@n8n/workflow-sdk';

// Workflow n8n « Explorateur Albert » : relais en lecture seule vers l'API Albert.
// La page appelle GET /api/dash-albert?vue=... ; nginx relaie vers http://n8n:5678/webhook/dash-albert.
// La clé Albert reste dans le credential n8n, jamais dans le navigateur.
// Seules cinq lectures sont permises, avec des paramètres vérifiés (entiers, listes fermées).
const ALBERT = { id: 'jWadyeawS2RjtL8V', name: 'Albert API Bearer Token' };

const CODE_PREPARER = `
const q = $json.query || {};
const BASE = 'https://albert.api.etalab.gouv.fr/v1';
const refus = (m) => ({ json: { ok: false, code: 400, corps: { erreur: m } } });
const entier = (v, min, max, def) => {
  if (v === undefined || v === null || v === '') return def;
  if (!/^[0-9]{1,15}$/.test(String(v))) return null;
  const n = Number(v);
  return n < min || n > max ? null : n;
};
const parmi = (v, liste, def) => (v === undefined || v === '' ? def : (liste.includes(String(v)) ? String(v) : null));
const qs = (o) => Object.keys(o).filter((k) => o[k] !== undefined && o[k] !== null && o[k] !== '')
  .map((k) => k + '=' + encodeURIComponent(String(o[k]))).join('&');

const vue = String(q.vue || '');
const offset = entier(q.offset, 0, 100000000, 0);
const sens = parmi(q.order_direction, ['asc', 'desc'], 'asc');
if (offset === null) return refus('offset invalide');
if (sens === null) return refus('order_direction invalide');

if (vue === 'collections') {
  const limit = entier(q.limit, 1, 100, 100);
  const vis = parmi(q.visibility, ['private', 'public'], '');
  const tri = parmi(q.order_by, ['id', 'name', 'created', 'updated'], 'id');
  if (limit === null || vis === null || tri === null) return refus('paramètre de collections invalide');
  return { json: { ok: true, url: BASE + '/collections?' + qs({ offset, limit, visibility: vis, order_by: tri, order_direction: sens }) } };
}
if (vue === 'collection') {
  const id = entier(q.collection, 1, 999999999999999, null);
  if (!id) return refus('collection manquante ou invalide');
  return { json: { ok: true, url: BASE + '/collections/' + id } };
}
if (vue === 'documents') {
  const id = entier(q.collection, 1, 999999999999999, null);
  const limit = entier(q.limit, 1, 100, 50);
  const tri = parmi(q.order_by, ['id', 'name', 'created'], 'id');
  const nom = q.name === undefined ? '' : String(q.name);
  if (!id) return refus('collection manquante ou invalide');
  if (limit === null || tri === null || nom.length > 200) return refus('paramètre de documents invalide');
  return { json: { ok: true, url: BASE + '/documents?' + qs({ collection_id: id, offset, limit, name: nom, order_by: tri, order_direction: sens }) } };
}
if (vue === 'document') {
  const id = entier(q.document, 0, 999999999999999, null);
  if (id === null) return refus('document manquant ou invalide');
  return { json: { ok: true, url: BASE + '/documents/' + id } };
}
if (vue === 'passages') {
  const id = entier(q.document, 0, 999999999999999, null);
  const limit = entier(q.limit, 1, 100, 10);
  if (id === null) return refus('document manquant ou invalide');
  if (limit === null) return refus('limit invalide');
  return { json: { ok: true, url: BASE + '/documents/' + id + '/chunks?' + qs({ offset, limit }) } };
}
return refus('vue inconnue : collections, collection, documents, document ou passages');
`;

const CODE_REPONSE = `
const r = $json;
if (!r.statusCode) {
  const raison = (r.error && (r.error.message || r.error.description)) || 'pas de réponse';
  return { json: { code: 502, corps: { erreur: 'Albert injoignable', detail: String(raison).slice(0, 300) } } };
}
const corps = r.body !== null && typeof r.body === 'object' ? r.body : { brut: String(r.body == null ? '' : r.body).slice(0, 2000) };
return { json: { code: r.statusCode, corps } };
`;

const webhook = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.1,
  config: {
    name: 'GET dash-albert',
    parameters: { httpMethod: 'GET', path: 'dash-albert', responseMode: 'responseNode', options: {} },
    position: [0, 300]
  },
  output: [{ query: { vue: 'collections' } }]
});

const preparer = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: "Préparer l'appel",
    parameters: { mode: 'runOnceForEachItem', jsCode: CODE_PREPARER },
    position: [220, 300]
  },
  output: [{ ok: true, url: 'https://albert.api.etalab.gouv.fr/v1/collections?offset=0&limit=100' }]
});

const valide = ifElse({
  version: 2.2,
  config: {
    name: 'Requête valide ?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
        conditions: [{ leftValue: expr('{{ $json.ok }}'), operator: { type: 'boolean', operation: 'true', singleValue: true }, rightValue: '' }],
        combinator: 'and'
      }
    },
    position: [440, 300]
  }
});

const appelAlbert = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Lire Albert',
    parameters: {
      method: 'GET',
      url: expr('{{ $json.url }}'),
      authentication: 'genericCredentialType',
      genericAuthType: 'httpBearerAuth',
      options: { timeout: 30000, response: { response: { fullResponse: true, neverError: true } } }
    },
    credentials: { httpBearerAuth: ALBERT },
    onError: 'continueRegularOutput',
    position: [680, 200]
  },
  output: [{ statusCode: 200, body: { object: 'list', data: [] } }]
});

const miseEnForme = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Mettre en forme',
    parameters: { mode: 'runOnceForEachItem', jsCode: CODE_REPONSE },
    position: [900, 200]
  },
  output: [{ code: 200, corps: { object: 'list', data: [] } }]
});

const repondre = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Répondre',
    parameters: {
      respondWith: 'json',
      responseBody: expr('{{ JSON.stringify($json.corps) }}'),
      options: {
        responseCode: expr('{{ $json.code }}'),
        responseHeaders: { entries: [{ name: 'Cache-Control', value: 'no-store' }] }
      }
    },
    position: [1120, 300]
  }
});

const note = sticky(
  "## Explorateur Albert\nRelais en lecture seule pour la page dash (Stocks > Explorateur Albert). Vues : collections, collection, documents, document, passages. Les paramètres sont vérifiés avant l'appel ; toute autre demande reçoit un 400. Aucune écriture vers Albert.\nCode source : n8n/explorateur-albert.js (dépôt protazelbaze/dash).",
  [webhook, preparer],
  { color: 4 }
);

export default workflow('explorateur-albert', 'Explorateur Albert')
  .add(webhook)
  .to(preparer)
  .to(valide
    .onTrue(appelAlbert.to(miseEnForme.to(repondre)))
    .onFalse(repondre))
  .add(note);
