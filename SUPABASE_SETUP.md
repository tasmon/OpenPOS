# Set up Supabase for OpenPOS

This guide is for the person configuring the OpenPOS website. You only need it if you are hosting or maintaining the web app. The downloadable Windows and Linux apps do not use Supabase.

## What you need

- Access to the OpenPOS GitHub repository and its Vercel project
- A Supabase project
- The website domain: `https://pos.linkcore.xyz`

The browser app talks to Supabase directly using the project's public/anon key. Row-level security in the database limits access to each signed-in business. Never use a Supabase `service_role` key in the browser or in Vercel's public environment configuration.

## 1. Prepare the Supabase project

1. Open [Supabase](https://supabase.com/dashboard) and create or select the project for OpenPOS.
2. From **Project Settings → API** (or **Project Settings → API Keys**), copy:
   - **Project URL**
   - **Publishable key** (or the legacy `anon` key)
3. Keep the Supabase dashboard open. You will need these values in Vercel.

## 2. Create the OpenPOS database tables

1. In Supabase, open **SQL Editor** and choose **New query**.
2. Open [`supabase/schema.sql`](supabase/schema.sql) in this repository.
3. Copy the full file into the SQL Editor and run it.
4. Confirm the query finishes successfully before continuing.

This script creates the tables and access policies used for businesses, team members, invitations, stores, and POS records. It also migrates records from the earlier per-user OpenPOS cloud schema to a personal business and a main store.

**If this project already contains OpenPOS data, export a backup first.** Do not run this schema on an unrelated database. If the SQL Editor reports an error, stop and resolve that error before using the website; do not remove row-level-security policies as a workaround.

## 3. Turn on email accounts

1. In Supabase, open **Authentication → Providers → Email** (the exact menu label can vary).
2. Enable the Email provider and allow new users to sign up.
3. Choose whether email confirmation is required. If it is on, new users must follow the confirmation email before signing in.
4. In **Authentication → URL Configuration**, set the **Site URL** to:

   `https://pos.linkcore.xyz`

5. Add this to **Redirect URLs**:

   `https://pos.linkcore.xyz/**`

   If you use Vercel Preview deployments, add the specific preview URL patterns you need as well.
6. Check the email confirmation and password recovery email templates. Their links must return users to the configured site.

## 4. Connect Vercel to Supabase

1. Open the OpenPOS project in Vercel.
2. Go to **Settings → Environment Variables**.
3. Add these variables for **Production** (and Preview if you use previews):

   | Name | Value |
   | --- | --- |
   | `SUPABASE_URL` | Supabase Project URL |
   | `SUPABASE_ANON_KEY` | Supabase publishable key, or legacy anon key |

4. Save the variables and redeploy the Production deployment. The existing GitHub-to-Vercel integration will also deploy future changes from `main`.

The anon/publishable key is intended for browser use; the database's row-level-security policies are what protect data. Never copy a `service_role` or secret key into these settings.

## 5. Test the setup

After the deployment finishes:

1. Open `https://pos.linkcore.xyz` in a private/incognito window.
2. Choose **Create account** and sign up with an email address you can access.
3. Confirm the email if confirmation is enabled, then sign in.
4. Create a business and first store. Add a product and confirm it is still there after refreshing the page.
5. Add a second store in **Settings**, switch locations in the top bar, and confirm the second store starts with its own data.
6. Invite a test team email from **Team & roles**. Copy and send the generated invitation link to that person. The app does not send invitation emails automatically. The invited person must sign up or sign in with the invited email address; links expire after seven days.

## Troubleshooting

- **“Cloud configuration could not be loaded” or “Cloud authentication is not configured”:** check that both Vercel variables are present for the active environment, then redeploy.
- **Email confirmation or reset link does not return to the app:** check the Supabase Site URL, Redirect URLs, and email templates.
- **Workspace, store, or permission error:** confirm `schema.sql` ran completely and enabled row-level security policies. Do not disable RLS.
- **Email is not arriving:** check spam and the Supabase Auth email/SMTP settings and limits.
- **A custom domain does not load:** verify its DNS records and Vercel domain configuration; a successful Vercel deployment alone does not configure DNS.

For code checkout, local development, tests, and release builds, see [DEVELOPER.md](DEVELOPER.md).
