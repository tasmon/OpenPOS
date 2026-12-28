const {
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
  SESSION_COOKIE,
  verifyPassword
} = require('../lib/server/auth');
const { ensureSchema } = require('../lib/server/database');
const handleOwner = require('../lib/server/owner');

const COLLECTIONS = new Set(['products', 'customers', 'sales', 'settings']);
const MANAGER_ROLES = new Set(['owner', 'admin', 'manager']);

const PREMIUM_DAYS = 365;
function premiumExpiresAt(membership) {
  if (!membership || !membership.premium_enabled_at) return null;
  return new Date(new Date(membership.premium_enabled_at).getTime() + PREMIUM_DAYS * 24 * 60 * 60 * 1000);
}
function premiumState(membership) {
  const enabled = Boolean(membership && membership.premium_enabled_at);
  const expires = premiumExpiresAt(membership);
  const expired = enabled && (!expires || expires.getTime() <= Date.now());
  const manuallyPaused = enabled && Boolean(membership.premium_paused_at);
  const paused = manuallyPaused || expired;
  const daysRemaining = expires ? Math.max(0, Math.ceil((expires.getTime() - Date.now()) / (24 * 60 * 60 * 1000))) : null;
  return {
    active: enabled && !paused,
    paused,
    expired,
    expiresAt: expires ? expires.toISOString() : null,
    daysRemaining
  };
}

// When Premium is paused only the main (oldest) store stays usable. Extra
// locations are listed as locked but keep all their data.
function withLocks(stores, premium) {
  return stores.map((store, index) => ({
    id: store.id,
    name: store.name,
    address: store.address,
    is_active: store.is_active,
    locked: premium.paused && index > 0
  }));
}

async function latestOpenRequest(sql, businessId, kind) {
  const [row] = await sql`
    SELECT created_at FROM openpos_requests
    WHERE business_id = ${businessId} AND kind = ${kind} AND status = 'open'
    ORDER BY created_at DESC LIMIT 1
  `;
  return row?.created_at || null;
}

function respond(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

async function bodyOf(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { fail(400, 'Request body must be valid JSON'); }
  }
  return {};
}

function checkOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  let url;
  try { url = new URL(origin); } catch { fail(403, 'Request origin is not allowed'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.host !== req.headers.host) {
    fail(403, 'Request origin is not allowed');
  }
}

async function requireUser(sql, req) {
  const user = await getSessionUser(sql, req);
  if (!user) fail(401, 'Sign in to continue');
  return user;
}

async function requireWorkspace(sql, req) {
  const user = await requireUser(sql, req);
  const [membership] = await sql`
    SELECT m.business_id, m.user_id, m.email, m.role, b.name AS business_name,
      b.premium_enabled_at, b.premium_paused_at
    FROM openpos_members m
    JOIN openpos_businesses b ON b.id = m.business_id
    WHERE m.user_id = ${user.id}
  `;
  if (!membership) fail(409, 'Create or join a business before using cloud data');
  return { user, membership };
}

async function requireStore(sql, req, membership) {
  const storeId = req.headers['x-openpos-store'];
  if (!storeId || typeof storeId !== 'string') fail(400, 'Select a store to continue');
  const [store] = await sql`
    SELECT id, name, address, is_active
    FROM openpos_stores
    WHERE id = ${storeId} AND business_id = ${membership.business_id} AND is_active = true
  `;
  if (!store) fail(403, 'That store is not available in this business');
  const expiredPremium = premiumState(membership).expired;
  if (membership.premium_paused_at || expiredPremium) {
    const [primary] = await sql`
      SELECT id FROM openpos_stores
      WHERE business_id = ${membership.business_id} AND is_active = true
      ORDER BY created_at, id LIMIT 1
    `;
    if (!primary || primary.id !== store.id) {
      fail(403, 'This location is locked while Premium is paused. Switch to your main store to continue.');
    }
  }
  return store;
}

function requireMethod(req, ...methods) {
  if (!methods.includes(req.method)) {
    fail(405, 'Method not allowed');
  }
}

