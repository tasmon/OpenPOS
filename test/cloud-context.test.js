const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'web', 'cloud.js'), 'utf8');

function createCloudModule() {
  const calls = [];
  let signupError = null;
  let activeUser = { id: 'user-id', email: 'owner@example.com' };
  let workspace = {
    workspace: { id: 'business-id', name: 'Northstar Market' },
    membership: { user_id: 'user-id', email: 'owner@example.com', role: 'owner' },
    stores: [
      { id: 'store-one', name: 'Downtown', address: '', is_active: true },
      { id: 'store-two', name: 'Uptown', address: '', is_active: true }
    ],
    activeStore: { id: 'store-one', name: 'Downtown', address: '', is_active: true }
  };
  const storage = new Map();
  const fetch = async (url, options = {}) => {
    calls.push({ url, options });
    const body = options.body ? JSON.parse(options.body) : {};
    if (url === '/api/auth/me') {
      return response({ user: activeUser, membership: workspace.membership });
    }
    if (url === '/api/workspace') return response(workspace);
    if (url === '/api/workspace/business') return response({ businessId: 'business-id' }, 201);
    if (url === '/api/workspace/stores' && options.method === 'POST') {
      return response({ id: 'store-three' }, 201);
    }
    if (url.startsWith('/api/workspace/stores/') && ['PATCH', 'DELETE'].includes(options.method)) {
      return response({ ok: true });
    }
    if (url === '/api/workspace/invites' && options.method === 'POST') {
      return response({ token: 'secure-invite-token' }, 201);
    }
    if (url === '/api/invites/accept') return response({ ok: true });
    if (url.startsWith('/api/records/')) return response({ records: [] });
    if (url === '/api/auth/login') {
      activeUser = { id: 'user-id', email: body.email };
      return response({ user: activeUser });
    }
    if (url === '/api/auth/signup') {
      if (signupError) return response({ error: signupError }, 503);
      activeUser = { id: 'new-user', email: body.email };
      return response({ user: activeUser, recoveryCodes: ['once-only-code'] }, 201);
    }
    if (url === '/api/auth/logout') {
      activeUser = null;
      return response({ ok: true });
    }
    if (url === '/api/auth/recover') return response({ ok: true });
    if (url === '/api/workspace/premium-request' || url === '/api/workspace/deletion-request') {
      return response({ ok: true }, 201);
    }
    if (url.startsWith('/api/workspace/team')) return response({ members: [] });
    return response({ error: 'Not found' }, 404);
  };
  const context = {
    location: {
      protocol: 'https:',
      href: 'https://pos.test/',
      origin: 'https://pos.test',
      pathname: '/',
      search: '',
      hash: ''
    },
    window: {},
    fetch,
    history: { replaceState() {} },
    sessionStorage: {
      getItem: key => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key)
    },
    URL,
    URLSearchParams
  };
  vm.runInNewContext(source, context);
  return {
    cloud: context.window.OpenPOSCloud,
    calls,
    setSignupError(error) { signupError = error; },
    setPaused(paused) {
      workspace.premium = { active: !paused, paused, requestedAt: null, deletionRequestedAt: null };
      workspace.stores[0].locked = false;
      workspace.stores[1].locked = paused;
    }
  };
}

function response(data, status = 200) {
  return { ok: status < 400, status, json: async () => data };
}

test('cloud API loads a workspace, scopes stores, and creates a shareable invite link', async () => {
  const { cloud, calls } = createCloudModule();
  await cloud.initialize();
  const result = await cloud.loadWorkspace();

  assert.equal(result.membership.role, 'owner');
  assert.equal(cloud.activeStore.id, 'store-one');
  cloud.setActiveStore('store-two');
  assert.equal(cloud.requireContext().store.name, 'Uptown');
  assert.equal(await cloud.createInvite('cashier@example.com', 'cashier'), 'https://pos.test/?invite=secure-invite-token');
  await assert.rejects(() => cloud.createInvite('x@example.com', 'owner'), /valid team role/);
  assert.ok(calls.some(call => call.url === '/api/workspace/invites'));
});

