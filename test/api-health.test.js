const assert = require('node:assert/strict');
const test = require('node:test');
const handler = require('../api/health');

test('Vercel API route entrypoints share the authenticated request handler', () => {
  const apiHandler = require('../api/[...route]');

  assert.equal(require('../api/auth/[action]'), apiHandler);
  assert.equal(require('../api/workspace'), apiHandler);
  assert.equal(require('../api/workspace/[...route]'), apiHandler);
  assert.equal(require('../api/workspace/stores/[id]'), apiHandler);
  assert.equal(require('../api/records/[...route]'), apiHandler);
  assert.equal(require('../api/records/settings'), apiHandler);
  assert.equal(require('../api/records/settings/[id]'), apiHandler);
  assert.equal(require('../api/records/products/[id]'), apiHandler);
  assert.equal(require('../api/invites/[...route]'), apiHandler);
});

test('health endpoint responds without requiring a database connection', () => {
  const headers = {};
  const res = {
    setHeader(name, value) { headers[name] = value; },
    end(body) { this.body = JSON.parse(body); }
  };

  handler({}, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, service: 'OpenPOS API' });
  assert.equal(headers['Cache-Control'], 'no-store');
});
