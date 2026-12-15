const {
  createHash,
  randomBytes,
  randomUUID,
  scrypt: scryptCallback,
  timingSafeEqual
} = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(scryptCallback);

const SESSION_COOKIE = '__Host-openpos_session';
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const PASSWORD_HASH_BYTES = 64;

function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

function isValidEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, PASSWORD_HASH_BYTES, {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024
  });
  return `scrypt$16384$8$1$${salt.toString('hex')}$${derived.toString('hex')}`;
}

async function verifyPassword(password, encodedHash) {
  const parts = typeof encodedHash === 'string' ? encodedHash.split('$') : [];
  if (parts.length !== 6 || parts[0] !== 'scrypt' || parts[1] !== '16384' || parts[2] !== '8' || parts[3] !== '1') {
    await scrypt(password, Buffer.alloc(16), PASSWORD_HASH_BYTES, {
      N: 16384,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024
    });
    return false;
  }
  const salt = Buffer.from(parts[4], 'hex');
  const expected = Buffer.from(parts[5], 'hex');
  if (salt.length !== 16 || expected.length !== PASSWORD_HASH_BYTES) return false;
  const derived = await scrypt(password, salt, expected.length, {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024
  });
  return timingSafeEqual(expected, derived);
}

function createRecoveryCodes(count = 8) {
  return Array.from({ length: count }, () => randomBytes(16).toString('hex').toUpperCase());
}

function createSessionToken() {
  return randomBytes(32).toString('base64url');
}

function getCookie(req, name) {
  const cookieHeader = req.headers.cookie || '';
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }
  return null;
}

function setSessionCookie(res, token) {
  res.setHeader('Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}`);
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie',
    `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
}

async function createSession(sql, userId, res) {
  const token = createSessionToken();
  // Housekeeping: expired sessions and stale rate-limit buckets are never read again.
  await sql`DELETE FROM openpos_sessions WHERE user_id = ${userId} AND expires_at <= now()`;
  await sql`DELETE FROM openpos_rate_limits WHERE window_started_at < now() - interval '1 day'`;
  await sql`
    INSERT INTO openpos_sessions (token_hash, user_id, expires_at)
    VALUES (${hashToken(token)}, ${userId}, now() + interval '30 days')
  `;
  setSessionCookie(res, token);
}

async function getSessionUser(sql, req) {
  const token = getCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const [user] = await sql`
    SELECT a.id, a.email
    FROM openpos_sessions s
    JOIN openpos_accounts a ON a.id = s.user_id
    WHERE s.token_hash = ${hashToken(token)}
      AND s.expires_at > now()
  `;
  return user || null;
}

function recoveryCodeHash(code) {
  const normalized = typeof code === 'string' ? code.replace(/[\s-]/g, '').toUpperCase() : '';
  return hashToken(normalized);
}

async function enforceRateLimit(sql, type, identity, req) {
  const forwardedIp = req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || '';
  const ip = String(forwardedIp).split(',')[0].trim().slice(0, 80);
  const key = hashToken(`${type}\0${identity}\0${ip}`);
  const [row] = await sql`
    INSERT INTO openpos_rate_limits (bucket_key, attempts, window_started_at)
    VALUES (${key}, 1, now())
    ON CONFLICT (bucket_key) DO UPDATE
    SET attempts = CASE
          WHEN openpos_rate_limits.window_started_at < now() - interval '15 minutes' THEN 1
          ELSE openpos_rate_limits.attempts + 1
        END,
        window_started_at = CASE
          WHEN openpos_rate_limits.window_started_at < now() - interval '15 minutes' THEN now()
          ELSE openpos_rate_limits.window_started_at
        END
    RETURNING attempts
  `;
  if (row.attempts > 10) {
    const error = new Error('Too many attempts. Try again in 15 minutes.');
    error.status = 429;
    throw error;
  }
}

module.exports = {
  SESSION_COOKIE,
  clearSessionCookie,
  createRecoveryCodes,
  createSession,
  enforceRateLimit,
  getCookie,
  getSessionUser,
  hashPassword,
  hashToken,
  isValidEmail,
  normalizeEmail,
  randomBytes,
  randomUUID,
  recoveryCodeHash,
  setSessionCookie,
  verifyPassword
};
