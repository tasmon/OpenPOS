const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'cloud.js'), 'utf8');

function createCloudModule() {
  const membership = {
    business_id: 'business-id',
    user_id: 'user-id',
    email: 'owner@example.com',
    role: 'owner',
    business: { id: 'business-id', name: 'Northstar Market' }
  };
  const stores = [
    { id: 'store-one', name: 'Downtown', address: '', is_active: true },
    { id: 'store-two', name: 'Uptown', address: '', is_active: true }
  ];
  const client = {
    auth: {
      onAuthStateChange() {},
      getSession: async () => ({ data: { session: { user: { id: 'user-id', email: 'owner@example.com' } } }, error: null })
    },
    from(table) {
      const result = table === 'business_members'
        ? { data: membership, error: null }
        : { data: stores, error: null };
      const query = {
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        maybeSingle: async () => result,
        then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); }
      };
      return query;
    },
    rpc: async () => ({ data: 'secure-invite-token', error: null })
  };
  const storage = new Map();
  const context = {
    location: {
      protocol: 'https:',
      href: 'https://pos.test/',
      origin: 'https://pos.test',
      pathname: '/',
      search: '',
      hash: ''
    },
    window: { supabase: { createClient: () => client } },
    fetch: async () => ({
      ok: true,
      json: async () => ({ supabaseUrl: 'https://project.supabase.co', supabaseAnonKey: 'public-key' })
    }),
    history: { replaceState() {} },
    sessionStorage: {
      getItem: key => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key)
    },
    URL,
    URLSearchParams,
    Event
  };
  vm.runInNewContext(source, context);
  return context.window.OpenPOSCloud;
}

test('workspace context exposes distinct stores and creates role-scoped invite links', async () => {
  const cloud = createCloudModule();
  await cloud.initialize();
  const workspace = await cloud.loadWorkspace();

  assert.equal(workspace.membership.role, 'owner');
  assert.equal(cloud.activeStore.id, 'store-one');
  cloud.setActiveStore('store-two');
  assert.equal(cloud.requireContext().store.name, 'Uptown');
  assert.equal(await cloud.createInvite('cashier@example.com', 'cashier'), 'https://pos.test/?invite=secure-invite-token');
  await assert.rejects(() => cloud.createInvite('x@example.com', 'owner'), /valid team role/);
});
