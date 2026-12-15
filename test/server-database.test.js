const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'lib/server/database.js'), 'utf8');

test('store names are unique only among active stores', async () => {
  const statements = [];
  let activeQueries = 0;
  let maxConcurrentQueries = 0;
  const context = {
    module: { exports: {} },
    process: { env: { DATABASE_URL: 'postgres://test' } },
    require: name => {
      assert.equal(name, '@neondatabase/serverless');
      return {
        neon: () => ({
          query: async statement => {
            activeQueries++;
            maxConcurrentQueries = Math.max(maxConcurrentQueries, activeQueries);
            statements.push(statement);
            await Promise.resolve();
            activeQueries--;
          }
        })
      };
    }
  };
  vm.runInNewContext(source, context);

  await context.module.exports.ensureSchema();

  assert.ok(statements.some(statement =>
    statement.includes('DROP CONSTRAINT IF EXISTS openpos_stores_business_id_name_key')
  ));
  assert.ok(statements.some(statement =>
    statement.includes('CREATE UNIQUE INDEX IF NOT EXISTS openpos_stores_active_name_idx') &&
    statement.includes('WHERE is_active = true')
  ));
  assert.ok(maxConcurrentQueries > 1);
});
