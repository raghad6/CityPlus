# City+ API Role & Tenant Isolation Matrix

This document defines the authoritative RBAC (Role-Based Access Control) and multi-tenant isolation matrix implemented across the City+ API (`apps/api/src/**`).

## Global Security Pipeline

Every HTTP request passes through three global guards registered in `apps/api/src/app.module.ts`:

1. **`ThrottlerGuard`** — global rate limit (`300 req / 60s`), with stricter per-route `@Throttle()` overrides on auth and heavy import endpoints (`POST /auth/login` 10/60s, `POST /auth/signup` 5/60s, `POST /auth/setup` 5/60s, `POST /auth/forgot-password` 5/60s, `POST /auth/reset-password` 5/60s, `POST /auth/password` 5/60s, `POST /users/:id/password` 10/60s, `POST /projects/import` 10/60s). Reverse-proxy IP extraction is enabled via `app.set('trust proxy', 1)` (configurable via `TRUST_PROXY`).
2. **`AuthGuard`** (`apps/api/src/common/auth.guard.ts`) — bypasses only routes decorated with `@Public()`. Extracts the JWT from the `cityplus_token` HTTP-only cookie or `Authorization: Bearer <token>`, verifies signature with startup-validated `JWT_SECRET` (minimum 32 chars, no weak defaults), re-reads the user from PostgreSQL on every request, and rejects inactive users or users belonging to suspended municipalities with `401 Unauthorized`.
3. **`RolesGuard`** (`apps/api/src/common/roles.guard.ts`) — **fail-closed**. Bypasses only `@Public()` routes. Any authenticated handler lacking explicit `@Roles(...)` metadata on the handler or controller class is rejected with `403 Forbidden (Missing role policy)`. Authenticated callers whose role is not listed in `@Roles(...)` receive `403 Forbidden`.

### Tenant Context (`@TenantId()`)

All municipality-scoped endpoints extract `tenantId` exclusively from the authenticated user via `@TenantId()` (`apps/api/src/common/decorators.ts`). `SUPER_ADMIN` accounts have `tenantId = null` and are blocked from tenant-scoped endpoints both by `@Roles(...)` and by `@TenantId()`. Every tenant business read and write filters by `tenantId` (and relation filters such as `project: { tenantId }` / `user: { tenantId }` on join tables).

### Strong Password Policy (`@IsStrongPassword()`)

Implemented in `apps/api/src/common/password.validator.ts`: minimum **12** characters (max 128), at least **1 uppercase**, **1 lowercase**, **1 digit**, and **1 special character**. Applied to:
- `POST /auth/setup` (`SetupOwnerDto.password`)
- `POST /auth/signup` (`SignupDto.password`)
- `POST /auth/reset-password` (`ResetPasswordDto.newPassword`)
- `POST /auth/password` (`ChangePasswordDto.newPassword`)
- `POST /users` (`CreateUserDto.password`)
- `POST /users/:id/password` (`ResetPasswordDto.password`)
- `POST /platform/tenants` (`CreateTenantDto.adminPassword`)

`POST /auth/login` keeps `@MinLength(1)` so existing users can always authenticate and rotate weak passwords.

---

## Complete Role × Endpoint Matrix (65 Routes across 13 Controllers)

Legend:
- **Unauth:** Request with no valid JWT (or disabled user / suspended municipality).
- **SUPER_ADMIN:** Platform owner (`tenantId: null`).
- **ADMIN (Own):** Municipality admin operating in their own `tenantId`.
- **STAFF (Own):** Department employee / external partner operating in their own `tenantId`.
- **Other Tenant:** `ADMIN` or `STAFF` of Tenant B targeting Tenant A's resource IDs.