async function handleAuth(sql, req, res, segments) {
  const [resource] = segments;
  if (resource === 'me') {
    requireMethod(req, 'GET');
    const user = await getSessionUser(sql, req);
    if (!user) return respond(res, 200, { user: null });
    const [membership] = await sql`
      SELECT business_id, email, role FROM openpos_members WHERE user_id = ${user.id}
    `;
    return respond(res, 200, { user, membership: membership || null });
  }

  const body = await bodyOf(req);
  if (resource === 'signup') {
    requireMethod(req, 'POST');
    const email = normalizeEmail(body.email);
    const password = body.password;
    if (!isValidEmail(email)) fail(400, 'Enter a valid email address');
    if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
      fail(400, 'Choose a password with at least 12 characters');
    }
    await enforceRateLimit(sql, 'signup', email, req);
    const [existing] = await sql`SELECT id FROM openpos_accounts WHERE email = ${email}`;
    if (existing) fail(409, 'An account already uses this email address');

    const userId = randomUUID();
    const passwordHash = await hashPassword(password);
    const recoveryCodes = createRecoveryCodes();
    try {
      const queries = [
        sql`INSERT INTO openpos_accounts (id, email, password_hash) VALUES (${userId}, ${email}, ${passwordHash})`,
        ...recoveryCodes.map(code =>
          sql`INSERT INTO openpos_recovery_codes (user_id, code_hash) VALUES (${userId}, ${recoveryCodeHash(code)})`)
      ];
      await sql.transaction(queries);
    } catch (error) {
      if (error.code === '23505') fail(409, 'An account already uses this email address');
      throw error;
    }
    await createSession(sql, userId, res);
    return respond(res, 201, {
      user: { id: userId, email },
      recoveryCodes,
      recoveryCodesShownOnce: true
    });
  }

  if (resource === 'login') {
    requireMethod(req, 'POST');
    const email = normalizeEmail(body.email);
    const password = body.password;
    if (!isValidEmail(email) || typeof password !== 'string' || password.length > 256) {
      fail(400, 'Enter your email address and password');
    }
    await enforceRateLimit(sql, 'login', email, req);
    const [account] = await sql`
      SELECT id, email, password_hash FROM openpos_accounts WHERE email = ${email}
    `;
    const matches = await verifyPassword(password, account?.password_hash || '');
    if (!account || !matches) fail(401, 'Email or password is incorrect');
    await createSession(sql, account.id, res);
    return respond(res, 200, { user: { id: account.id, email: account.email } });
  }

  if (resource === 'logout') {
    requireMethod(req, 'POST');
    const token = getCookie(req, SESSION_COOKIE);
    if (token) await sql`DELETE FROM openpos_sessions WHERE token_hash = ${hashToken(token)}`;
    clearSessionCookie(res);
    return respond(res, 200, { ok: true });
  }

  if (resource === 'recover') {
    requireMethod(req, 'POST');
    const email = normalizeEmail(body.email);
    const code = body.recoveryCode;
    const password = body.password;
    if (!isValidEmail(email) || typeof code !== 'string' ||
        typeof password !== 'string' || password.length < 12 || password.length > 256) {
      fail(400, 'Enter your email, a valid recovery code, and a password of at least 12 characters');
    }
    await enforceRateLimit(sql, 'recover', email, req);
    const passwordHash = await hashPassword(password);
    const [updated] = await sql`
      WITH consumed AS (
        UPDATE openpos_recovery_codes c
        SET used_at = now()
        FROM openpos_accounts a
        WHERE a.id = c.user_id
          AND a.email = ${email}
          AND c.code_hash = ${recoveryCodeHash(code)}
          AND c.used_at IS NULL
        RETURNING c.user_id
      )
      UPDATE openpos_accounts
      SET password_hash = ${passwordHash}
      WHERE id IN (SELECT user_id FROM consumed)
      RETURNING id
    `;
    if (!updated) fail(400, 'The email or recovery code is incorrect or has already been used');
    await sql`DELETE FROM openpos_sessions WHERE user_id = ${updated.id}`;
    clearSessionCookie(res);
    return respond(res, 200, { ok: true });
  }

  fail(404, 'Authentication endpoint not found');
}

