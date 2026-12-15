const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'db.js'), 'utf8');

function createCloudDatabase() {
  const calls = [];
  const cloud = {
    enabled: true,
    requireContext: () => ({ business: { id: 'business-id' }, store: { id: 'store-id' } }),
    recordsRequest: async (collection, options = {}) => {
      calls.push({ collection, ...options });
      if (options.method === 'POST') return { id: 'new-id' };
      if (options.ids) return { records: [{ key: 'theme', value: 'dark' }] };
      if (!options.method && options.id !== undefined) return { data: { id: options.id } };
      if (!options.method) return { records: [{ id: 'record-1' }] };
      return { ok: true };
    }
  };
  const context = {
    window: { OpenPOSCloud: cloud },
    OpenPOSCloud: cloud,
    indexedDB: { open() { throw new Error('Browser data must not be used in cloud mode'); } },
    Promise
  };
  vm.runInNewContext(source, context);
  return { db: context.window.OpenPOSDB, calls };
}

test('browser cloud mode never opens IndexedDB and uses the authenticated records API', async () => {
  const { db, calls } = createCloudDatabase();

  assert.equal(await db.openDB(), null);
  assert.equal(await db.add('products', { name: 'Coffee' }), 'new-id');
  assert.deepEqual(Array.from(await db.getAll('products')), [{ id: 'record-1' }]);
  assert.deepEqual(await db.getById('products', 'record-1'), { id: 'record-1' });
  assert.deepEqual(await db.getById('products', 'record-1', { storeId: 'store-two' }), { id: 'record-1' });
  await db.del('products', 'record-1');
  await db.clearStore('products');
  assert.deepEqual(Array.from(await db.getSettings(['theme', 'currency'])), [
    { key: 'theme', value: 'dark' }
  ]);
  await db.setSetting('theme', 'dark');

  assert.deepEqual(calls.map(({ collection, method, id }) => [collection, method, id]), [
    ['products', 'POST', undefined],
    ['products', undefined, undefined],
    ['products', undefined, 'record-1'],
    ['products', undefined, 'record-1'],
    ['products', 'DELETE', 'record-1'],
    ['products', 'DELETE', undefined],
    ['settings', undefined, undefined],
    ['settings', 'PUT', 'theme']
  ]);
  assert.equal(calls[3].storeId, 'store-two');
  assert.deepEqual({ ...calls.at(-1).record }, { key: 'theme', value: 'dark' });
});
