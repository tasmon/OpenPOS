const assert = require('node:assert/strict');
const test = require('node:test');

const accounts = new Map();
const businesses = new Map();
const memberships = new Map();
const sessions = new Map();
const stores = new Map();
const records = new Map();
const statements = [];
const rateCounts = new Map();
const invoiceCounters = new Map();
const requests = [];
const audit = [];
let signupCookie;

async function runQuery(text, values) {
  const normalized = text.replace(/\s+/g, ' ').trim().toLowerCase();
  statements.push({ text: normalized, values });
  if (normalized.includes('insert into openpos_rate_limits')) {
    const key = values[0];
    const attempts = (rateCounts.get(key) || 0) + 1;
    rateCounts.set(key, attempts);
    return [{ attempts }];
  }
  if (normalized.startsWith('select id from openpos_accounts where email')) {
    const account = [...accounts.values()].find(item => item.email === values[0]);
    return account ? [{ id: account.id }] : [];
  }
  if (normalized.startsWith('select id, email, password_hash from openpos_accounts')) {
    const account = [...accounts.values()].find(item => item.email === values[0]);
    return account ? [account] : [];
  }
  if (normalized.startsWith('select a.id, a.email from openpos_sessions')) {
    const session = sessions.get(values[0]);
    const account = session && accounts.get(session.userId);
    return account ? [{ id: account.id, email: account.email }] : [];
  }
  if (normalized.startsWith('select m.business_id, m.user_id, m.email, m.role, b.name as business_name')) {
    const member = memberships.get(values[0]);
    const business = member && businesses.get(member.business_id);
    return member ? [{
      ...member,
      business_name: business.name,
      premium_enabled_at: business.premium_enabled_at || null,
      premium_paused_at: business.premium_paused_at || null
    }] : [];
  }
  if (normalized.startsWith('select created_at from openpos_requests where business_id')) {
    const [businessId, kind] = values;
    const request = requests
      .filter(item => item.business_id === businessId && item.kind === kind && item.status === 'open')
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
    return request ? [{ created_at: request.created_at }] : [];
  }
  if (normalized.startsWith('select id from openpos_stores where business_id')) {
    const store = [...stores.values()].find(item => item.business_id === values[0] && item.is_active);
    return store ? [{ id: store.id }] : [];
  }
  if (normalized.startsWith('insert into openpos_requests')) {
    const [id, business_id, business_name, email, message] = values;
    const kind = normalized.includes("'premium'") ? 'premium' : 'deletion';
    requests.push({ id, business_id, business_name, email, kind, message, status: 'open',
      created_at: new Date().toISOString(), resolved_at: null });
    return [];
  }
  if (normalized.includes('as premium_active')) {
    const all = [...businesses.values()];
    return [{
      businesses: all.length,
      premium_active: all.filter(b => b.premium_enabled_at && !b.premium_paused_at && (new Date(b.premium_enabled_at).getTime() + 365*24*60*60*1000) > Date.now()).length,
      premium_paused: all.filter(b => b.premium_enabled_at && (b.premium_paused_at || (new Date(b.premium_enabled_at).getTime() + 365*24*60*60*1000) <= Date.now())).length,
      free_businesses: all.filter(b => !b.premium_enabled_at).length,
      accounts: accounts.size,
      stores: [...stores.values()].filter(s => s.is_active).length,
      new_businesses: all.length,
      open_premium_requests: requests.filter(r => r.status === 'open' && r.kind === 'premium').length,
      open_deletion_requests: requests.filter(r => r.status === 'open' && r.kind === 'deletion').length,
      sales_30d: 0,
      revenue_30d: 0
    }];
  }
  if (normalized.startsWith('select to_char(created_at')) return [];
  if (normalized.startsWith('select id, actor_email, action, target, detail, created_at from openpos_audit_log')) {
    return audit.slice().reverse().slice(0, 100);
  }
  if (normalized.startsWith('insert into openpos_audit_log')) {
    const [id, actor_email, action, target, detail] = values;
    audit.push({ id, actor_email, action, target, detail: JSON.parse(detail), created_at: new Date().toISOString() });
    return [];
  }
  if (normalized.startsWith('select b.id, b.name, b.created_at')) {
    return [...businesses.values()].map(b => {
      const members = [...memberships.values()].filter(m => m.business_id === b.id);
      return {
        id: b.id, name: b.name, created_at: b.created_at,
        premium_enabled_at: b.premium_enabled_at || null,
        premium_paused_at: b.premium_paused_at || null,
        owner_id: b.created_by, owner_email: accounts.get(b.created_by)?.email || '',
        member_count: members.length,
        store_count: [...stores.values()].filter(s => s.business_id === b.id && s.is_active).length,
        owner_count: members.filter(m => m.role === 'owner').length
      };
    });
  }
  if (normalized.startsWith('update openpos_businesses set premium_enabled_at = now()')) {
    const business = businesses.get(values[0]);
    if (!business) return [];
    business.premium_enabled_at = new Date();
    business.premium_paused_at = null;
    return [{ id: business.id, name: business.name }];
  }
  if (normalized.startsWith('update openpos_businesses set premium_paused_at = now()')) {
    const business = businesses.get(values[0]);
    if (!business || !business.premium_enabled_at) return [];
    business.premium_paused_at = new Date();
    return [{ id: business.id, name: business.name }];
  }
  if (normalized.startsWith('select id from openpos_businesses where id')) {
    const business = businesses.get(values[0]);
    return business ? [{ id: business.id }] : [];
  }
  if (normalized.startsWith('update openpos_requests set status = \'done\', resolved_at = now() where business_id')) {
    requests.filter(r => r.business_id === values[0] && r.kind === 'premium' && r.status === 'open')
      .forEach(r => { r.status = 'done'; r.resolved_at = new Date().toISOString(); });
    return [];
  }
  if (normalized.startsWith('update openpos_requests set status = ?')) {
    const [status, id] = values;
    const request = requests.find(r => r.id === id);
    if (!request) return [];
    request.status = status;
    request.resolved_at = new Date().toISOString();
    return [{ id: request.id, kind: request.kind, business_name: request.business_name, email: request.email }];
  }
  if (normalized.startsWith('select r.id, r.business_id')) {
    return requests.map(r => {
      const account = [...accounts.values()].find(a => a.email === r.email);
      const owned = account ? [...businesses.values()].find(b => b.created_by === account.id) : null;
      return {
        id: r.id, business_id: r.business_id, business_name: r.business_name, email: r.email,
        kind: r.kind, message: r.message, status: r.status,
        created_at: r.created_at, resolved_at: r.resolved_at,
        account_id: account?.id || null, owned_business_name: owned?.name || null
      };
    });
  }
  if (normalized.startsWith('select a.id, a.email, b.id as business_id')) {
    const account = accounts.get(values[0]);
    if (!account) return [];
    const business = [...businesses.values()].find(b => b.created_by === account.id);
    return [{ id: account.id, email: account.email, business_id: business?.id || null, business_name: business?.name || null }];
  }
  if (normalized.startsWith('select (select count(*)::int from openpos_stores')) {
    const businessId = values[0];
    return [{
      stores: [...stores.values()].filter(s => s.business_id === businessId && s.is_active).length,
      members: [...memberships.values()].filter(m => m.business_id === businessId).length,
      records: 0
    }];
  }
  if (normalized.startsWith('update openpos_requests set status = \'done\', resolved_at = now() where status = \'open\'')) {
    const [email, businessId] = values;
    requests.filter(r => r.status === 'open' && (r.email === email || (businessId && r.business_id === businessId)))
      .forEach(r => { r.status = 'done'; r.resolved_at = new Date().toISOString(); });
    return [];
  }
  if (normalized.startsWith('delete from openpos_accounts')) {
    const account = accounts.get(values[0]);
    if (!account) return [];
    accounts.delete(account.id);
    for (const [id, b] of [...businesses]) if (b.created_by === account.id) businesses.delete(id);
    for (const [uid, m] of [...memberships]) {
      if (uid === account.id || !businesses.has(m.business_id)) memberships.delete(uid);
    }
    for (const [key, s] of [...stores]) if (!businesses.has(s.business_id)) stores.delete(key);
    return [{ id: account.id }];
  }
  if (normalized.startsWith('select user_id from openpos_members where user_id')) {
    return memberships.has(values[0]) ? [{ user_id: values[0] }] : [];
  }
  if (normalized.startsWith('select user_id, email, role, created_at from openpos_members')) {
    return [...memberships.values()]
      .filter(member => member.business_id === values[0])
      .map(member => ({ ...member, created_at: new Date(0).toISOString() }));
  }
  if (normalized.startsWith('select user_id from openpos_members where business_id')) {
    return [];
  }
  if (normalized.startsWith('select id, name, address, is_active from openpos_stores')) {
    if (normalized.includes('where id =')) {
      const store = stores.get(values[0]);
      return store && store.business_id === values[1] && store.is_active ? [store] : [];
    }
    return [...stores.values()].filter(store => store.business_id === values[0] && store.is_active);
  }
  if (normalized.startsWith('select count(*)::int as active_count from openpos_stores')) {
    return [{ active_count: [...stores.values()].filter(store =>
      store.business_id === values[0] && store.is_active
    ).length }];
  }
  if (normalized.startsWith('select data from openpos_records')) {
    if (normalized.includes('any(string_to_array')) {
      return values[3].split(',').map(id =>
        records.get([values[0], values[1], values[2], id].join(':'))
      ).filter(Boolean).map(data => ({ data }));
    }
    const record = records.get([values[0], values[1], 'products', values[2]].join(':'));
    return record ? [{ data: record }] : [];
  }
  if (normalized.startsWith('insert into openpos_accounts')) {
    const [id, email, password_hash] = values;
    const account = { id, email, password_hash };
    accounts.set(id, account);
    return [];
  }
  if (normalized.startsWith('insert into openpos_recovery_codes')) return [];
  if (normalized.startsWith('insert into openpos_sessions')) {
    const [tokenHash, userId] = values;
    sessions.set(tokenHash, { userId });
    return [];
  }
  if (normalized.startsWith('insert into openpos_businesses')) {
    const [id, name, createdBy] = values;
    businesses.set(id, { id, name, created_by: createdBy, created_at: new Date().toISOString(),
      premium_enabled_at: null, premium_paused_at: null });
    return [];
  }
  if (normalized.startsWith('insert into openpos_members')) {
    const [business_id, user_id, email] = values;
    const role = normalized.includes("'owner'") ? 'owner' : values[3];
    memberships.set(user_id, { business_id, user_id, email, role });
    return [];
  }
  if (normalized.startsWith('update openpos_members set role =')) {
    const [role, business_id, user_id] = values;
    const member = memberships.get(user_id);
    if (!member || member.business_id !== business_id || member.role === 'owner') return [];
    member.role = role;
    return [{ user_id }];
  }
  if (normalized.startsWith('delete from openpos_members')) {
    const [business_id, user_id] = values;
    const member = memberships.get(user_id);
    if (!member || member.business_id !== business_id || member.role === 'owner') return [];
    memberships.delete(user_id);
    return [{ user_id }];
  }
  if (normalized.startsWith('insert into openpos_stores')) {
    const [id, business_id, name] = values;
    if ([...stores.values()].some(store =>
      store.business_id === business_id && store.is_active && store.name === name
    )) {
      const error = new Error('Duplicate active store name');
      error.code = '23505';
      throw error;
    }
    stores.set(id, { id, business_id, name, address: '', is_active: true });
    return [];
  }
  if (normalized.startsWith('update openpos_stores set name =')) {
    const [name, address, id, business_id] = values;
    const store = stores.get(id);
    if (!store || store.business_id !== business_id || !store.is_active) return [];
    Object.assign(store, { name, address });
    return [store];
  }
  if (normalized.startsWith('update openpos_stores set is_active = false')) {
    const [id, business_id] = values;
    const store = stores.get(id);
    if (!store || store.business_id !== business_id || !store.is_active) return [];
    store.is_active = false;
    return [{ id }];
  }
  if (normalized.startsWith('insert into openpos_records')) {
    const [business_id, store_id, collection, record_id, data] = values;
    const key = [business_id, store_id, collection, record_id].join(':');
    if (!normalized.includes('on conflict') && records.has(key)) {
      const error = new Error('duplicate key');
      error.code = '23505';
      throw error;
    }
    records.set(key, JSON.parse(data));
    return [];
  }
  if (normalized.startsWith('with counter as ( insert into openpos_invoice_counters')) {
    // One statement in Postgres: a rejected sale leaves the counter unchanged.
    const [storeId, business_id, store_id, record_id, data] = values;
    const key = [business_id, store_id, 'sales', record_id].join(':');
    if (records.has(key)) {
      const error = new Error('duplicate key');
      error.code = '23505';
      throw error;
    }
    const next = (invoiceCounters.get(storeId) || 0) + 1;
    invoiceCounters.set(storeId, next);
    records.set(key, { ...JSON.parse(data), invoiceNumber: next });
    return [{ invoice_number: String(next) }];
  }
  if (normalized.startsWith('insert into openpos_invites')) return [];
  return [];
}