async function handleWorkspace(sql, req, res, segments) {
  const [resource, memberId] = segments;

  if (!resource) {
    requireMethod(req, 'GET');
    const user = await requireUser(sql, req);
    const [membership] = await sql`
      SELECT m.business_id, m.user_id, m.email, m.role, b.name AS business_name,
        b.premium_enabled_at, b.premium_paused_at
      FROM openpos_members m
      JOIN openpos_businesses b ON b.id = m.business_id
      WHERE m.user_id = ${user.id}
    `;
    if (!membership) return respond(res, 200, { workspace: null, membership: null, stores: [], activeStore: null });
    const premium = premiumState(membership);
    const rawStores = await sql`
      SELECT id, name, address, is_active
      FROM openpos_stores
      WHERE business_id = ${membership.business_id} AND is_active = true
      ORDER BY created_at, id
    `;
    const stores = withLocks(rawStores, premium);
    const preferredId = req.headers['x-openpos-store'];
    const activeStore = stores.find(store => store.id === preferredId && !store.locked)
      || stores.find(store => !store.locked) || stores[0] || null;
    const [premiumRequestedAt, deletionRequestedAt] = await Promise.all([
      latestOpenRequest(sql, membership.business_id, 'premium'),
      latestOpenRequest(sql, membership.business_id, 'deletion')
    ]);
    return respond(res, 200, {
      workspace: { id: membership.business_id, name: membership.business_name },
      membership: { user_id: user.id, email: membership.email, role: membership.role },
      stores,
      activeStore,
      premium: { ...premium, requestedAt: premiumRequestedAt, deletionRequestedAt }
    });
  }

  const { user, membership } = await requireWorkspace(sql, req);

  if (resource === 'stores') {
    if (req.method === 'GET') {
      const premium = premiumState(membership);
      const stores = await sql`
        SELECT id, name, address, is_active FROM openpos_stores
        WHERE business_id = ${membership.business_id} AND is_active = true ORDER BY created_at, id
      `;
      return respond(res, 200, { stores: withLocks(stores, premium) });
    }
    if (!['owner', 'admin'].includes(membership.role)) fail(403, 'Only owners and admins can manage stores');
    if (req.method === 'PATCH') {
      if (!memberId) fail(400, 'A store is required');
      const body = await bodyOf(req);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const address = typeof body.address === 'string' ? body.address.trim() : '';
      if (!name || name.length > 120 || address.length > 240) fail(400, 'Enter a valid store name and address');
      try {
        const [updated] = await sql`
          UPDATE openpos_stores SET name = ${name}, address = ${address}
          WHERE id = ${memberId} AND business_id = ${membership.business_id} AND is_active = true
          RETURNING id, name, address, is_active
        `;
        if (!updated) fail(404, 'Store not found');
        return respond(res, 200, { store: updated });
      } catch (error) {
        if (error.code === '23505') fail(409, 'A store with that name already exists');
        throw error;
      }
    }
    if (req.method === 'DELETE') {
      if (!memberId) fail(400, 'A store is required');
      const [active] = await sql`
        SELECT count(*)::int AS active_count FROM openpos_stores
        WHERE business_id = ${membership.business_id} AND is_active = true
      `;
      if (Number(active?.active_count || 0) <= 1) fail(409, 'A workspace must keep at least one active store');
      const [deleted] = await sql`
        UPDATE openpos_stores SET is_active = false
        WHERE id = ${memberId} AND business_id = ${membership.business_id} AND is_active = true
        RETURNING id
      `;
      if (!deleted) fail(404, 'Store not found');
      return respond(res, 200, { ok: true });
    }
    requireMethod(req, 'POST');
    if (memberId) fail(404, 'Store endpoint not found');
    // Free and paused businesses are limited to one store location. The limit
    // is checked here on the server; hiding the form is not the boundary.
    if (!premiumState(membership).active) {
      const [active] = await sql`
        SELECT count(*)::int AS active_count FROM openpos_stores
        WHERE business_id = ${membership.business_id} AND is_active = true
      `;
      if (Number(active?.active_count || 0) >= 1) {
        fail(403, 'Multi-store locations need Premium. Donate 3,500 BDT or more, then request Premium in Settings.');
      }
    }
    const body = await bodyOf(req);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const address = typeof body.address === 'string' ? body.address.trim() : '';
    if (!name || name.length > 120 || address.length > 240) fail(400, 'Enter a valid store name and address');
    const id = randomUUID();
    try {
      await sql`INSERT INTO openpos_stores (id, business_id, name, address)
        VALUES (${id}, ${membership.business_id}, ${name}, ${address})`;
    } catch (error) {
      if (error.code === '23505') fail(409, 'A store with that name already exists');
      throw error;
    }
    return respond(res, 201, { id });
  }

  if (resource === 'team') {
    if (!['owner', 'admin'].includes(membership.role)) fail(403, 'Only owners and admins can manage team members');
    if (req.method === 'GET') {
      return respond(res, 200, { members: await sql`
        SELECT user_id, email, role, created_at FROM openpos_members
        WHERE business_id = ${membership.business_id} ORDER BY created_at
      ` });
    }
    requireMethod(req, 'PATCH', 'DELETE');
    const teamMemberId = memberId || new URL(req.url, 'https://openpos.invalid').searchParams.get('userId');
    if (!teamMemberId) fail(400, 'A team member is required');
    if (teamMemberId === user.id) fail(400, 'You cannot change or remove your own role');
    if (req.method === 'PATCH') {
      const body = await bodyOf(req);
      if (!['admin', 'manager', 'cashier'].includes(body.role)) fail(400, 'Choose a valid team role');
      if (membership.role === 'admin' && body.role === 'admin') fail(403, 'Only the owner can assign the admin role');
      const [updated] = await sql`
        UPDATE openpos_members SET role = ${body.role}
        WHERE business_id = ${membership.business_id} AND user_id = ${teamMemberId}
          AND role <> 'owner'
          AND (${membership.role === 'owner'} OR (role <> 'admin' AND ${body.role} <> 'admin'))
        RETURNING user_id
      `;
      if (!updated) fail(404, 'Team member not found or role change is not allowed');
      return respond(res, 200, { ok: true });
    }
    const [removed] = await sql`
      DELETE FROM openpos_members
      WHERE business_id = ${membership.business_id} AND user_id = ${teamMemberId}
        AND role <> 'owner'
        AND (${membership.role === 'owner'} OR role <> 'admin')
      RETURNING user_id
    `;
    if (!removed) fail(404, 'Team member not found or removal is not allowed');
    return respond(res, 200, { ok: true });
  }

  if (resource === 'premium-request' || (resource === 'premium' && memberId === 'request')) {
    requireMethod(req, 'POST');
    if (!['owner', 'admin'].includes(membership.role)) fail(403, 'Only owners and admins can request Premium');
    if (premiumState(membership).active) fail(409, 'Premium is already active for this business');
    const body = await bodyOf(req);
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 500) : '';
    const id = randomUUID();
    await sql`INSERT INTO openpos_requests (id, business_id, business_name, email, kind, message)
      VALUES (${id}, ${membership.business_id}, ${membership.business_name}, ${membership.email}, 'premium', ${message})`;
    return respond(res, 201, { ok: true, id });
  }

  if (resource === 'deletion-request' || (resource === 'deletion' && memberId === 'request')) {
    requireMethod(req, 'POST');
    if (!MANAGER_ROLES.has(membership.role)) fail(403, 'Only owners, admins and managers can request account deletion');
    const body = await bodyOf(req);
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 500) : '';
    const id = randomUUID();
    await sql`INSERT INTO openpos_requests (id, business_id, business_name, email, kind, message)
      VALUES (${id}, ${membership.business_id}, ${membership.business_name}, ${membership.email}, 'deletion', ${message})`;
    return respond(res, 201, { ok: true, id });
  }

  if (resource === 'invites') {
    if (!['owner', 'admin'].includes(membership.role)) fail(403, 'Only owners and admins can invite team members');
    requireMethod(req, 'POST');
    const body = await bodyOf(req);
    const email = normalizeEmail(body.email);
    const role = body.role;
    if (!isValidEmail(email) || !['admin', 'manager', 'cashier'].includes(role)) {
      fail(400, 'Enter a valid email and team role');
    }
    if (membership.role === 'admin' && role === 'admin') fail(403, 'Only the owner can invite another admin');
    const [existing] = await sql`
      SELECT user_id FROM openpos_members
      WHERE business_id = ${membership.business_id} AND email = ${email}
    `;
    if (existing) fail(409, 'This email is already a team member');
    const token = randomBytes(32).toString('hex');
    const inviteId = randomUUID();
    await sql`
      INSERT INTO openpos_invites (id, business_id, email, role, token_hash, invited_by, expires_at)
      VALUES (${inviteId}, ${membership.business_id}, ${email}, ${role}, ${hashToken(token)}, ${user.id}, now() + interval '7 days')
      ON CONFLICT (business_id, email) WHERE accepted_at IS NULL
      DO UPDATE SET role = EXCLUDED.role, token_hash = EXCLUDED.token_hash,
        invited_by = EXCLUDED.invited_by, expires_at = EXCLUDED.expires_at, created_at = now()
    `;
    return respond(res, 201, { token, expiresInDays: 7 });
  }

  fail(404, 'Workspace endpoint not found');
}

