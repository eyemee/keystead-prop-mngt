# CLAUDE.md

Coding conventions, patterns, and workflows for AI agents and contributors working on the property management platform (Buildium-style: rentals, leasing, associations, accounting, maintenance).

**Stack:** Next.js 15.5 (App Router) + FastAPI + Playwright Python
**Database:** PostgreSQL via Prisma (frontend) and asyncpg (backend)
**Auth:** Supabase (Email magic link, Google) with role-based portals
**Payments / Banking:** Stripe (ePay), Plaid (Bank Feed)
**Email:** Resend + React Email
**Domain:** not yet assigned

---

## File Organization Map

Where to create new files by type:

| File Type | Location | Naming Convention |
|-----------|----------|-------------------|
| Manager page / route | `frontend/app/(manager)/manager/{module}/{path}/page.tsx` | lowercase dirs (Next.js convention) |
| Resident portal page | `frontend/app/(resident)/resident/{path}/page.tsx` | lowercase dirs |
| Owner portal page | `frontend/app/(owner)/owner/{path}/page.tsx` | lowercase dirs |
| Public listing site | `frontend/app/(public)/{path}/page.tsx` | lowercase dirs |
| API route | `frontend/app/api/{name}/route.ts` | lowercase dirs (webhooks and external callers only) |
| Component | `frontend/components/{module}/ComponentName.tsx` | PascalCase file |
| Dashboard widget | `frontend/components/dashboard/widgets/WidgetName.tsx` | PascalCase, suffix `Widget` |
| Hook | `frontend/hooks/useHookName.ts` | camelCase with `use` prefix |
| Utility | `frontend/lib/{utility-name}.ts` | kebab-case file |
| Server Action | `frontend/lib/actions/{domain}-actions.ts` | kebab-case file |
| Query (read-only) | `frontend/lib/queries/{domain}-queries.ts` | kebab-case file |
| Zod schema | `frontend/lib/schemas/{domain}.ts` | kebab-case file, PascalCase schema names |
| Type definition | Co-located, or `frontend/types/{domain}.ts` | PascalCase for types |
| Email template | `frontend/emails/TemplateName.tsx` | PascalCase file |
| Prisma schema | `frontend/prisma/schema.prisma` | PascalCase models, snake_case `@@map` tables |
| Python module | `backend/{package}/{package}/{module_name}.py` | snake_case file |
| Python route | `backend/api_service/api_service/routes/{name}.py` | snake_case file |
| Background job | `backend/jobs/jobs/{job_name}.py` | snake_case file, one job per file |
| E2E test | `tests/e2e/{module}/test_{flow}.py` | snake_case, `test_` prefix |

**Key directories:**

- `frontend/app/(manager)/manager/` -- Property manager app (dashboard and all sidebar modules)
- `frontend/app/(resident)/resident/` -- Resident Center (pay rent, maintenance requests, lease docs)
- `frontend/app/(owner)/owner/` -- Rental owner portal (statements, approvals)
- `frontend/components/dashboard/widgets/` -- Dashboard cards, one component per card
- `frontend/components/ui/` -- shadcn/ui primitives (do not modify directly)
- `frontend/components/shared/` -- DataTable, MoneyCell, StatusPill, DateRangeTabs, EmptyState
- `frontend/lib/actions/` -- Server actions (all writes go through here)
- `frontend/lib/queries/` -- Read queries used by server components
- `frontend/lib/auth/` -- Shared auth helpers (`getAuthenticatedUser`, `requireRole`, `getAccountId`)
- `frontend/lib/money/` -- Cents math and currency formatting (the only place money is formatted)
- `backend/accounting/` -- Ledger posting, GL rules, reconciliation
- `backend/jobs/` -- Scheduled jobs (rent charges, late fees, lease expiry, insurance expiry)
- `backend/integrations/` -- Stripe, Plaid, screening and eSign adapters

---

## Product Module Map

Every sidebar item maps to one route segment and one owning domain. Keep this table in sync when adding a module.

| Sidebar Item | Route | Owning Domain | Core Entities |
|--------------|-------|---------------|---------------|
| Dashboard | `/manager/dashboard` | dashboard | Widget config (per user) |
| Rentals | `/manager/rentals` | properties | Property, Building, Unit, RentalOwner |
| Leasing | `/manager/leasing` | leasing | Listing, Applicant, Application, Lease, Renewal |
| Associations | `/manager/associations` | associations | Association, AssociationUnit, Homeowner, Violation |
| Accounting | `/manager/accounting` | accounting | GLAccount, JournalEntry, Charge, Payment, Bill, BankAccount |
| Maintenance | `/manager/maintenance` | maintenance | WorkOrder, Vendor, Inspection |
| Tasks | `/manager/tasks` | tasks | Task (resident request, owner request, to-do, contact request) |
| Communication | `/manager/communication` | communication | Email, Announcement, Letter, EventHistory |
| Calendars | `/manager/calendars` | calendar | CalendarEvent (derived from leases, tasks, inspections) |
| Files | `/manager/files` | files | File, FileCategory, FileShare |
| Reports | `/manager/reports` | reports | Report definitions (rent roll, aging, delinquency, 1099) |
| Analytics Hub | `/manager/analytics` | analytics | Read-only aggregates |
| Add-on services | `/manager/add-ons` | billing | AddOn, AccountAddOn |
| Settings | `/manager/settings` | settings | Account settings, users, roles, fees, templates |