async function sql(strings, ...values) {
  return runQuery(strings.join('?'), values);
}
sql.transaction = async queries => Promise.all(queries);

const database = require('../lib/server/database');
database.ensureSchema = async () => sql;
const handler = require('../api/[...route]');

function invoke(path, method, body, origin = 'https://pos.test', cookie, storeId) {
  const headers = { host: 'pos.test', origin };
  if (cookie) headers.cookie = cookie;
  if (storeId) headers['x-openpos-store'] = storeId;
  const req = { url: `/api/${path}`, method, headers, body };
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(value) { this.body = JSON.parse(value); }
  };
  return handler(req, res).then(() => res);
}

test('signup creates a no-email account and returns one-time recovery codes', async () => {
  const response = await invoke('auth/signup', 'POST', {
    email: 'Shop.Owner@example.com',
    password: 'a password that is long enough'
  });

  assert.equal(response.statusCode, 201);
  assert.equal(response.body.user.email, 'shop.owner@example.com');
  assert.equal(response.body.recoveryCodes.length, 8);
  assert.equal(response.body.recoveryCodesShownOnce, true);
  assert.match(response.headers['Set-Cookie'], /HttpOnly; Secure; SameSite=Lax/);
  signupCookie = response.headers['Set-Cookie'].split(';')[0];
  const storedAccount = [...accounts.values()].find(account => account.email === 'shop.owner@example.com');
  assert.match(storedAccount.password_hash, /^scrypt\$16384/);
  assert.notEqual(storedAccount.password_hash, 'a password that is long enough');
  assert.equal(statements.filter(item => item.text.startsWith('insert into openpos_recovery_codes')).length, 8);
});