| # | Method & Path | Controller | Access Decorator | Unauth | SUPER_ADMIN | ADMIN (Own) | STAFF (Own) | Other Tenant | Notes |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `GET /health` | `HealthController` | `@Public()` | **200** / 503 | **200** | **200** | **200** | **200** | Liveness + DB connectivity check |
| 2 | `GET /public/tenants` | `PublicController` | `@Public()` | **200** | **200** | **200** | **200** | **200** | Active municipality catalog (slug, name, logoUrl) |
| 3 | `GET /public/tenants/:slug/departments` | `PublicController` | `@Public()` | **200** / 404 | **200** | **200** | **200** | **200** | Active municipality departments for signup |
| 4 | `GET /auth/setup/status` | `AuthController` | `@Public()` | **200** | **200** | **200** | **200** | **200** | `{ needsSetup: boolean }` (true iff 0 `SUPER_ADMIN` users) |
| 5 | `POST /auth/setup` | `AuthController` | `@Public()`, `@Throttle(5/60s)` | **201** / 403 / 410 | **410** | **410** | **410** | **410** | One-time owner bootstrap; constant-time `BOOTSTRAP_TOKEN`; `410 Gone` after first owner exists |
| 6 | `POST /auth/login` | `AuthController` | `@Public()`, `@Throttle(10/60s)` | **200** / 401 | **200** | **200** | **200** | **200** | Issues HTTP-only JWT cookie (`secure` defaults `true` in prod) |
| 7 | `POST /auth/signup` | `AuthController` | `@Public()`, `@Throttle(5/60s)` | **201** | **201** | **201** | **201** | **201** | Creates `PENDING` `STAFF` account; `@IsStrongPassword()` |
| 8 | `POST /auth/forgot-password` | `AuthController` | `@Public()`, `@Throttle(5/60s)` | **200** | **200** | **200** | **200** | **200** | Non-enumerating `{ ok: true }`; stores SHA-256 token hash (30 min TTL) and emails bilingual reset link for active users |
| 9 | `POST /auth/reset-password` | `AuthController` | `@Public()`, `@Throttle(5/60s)` | **200** / 400 | **200** / 400 | **200** / 400 | **200** / 400 | **200** / 400 | Atomically claims single-use token inside `$transaction`, enforces `@IsStrongPassword()`, updates bcrypt hash (cost 12), logs `auth.password_reset` |
| 10 | `POST /auth/logout` | `AuthController` | `@Public()` | **200** | **200** | **200** | **200** | **200** | Clears `cityplus_token` cookie with matching attributes |
| 11 | `GET /auth/me` | `AuthController` | `@Roles('SUPER_ADMIN', 'ADMIN', 'STAFF')` | 401 | **200** (self) | **200** (self) | **200** (self) | Self only | Signed-in user profile |
| 12 | `PATCH /auth/me` | `AuthController` | `@Roles('SUPER_ADMIN', 'ADMIN', 'STAFF')` | 401 | **200** (self) | **200** (self) | **200** (self) | Self only | Update own name/phone |
| 13 | `POST /auth/password` | `AuthController` | `@Roles('SUPER_ADMIN', 'ADMIN', 'STAFF')`, `@Throttle(5/60s)` | 401 | **200** (self) | **200** (self) | **200** (self) | Self only | Verifies current password; `@IsStrongPassword()` on `newPassword` |
| 14 | `GET /platform/stats` | `PlatformController` | `@Roles('SUPER_ADMIN')` | 401 | **200** | 403 | 403 | 403 | Platform-wide counters |
| 15 | `GET /platform/tenants` | `PlatformController` | `@Roles('SUPER_ADMIN')` | 401 | **200** | 403 | 403 | 403 | List municipalities |
| 16 | `GET /platform/tenants/:id` | `PlatformController` | `@Roles('SUPER_ADMIN')` | 401 | **200** / 404 | 403 | 403 | 403 | Municipality details |
| 17 | `POST /platform/tenants` | `PlatformController` | `@Roles('SUPER_ADMIN')` | 401 | **201** | 403 | 403 | 403 | Creates municipality + initial admin (`@IsStrongPassword()`) |
| 18 | `PATCH /platform/tenants/:id` | `PlatformController` | `@Roles('SUPER_ADMIN')` | 401 | **200** / 404 | 403 | 403 | 403 | Update/suspend/activate municipality |
| 19 | `GET /audit` | `AuditController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | Own tenant only | Paginated municipality audit log |
| 20 | `GET /dashboard` | `DashboardController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | Own tenant only | Admin KPI dashboard (`planYear` validated `^\d{4}$`) |
| 21 | `GET /dashboard/calendar` | `DashboardController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **200** (all tenant) | **200** (assigned only) | Own tenant only | Project schedule (`month` validated `^\d{4}-(0[1-9]\|1[0-2])$`) |
| 22 | `GET /dashboard/me` | `DashboardController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **200** (self) | **200** (assigned + own reports) | Own tenant only | Personal portal summary |
| 23 | `GET /departments` | `DepartmentsController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **200** (with counts) | **200** (no `_count`) | Own tenant only | `_count` omitted for `STAFF` |
| 24 | `POST /departments` | `DepartmentsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **201** | 403 | Own tenant only | Create department |
| 25 | `PATCH /departments/:id` | `DepartmentsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | **404** | Scoped by `{ id, tenantId }` |
| 26 | `DELETE /departments/:id` | `DepartmentsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | **404** | Scoped by `{ id, tenantId }` |
| 27 | `GET /notifications` | `NotificationsController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **200** (own) | **200** (own) | Own user+tenant only | Scoped by `{ tenantId, userId }` |
| 28 | `GET /notifications/count` | `NotificationsController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **200** (own) | **200** (own) | Own user+tenant only | Scoped by `{ tenantId, userId }` |
| 29 | `POST /notifications/read-all` | `NotificationsController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **201/200** (own) | **201/200** (own) | Own user+tenant only | Scoped by `{ tenantId, userId }` |
| 30 | `POST /notifications/:id/read` | `NotificationsController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **201/200** (own) | **201/200** (own) | 0 rows affected | Scoped by `{ id, tenantId, userId }` |
| 31 | `GET /projects` | `ProjectsController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **200** (all tenant) | **200** (assigned only) | Own tenant only | Validated `ProjectQueryDto`; staff pending count scoped to own reports |
| 32 | `GET /projects/export` | `ProjectsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** (xlsx) | 403 | Own tenant only | Admin-only Excel export |
| 33 | `GET /projects/import/template` | `ProjectsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** (xlsx) | 403 | Own tenant only | Excel import template |
| 34 | `POST /projects/import` | `ProjectsController` | `@Roles('ADMIN')`, `@TenantId()`, `@Throttle(10/60s)` | 401 | 403 | **201** | 403 | Own tenant only | Supports `?dryRun=true\|false`; strict row reconciliation (`created + updated + unchanged + skippedTotals + rejected === totalRows`), persists `ImportJob`, `.xlsx` type check |
| 35 | `GET /projects/import/jobs` | `ProjectsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | Own tenant only | Latest 20 `ImportJob` summary records for tenant |
| 36 | `GET /projects/import/jobs/:id` | `ProjectsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** / 404 | 403 | **404** | Full `ImportJob` details (matched/ignored columns, structured row issues) scoped by `{ id, tenantId }` |
| 37 | `GET /projects/import/jobs/:id/report` | `ProjectsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** (xlsx / json) | 403 | **404** | Downloadable validation report (`?format=xlsx` default 3-sheet RTL workbook or `?format=json` with `reconciliationPassed`) scoped by `{ id, tenantId }` |
| 38 | `GET /projects/:id` | `ProjectsController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **200** | **200** (assigned) / **404** (unassigned) | **404** | For `STAFF`: `reports` scoped to `authorId = user.id` and co-assignee `email` omitted |
| 39 | `POST /projects` | `ProjectsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **201** | 403 | 400 on foreign refs | Validates department & assignee IDs belong to `tenantId` |
| 40 | `PATCH /projects/:id` | `ProjectsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | **404** | Scoped by `{ id, tenantId }` including join-table deletes |
| 41 | `POST /projects/bulk-delete` | `ProjectsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **201** | 403 | `{ deleted: 0 }` | Foreign IDs ignored; `deleteMany` includes `tenantId` |
| 42 | `DELETE /projects/:id` | `ProjectsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | **404** | Scoped by `{ id, tenantId }` |
| 43 | `GET /projects/:projectId/reports/context` | `ReportsController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **200** | **200** (assigned) / **404** (unassigned) | **404** | Own pending/latest report, peer updates (no emails), author history, conflicts & warnings |
| 44 | `POST /projects/:projectId/reports` | `ReportsController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **201** (auto-approved; optional Tab 1 info) | **201** (assigned) / **404** (unassigned) | **404** | Tab-scoped submit; in-place pending update; notifies active admins on new pending report |
| 45 | `PATCH /reports/:id` | `ReportsController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **200** (pending) | **200** (own pending) / **404** (other's) | **404** | Updates a pending report in place; ownership checked before status (`409` if reviewed) |
| 46 | `GET /reports` | `ReportsController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **200** (all tenant) | **200** (own reports) | Own tenant only | Validated `ReportsQueryDto`; includes conflict counts per project |
| 47 | `GET /reports/:id` | `ReportsController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **200** | **200** (own) / **404** (other's) | **404** | Scoped by `{ id, tenantId }` (+ `authorId` for `STAFF`); includes history, peers (admin), warnings |
| 48 | `POST /reports/:id/approve` | `ReportsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | **404** | Atomic conditional `updateMany({ id, tenantId, status: 'PENDING' })`; applies only `editedTabs` |
| 49 | `POST /reports/:id/reject` | `ReportsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | **404** | Atomic conditional `updateMany({ id, tenantId, status: 'PENDING' })` inside `$transaction` |
| 50 | `DELETE /reports/:id` | `ReportsController` | `@Roles('ADMIN', 'STAFF')`, `@TenantId()` | 401 | 403 | **200** (pending) | **200** (own pending) / **404** (other's) | **404** | Ownership checked before status (no status oracle) |
| 51 | `GET /settings` | `SettingsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | Own tenant only | Municipality configuration including `reportRecipientEmails` and `reportEmailEnabled` |
| 52 | `PATCH /settings` | `SettingsController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | Own tenant only | `logoUrl` (`http/https` max 500), `reportRecipientEmails` (`@IsEmail` array), `reportEmailEnabled` |
| 53 | `GET /summaries` | `SummariesController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | Own tenant only | List summary snapshots |
| 54 | `POST /summaries` | `SummariesController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **201** | 403 | Own tenant only | Generate custom summary |
| 55 | `GET /summaries/:id` | `SummariesController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | **404** | Get summary snapshot |
| 56 | `GET /summaries/:id/export` | `SummariesController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** (xlsx) | 403 | **404** | Export summary Excel |
| 57 | `POST /summaries/:id/send` | `SummariesController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | **404** | Email summary report + `.xlsx` workbook to configured `reportRecipientEmails` (or active admins); returns `{ ok, recipients, sent, failed }` |
| 58 | `DELETE /summaries/:id` | `SummariesController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | **404** | Scoped by `{ id, tenantId }` |
| 59 | `GET /users` | `UsersController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | Own tenant only | Validated `UsersQueryDto` |
| 60 | `GET /users/:id` | `UsersController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | **404** | Scoped by `{ id, tenantId }` |
| 61 | `POST /users` | `UsersController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **201** | 403 | Foreign refs rejected/filtered | `@IsStrongPassword()` |
| 62 | `PATCH /users/:id` | `UsersController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | **404** | Scoped by `{ id, tenantId }` |
| 63 | `PUT /users/:id/projects` | `UsersController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | **404** | Foreign project IDs stripped; deleteMany uses `user: { tenantId }` |
| 64 | `POST /users/:id/password` | `UsersController` | `@Roles('ADMIN')`, `@TenantId()`, `@Throttle(10/60s)` | 401 | 403 | **201** | 403 | **404** | `@IsStrongPassword()`; update uses `{ id, tenantId }` |
| 65 | `DELETE /users/:id` | `UsersController` | `@Roles('ADMIN')`, `@TenantId()` | 401 | 403 | **200** | 403 | **404** | Scoped by `{ id, tenantId }` |
