# Keystead Property Manager

A Windows desktop property management app for residential, commercial and association portfolios. It runs entirely on your PC: there is no server to host, and your data lives in a local database file with automatic daily backups.

## Features

| Area | What you can do |
|---|---|
| **Dashboard** | Occupancy, outstanding balances (aged), collections this month, undeposited funds, tasks (incoming/mine/overdue), expiring leases (0-30/31-60/61-90), work orders, applications, banking, vendor insurance alerts |
| **Rentals** | Properties and units, rent roll, tenants, rental owners (with ownership %), outstanding balances, leases |
| **Leases** | Fixed, fixed-with-rollover and at-will leases; prorated first month; security deposits; recurring charges; receive payments; post charges, credits and refunds; apply deposits; renewals with rent change; notice and move-out; tenant ledger with running balance; void |
| **Leasing** | Listings for vacant units, rental applications with screening and income-to-rent ratio, approve/reject, convert an applicant to a lease, draft leases, renewal pipeline |
| **Associations** | HOAs/condos, ownership accounts, recurring dues, owner ledgers, board members, violations (with fines) and architectural requests, record a sale |
| **Accounting** | True double-entry general ledger and chart of accounts, undeposited funds and bank deposits, bills/A-P and pay-bills (one check per vendor), checks, transfers, journal entries, bank reconciliation, recurring transactions, budgets with budget vs. actual, management fees, owner contributions and distributions |
| **Automation** | Daily engine posts recurring rent, dues and bills, assesses late fees after a grace period (flat or %), activates future leases, ends moved-out leases and rolls expired leases to month-to-month |
| **Maintenance** | Vendors (1099, insurance tracking, default GL account), work orders with parts and labor, bill generation from work orders, inspections with checklists that create work orders from issues |
| **Tasks** | To-dos, resident requests, rental owner requests and contact requests; assignment, priority, due dates, recurring tasks, status history |
| **Communication** | Announcements, merge emails (sent over SMTP when configured), mail-merge letters printed or saved as PDF, text log, phone logs, templates with merge fields |
| **Files** | Attach documents to any record; open them in their native Windows app |
| **Reports** | 21 reports, including rent roll, vacancy, lease expirations, aged receivables/payables, deposits held, tenant ledger, income statement (period and 12-month), balance sheet, cash flow, trial balance, general ledger, owner statement, budget vs. actual, 1099 summary, work orders and directories. Each report can be printed, exported to CSV or saved as PDF |
| **Analytics hub** | Income vs. expenses, NOI, charged vs. collected, occupancy trend, expenses by category, and performance by property |
| **Admin** | Staff users with roles (Administrator, Property manager, Accountant, Maintenance, Leasing agent, Read only), audit log, backup and restore, dark mode, global search (Ctrl+K) |

On first launch you create your company and administrator account. You can optionally load a sample portfolio with about nine months of realistic history.

## Install on Windows

Download the build from the repository's **Actions** tab (the "Build Windows app" workflow's **Keystead-Windows** artifact). If you push a `v*` tag, the files are also attached to a GitHub Release.

- `Keystead-Setup-x.y.z.exe`: the installer, with Start menu and desktop shortcuts.
- `Keystead-Portable-x.y.z.exe`: a single exe that needs no install.

The builds are not code-signed, so Windows SmartScreen may warn on first run. Choose **More info → Run anyway**.

Data is stored in `%APPDATA%\Keystead Property Manager\data` (`keystead.db`, `files\`, `backups\`). Open it from **File → Open data folder**.

## Develop

```bash
npm install
```

```bash
npm run dev
```

`npm run dev` serves the UI in a browser at http://localhost:5173, with the database stored in the browser.

```bash
npm start
```

`npm start` builds and runs the real Electron desktop app.

```bash
npm test
```

```bash
npm run test:e2e
```

`npm test` runs the core accounting and service tests. `npm run test:e2e` runs the browser smoke tests (every route) and the workflow tests.

```bash
npm run dist:win
```

`npm run dist:win` builds the Windows installer and portable exe. On Linux this needs Wine; otherwise use the CI workflow.

### Architecture

- `src/core/`: an isomorphic TypeScript core over SQLite (sql.js/WASM).
  - `ledger.ts`: the double-entry engine. Every transaction must balance, and all amounts are integer cents.
  - `services/*`: domain services.
  - `services/engine.ts`: daily automation.
  - `services/reports.ts`: the report definitions.
  - `host.ts`: sessions, role checks, serialized calls and persistence.
- `electron/`: the main process. It owns the core and persists the database atomically to disk, with daily auto-backups, backup/restore, file storage, printing to PDF and SMTP via nodemailer. `preload.ts` exposes a minimal, context-isolated bridge.
- `src/renderer/`: the React UI.
  - `api.ts`: a typed RPC proxy over the core's services.
  - `components/`: data table, forms and modals.
  - `pages/`: one file per module.