test('login accepts the email and password without triggering email delivery', async () => {
  const response = await invoke('auth/login', 'POST', {
    email: 'SHOP.OWNER@example.com',
    password: 'a password that is long enough'
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.user.email, 'shop.owner@example.com');
  assert.ok(!statements.some(item => item.text.includes('send_email')));
});

test('workspace invitation creates a shareable token for an owner', async () => {
  const account = [...accounts.values()][0];
  const businessResponse = await invoke('workspace/business', 'POST', {
    businessName: 'Example Shop',
    storeName: 'Downtown'
  }, 'https://pos.test', signupCookie);

  assert.equal(businessResponse.statusCode, 201);
  assert.equal(memberships.get(account.id).role, 'owner');
  const inviteResponse = await invoke('workspace/invites', 'POST', {
    email: 'staff@example.com',
    role: 'cashier'
  }, 'https://pos.test', signupCookie);

  assert.equal(inviteResponse.statusCode, 201, JSON.stringify(inviteResponse.body));
  assert.equal(inviteResponse.body.token.length, 64);
  assert.equal(memberships.get(account.id).role, 'owner');
});

test('owners can change and remove team members through the team endpoint query', async () => {
  const owner = [...accounts.values()][0];
  const businessId = memberships.get(owner.id).business_id;
  const memberId = '8e2f45aa-71ab-4c85-8e88-675582f0c400';
  memberships.set(memberId, {
    business_id: businessId,
    user_id: memberId,
    email: 'staff@example.com',
    role: 'manager'
  });

  const changed = await invoke(`workspace/team?userId=${memberId}`, 'PATCH', { role: 'cashier' },
    'https://pos.test', signupCookie);
  assert.equal(changed.statusCode, 200);
  assert.equal(memberships.get(memberId).role, 'cashier');

  const changedBack = await invoke(`workspace/team?userId=${memberId}`, 'PATCH', { role: 'manager' },
    'https://pos.test', signupCookie);
  assert.equal(changedBack.statusCode, 200);
  assert.equal(memberships.get(memberId).role, 'manager');

  const removed = await invoke(`workspace/team?userId=${memberId}`, 'DELETE', {},
    'https://pos.test', signupCookie);
  assert.equal(removed.statusCode, 200);
  assert.equal(memberships.has(memberId), false);
});

test('settings lookups can be batched by key', async () => {
  const owner = [...accounts.values()][0];
  const businessId = memberships.get(owner.id).business_id;
  const store = [...stores.values()].find(location => location.is_active);
  records.set([businessId, store.id, 'settings', 'theme'].join(':'), { key: 'theme', value: 'dark' });

  const response = await invoke('records/settings?ids=theme,currency', 'GET', undefined,
    'https://pos.test', signupCookie, store.id);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.records, [{ key: 'theme', value: 'dark' }]);
});

