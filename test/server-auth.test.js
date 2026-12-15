const assert = require('node:assert/strict');
const test = require('node:test');
const {
  createRecoveryCodes,
  hashPassword,
  isValidEmail,
  normalizeEmail,
  recoveryCodeHash,
  verifyPassword
} = require('../lib/server/auth');

test('email account identifiers normalize without sending or verifying messages', () => {
  assert.equal(normalizeEmail('  Shop.Owner@Example.COM  '), 'shop.owner@example.com');
  assert.equal(isValidEmail('shop.owner@example.com'), true);
  assert.equal(isValidEmail('not an email'), false);
});

test('passwords use a slow salted hash and verify only for the matching password', async () => {
  const hash = await hashPassword('a long password for testing');
  assert.match(hash, /^scrypt\$16384\$8\$1\$/);
  assert.equal(await verifyPassword('a long password for testing', hash), true);
  assert.equal(await verifyPassword('a wrong password', hash), false);
  assert.equal(await verifyPassword('anything', ''), false);
});

test('recovery codes are random one-time secrets with normalized hashes', () => {
  const codes = createRecoveryCodes();
  assert.equal(codes.length, 8);
  assert.equal(new Set(codes).size, codes.length);
  assert.ok(codes.every(code => /^[A-F0-9]{32}$/.test(code)));
  assert.equal(recoveryCodeHash(codes[0]), recoveryCodeHash(codes[0].toLowerCase()));
  assert.notEqual(recoveryCodeHash(codes[0]), recoveryCodeHash(codes[1]));
});