async function handleAcceptInvite(sql, req, res) {
  requireMethod(req, 'POST');
  const user = await requireUser(sql, req);
  const body = await bodyOf(req);
  if (typeof body.token !== 'string' || body.token.length > 128) fail(400, 'Invitation is invalid or expired');
  const [accepted] = await sql`
    WITH valid_invite AS (
      SELECT id, business_id, email, role FROM openpos_invites
      WHERE token_hash = ${hashToken(body.token)}
        AND accepted_at IS NULL AND expires_at > now()
        AND email = ${user.email}
      FOR UPDATE
    ), added_member AS (
      INSERT INTO openpos_members (business_id, user_id, email, role)
      SELECT business_id, ${user.id}, email, role FROM valid_invite
      ON CONFLICT (user_id) DO NOTHING
      RETURNING business_id
    )
    UPDATE openpos_invites i SET accepted_at = now()
    FROM valid_invite v, added_member m
    WHERE i.id = v.id
    RETURNING m.business_id
  `;
  if (!accepted) {
    const [existingMembership] = await sql`SELECT user_id FROM openpos_members WHERE user_id = ${user.id}`;
    if (existingMembership) fail(409, 'This account already belongs to a business. Use a different email address to join another business.');
    fail(400, 'Invitation is invalid, expired, or belongs to a different email address');
  }
  return respond(res, 200, { ok: true });
}