test('owners can edit stores and cannot delete the final active store', async () => {
  const account = [...accounts.values()][0];
  const store = [...stores.values()][0];

  const updated = await invoke(`workspace/stores/${store.id}`, 'PATCH', {
    name: 'Renamed Shop',
    address: 'Main Street'
  }, 'https://pos.test', signupCookie);
  assert.equal(updated.statusCode, 200);
  assert.equal(stores.get(store.id).name, 'Renamed Shop');

  const blockedDelete = await invoke(`workspace/stores/${store.id}`, 'DELETE', {}, 'https://pos.test', signupCookie);
  assert.equal(blockedDelete.statusCode, 409);

  businesses.get(memberships.get(account.id).business_id).premium_enabled_at = new Date();
  const secondStore = await invoke('workspace/stores', 'POST', {
    name: 'Uptown',
    address: ''
  }, 'https://pos.test', signupCookie);
  assert.equal(secondStore.statusCode, 201);

  const deleted = await invoke(`workspace/stores/${store.id}`, 'DELETE', {}, 'https://pos.test', signupCookie);
  assert.equal(deleted.statusCode, 200);
  assert.equal(stores.get(store.id).is_active, false);

  const recreated = await invoke('workspace/stores', 'POST', {
    name: 'Renamed Shop',
    address: 'New address'
  }, 'https://pos.test', signupCookie);
  assert.equal(recreated.statusCode, 201);
  assert.equal(memberships.get(account.id).role, 'owner');
});

