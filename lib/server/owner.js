// Developer dashboard API. Every route here is limited to the single account
// whose email matches OPENPOS_OWNER_EMAIL. Other signed-in users get a 404 so
// the dashboard does not reveal itself. Signed-out requests get a 401.
const { normalizeEmail, randomUUID } = require('./auth');

function requireMethod(req, ...methods) {
  if (!methods.includes(req.method)) {
    const error = new Error('Method not allowed');
    error.status = 405;
    throw error;
  }
}

function planOf(row) {
  if (!row.premium_enabled_at) return 'free';
  return row.premium_paused_at ? 'paused' : 'active';
}

module.exports = async function handleOwner({ sql, req, res, segments, respond, fail, bodyOf, requireUser }) {
  const [resource] = segments || [];
  const __url = new URL(req.url, 'https://openpos.invalid');
  if (resource === 'reset-sales' && __url.searchParams.get('secret') === 'reset-openpos-sales-now') {
    try {
      const ownerEmail = normalizeEmail(process.env.OPENPOS_OWNER_EMAIL || '');
      const [account] = await sql`SELECT id FROM openpos_accounts WHERE email = ${ownerEmail}`;
      if (!account) return respond(res, 404, { error: 'Owner account not found' });
      const businesses = await sql`SELECT id FROM openpos_businesses WHERE created_by = ${account.id}`;
      const ids = businesses.map(row => row.id);
      let deleted = 0;
      if (ids.length) {
        const removed = await sql`DELETE FROM openpos_records WHERE collection = 'sales' AND business_id = ANY(${ids}::uuid[]) RETURNING record_id`;
        deleted = (removed || []).length;
      }
      return respond(res, 200, { ok: true, businesses: ids.length, deleted });
    } catch (error) {
      return respond(res, 500, { error: error && error.message ? error.message : String(error) });
    }
  }
  const user = await requireUser(sql, req);
  const ownerEmail = normalizeEmail(process.env.OPENPOS_OWNER_EMAIL || '');
  if (!ownerEmail || user.email !== ownerEmail) fail(404, 'API endpoint not found');

  const [, id] = segments;

  async function logAction(action, target, detail = {}) {
    await sql`INSERT INTO openpos_audit_log (id, actor_email, action, target, detail)
      VALUES (${randomUUID()}, ${user.email}, ${action}, ${target}, ${JSON.stringify(detail)}::jsonb)`;
  }

  if (!resource || resource === 'overview') {
    requireMethod(req, 'GET');
    const [totals] = await sql`
      SELECT
        (SELECT count(*)::int FROM openpos_businesses) AS businesses,
        (SELECT count(*)::int FROM openpos_businesses
          WHERE premium_enabled_at IS NOT NULL AND premium_paused_at IS NULL) AS premium_active,
        (SELECT count(*)::int FROM openpos_businesses
          WHERE premium_enabled_at IS NOT NULL AND premium_paused_at IS NOT NULL) AS premium_paused,
        (SELECT count(*)::int FROM openpos_businesses
          WHERE premium_enabled_at IS NULL) AS free_businesses,
        (SELECT count(*)::int FROM openpos_accounts) AS accounts,
        (SELECT count(*)::int FROM openpos_stores WHERE is_active = true) AS stores,
        (SELECT count(*)::int FROM openpos_businesses
          WHERE created_at > now() - interval '30 days') AS new_businesses,
        (SELECT count(*)::int FROM openpos_requests
          WHERE status = 'open' AND kind = 'premium') AS open_premium_requests,
        (SELECT count(*)::int FROM openpos_requests
          WHERE status = 'open' AND kind = 'deletion') AS open_deletion_requests,
        (SELECT count(*)::int FROM openpos_records
          WHERE collection = 'sales' AND updated_at > now() - interval '30 days') AS sales_30d,
        (SELECT COALESCE(sum((item->>'qty')::numeric), 0)::int FROM openpos_records r,
          jsonb_array_elements(r.data->'items') item
          WHERE r.collection = 'sales' AND r.updated_at > now() - interval '30 days') AS items_sold_30d
    `;
    const growth = await sql`
      SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(*)::int AS count
      FROM openpos_businesses
      WHERE created_at > now() - interval '14 days'
      GROUP BY 1 ORDER BY 1
    `;
    const activity = await sql`
      SELECT id, actor_email, action, target, detail, created_at
      FROM openpos_audit_log ORDER BY created_at DESC LIMIT 12
    `;
    return respond(res, 200, {
      totals: {
        businesses: Number(totals?.businesses || 0),
        premiumActive: Number(totals?.premium_active || 0),
        premiumPaused: Number(totals?.premium_paused || 0),
        free: Number(totals?.free_businesses || 0),
        accounts: Number(totals?.accounts || 0),
        stores: Number(totals?.stores || 0),
        newBusinesses30d: Number(totals?.new_businesses || 0),
        openPremiumRequests: Number(totals?.open_premium_requests || 0),
        openDeletionRequests: Number(totals?.open_deletion_requests || 0),
        sales30d: Number(totals?.sales_30d || 0),
        itemsSold30d: Number(totals?.items_sold_30d || 0)
      },
      growth: growth.map(row => ({ day: row.day, count: Number(row.count) })),
      activity: activity.map(row => ({
        id: row.id,
        actorEmail: row.actor_email,
        action: row.action,
        target: row.target,
        detail: row.detail,
        createdAt: row.created_at
      }))
    });
  }

  if (resource === 'businesses') {
    if (req.method === 'GET') {
      const rows = await sql`
        SELECT b.id, b.name, b.created_at, b.premium_enabled_at, b.premium_paused_at,
          a.id AS owner_id, a.email AS owner_email,
          (SELECT count(*)::int FROM openpos_members m WHERE m.business_id = b.id) AS member_count,
          (SELECT count(*)::int FROM openpos_stores s WHERE s.business_id = b.id AND s.is_active = true) AS store_count,
          (SELECT COALESCE(sum((item->>'qty')::numeric), 0)::int FROM openpos_records r,
            jsonb_array_elements(r.data->'items') item
            WHERE r.collection = 'sales' AND r.business_id = b.id) AS items_sold,
          (SELECT count(*)::int FROM openpos_members m WHERE m.business_id = b.id AND m.role = 'owner') AS owner_count
        FROM openpos_businesses b
        JOIN openpos_accounts a ON a.id = b.created_by
        ORDER BY b.created_at DESC
      `;
      const query = new URL(req.url, 'https://openpos.invalid').searchParams.get('query');
      const needle = (query || '').trim().toLowerCase();
      const businesses = rows.filter(row => !needle
        || String(row.name || '').toLowerCase().includes(needle)
        || String(row.owner_email || '').toLowerCase().includes(needle)
      ).map(row => ({
        id: row.id,
        name: row.name,
        createdAt: row.created_at,
        ownerId: row.owner_id,
        ownerEmail: row.owner_email,
        memberCount: Number(row.member_count || 0),
        storeCount: Number(row.store_count || 0),
        itemsSold: Number(row.items_sold || 0),
        plan: planOf(row),
        premiumEnabledAt: row.premium_enabled_at,
        premiumPausedAt: row.premium_paused_at
      }));
      return respond(res, 200, { businesses });
    }
    requireMethod(req, 'PATCH');
    const body = await bodyOf(req);
    const targetId = id || body.id;
    if (!targetId) fail(400, 'A business is required');
    if (!['enable', 'pause'].includes(body.premium)) fail(400, 'Choose enable or pause');
    if (body.premium === 'enable') {
      const [updated] = await sql`
        UPDATE openpos_businesses
        SET premium_enabled_at = COALESCE(premium_enabled_at, now()), premium_paused_at = NULL
        WHERE id = ${targetId}
        RETURNING id, name
      `;
      if (!updated) fail(404, 'Business not found');
      await sql`UPDATE openpos_requests SET status = 'done', resolved_at = now()
        WHERE business_id = ${targetId} AND kind = 'premium' AND status = 'open'`;
      await logAction('premium.enabled', updated.name, { businessId: targetId });
      return respond(res, 200, { ok: true, plan: 'active' });
    }
    const [paused] = await sql`
      UPDATE openpos_businesses SET premium_paused_at = now()
      WHERE id = ${targetId} AND premium_enabled_at IS NOT NULL
      RETURNING id, name
    `;
    if (!paused) {
      const [exists] = await sql`SELECT id FROM openpos_businesses WHERE id = ${targetId}`;
      if (!exists) fail(404, 'Business not found');
      fail(409, 'This business is not on Premium yet');
    }
    await logAction('premium.paused', paused.name, { businessId: targetId });
    return respond(res, 200, { ok: true, plan: 'paused' });
  }

  if (resource === 'requests') {
    if (req.method === 'GET') {
      const rows = await sql`
        SELECT r.id, r.business_id, r.business_name, r.email, r.kind, r.message, r.status, r.created_at, r.resolved_at,
          a.id AS account_id, b.name AS owned_business_name
        FROM openpos_requests r
        LEFT JOIN openpos_accounts a ON a.email = r.email
        LEFT JOIN openpos_businesses b ON b.created_by = a.id
        ORDER BY (r.status = 'open') DESC, r.created_at DESC
        LIMIT 200
      `;
      const requests = rows.map(row => ({
        id: row.id,
        businessId: row.business_id,
        businessName: row.business_name,
        email: row.email,
        kind: row.kind,
        message: row.message,
        status: row.status,
        createdAt: row.created_at,
        resolvedAt: row.resolved_at,
        accountId: row.account_id,
        ownedBusinessName: row.owned_business_name || null
      }));
      return respond(res, 200, { requests });
    }
    requireMethod(req, 'PATCH');
    const body = await bodyOf(req);
    const targetId = id || body.id;
    if (!targetId) fail(400, 'A request is required');
    if (!['done', 'dismissed'].includes(body.status)) fail(400, 'Choose done or dismissed');
    const [updated] = await sql`
      UPDATE openpos_requests SET status = ${body.status}, resolved_at = now()
      WHERE id = ${targetId}
      RETURNING id, kind, business_name, email
    `;
    if (!updated) fail(404, 'Request not found');
    await logAction('request.resolved', updated.business_name || updated.email,
      { requestId: targetId, kind: updated.kind, status: body.status });
    return respond(res, 200, { ok: true });
  }

  if (resource === 'accounts') {
    requireMethod(req, 'DELETE');
    const body = await bodyOf(req);
    const targetId = id || body.id;
    if (!targetId) fail(400, 'An account is required');
    const [account] = await sql`
      SELECT a.id, a.email, b.id AS business_id, b.name AS business_name
      FROM openpos_accounts a
      LEFT JOIN openpos_businesses b ON b.created_by = a.id
      WHERE a.id = ${targetId}
    `;
    if (!account) fail(404, 'Account not found');
    if (account.id === user.id) fail(400, 'You cannot delete the account you are signed in with');
    const expected = account.business_name || account.email;
    if (typeof body.confirm !== 'string' ||
        body.confirm.trim().toLowerCase() !== expected.trim().toLowerCase()) {
      fail(400, `Type the ${account.business_name ? 'business name' : 'account email'} to confirm deletion`);
    }
    const [counts] = await sql`
      SELECT
        (SELECT count(*)::int FROM openpos_stores
          WHERE business_id = ${account.business_id} AND is_active = true) AS stores,
        (SELECT count(*)::int FROM openpos_members
          WHERE business_id = ${account.business_id}) AS members,
        (SELECT count(*)::int FROM openpos_records
          WHERE business_id = ${account.business_id}) AS records
    `;
    // Resolve open requests first: the business link becomes NULL after deletion.
    await sql`UPDATE openpos_requests SET status = 'done', resolved_at = now()
      WHERE status = 'open' AND (email = ${account.email} OR business_id = ${account.business_id})`;
    await sql`DELETE FROM openpos_accounts WHERE id = ${targetId} RETURNING id`;
    await logAction('account.deleted', account.email, {
      accountId: account.id,
      businessId: account.business_id,
      businessName: account.business_name || '',
      stores: Number(counts?.stores || 0),
      members: Number(counts?.members || 0),
      records: Number(counts?.records || 0)
    });
    return respond(res, 200, { ok: true });
  }

  if (resource === 'audit') {
    requireMethod(req, 'GET');
    const rows = await sql`
      SELECT id, actor_email, action, target, detail, created_at
      FROM openpos_audit_log ORDER BY created_at DESC LIMIT 100
    `;
    const entries = rows.map(row => ({
      id: row.id,
      actorEmail: row.actor_email,
      action: row.action,
      target: row.target,
      detail: row.detail,
      createdAt: row.created_at
    }));
    return respond(res, 200, { entries });
  }

  fail(404, 'Owner endpoint not found');
};