test('signup returns one-time recovery codes and password reset uses them without sending email', async () => {
  const { cloud, calls } = createCloudModule();
  const result = await cloud.signUp('new@example.com', 'a sufficiently long password');
  assert.deepEqual(Array.from(result.recoveryCodes), ['once-only-code']);
  await cloud.resetPassword('new@example.com', 'once-only-code', 'a different long password');
  assert.equal(cloud.currentUser(), null);
  assert.ok(calls.some(call => call.url === '/api/auth/recover'));
});

test('signup reports structured API errors without rendering object coercion text', async () => {
  const { cloud, setSignupError } = createCloudModule();
  setSignupError({ message: 'Neon connection is not configured', code: 'DATABASE_UNAVAILABLE' });

  await assert.rejects(
    () => cloud.signUp('new@example.com', 'a sufficiently long password'),
    error => error.message === 'Neon connection is not configured'
  );
});

test('GET cloud record requests omit the body property', async () => {
  const { cloud, calls } = createCloudModule();
  await cloud.initialize();
  await cloud.loadWorkspace();
  await cloud.recordsRequest('products');

  const request = calls.find(call => call.url === '/api/records/products');
  assert.ok(request);
  assert.equal(Object.hasOwn(request.options, 'body'), false);
});

test('cloud record requests can target a selected store without changing the active store', async () => {
  const { cloud, calls } = createCloudModule();
  await cloud.initialize();
  await cloud.loadWorkspace();

  await cloud.recordsRequest('products', {
    method: 'PUT',
    id: 'product-id',
    record: { id: 'product-id', stock: 4 },
    storeId: 'store-two'
  });

  const request = calls.find(call => call.url === '/api/records/products/product-id');
  assert.equal(request.options.headers['X-OpenPOS-Store'], 'store-two');
  assert.equal(cloud.activeStore.id, 'store-one');
});

test('store updates and deletes call the scoped workspace endpoints', async () => {
  const { cloud, calls } = createCloudModule();
  await cloud.initialize();
  await cloud.loadWorkspace();

  await cloud.updateStore('store-two', 'Uptown Shop', 'Main Street');
  await cloud.deleteStore('store-two');

  assert.ok(calls.some(call =>
    call.url === '/api/workspace/stores/store-two' &&
    call.options.method === 'PATCH' &&
    JSON.parse(call.options.body).name === 'Uptown Shop'
  ));
  assert.ok(calls.some(call =>
    call.url === '/api/workspace/stores/store-two' && call.options.method === 'DELETE'
  ));
});

test('team role changes and removals use the stable team endpoint', async () => {
  const { cloud, calls } = createCloudModule();
  await cloud.initialize();
  await cloud.loadWorkspace();

  await cloud.updateMemberRole('member-id', 'cashier');
  await cloud.removeMember('member-id');

  assert.ok(calls.some(call =>
    call.url === '/api/workspace/team?userId=member-id' &&
    call.options.method === 'PATCH' &&
    JSON.parse(call.options.body).role === 'cashier'
  ));
  assert.ok(calls.some(call =>
    call.url === '/api/workspace/team?userId=member-id' && call.options.method === 'DELETE'
  ));
});

test('Premium state locks extra stores and request methods call the workspace API', async () => {
  const { cloud, calls, setPaused } = createCloudModule();
  await cloud.initialize();
  setPaused(true);
  const loaded = await cloud.loadWorkspace();

  assert.equal(cloud.premium.paused, true);
  assert.equal(cloud.premium.active, false);
  assert.equal(loaded.stores[1].locked, true);
  assert.equal(cloud.activeStore.id, 'store-one');
  assert.throws(() => cloud.setActiveStore('store-two'), /locked/);

  await cloud.requestPremium('Donated 3,500 BDT');
  await cloud.requestDeletion();
  assert.ok(calls.some(call => call.url === '/api/workspace/premium-request'
    && call.options.method === 'POST'
    && JSON.parse(call.options.body).message === 'Donated 3,500 BDT'));
  assert.ok(calls.some(call => call.url === '/api/workspace/deletion-request' && call.options.method === 'POST'));
});

test('settings can be fetched by key in a single cloud records request', async () => {
  const { cloud, calls } = createCloudModule();
  await cloud.initialize();
  await cloud.loadWorkspace();

  await cloud.recordsRequest('settings', { ids: ['theme', 'currency'] });

  assert.ok(calls.some(call =>
    call.url === '/api/records/settings?ids=theme%2Ccurrency' &&
    call.options.method === 'GET'
  ));
});