test('cashiers can reduce product stock but cannot change products or increase inventory', async () => {
  const account = [...accounts.values()][0];
  const membership = memberships.get(account.id);
  const store = [...stores.values()].find(location => location.is_active);
  const product = { id: 'water-id', name: 'Water', price: 30, stock: 5, createdAt: '2026-01-01T00:00:00.000Z' };
  records.set([membership.business_id, store.id, 'products', product.id].join(':'), product);
  membership.role = 'cashier';

  const reduced = await invoke('records/products/water-id', 'PUT', {
    record: { ...product, stock: 4, updatedAt: '2026-01-02T00:00:00.000Z' }
  }, 'https://pos.test', signupCookie, store.id);
  assert.equal(reduced.statusCode, 200, JSON.stringify(reduced.body));

  const changedPrice = await invoke('records/products/water-id', 'PUT', {
    record: { ...product, price: 1, stock: 3 }
  }, 'https://pos.test', signupCookie, store.id);
  assert.equal(changedPrice.statusCode, 403);

  const increased = await invoke('records/products/water-id', 'PUT', {
    record: { ...product, stock: 6 }
  }, 'https://pos.test', signupCookie, store.id);
  assert.equal(increased.statusCode, 403);
  membership.role = 'owner';
});

test('cashiers can record new sales but cannot rewrite existing sales', async () => {
  const account = [...accounts.values()][0];
  const membership = memberships.get(account.id);
  const store = [...stores.values()].find(location => location.is_active);
  membership.role = 'cashier';
  const sale = { id: 'sale-1', items: [], total: 10, at: '2026-01-02T00:00:00.000Z' };

  const created = await invoke('records/sales', 'POST', { record: sale }, 'https://pos.test', signupCookie, store.id);
  assert.equal(created.statusCode, 201, JSON.stringify(created.body));

  const duplicate = await invoke('records/sales', 'POST', { record: sale }, 'https://pos.test', signupCookie, store.id);
  assert.equal(duplicate.statusCode, 409);

  const rewritten = await invoke('records/sales/sale-1', 'PUT', { record: { ...sale, total: 0 } }, 'https://pos.test', signupCookie, store.id);
  assert.equal(rewritten.statusCode, 403);
  membership.role = 'owner';
});

