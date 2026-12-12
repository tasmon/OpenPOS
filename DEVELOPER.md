# OpenPOS developer guide

This document covers working with the OpenPOS source code. For a Supabase project owner setting up the hosted website, use [SUPABASE_SETUP.md](SUPABASE_SETUP.md). For product features and download links, see [README.md](README.md).

## Requirements

- Node.js 22 or newer
- npm
- Git

## Get the source and run the offline desktop app

```sh
git clone https://github.com/tasmon/OpenPOS.git
cd OpenPOS
npm ci
npm start
```

`npm start` launches the Electron desktop app. The desktop app uses local accounts and stores its data on the device; it does not need Supabase credentials.

## Run the tests

```sh
npm test
```

The tests cover web cloud-data scoping and workspace/store context. For changes to the browser UI, also run the app in a browser and check the relevant sign-in or checkout flow.

## Build desktop packages

```sh
npm run dist:win
npm run dist:linux
```

The Windows command builds the x64 installer. The Linux command builds the x64 AppImage and Debian package. Outputs are written to `dist/`.

## Web app and Supabase

The app is a vanilla HTML/CSS/JavaScript project. Browser mode is selected for HTTP(S) URLs; it loads cloud configuration from `/api/config` and stores business data in Supabase. It does not open browser IndexedDB. Desktop mode is selected for Electron's `file://` URL and uses local persistence.

For a complete Supabase project, email provider, redirect URL, and Vercel environment variable walkthrough, follow [SUPABASE_SETUP.md](SUPABASE_SETUP.md). The web client requires these Vercel environment variables:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`

Never put the Supabase `service_role` key in client code or Vercel variables returned to the browser. The SQL schema and database row-level-security policies are in [`supabase/schema.sql`](supabase/schema.sql).

For local browser development, the `/api/config` endpoint must be served by a Vercel-compatible environment with those variables set. Opening the static files directly does not provide that API endpoint.

## Project map

- `index.html`, `styles.css`, `app.js`: interface and app behavior
- `auth.js`, `cloud.js`: local authentication and Supabase web authentication/workspaces
- `db.js`: local IndexedDB and cloud record persistence adapters
- `api/config.js`: returns the Supabase URL and public anon key to the web client
- `supabase/schema.sql`: schema, migration, membership functions, and row-level-security policies
- `desktop/main.cjs`: Electron desktop entry point
- `.github/workflows/release.yml`: builds and publishes Windows/Linux release assets
- `test/`: Node.js tests

## Publishing desktop releases

The release workflow runs when a version tag matching `v*` is pushed. Update the version in `package.json` and `package-lock.json`, run tests and the relevant package build, then create and push a matching tag:

```sh
git tag -a vX.Y.Z -m "OpenPOS vX.Y.Z"
git push origin vX.Y.Z
```

GitHub Actions builds Windows and Linux packages and attaches them to a GitHub Release. Production website deployments are handled by the repository's GitHub-to-Vercel integration when changes reach `main`.

## Contribution checklist

- Keep changes focused and preserve the offline desktop mode.
- Keep cloud access controlled by database row-level security; never rely only on hidden UI controls.
- Add focused tests for new behavior.
- Run `npm test`, syntax checks for changed JavaScript, and `git diff --check`.
- Update the relevant user documentation when setup or behavior changes.
