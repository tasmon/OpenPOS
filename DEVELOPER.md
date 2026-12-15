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

`npm start` builds the desktop edition into `build/desktop` and opens it in Electron. The desktop app uses local accounts and local persistence. It does not need Vercel or a cloud database.

## Builds

The web and desktop apps are built separately from `src/` by `scripts/build.mjs` (no extra dependencies):

```sh
npm run build          # both editions
npm run build:web      # build/web, deployed by Vercel
npm run build:desktop  # build/desktop, packaged by electron-builder
npm run preview:web    # build the web edition and serve it locally (no API)
```

The build copies `src/shared` and `src/<edition>`, inlines `<!-- @include shared/pages.html -->`, keeps only the markup inside `<!-- @if web -->` or `<!-- @if desktop -->` blocks for that edition, and stamps `{{VERSION}}` from `package.json`. Never edit files in `build/`; they are regenerated.

## Tests and desktop packages

```sh
npm test
npm run dist:win
npm run dist:linux
```

`npm test` builds both editions first. Installers go to `release/`. The desktop release workflow builds Windows and Linux packages when a `v*` version tag is pushed.

Keep the Electron product name (`OpenPOS Desktop`) and the `file://` loading unchanged: they decide where local data is stored, and changing them would hide existing users' data after an update.

## Web API and database

The web edition calls the same-origin Vercel API under `/api/`. The API uses the Neon serverless Postgres driver and reads `DATABASE_URL` or `POSTGRES_URL` from its server environment. It creates the initial database schema automatically. Never send the database connection string to the browser.

Authentication is implemented by OpenPOS: passwords are scrypt-hashed, sessions use random opaque tokens stored as hashes in the database, and the browser receives an HttpOnly, Secure, SameSite cookie. Recovery codes are generated once at signup, stored as hashes, and consumed once during recovery. No email is delivered or verified; email addresses are account identifiers only.

The API enforces workspace, store, and role scopes for POS records. Keep authorization checks server-side; hiding a page or button is not a security boundary. Do not expose password hashes, session tokens, or recovery-code hashes in API responses or logs.

For production database provisioning and account/data migration notes, see [VERCEL_SETUP.md](VERCEL_SETUP.md).

## Project map

- `src/shared/`: code and styles used by both editions
  - `app.js`: app behavior (POS, products, customers, users, reports, settings)
  - `pages.html`: page markup shared by both shells
  - `ui.js`: icons, dialogs, toasts, CSV, printing, and money helpers
  - `i18n.js`: translations
  - `auth.js`, `db.js`: desktop accounts, IndexedDB storage, cloud adapter, and backups
  - `base.css`, `theme-boot.js`: design system and theme loading
- `src/web/`: web shell (`index.html`, `web.css`), API client (`cloud.js`), service worker, and manifest
- `src/desktop/`: desktop shell (`index.html`, `desktop.css`), Electron entry point (`main.cjs`), and `cloud-stub.js`
- `scripts/build.mjs`: edition builder
- `assets/`: app icons
- `api/[...route].js`: Vercel API routes for auth, workspace, team, invitations, and POS records
- `lib/server/auth.js`: password hashing, session cookies, recovery codes, and rate limits
- `lib/server/database.js`: Neon database connection and automatic schema creation
- `vercel.json`: web build command, output directory, and security headers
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
