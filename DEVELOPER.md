# OpenPOS developer guide

This guide covers working with the OpenPOS source. For the visitor-facing product guide, see [README.md](README.md). For connecting the production database, see [VERCEL_SETUP.md](VERCEL_SETUP.md).

## Requirements

- Node.js 22 or newer
- npm
- Git

## Run the offline desktop app

```sh
git clone https://github.com/tasmon/OpenPOS.git
cd OpenPOS
npm ci
npm start
```

The Electron app uses local accounts and local persistence. It does not need Vercel or a cloud database.

## Tests and desktop builds

```sh
npm test
npm run dist:win
npm run dist:linux
```

Build outputs go to `dist/`. The desktop release workflow builds Windows and Linux packages when a `v*` version tag is pushed.

## Web API and database

Browser mode is selected for HTTP(S) URLs and calls the same-origin Vercel API under `/api/`. The API uses the Neon serverless Postgres driver and reads `DATABASE_URL` or `POSTGRES_URL` from its server environment. It creates the initial database schema automatically. Never send the database connection string to the browser.

Authentication is implemented by OpenPOS: passwords are scrypt-hashed, sessions use random opaque tokens stored as hashes in the database, and the browser receives an HttpOnly, Secure, SameSite cookie. Recovery codes are generated once at signup, stored as hashes, and consumed once during recovery. No email is delivered or verified; email addresses are account identifiers only.

The API enforces workspace, store, and role scopes for POS records. Keep authorization checks server-side; hiding a page or button is not a security boundary. Do not expose password hashes, session tokens, or recovery-code hashes in API responses or logs.

For production database provisioning and account/data migration notes, see [VERCEL_SETUP.md](VERCEL_SETUP.md).

## Project map

- `index.html`, `styles.css`, `app.js`: interface and app behavior
- `auth.js`, `cloud.js`: desktop auth adapter and web API client
- `db.js`: local IndexedDB and web API persistence adapters
- `api/[...route].js`: Vercel API routes for auth, workspace, team, invitations, and POS records
- `lib/server/auth.js`: password hashing, session cookies, recovery codes, and rate limits
- `lib/server/database.js`: Neon database connection and automatic schema creation
- `desktop/main.cjs`: Electron desktop entry point
- `.github/workflows/release.yml`: desktop package build and GitHub release workflow
- `test/`: Node.js tests

## Local web API testing

The API requires a PostgreSQL connection. Use a disposable development Neon database and provide its connection string locally as `DATABASE_URL` (or `POSTGRES_URL`) when running the Vercel development server. Never use production credentials in local tests or commit credentials to Git.

```sh
npx vercel dev
```

## Contributions

- Preserve the offline desktop mode.
- Keep server-side authorization and tenant/store scoping intact.
- Add focused tests for new behavior.
- Run `npm test`, syntax checks for changed JavaScript, and `git diff --check`.
- Update user or developer documentation when setup or behavior changes.
