# OpenPOS 4.0 audit and fixes

This release fixes the problems found in a review of OpenPOS 3.2, splits the web and desktop apps into separate builds, and redesigns both interfaces.

## Critical and high severity

| # | Area | Problem in 3.2 | Fix in 4.0 |
|---|------|----------------|------------|
| 1 | Desktop | Electron does not support `window.prompt()`. Forgot password, change password, choosing a customer at checkout, backup passwords, editing users, and barcode scanning all relied on it and silently did nothing in the desktop app. | All prompts replaced by in-app dialogs (`src/shared/ui.js`). |
| 2 | Desktop | Anyone at the sign-in screen could click **Create account** and make a new **admin** account, bypassing local sign-in entirely. | Accounts can only be created on first run (the administrator) or by an admin from **Users**. |
| 3 | Desktop | Links such as GitHub, donations, and release downloads navigated the app window itself to the website, with no way back short of restarting. | `main.cjs` opens external links in the system browser and blocks in-window navigation. |
| 4 | Desktop | Local passwords and security answers were stored as unsalted SHA-256. | Salted PBKDF2 (210,000 iterations). Existing accounts still sign in; their hash is upgraded automatically at the next sign-in. |
| 5 | Desktop | **Download Recovery File** exported every user's password hash in plain JSON and could not be imported anywhere. | Removed. Admins can set any user's password from **Users**. |
| 6 | Desktop | Managers could restore a backup, which replaces user accounts — a way to give themselves admin. | Restoring a desktop backup is admin-only. |
| 7 | Web API | Cashiers could `PUT` any existing sale, i.e. rewrite or zero out sales history. | Cashiers can create sales and customers and reduce stock after a sale, but cannot modify existing records. |
| 8 | Backups | Encrypted backups larger than ~100 KB failed with "Maximum call stack size exceeded" (spreading a large array into `String.fromCharCode`). | Chunked base64 encoding. |
| 9 | Backups | Importing a file that was not a backup (or a damaged one) cleared data before failing. A desktop backup with no users locked everyone out. | The whole file is validated before anything is cleared; empty-user desktop backups are refused. Encrypted backups are detected automatically. |

## Medium severity

| # | Area | Problem in 3.2 | Fix in 4.0 |
|---|------|----------------|------------|
| 10 | Checkout | Discount accepted values above 100% or below 0%. Negative discounts raised prices. | Clamped to 0–100%. Tax rate likewise clamped. |
| 11 | Checkout | "Print receipt" for the current cart ignored discount and tax, so the preview total differed from the real sale. | Receipts and totals share one calculation (`computeTotals`), rounded to cents at each step. |
| 12 | Checkout | Receipts opened a blank popup before the sale was saved; popup blockers broke printing and Electron opened an empty window. | Receipts print through a hidden frame. A "Sale complete" dialog shows the total and change due. |
| 13 | Checkout | Product stock shown on the Products page was not refreshed after a sale. | Products and stock refresh after every sale. |
| 14 | Web performance | Every keystroke in the discount box and every product search made API requests; each receipt made five sequential settings requests. | Settings and products are cached in memory after loading. |
| 15 | CSV | Import split on commas, so quoted values ("Cheese, aged") broke rows. Export deleted commas from names. Text starting with `=`, `+`, `-`, `@` could run as spreadsheet formulas. | A real CSV parser and writer with quoting and formula neutralisation; invalid rows are skipped and reported. Exports include a UTF-8 BOM for Excel. |
| 16 | Reports | Date filters parsed `YYYY-MM-DD` as UTC midnight, so sales early in the day could be dropped (or included from the previous day) depending on the time zone. | Dates are parsed as local calendar days. |
| 17 | Settings | The business logo was stored at full size; large images exceeded the 500 KB cloud record limit and failed. | Logos are downscaled to 320 px before saving. |
| 18 | Language | Switching language overwrote sign-in labels with "Login"/"Reset" (breaking the web sign-up mode text), and Arabic/Urdu were not shown right-to-left. | Translations apply only to marked elements; `lang` and `dir="rtl"` are set. |
| 19 | Desktop | Reloading the window (Ctrl+R) left a half-signed-in screen with no data. A deleted user's session stayed valid. | Sessions are re-checked against the database at startup and the app reopens correctly. |
| 20 | Desktop | Duplicate usernames were allowed; any text could be saved as a role; the last admin could be demoted. | Usernames are unique (case-insensitive), roles are validated, and at least one admin is always kept. |
| 21 | Web API | Posting a record with an existing ID returned a generic 500 error. | Returns 409 with a clear message. |
| 22 | Web API | Accepting an invite while already in a business gave a misleading "invalid invitation" error. | Explains that the account already belongs to a business. |
| 23 | Web API | Expired sessions and rate-limit rows were never deleted. | Cleaned up when a session is created. |

## Low severity and housekeeping

- Product edits on desktop dropped `createdAt` and any extra fields; customer edits did the same. Records are now merged.
- Duplicate SKUs are rejected (a barcode scan must match one product).
- The web manifest declared a 512×512 icon as 192×192.
- The service worker cache name had to be bumped by hand; it now follows the package version.
- Debug `console.log` calls on every user-menu click were removed.
- The desktop app now has a single-instance lock (two windows would share one database) and denies every permission request except the camera.

## New: invoice numbers

Every sale gets a sequential invoice number, shown on the receipt, the "Sale complete" dialog, Reports, and the CSV and printed reports. The default format is `INV-000042`, and the prefix can be changed under **Settings → Business & receipt**.

- **Web:** the server assigns numbers from a per-store counter (`openpos_invoice_counters`), in the same database statement that saves the sale. Each store has its own sequence and prefix, tills in the same store never get the same number, a rejected sale doesn't use one up, and the browser cannot choose its own number. The table is created automatically on the first request after deploying.
- **Desktop:** the sale's existing sequential ID is the invoice number, so sales made before this update get numbers too.
- The prefix is saved with each sale, so changing it later doesn't alter old receipts. Sales made before this update show the default `INV-` prefix on desktop; older web sales keep their short ID (e.g. `#3f9a2c1b`) because they were never numbered.

## Build separation

The two editions used to be one page that decided at runtime (`location.protocol === 'file:'`) whether to act as the web or desktop app, so each shipped the other's code and UI. Now:

- `src/shared/` — app logic, data layer, design system, and the shared page markup.
- `src/web/` — web shell (landing, sign-in, top bar), cloud API client, service worker, manifest.
- `src/desktop/` — desktop shell (first run, sign-in, sidebar), Electron main process, and an offline stub in place of the cloud client.
- `scripts/build.mjs` writes `build/web` (deployed by Vercel) and `build/desktop` (packaged by electron-builder). Edition-only markup is marked with `<!-- @if web -->` / `<!-- @if desktop -->`.

Desktop data compatibility: the product name (`OpenPOS Desktop`) and the `file://` origin are unchanged, so existing installs keep their local data after updating.