test('sales get sequential invoice numbers per store from the server', async () => {
  const account = [...accounts.values()][0];
  const [first, second] = [...stores.values()].filter(location =>
    location.is_active && location.business_id === memberships.get(account.id).business_id);
  assert.ok(first && second, 'needs two active stores');
  const post = (storeId, id, extra = {}) => invoke('records/sales', 'POST', {
    record: { id, items: [], total: 5, at: '2026-01-03T00:00:00.000Z', invoicePrefix: 'DT-', ...extra }
  }, 'https://pos.test', signupCookie, storeId);

  const a = await post(first.id, 'inv-a', { invoiceNumber: 999 });
  const b = await post(first.id, 'inv-b');
  const duplicate = await post(first.id, 'inv-b');
  const c = await post(first.id, 'inv-c', { invoicePrefix: 'B@D <prefix> that is long' });
  const other = await post(second.id, 'inv-d');

  assert.equal(a.statusCode, 201);
  assert.equal(duplicate.statusCode, 409);
  const start = a.body.invoiceNumber;
  assert.notEqual(start, 999, 'the browser cannot choose the number');
  assert.deepEqual([b.body.invoiceNumber, c.body.invoiceNumber], [start + 1, start + 2],
    'a rejected sale does not use up a number');
  assert.equal(other.body.invoiceNumber, 1, 'each store has its own sequence');
  assert.equal(a.body.invoicePrefix, 'DT-');
  assert.equal(c.body.invoicePrefix, 'BDprefixthat');
  const saved = records.get([first.business_id, first.id, 'sales', 'inv-b'].join(':'));
  assert.equal(saved.invoiceNumber, start + 1);
});