async function handleCreateBusiness(sql, req, res) {
  requireMethod(req, 'POST');
  const user = await requireUser(sql, req);
  const body = await bodyOf(req);
  const businessName = typeof body.businessName === 'string' ? body.businessName.trim() : '';
  const storeName = typeof body.storeName === 'string' ? body.storeName.trim() : '';
  if (!businessName || businessName.length > 120 || !storeName || storeName.length > 120) {
    fail(400, 'Enter valid business and first store names');
  }
  const [existing] = await sql`SELECT user_id FROM openpos_members WHERE user_id = ${user.id}`;
  if (existing) fail(409, 'This account already belongs to a business');
  const businessId = randomUUID();
  const storeId = randomUUID();
  try {
    await sql.transaction([
      sql`INSERT INTO openpos_businesses (id, name, created_by) VALUES (${businessId}, ${businessName}, ${user.id})`,
      sql`INSERT INTO openpos_members (business_id, user_id, email, role)
        VALUES (${businessId}, ${user.id}, ${user.email}, 'owner')`,
      sql`INSERT INTO openpos_stores (id, business_id, name) VALUES (${storeId}, ${businessId}, ${storeName})`
    ]);
  } catch (error) {
    if (error.code === '23505') fail(409, 'This account already belongs to a business or that store name is already in use');
    throw error;
  }
  return respond(res, 201, { businessId, storeId });
}

