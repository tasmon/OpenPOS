# Connect a cloud database to OpenPOS

OpenPOS web accounts use email addresses as login names but do not send or verify email. The web app stores accounts and business data in a managed Postgres database connected to Vercel. Desktop apps remain local and do not need a database.

## One-time setup

1. Open the OpenPOS project in Vercel.
2. Open **Storage** or **Integrations** and choose the **Neon Postgres** integration from the Vercel Marketplace.
3. Create or connect a Neon database and connect it to the OpenPOS Vercel project. Choose the production environment (and preview environments if you use them).
4. Confirm the integration has added `DATABASE_URL` or `POSTGRES_URL` to the project environment variables.
5. Redeploy the Production deployment.

No Supabase project, SQL-editor setup, email service, or hand-written database migration is needed. The OpenPOS API creates its tables automatically the first time it connects. Keep the database connection string private; it is used only by the server API and must never be exposed to browser code.

GitHub pushes to `main` continue to deploy through the existing Vercel integration. The Neon connection is a one-time infrastructure setup; a code push by itself cannot create or attach a database.

## Check that it works

1. Open `https://pos.linkcore.xyz/api/health`. It should return JSON with `"ok": true`. If Vercel says the page could not be found, API functions are not being deployed for the project; check that the Vercel project is connected to this repository and that its Root Directory is the repository root. Build settings come from `vercel.json` (build command `node scripts/build.mjs web`, output directory `build/web`); if the project overrides Build Command or Output Directory in the Vercel dashboard, clear those overrides.
2. Open the production site in a private/incognito browser window.
3. Create an account with an email address and a password of at least 12 characters. **No email is sent, and OpenPOS does not verify that you own the address.**
4. Save the eight recovery codes shown after registration. They are displayed only once. Anyone with one can reset that account's password.
5. Create a business and first store, add a product, then refresh to confirm the data persists.
6. Free businesses have one store location. To use more stores, donate 3,500 BDT or more at `https://www.linkcore.xyz/make-a-donation`, choose **I donated — request Premium** in **Settings**, and have the owner enable Premium from the dashboard. Once enabled, add a second store and switch locations. Each store has separate POS records.
7. To invite team members, create a link under **Team & roles** and send it to them yourself. The link expires after seven days; OpenPOS does not email it.

## Developer dashboard (`/owner`)

1. In Vercel, open the OpenPOS project, go to **Settings → Environment Variables**, and add `OPENPOS_OWNER_EMAIL` with the email address of the OpenPOS account you will use as the owner. Redeploy Production.
2. Open `https://pos.linkcore.xyz/owner`. Sign in with that OpenPOS account's email and password. GitHub sign-in is not used; OpenPOS accounts are email and password only. Create the account in the normal OpenPOS sign-in screen first if it does not exist yet.
3. Any other signed-in account gets a 404 on this page and on every `/api/owner/*` route. Without the variable, the dashboard is hidden for everyone.
4. From the dashboard you can see usage stats, enable or pause Premium per business, see premium and account deletion requests, delete an account when its user requests it, and read the audit log. Deleting an owner account deletes the whole business and all its data; deleting a team member account removes only that login. You cannot delete the account you are signed in with.

The desktop app is a separate offline edition: it needs no account, has no store limit, and has no connection to `/owner` or the cloud database.

## Recovering an account

Choose **Use a recovery code** on the sign-in screen and enter the account email address, one unused recovery code, and a new password. Recovery codes are high-entropy, one-time credentials; store them somewhere private and separate from the device running the POS.

Because email addresses are not verified and there is no email-based recovery, a user who loses all recovery codes cannot reset the account password. Keep regular business-data backups as well.

## Existing OpenPOS web accounts

This replaces the previous Supabase web authentication and database API. Existing Supabase account passwords and accounts do not automatically transfer. Users need to create new OpenPOS cloud accounts and can restore POS data from a previously exported OpenPOS JSON backup. Do not remove the old Supabase project until any data you need has been exported.

For source checkout, development, tests, and package builds, see [DEVELOPER.md](DEVELOPER.md).