test('free plan allows one store; Premium enables more stores', async () => {
  const signup = await invoke('auth/signup', 'POST', {
    email: 'free@example.com',
    password: 'another long password 123'
  });
  const cookie = signup.headers['Set-Cookie'].split(';')[0];
  const created = await invoke('workspace/business', 'POST', {
    businessName: 'Single Shop',
    storeName: 'Main'
  }, 'https://pos.test', cookie);
  assert.equal(created.statusCode, 201);

  const blocked = await invoke('workspace/stores', 'POST', { name: 'Second', address: '' }, 'https://pos.test', cookie);
  assert.equal(blocked.statusCode, 403);
  assert.match(blocked.body.error, /Premium/);

  businesses.get(created.body.businessId).premium_enabled_at = new Date();
  const allowed = await invoke('workspace/stores', 'POST', { name: 'Second', address: '' }, 'https://pos.test', cookie);
  assert.equal(allowed.statusCode, 201);
});

test('paused Premium locks extra stores on the server and in the workspace', async () => {
  const login = await invoke('auth/login', 'POST', {
    email: 'free@example.com',
    password: 'another long password 123'
  });
  const cookie = login.headers['Set-Cookie'].split(';')[0];
  const account = [...accounts.values()].find(a => a.email === 'free@example.com');
  const business = businesses.get(memberships.get(account.id).business_id);
  business.premium_paused_at = new Date();

  const workspace = await invoke('workspace', 'GET', undefined, 'https://pos.test', cookie);
  assert.equal(workspace.statusCode, 200);
  assert.equal(workspace.body.premium.paused, true);
  assert.equal(workspace.body.premium.active, false);
  const [primary, extra] = workspace.body.stores;
  assert.equal(primary.locked, false);
  assert.equal(extra.locked, true);
  assert.equal(workspace.body.activeStore.id, primary.id);

  const lockedWrite = await invoke('records/products', 'POST', {
    record: { id: 'tea', name: 'Tea', price: 10 }
  }, 'https://pos.test', cookie, extra.id);
  assert.equal(lockedWrite.statusCode, 403);

  const primaryWrite = await invoke('records/products', 'POST', {
    record: { id: 'tea', name: 'Tea', price: 10 }
  }, 'https://pos.test', cookie, primary.id);
  assert.equal(primaryWrite.statusCode, 201);

  const third = await invoke('workspace/stores', 'POST', { name: 'Third', address: '' }, 'https://pos.test', cookie);
  assert.equal(third.statusCode, 403);
  business.premium_paused_at = null;
});

test('workspace users can request Premium and account deletion', async () => {
  const login = await invoke('auth/login', 'POST', {
    email: 'free@example.com',
    password: 'another long password 123'
  });
  const cookie = login.headers['Set-Cookie'].split(';')[0];
  const account = [...accounts.values()].find(a => a.email === 'free@example.com');
  const business = businesses.get(memberships.get(account.id).business_id);
  business.premium_enabled_at = null;

  const premium = await invoke('workspace/premium-request', 'POST', {
    message: 'Donated 3,500 BDT'
  }, 'https://pos.test', cookie);
  assert.equal(premium.statusCode, 201);
  const deletion = await invoke('workspace/deletion-request', 'POST', {}, 'https://pos.test', cookie);
  assert.equal(deletion.statusCode, 201);

  const workspace = await invoke('workspace', 'GET', undefined, 'https://pos.test', cookie);
  assert.ok(workspace.body.premium.requestedAt);
  assert.ok(workspace.body.premium.deletionRequestedAt);
});