async function handleRecords(sql, req, res, segments) {
  const [collection, recordId] = segments;
  if (!COLLECTIONS.has(collection)) fail(404, 'POS data collection not found');
  const { user, membership } = await requireWorkspace(sql, req);
  const store = await requireStore(sql, req, membership);
  const canManage = MANAGER_ROLES.has(membership.role);
  const cashierWritable = new Set(['sales', 'customers']);
  const cashierInventoryUpdate = membership.role === 'cashier' &&
    collection === 'products' && req.method === 'PUT';

  if (req.method === 'GET') {
    const url = new URL(req.url, 'https://openpos.invalid');
    if (url.searchParams.has('ids')) {
      if (collection !== 'settings') fail(400, 'Only settings can be requested by key');
      const ids = url.searchParams.get('ids').split(',');
      if (ids.length > 20 || ids.some(id => !id || id.length > 100)) {
        fail(400, 'Choose valid settings keys');
      }
      const records = await sql`
        SELECT data FROM openpos_records
        WHERE business_id = ${membership.business_id} AND store_id = ${store.id}
          AND collection = ${collection}
          AND record_id = ANY(string_to_array(${ids.join(',')}, ','))
        ORDER BY record_id
      `;
      return respond(res, 200, { records: records.map(row => row.data) });
    }
    if (recordId) {
      const [row] = await sql`
        SELECT data FROM openpos_records
        WHERE business_id = ${membership.business_id} AND store_id = ${store.id}
          AND collection = ${collection} AND record_id = ${recordId}
      `;
      return respond(res, 200, { data: row?.data ?? null });
    }
    const records = await sql`
      SELECT data FROM openpos_records
      WHERE business_id = ${membership.business_id} AND store_id = ${store.id}
        AND collection = ${collection}
      ORDER BY record_id
    `;
    return respond(res, 200, { records: records.map(row => row.data) });
  }

  if (req.method === 'POST' || req.method === 'PUT') {
    if (!canManage && !(membership.role === 'cashier' && cashierWritable.has(collection)) &&
        !cashierInventoryUpdate) {
      fail(403, 'Your role cannot change this data');
    }
    // Cashiers may record new sales and customers, and reduce stock after a sale.
    // They may not rewrite existing records (including past sales).
    if (req.method === 'PUT' && membership.role === 'cashier' && !cashierInventoryUpdate) {
      fail(403, 'Your role cannot update this data');
    }
    const body = await bodyOf(req);
    const record = body.record;
    if (!record || typeof record !== 'object' || Array.isArray(record)) fail(400, 'Record must be a JSON object');
    if (JSON.stringify(record).length > 500000) fail(413, 'Record is too large');
    const id = record.id ?? record.key ?? recordId ?? (req.method === 'POST' ? randomUUID() : null);
    if (id === null || id === undefined || String(id).length > 200) fail(400, 'Record ID is required');
    const normalizedRecord = { ...record };
    if (collection !== 'settings' && normalizedRecord.id === undefined) normalizedRecord.id = id;
    if (cashierInventoryUpdate) {
      if (!recordId || String(recordId) !== String(id)) fail(403, 'Cashiers can only update stock for an existing product');
      const [existingRow] = await sql`
        SELECT data FROM openpos_records
        WHERE business_id = ${membership.business_id} AND store_id = ${store.id}
          AND collection = 'products' AND record_id = ${String(id)}
      `;
      const existing = existingRow?.data;
      if (!existing || !Number.isInteger(existing.stock) ||
          !Number.isInteger(normalizedRecord.stock) || normalizedRecord.stock < 0 ||
          normalizedRecord.stock > existing.stock) {
        fail(403, 'Cashiers can only reduce tracked stock');
      }
      const ignoredFields = new Set(['stock', 'updatedAt']);
      const fields = new Set([...Object.keys(existing), ...Object.keys(normalizedRecord)]);
      for (const field of fields) {
        if (ignoredFields.has(field)) continue;
        if (JSON.stringify(existing[field]) !== JSON.stringify(normalizedRecord[field])) {
          fail(403, 'Cashiers can only update product stock');
        }
      }
    }
    if (collection === 'sales' && req.method === 'POST') {
      // Invoice numbers are assigned here, never by the browser, so every till in a
      // store shares one sequence. The counter and the sale are written in one
      // statement: if the sale is rejected, the number is not used up.
      delete normalizedRecord.invoiceNumber;
      const prefix = typeof normalizedRecord.invoicePrefix === 'string'
        ? normalizedRecord.invoicePrefix.replace(/[^\p{L}\p{N}\-_/.#]/gu, '').slice(0, 12)
        : '';
      normalizedRecord.invoicePrefix = prefix;
      let inserted;
      try {
        [inserted] = await sql`
          WITH counter AS (
            INSERT INTO openpos_invoice_counters (store_id, last_number) VALUES (${store.id}, 1)
            ON CONFLICT (store_id) DO UPDATE SET last_number = openpos_invoice_counters.last_number + 1
            RETURNING last_number
          )
          INSERT INTO openpos_records (business_id, store_id, collection, record_id, data, updated_at)
          SELECT ${membership.business_id}::uuid, ${store.id}::uuid, 'sales', ${String(id)}::text,
            ${JSON.stringify(normalizedRecord)}::jsonb || jsonb_build_object('invoiceNumber', counter.last_number),
            now()
          FROM counter
          RETURNING (data->>'invoiceNumber')::bigint AS invoice_number
        `;
      } catch (error) {
        if (error.code === '23505') fail(409, 'A record with this ID already exists');
        throw error;
      }
      return respond(res, 201, { id, invoiceNumber: Number(inserted.invoice_number), invoicePrefix: prefix });
    }
    const encoded = JSON.stringify(normalizedRecord);
    if (req.method === 'POST') {
      try {
        await sql`
          INSERT INTO openpos_records (business_id, store_id, collection, record_id, data, updated_at)
          VALUES (${membership.business_id}, ${store.id}, ${collection}, ${String(id)}, ${encoded}::jsonb, now())
        `;
      } catch (error) {
        if (error.code === '23505') fail(409, 'A record with this ID already exists');
        throw error;
      }
    } else {
      await sql`
        INSERT INTO openpos_records (business_id, store_id, collection, record_id, data, updated_at)
        VALUES (${membership.business_id}, ${store.id}, ${collection}, ${String(id)}, ${encoded}::jsonb, now())
        ON CONFLICT (business_id, store_id, collection, record_id)
        DO UPDATE SET data = EXCLUDED.data, updated_at = now()
      `;
    }
    return respond(res, req.method === 'POST' ? 201 : 200, { id });
  }

  if (req.method === 'DELETE') {
    if (!canManage) fail(403, 'Your role cannot delete this data');
    if (recordId) {
      await sql`
        DELETE FROM openpos_records
        WHERE business_id = ${membership.business_id} AND store_id = ${store.id}
          AND collection = ${collection} AND record_id = ${recordId}
      `;
    } else {
      await sql`
        DELETE FROM openpos_records
        WHERE business_id = ${membership.business_id} AND store_id = ${store.id}
          AND collection = ${collection}
      `;
    }
    return respond(res, 200, { ok: true });
  }

  fail(405, 'Method not allowed');
}

module.exports = async function handler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Vary', 'Cookie');

  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') checkOrigin(req);
    const sql = await ensureSchema();
    const pathname = new URL(req.url, 'https://openpos.invalid').pathname;
    const segments = pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
    const [root, ...rest] = segments;

    if (root === 'auth') return await handleAuth(sql, req, res, rest);
    if (root === 'owner') return await handleOwner({ sql, req, res, segments: rest, respond, fail, bodyOf, requireUser });
    if (root === 'workspace' && rest[0] === 'business') return await handleCreateBusiness(sql, req, res);
    if (root === 'invites' && rest[0] === 'accept') return await handleAcceptInvite(sql, req, res);
    if (root === 'workspace') return await handleWorkspace(sql, req, res, rest);
    if (root === 'records') return await handleRecords(sql, req, res, rest);
    fail(404, 'API endpoint not found');
  } catch (error) {
    if (!error.status) console.error('OpenPOS API error:', error);
    return respond(res, error.status || 500, {
      error: error.status ? error.message : 'The server could not complete this request'
    });
  }
};