Property types supported: Single family home, Condo/townhouse, Duplex, Fourplex, Multi-building complex. A Unit label (`1`, `2D`, `B`, `1B`) is free text and unique within a property.

---

## Domain Model Rules

**Tenancy.** Every business table carries `account_id`. Every query filters by it. Never trust an `account_id` sent from the client; read it from the session with `getAccountId()`.

**Property hierarchy.** `Property → Building (optional) → Unit`. Multi-building complexes use Buildings; everything else has units directly under the property. Display name format is `{Property name} ({property type}) - {unit label}`, built only by `formatUnitName()` in `frontend/lib/format-unit-name.ts`.

**Leases.**
- Statuses: `draft`, `active`, `expired`, `terminated`. Month-to-month is `active` with `end_date = null`.
- Renewal status lives on the lease: `not_started`, `offer_sent`, `renewed`, `not_renewing`. The Expiring Leases widget groups by this field (Not started / Offers / Renewals).
- A unit can have at most one `active` lease at a time. Enforce with a partial unique index, not app code alone.

**Occupancy and listings.** Occupied vs vacant is derived from active leases. Listed vs unlisted is a flag on Listing. Do not store an `is_vacant` column.

**Applications.** Statuses: `new`, `undecided`, `approved`, `rejected`. Approving an application never creates a lease automatically; it unlocks the "Create lease" action.

**Renters insurance.** Stored per lease: `insurance_required` (bool) and zero or more `InsurancePolicy` rows with `source` (`msi`, `third_party`). Insured/uninsured counts are computed, not stored.

**Associations.** Associations have their own owners (homeowners), dues charges, and violations. Violation statuses: `unresolved`, `resolved`; overdue means unresolved past `due_date`.

**Tasks.** Types: `resident_request`, `owner_request`, `contact_request`, `todo`. Statuses: `new`, `in_progress`, `completed`, `deferred`, `closed`. Overdue means not completed/closed and `due_date < today` in the account timezone.

---

## Money and Accounting

This is the highest-risk area of the codebase. Follow these rules without exception.

- Store money as integer cents (`amount_cents BIGINT`). Never use floats or `Decimal` in TypeScript. Python uses `int` cents.
- Format only through `frontend/lib/money/format.ts` (`formatMoney(cents)` → `$1,375.00`).
- Accounting is double-entry. Every financial write creates a `JournalEntry` with lines that sum to zero. Posting logic lives in `backend/accounting/` only; the frontend calls the API, it never writes journal lines.
- Balances (tenant, unit, association unit, bank account) are derived from the ledger. Never store a running balance column. Use the `ledger_balances` materialized view for dashboard reads and refresh it after posting.
- Journal entries are immutable. Corrections are reversing entries, not updates or deletes.
- Outstanding balance = sum of open charges minus applied payments and credits, per lease (rentals) or per association unit (associations).
- Bank Feed: Plaid transactions land in `bank_transactions` as `unmatched`. Matching links a transaction to a journal entry. Never auto-match without an explicit rule.
- All dates in accounting are `DATE` in the account timezone. Timestamps are `TIMESTAMPTZ` in UTC.

---

## Auth and Roles

Portals are separated by route group and enforced in middleware plus in every server action.

| Role | Portal | Access |
|------|--------|--------|
| `account_admin` | Manager | Everything, including billing and users |
| `property_manager` | Manager | All modules except billing and user management |
| `accountant` | Manager | Accounting, Reports, read-only elsewhere |
| `maintenance_staff` | Manager | Tasks, Maintenance, Calendars |
| `rental_owner` | Owner | Their properties, statements, approvals |
| `resident` | Resident | Their lease, ledger, payments, requests |
| `association_owner` | Resident | Their association unit, dues, violations |
| `vendor` | Vendor (later) | Assigned work orders, bills |

Every server action starts with:

```ts
const user = await requireRole(["account_admin", "property_manager"]);
const accountId = user.accountId;
```

Property-level permissions (a manager limited to certain properties) go through `canAccessProperty(user, propertyId)`. Do not inline these checks.

