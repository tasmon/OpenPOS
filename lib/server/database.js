const { neon } = require('@neondatabase/serverless');

let client;
let schemaReady;

function getDatabase() {
  const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!connectionString) {
    const error = new Error('Connect Neon to Vercel and add DATABASE_URL or POSTGRES_URL to enable cloud accounts');
    error.status = 503;
    throw error;
  }
  if (!client) client = neon(connectionString);
  return client;
}

async function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      const sql = getDatabase();
      const statements = {
        accounts: `CREATE TABLE IF NOT EXISTS openpos_accounts (
          id uuid PRIMARY KEY,
          email text NOT NULL UNIQUE,
          password_hash text NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now()
        )`,
        sessions: `CREATE TABLE IF NOT EXISTS openpos_sessions (
          token_hash text PRIMARY KEY,
          user_id uuid NOT NULL REFERENCES openpos_accounts(id) ON DELETE CASCADE,
          expires_at timestamptz NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now()
        )`,
        sessionUserIndex: `CREATE INDEX IF NOT EXISTS openpos_sessions_user_id_idx ON openpos_sessions(user_id)`,
        recoveryCodes: `CREATE TABLE IF NOT EXISTS openpos_recovery_codes (
          user_id uuid NOT NULL REFERENCES openpos_accounts(id) ON DELETE CASCADE,
          code_hash text NOT NULL,
          used_at timestamptz,
          created_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (user_id, code_hash)
        )`,
        businesses: `CREATE TABLE IF NOT EXISTS openpos_businesses (
          id uuid PRIMARY KEY,
          name text NOT NULL,
          created_by uuid NOT NULL UNIQUE REFERENCES openpos_accounts(id) ON DELETE CASCADE,
          created_at timestamptz NOT NULL DEFAULT now()
        )`,
        members: `CREATE TABLE IF NOT EXISTS openpos_members (
          business_id uuid NOT NULL REFERENCES openpos_businesses(id) ON DELETE CASCADE,
          user_id uuid NOT NULL UNIQUE REFERENCES openpos_accounts(id) ON DELETE CASCADE,
          email text NOT NULL,
          role text NOT NULL CHECK (role IN ('owner', 'admin', 'manager', 'cashier')),
          created_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (business_id, user_id)
        )`,
        stores: `CREATE TABLE IF NOT EXISTS openpos_stores (
          id uuid PRIMARY KEY,
          business_id uuid NOT NULL REFERENCES openpos_businesses(id) ON DELETE CASCADE,
          name text NOT NULL,
          address text NOT NULL DEFAULT '',
          is_active boolean NOT NULL DEFAULT true,
          created_at timestamptz NOT NULL DEFAULT now()
        )`,
        storeNameConstraint: `ALTER TABLE openpos_stores DROP CONSTRAINT IF EXISTS openpos_stores_business_id_name_key`,
        activeStoreNameIndex: `CREATE UNIQUE INDEX IF NOT EXISTS openpos_stores_active_name_idx
          ON openpos_stores(business_id, name) WHERE is_active = true`,
        invites: `CREATE TABLE IF NOT EXISTS openpos_invites (
          id uuid PRIMARY KEY,
          business_id uuid NOT NULL REFERENCES openpos_businesses(id) ON DELETE CASCADE,
          email text NOT NULL,
          role text NOT NULL CHECK (role IN ('admin', 'manager', 'cashier')),
          token_hash text NOT NULL UNIQUE,
          invited_by uuid NOT NULL REFERENCES openpos_accounts(id) ON DELETE CASCADE,
          expires_at timestamptz NOT NULL,
          accepted_at timestamptz,
          created_at timestamptz NOT NULL DEFAULT now()
        )`,
        pendingInviteEmailIndex: `CREATE UNIQUE INDEX IF NOT EXISTS openpos_invites_pending_email_idx
          ON openpos_invites(business_id, email) WHERE accepted_at IS NULL`,
        records: `CREATE TABLE IF NOT EXISTS openpos_records (
          business_id uuid NOT NULL REFERENCES openpos_businesses(id) ON DELETE CASCADE,
          store_id uuid NOT NULL REFERENCES openpos_stores(id) ON DELETE CASCADE,
          collection text NOT NULL CHECK (collection IN ('products', 'customers', 'sales', 'settings')),
          record_id text NOT NULL,
          data jsonb NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (business_id, store_id, collection, record_id)
        )`,
        invoiceCounters: `CREATE TABLE IF NOT EXISTS openpos_invoice_counters (
          store_id uuid PRIMARY KEY REFERENCES openpos_stores(id) ON DELETE CASCADE,
          last_number bigint NOT NULL
        )`,
        rateLimits: `CREATE TABLE IF NOT EXISTS openpos_rate_limits (
          bucket_key text PRIMARY KEY,
          attempts integer NOT NULL,
          window_started_at timestamptz NOT NULL
        )`,
        premiumColumns: `ALTER TABLE openpos_businesses
          ADD COLUMN IF NOT EXISTS premium_enabled_at timestamptz`,
        premiumPausedColumn: `ALTER TABLE openpos_businesses
          ADD COLUMN IF NOT EXISTS premium_paused_at timestamptz`,
        requests: `CREATE TABLE IF NOT EXISTS openpos_requests (
          id uuid PRIMARY KEY,
          business_id uuid REFERENCES openpos_businesses(id) ON DELETE SET NULL,
          business_name text NOT NULL DEFAULT '',
          email text NOT NULL DEFAULT '',
          kind text NOT NULL CHECK (kind IN ('premium', 'deletion')),
          message text NOT NULL DEFAULT '',
          status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dismissed')),
          created_at timestamptz NOT NULL DEFAULT now(),
          resolved_at timestamptz
        )`,
        requestsIndex: `CREATE INDEX IF NOT EXISTS openpos_requests_status_idx
          ON openpos_requests(status, kind, created_at DESC)`,
        auditLog: `CREATE TABLE IF NOT EXISTS openpos_audit_log (
          id uuid PRIMARY KEY,
          actor_email text NOT NULL,
          action text NOT NULL,
          target text NOT NULL DEFAULT '',
          detail jsonb NOT NULL DEFAULT '{}'::jsonb,
          created_at timestamptz NOT NULL DEFAULT now()
        )`,
        // Existing businesses that already use more than one store keep that
        // feature on day one; new businesses start on the free plan.
        premiumBackfill: `UPDATE openpos_businesses b SET premium_enabled_at = now()
          WHERE b.premium_enabled_at IS NULL
            AND (SELECT count(*) FROM openpos_stores s
                 WHERE s.business_id = b.id AND s.is_active = true) > 1`
      };
      const batches = [
        [statements.accounts, statements.rateLimits],
        [statements.sessions, statements.recoveryCodes, statements.businesses],
        [statements.members, statements.stores, statements.invites],
                [statements.sessionUserIndex,
          statements.storeNameConstraint,
          statements.pendingInviteEmailIndex,
          statements.records,
          statements.invoiceCounters
        ],
        [statements.activeStoreNameIndex],
        [statements.premiumColumns, statements.premiumPausedColumn],
        [statements.requests, statements.requestsIndex, statements.auditLog],
        [statements.premiumBackfill]
      ];
      for (const batch of batches) {
        await Promise.all(batch.map(statement => sql.query(statement)));
      }
    })().catch(error => {
      schemaReady = null;
      throw error;
    });
  }
  await schemaReady;
  return getDatabase();
}

module.exports = { ensureSchema };
