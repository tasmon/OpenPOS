const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'db.js'), 'utf8');

function createCloudDatabase() {
  const queries = [];
  const client = {
    from(table) {
      const query = { table, filters: [] };
      queries.push(query);
      query.select = () => query;
      query.eq = (column, value) => { query.filters.push([column, value]); return query; };
      query.order = () => query;
      query.range = async () => ({ data: [], error: null });
      query.maybeSingle = async () => ({ data: null, error: null });
      query.upsert = async (record, options) => {
        query.record = record;
        query.options = options;
        return { error: null };
      };
      return query;
    }
  };
  const cloud = {
    enabled: true,
    currentUser: () => ({ id: 'user-id' }),
    requireContext: () => ({
      client,
      business: { id: 'business-id' },
      store: { id: 'store-id' }
    })
  };
  const context = {
    window: { OpenPOSCloud: cloud },
    OpenPOSCloud: cloud,
    indexedDB: { open() { throw new Error('Browser data must not be used in cloud mode'); } },
    crypto: { randomUUID: () => 'record-id' },
    Date,
    Promise
  };
  vm.runInNewContext(source, context);
  return { db: context.window.OpenPOSDB, queries };
}

test('cloud mode never opens IndexedDB and writes records to the active business store', async () => {
  const { db, queries } = createCloudDatabase();

  assert.equal(await db.openDB(), null);
  await db.add('products', { name: 'Coffee' });

  const record=queries[0].record;
  assert.equal(record.user_id, 'user-id');
  assert.equal(record.business_id, 'business-id');
  assert.equal(record.store_id, 'store-id');
  assert.equal(record.collection, 'products');
  assert.equal(record.record_id, 'record-id');
  assert.equal(record.data.name, 'Coffee');
  assert.equal(record.data.id, 'record-id');
  assert.equal(queries[0].options.onConflict, 'business_id,store_id,collection,record_id');
});

test('cloud reads are scoped to the current business and store', async () => {
  const { db, queries } = createCloudDatabase();

  assert.deepEqual(Array.from(await db.getAll('sales')), []);
  assert.deepEqual(queries[0].filters, [
    ['business_id', 'business-id'],
    ['store_id', 'store-id'],
    ['collection', 'sales']
  ]);
});
