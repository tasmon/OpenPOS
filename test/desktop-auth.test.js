const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'auth.js'), 'utf8');

function createLocalAuth() {
  const users = new Map();
  let nextId = 1;
  const session = new Map();
  const db = {
    async getAll() { return [...users.values()].map(user => structuredClone(user)); },
    async add(_store, value) { const id = nextId++; users.set(id, { ...structuredClone(value), id }); return id; },
    async put(_store, value) { users.set(value.id, structuredClone(value)); return value.id; },
    async del(_store, id) { users.delete(id); }
  };
  const context = {
    window: { OpenPOSCloud: { enabled: false } },
    OpenPOSDB: db,
    sessionStorage: {
      getItem: key => session.get(key) ?? null,
      setItem: (key, value) => session.set(key, String(value)),
      removeItem: key => session.delete(key)
    },
    crypto: crypto.webcrypto,
    TextEncoder,
    console
  };
  vm.runInNewContext(source, context);
  return { auth: context.window.OpenPOSAuth, users };
}

test('local passwords use salted PBKDF2 and usernames are unique', async () => {
  const { auth, users } = createLocalAuth();
  await auth.createUser('Owner', 'correct horse', 'admin', []);
  const stored = [...users.values()][0];
  assert.match(stored.passwordHash, /^pbkdf2\$210000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  await assert.rejects(auth.createUser('owner', 'another password', 'cashier', []), /already in use/);
  await assert.rejects(auth.createUser('short', 'abc', 'cashier', []), /at least 8/);
  await assert.rejects(auth.createUser('role', 'long enough pw', 'superuser', []), /valid role/);
  await assert.rejects(auth.login('Owner', 'wrong password'), /incorrect/);
  const user = await auth.login('OWNER', 'correct horse');
  assert.equal(user.username, 'Owner');
  assert.equal(auth.currentUser().role, 'admin');
});

test('legacy SHA-256 password hashes still sign in and are upgraded', async () => {
  const { auth, users } = createLocalAuth();
  const legacy = crypto.createHash('sha256').update('old password').digest('hex');
  users.set(7, { id: 7, username: 'legacy', passwordHash: legacy, role: 'admin', securityQA: [] });
  await auth.login('legacy', 'old password');
  assert.match(users.get(7).passwordHash, /^pbkdf2\$/);
  await auth.logout();
  await auth.login('legacy', 'old password');
});

test('the last admin cannot be demoted or deleted', async () => {
  const { auth } = createLocalAuth();
  const adminId = await auth.createUser('admin', 'admin password', 'admin', []);
  const cashierId = await auth.createUser('cashier', 'cashier password', 'cashier', []);
  await assert.rejects(auth.updateUser(adminId, { role: 'cashier' }), /at least one admin/);
  await auth.login('cashier', 'cashier password');
  await assert.rejects(auth.deleteUser(adminId), /at least one admin/);
  await assert.rejects(auth.deleteUser(cashierId), /signed in with/);
});

test('security answers reset a password with two correct answers', async () => {
  const { auth } = createLocalAuth();
  const qa = await auth.hashSecurityAnswers([
    { q: 'first_pet', answer: ' Rex ' },
    { q: 'dream_city', answer: 'Lisbon' },
    { q: 'fav_teacher', answer: '' }
  ]);
  assert.equal(qa.length, 2, 'blank answers are not stored');
  await auth.createUser('clerk', 'first password', 'admin', qa);
  await assert.rejects(auth.resetPassword('clerk', { first_pet: 'rex' }, 'second password'), /did not match/);
  await auth.resetPassword('clerk', { first_pet: 'REX', dream_city: 'lisbon' }, 'second password');
  await auth.login('clerk', 'second password');
});
