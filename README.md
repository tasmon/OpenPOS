# OpenPOS

[![Desktop releases](https://github.com/tasmon/OpenPOS/actions/workflows/release.yml/badge.svg)](https://github.com/tasmon/OpenPOS/actions/workflows/release.yml)
[![Latest release](https://img.shields.io/github/v/release/tasmon/OpenPOS)](https://github.com/tasmon/OpenPOS/releases/latest)
[![License](https://img.shields.io/github/license/tasmon/OpenPOS)](LICENSE)

OpenPOS is a free point-of-sale app for small businesses. Track products, customers, and sales, print receipts, and view reports. Use the website with an email account or download a desktop app for offline use.

## Choose how to use OpenPOS

- **Web:** [Open OpenPOS](https://pos.linkcore.xyz) to sign up or sign in with your email. Web data syncs to your business workspace.
- **Windows:** [Download the installer](https://github.com/tasmon/OpenPOS/releases/latest/download/OpenPOS-Setup.exe).
- **Linux:** [Download the AppImage](https://github.com/tasmon/OpenPOS/releases/latest/download/OpenPOS.AppImage), or visit [all releases](https://github.com/tasmon/OpenPOS/releases/latest) for the Debian package and other release files.

The Windows and Linux apps work without an online account. Their data stays on that device; use **Settings → Export Backup** to keep a copy or move it to another computer.

## Web accounts and stores

Create an account using an email address as your login name—OpenPOS does not send email or verify ownership of that address. Save the recovery codes shown once when you sign up; they are required to reset your password. Then create a business and its first store. Owners and admins can add locations in Settings and create invitation links for team members to share themselves.

## Your data and backups

- **Web:** account credentials and business data are stored in the connected cloud database and scoped to your business and selected store. Export a backup from Settings for a separate copy.
- **Desktop:** data is stored locally on the device. No account or internet connection is required to use the app.
- Backups can contain sales, customer, and product information. Keep them somewhere secure.

## Features

- Product catalog, customer list, checkout, and printable receipts
- Multiple stores for one web business, with editable locations and separate per-location stock
- Separate web team roles and email invitation links
- No email delivery: email addresses identify accounts but are not verified
- One-time recovery codes for password resets; keep them secure
- Sales reports and CSV/PDF export
- Product and customer CSV import/export; `products-sample.csv` includes a `stock` column
- Theme and language settings, with built-in or custom currency codes and symbols
- Portable JSON backups with optional encryption

## Support

For help with the web app or Premium requests, contact info@linkcore.xyz (primary) or linkcore.xyz@gmail.com. OpenPOS does not send email, so these addresses are for contact only.

## License

OpenPOS is released under the GNU General Public License v3.0. See [LICENSE](LICENSE).