---

## Dashboard Widgets

Each card on `/manager/dashboard` is a self-contained server component that fetches its own data via `frontend/lib/queries/dashboard-queries.ts`. Widgets load in parallel inside `<Suspense>` so one slow card never blocks the page.

| Widget | Query | Tabs / Buckets | Rows Shown |
|--------|-------|----------------|------------|
| Outstanding Balances - Rentals | `getRentalBalances` | none | Top 5 by amount, total + "Showing 5 of N" |
| Outstanding Balances - Associations | `getAssociationBalances` | none | Top 5 by amount |
| Tasks | `getRecentTasks` | Incoming requests, Assigned to me | Last 30 days |
| Overdue Tasks | `getOverdueTasks` | My overdue tasks, All overdue tasks | Oldest first |
| Renters Insurance | `getInsuranceSummary` | none | Donut: MSI, Third party, Uninsured required, Uninsured not required |
| Expiring Renters Insurance | `getExpiringPolicies` | Expired, 0-30, 31-60, 61-90 days | Soonest first |
| Expiring Leases | `getExpiringLeases` | 0-30, 31-60, 61-90 days, All | Bar chart by renewal status |
| Rental Listings | `getListingSummary` | none | Donut: vacant unlisted/listed, occupied unlisted/listed |
| Rental Applications | `getApplications` | New, Undecided, Approved | Last 30 days |
| Violations | `getViolations` | Unresolved, Overdue | Oldest first |
| Bank Feed | `getUnmatchedTransactions` | none | Unmatched only |
| Recent Activity | `getEventHistory` | Date range picker (default last 7 days) | Loaded on demand ("Load recent activity") |

Widget rules:
- Every widget handles empty state with the shared `EmptyState` component and italic muted copy ("There are no violations in your associations").
- Every count in a widget links to the filtered list view (`View all →` carries the same filter as query params).
- Day buckets are computed in SQL against the account timezone, never in the browser.
- Widget visibility and order are stored per user in `dashboard_layouts` and edited through "Customize dashboard".
- New widgets register in `frontend/components/dashboard/widget-registry.ts`. Unregistered widgets do not render.

---

## Server Actions and API Pattern

- Reads: server components call functions in `lib/queries/`. No client-side fetching for initial page data.
- Writes: forms call server actions in `lib/actions/`. Actions validate with Zod, check role, call Prisma or the FastAPI service, then `revalidatePath`.
- Anything touching the ledger, Stripe, Plaid, or scheduled work goes through FastAPI. Next.js calls it with a service token via `lib/api-client.ts`.
- Next.js API routes exist only for webhooks (`/api/webhooks/stripe`, `/api/webhooks/plaid`, `/api/webhooks/resend`) and must verify signatures before any processing.
- Server actions return `{ ok: true, data } | { ok: false, error }`. Never throw to the client.

```ts
export async function createTask(input: CreateTaskInput): Promise<ActionResult<Task>> {
  const user = await requireRole(["account_admin", "property_manager"]);
  const parsed = CreateTaskSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid task details" };
  const task = await prisma.task.create({
    data: { ...parsed.data, accountId: user.accountId, createdById: user.id },
  });
  revalidatePath("/manager/tasks");
  revalidatePath("/manager/dashboard");
  return { ok: true, data: task };
}
```

---

## Background Jobs

Jobs run in `backend/jobs/` on a scheduler (APScheduler in dev, a cron-triggered container in production). Every job is idempotent and keyed by `(account_id, job_name, run_date)` in `job_runs`.

| Job | Schedule | Effect |
|-----|----------|--------|
| `post_recurring_charges` | Daily 00:30 account TZ | Posts rent and dues charges due today |
| `assess_late_fees` | Daily 01:00 account TZ | Applies late fee rules after grace period |
| `expire_leases` | Daily 02:00 | Moves past-end leases to `expired` or month-to-month per settings |
| `flag_expiring_insurance` | Daily 02:30 | Creates tasks for policies expiring in 30 days on required leases |
| `sync_bank_feed` | Every 4 hours | Pulls Plaid transactions into `bank_transactions` |
| `refresh_ledger_balances` | After posting + hourly | Refreshes `ledger_balances` view |

---

## Add-on Services

Add-ons are feature flags per account in `account_add_ons`. Check with `hasAddOn(accountId, "epay")` on the server. Hide gated UI, and also block the action server-side.

