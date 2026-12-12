# OpenPOS

[![Desktop releases](https://github.com/tasmon/OpenPOS/actions/workflows/release.yml/badge.svg)](https://github.com/tasmon/OpenPOS/actions/workflows/release.yml)
[![Latest release](https://img.shields.io/github/v/release/tasmon/OpenPOS)](https://github.com/tasmon/OpenPOS/releases/latest)
[![License](https://img.shields.io/github/license/tasmon/OpenPOS)](LICENSE)

OpenPOS is a free point-of-sale app for the web and offline desktop use. Manage products, customers, sales, receipts, and reports. The browser app at [pos.linkcore.xyz](https://pos.linkcore.xyz) uses email accounts and cloud sync, with multiple store locations and separate team roles. Windows and Linux builds work offline with local accounts.

## Get OpenPOS

- [OpenPOS for Windows](https://github.com/tasmon/OpenPOS/releases/latest/download/OpenPOS-Setup.exe)
- [OpenPOS for Linux (AppImage)](https://github.com/tasmon/OpenPOS/releases/latest/download/OpenPOS.AppImage)
- [All releases and Linux `.deb` packages](https://github.com/tasmon/OpenPOS/releases/latest)
- [Use the web app](https://pos.linkcore.xyz)

The desktop app stores data locally in its application profile and does not require an online account. Export a backup from Settings to move data between devices or keep an independent copy.

## Web deployment

The web app is a static Vercel deployment with a small `/api/config` function. Configure these Vercel environment variables for **Production** (and Preview if needed):

- `SUPABASE_URL`: the Supabase project URL
- `SUPABASE_ANON_KEY`: the Supabase publishable/anon key

The anon key is public by design. **Never** put a Supabase `service_role` key in Vercel client configuration or this repository.

In Supabase:

1. Run [`supabase/schema.sql`](supabase/schema.sql) in the SQL Editor. It creates the business, membership, invitation, store, and row-level-security schema and migrates existing per-user records into a personal business and main store.
2. In Authentication → Providers, enable the Email provider and allow new email sign-ups. Set the Site URL to `https://pos.linkcore.xyz`.
3. Add `https://pos.linkcore.xyz/**` to the allowed redirect URLs. Configure email confirmation and password recovery templates.
4. Set the two Vercel environment variables above, then redeploy.

New users create a workspace and first store after confirming their email. Owners/admins can add stores in Settings and create team invitation links from Team & roles; share the link with the invited email address, then the team member signs up with that same email. Invitations expire after seven days. The app does not send invitation emails automatically. Owners and admins manage stores and team access, managers manage operational data, and cashiers can check out sales and add customers.

Web data is stored in `openpos_records` with business and store scope; row-level security enforces workspace membership and role access. The browser app does not use IndexedDB. Web accounts use Supabase email authentication and are separate from local desktop accounts.

To move data from an older browser-only installation, export its JSON backup before updating, then sign in to the new web app and import that backup.

## Run and build the desktop app

Requirements: Node.js 22 or newer and npm.

```sh
npm ci
npm start
```

Build locally:

```sh
npm run dist:win
npm run dist:linux
```

Pushing a version tag such as `v3.2.0` runs the GitHub Actions release workflow. It builds a Windows x64 installer, a Linux x64 AppImage, and a Linux x64 `.deb`, then attaches them to a GitHub Release. The hosted app page links to the latest release downloads.

## Backups and data

- **Web:** the signed-in account automatically syncs the active store's POS data to Supabase. Use Settings → Export Backup for a portable copy; encrypted JSON backups are supported.
- **Windows/Linux:** IndexedDB saves automatically in the app's local profile. No sign-in or network is required. Use Settings → Export Backup for a portable copy.
- Import Backup restores a JSON export. Keep backups secure; they may contain sales, customer, product, and local account information.

## Features

- Products, categories, customers, sales, checkout, and printable receipts
- Multiple stores per business with a location switcher
- Email invitations and distinct owner, admin, manager, and cashier roles on the web
- Admin, manager, and cashier roles in offline desktop mode
- CSV product/customer import and export; sales reports with CSV/PDF export
- Theme, language, and currency settings
- Cloud storage for web accounts; IndexedDB local persistence for offline desktop builds
- Manual JSON backups and optional encrypted backups
- Installable PWA support on compatible browsers

## License

OpenPOS is released under the GNU General Public License v3.0. See [LICENSE](LICENSE).
