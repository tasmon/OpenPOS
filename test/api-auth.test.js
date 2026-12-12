const assert = require('node:assert/strict');
const test = require('node:test');

const accounts = new Map();
const businesses = new Map();
const memberships = new Map();
const sessions = new Map();
const statements = [];
const rateCounts = new Map();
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
    return member ? [{ ...member, business_name: business.name }] : [];
  }
  if (normalized.startsWith('select user_id from openpos_members where user_id')) {
    return memberships.has(values[0]) ? [{ user_id: values[0] }] : [];
  }
  if (normalized.startsWith('select user_id from openpos_members where business_id')) {
    return [];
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
    const [id, name] = values;
    businesses.set(id, { id, name });
    return [];
  }
  if (normalized.startsWith('insert into openpos_members')) {
    const [business_id, user_id, email] = values;
    const role = normalized.includes("'owner'") ? 'owner' : values[3];
    memberships.set(user_id, { business_id, user_id, email, role });
    return [];
  }
  if (normalized.startsWith('insert into openpos_stores')) return [];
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

function invoke(path, method, body, origin = 'https://pos.test', cookie) {
  const headers = { host: 'pos.test', origin };
  if (cookie) headers.cookie = cookie;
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

test('mutating API requests reject a cross-origin browser request', async () => {
  const response = await invoke('auth/signup', 'POST', {
    email: 'attacker@example.com',
    password: 'a password that is long enough'
  }, 'https://attacker.example');

  assert.equal(response.statusCode, 403);
  assert.match(response.body.error, /origin is not allowed/);
});