| Add-on Key | Feature | Integration |
|------------|---------|-------------|
| `epay` | Online rent and owner/vendor payments | Stripe Connect |
| `elease` | Electronic lease signing | eSign adapter |
| `tenant_screening` | Background checks | Screening adapter |
| `enhanced_screening` | Credit, criminal, eviction reports | Screening adapter |
| `renters_insurance_msi` | MSI policies | Insurance adapter |
| `efiling_1099` | 1099 generation and filing | Reports + filing adapter |
| `check_printing` | Remote check printing | Print/mail adapter |
| `ezmail` | Printed statements and letters | Print/mail adapter |
| `inspections` | Mobile property inspections | Internal |
| `public_site` | Hosted listing website | `(public)` route group |

Adapters live in `backend/integrations/{provider}/` behind an interface so vendors can be swapped. Never call a vendor SDK from a route or job directly.

---

## Coding Conventions

**TypeScript**
- Strict mode on. No `any`; use `unknown` and narrow.
- Named exports only, except Next.js page/layout files.
- Server components by default. Add `"use client"` only for interactivity, and keep client components small and leaf-level.
- Forms use React Hook Form + Zod resolver with the schema from `lib/schemas/`.
- Tables use the shared `DataTable` (TanStack Table) with server-side pagination for anything over 50 rows.
- Dates use `date-fns-tz` with the account timezone from `getAccountSettings()`.

**Python**
- Python 3.12, type hints everywhere, `ruff` + `mypy --strict`.
- Pydantic v2 models for every request and response.
- Raw SQL via asyncpg with parameters only. No string-built SQL.
- Ledger posting functions take a connection and run inside the caller's transaction.

**Database**
- Migrations through Prisma Migrate only. The backend never runs DDL.
- Every table: `id UUID`, `account_id UUID`, `created_at`, `updated_at`. Soft delete with `archived_at` for business records; ledger tables are never deleted.
- Index every foreign key and every `(account_id, status)` pair used by a dashboard widget.

**UI**
- Layout follows the manager shell: fixed left sidebar, top search bar, content grid of cards.
- Status colors come from `StatusPill` variants. Do not hardcode hex values in components.
- Money is right-aligned in tables. Dates display as `M/D/YYYY`; overdue dates render in the danger color.
- Global search (`Search` in the top bar) queries properties, units, tenants, owners, vendors, and tasks through `searchAll()`.

---

## Testing

| Layer | Tool | Location | Rule |
|-------|------|----------|------|
| Frontend unit | Vitest | next to file, `*.test.ts` | Required for `lib/money/`, `lib/queries/`, formatters |
| Backend unit | pytest | `backend/{package}/tests/` | Required for every ledger posting function |
| Ledger invariants | pytest | `backend/accounting/tests/test_invariants.py` | Every journal entry sums to zero; balances match ledger |
| E2E | Playwright Python | `tests/e2e/{module}/` | One happy path per module + dashboard widget counts |

Seed data lives in `frontend/prisma/seed.ts` and mirrors a realistic demo account: 23 units across all five property types, one association with 11 units, open tasks, applications in each status, and expiring leases in each bucket. E2E tests assert against this seed.

---

## Workflows

**Adding a module**
1. Add Prisma models and run `pnpm prisma migrate dev --name {change}`.
2. Add schemas in `lib/schemas/`, queries in `lib/queries/`, actions in `lib/actions/`.
3. Add routes under `app/(manager)/manager/{module}/`.
4. Add the sidebar entry in `components/layout/sidebar-config.ts` with its required roles.
5. Update the Product Module Map table in this file.
6. Add an E2E happy path.

**Adding a dashboard widget**
1. Write the query in `dashboard-queries.ts` with account and timezone scoping.
2. Build `XxxWidget.tsx` with loading skeleton and empty state.
3. Register it in `widget-registry.ts` with default position and allowed roles.
4. Add an index if the query filters on a new column.
5. Add a row to the Dashboard Widgets table above.

**Changing ledger logic**
1. Write the failing invariant test first.
2. Change posting code in `backend/accounting/`.
3. Never edit existing journal entries in a migration; write a reversing-entry script instead.
4. Get a second review before merging.

---

## Commands

```bash
# Frontend
pnpm dev                       # Next.js on :3000
pnpm prisma migrate dev        # apply migrations locally
pnpm prisma db seed            # load demo account
pnpm lint && pnpm typecheck
pnpm test

# Backend
uv run uvicorn api_service.main:app --reload --port 8000
uv run pytest
uv run ruff check . && uv run mypy .

# E2E
uv run pytest tests/e2e --headed
```

---

## Do Not

- Do not use floats for money anywhere.
- Do not store balances, occupancy, or insurance counts; derive them.
- Do not update or delete journal entries.
- Do not query without `account_id`.
- Do not call Stripe, Plaid, or any vendor SDK outside `backend/integrations/`.
- Do not modify `frontend/components/ui/` directly; wrap instead.
- Do not compute date buckets (0-30, 31-60, 61-90) in the browser.
- Do not commit `.env*` files or seed real tenant data.