test('developer dashboard is limited to the owner email and controls Premium and accounts', async () => {
  const ownerAccount = [...accounts.values()].find(a => a.email === 'shop.owner@example.com');
  delete process.env.OPENPOS_OWNER_EMAIL;
  const hidden = await invoke('owner/overview', 'GET', undefined, 'https://pos.test', signupCookie);
  assert.equal(hidden.statusCode, 404);

  process.env.OPENPOS_OWNER_EMAIL = ownerAccount.email;
  try {
    const anonymous = await invoke('owner/overview', 'GET', undefined, 'https://pos.test');
    assert.equal(anonymous.statusCode, 401);

    const freeLogin = await invoke('auth/login', 'POST', {
      email: 'free@example.com',
      password: 'another long password 123'
    });
    const freeCookie = freeLogin.headers['Set-Cookie'].split(';')[0];
    const notOwner = await invoke('owner/overview', 'GET', undefined, 'https://pos.test', freeCookie);
    assert.equal(notOwner.statusCode, 404);

    const overview = await invoke('owner/overview', 'GET', undefined, 'https://pos.test', signupCookie);
    assert.equal(overview.statusCode, 200);
    assert.ok(overview.body.totals.businesses >= 2);
    assert.equal(overview.body.totals.openPremiumRequests, 1);
    assert.equal(overview.body.totals.openDeletionRequests, 1);

    const list = await invoke('owner/businesses', 'GET', undefined, 'https://pos.test', signupCookie);
    const singleShop = list.body.businesses.find(item => item.name === 'Single Shop');
    assert.ok(singleShop);
    assert.equal(singleShop.plan, 'free');

    const enabled = await invoke('owner/businesses', 'PATCH', {
      id: singleShop.id, premium: 'enable'
    }, 'https://pos.test', signupCookie);
    assert.equal(enabled.statusCode, 200);
    assert.ok(businesses.get(singleShop.id).premium_enabled_at);
    assert.equal(businesses.get(singleShop.id).premium_paused_at, null);

    const requestsAfterEnable = await invoke('owner/requests', 'GET', undefined, 'https://pos.test', signupCookie);
    assert.ok(requestsAfterEnable.body.requests.some(item => item.kind === 'premium' && item.status === 'done'));
    assert.ok(requestsAfterEnable.body.requests.some(item => item.kind === 'deletion' && item.email === 'free@example.com' && item.accountId));

    const paused = await invoke('owner/businesses', 'PATCH', {
      id: singleShop.id, premium: 'pause'
    }, 'https://pos.test', signupCookie);
    assert.equal(paused.statusCode, 200);
    assert.ok(businesses.get(singleShop.id).premium_paused_at instanceof Date);
    const resumed = await invoke('owner/businesses', 'PATCH', {
      id: singleShop.id, premium: 'enable'
    }, 'https://pos.test', signupCookie);
    assert.equal(resumed.statusCode, 200);
    assert.equal(businesses.get(singleShop.id).premium_paused_at, null);

    const selfDelete = await invoke('owner/accounts', 'DELETE', {
      id: ownerAccount.id, confirm: 'Example Shop'
    }, 'https://pos.test', signupCookie);
    assert.equal(selfDelete.statusCode, 400);

    const wrong = await invoke('owner/accounts', 'DELETE', {
      id: singleShop.ownerId, confirm: 'nope'
    }, 'https://pos.test', signupCookie);
    assert.equal(wrong.statusCode, 400);

    const deleted = await invoke('owner/accounts', 'DELETE', {
      id: singleShop.ownerId, confirm: 'Single Shop'
    }, 'https://pos.test', signupCookie);
    assert.equal(deleted.statusCode, 200);
    assert.equal([...accounts.values()].some(a => a.email === 'free@example.com'), false);
    assert.equal(businesses.has(singleShop.id), false);
    assert.equal(requests.some(r => r.status === 'open' && r.email === 'free@example.com'), false);

    const auditLog = await invoke('owner/audit', 'GET', undefined, 'https://pos.test', signupCookie);
    const actions = auditLog.body.entries.map(entry => entry.action);
    assert.ok(actions.includes('premium.enabled'));
    assert.ok(actions.includes('premium.paused'));
    assert.ok(actions.includes('account.deleted'));
    assert.ok(auditLog.body.entries.some(entry => entry.action === 'account.deleted' && entry.target === 'free@example.com'));
  } finally {
    delete process.env.OPENPOS_OWNER_EMAIL;
  }
});

test('mutating API requests reject a cross-origin browser request', async () => {
  const response = await invoke('auth/signup', 'POST', {
    email: 'attacker@example.com',
    password: 'a password that is long enough'
  }, 'https://attacker.example');

  assert.equal(response.statusCode, 403);
  assert.match(response.body.error, /origin is not allowed/);
});
