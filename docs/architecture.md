# CloudPulse Architecture

This document describes the architecture as implemented today (Phase 5) and the direction it
is designed to grow in. Anything under "Planned" does not exist yet.

## Current (Phase 5)

```
 Browser / curl / Swagger
   │
   ▼
┌─────────────────────┐   HTTP   ┌──────────────────────────────┐   SQL   ┌────────────┐
│ frontend            │ ───────► │ backend (FastAPI)            │ ──────► │ PostgreSQL │
│ React dashboard     │          │ /health /ready               │         │            │
└─────────────────────┘          │ /api/v1/resources…           │         │ monitored_ │
                                 │ manual check ──► target URL  │         │ resources  │
                                 └──────────────────────────────┘         │ (+ leases) │
 migrate (one-shot) ── alembic upgrade head ─────────────────────────────►│            │
                                 ┌──────────────────────────────┐         │            │
                                 │ worker  (python -m app.worker)│ ──────► │            │
                                 │ poll ► claim ► check ► store │         └────────────┘
                                 └──────────────┬───────────────┘
                                                ▼
                                       monitored HTTP services
```

### Package layout (`backend/app`)

| Package | Responsibility |
| --- | --- |
| `main.py` | `create_app()` factory: settings, logging, CORS, middleware, error handlers, routers, checker lifecycle |
| `worker.py` | Worker process entry point: wires store, checker, scheduler and retention; signals; heartbeat health check |
| `api` | Routers (`health`, `resources`), dependencies, domain-error → HTTP mapping |
| `schemas` | Pydantic request/response models for resources and metrics (no lease internals exposed) |
| `services` | Resource rules (validation, update semantics), readiness check |
| `repositories` | All SQL: CRUD plus the lease/claim/complete/release protocol |
| `alerting` | `evaluator` (pure rule state machine), `engine` (evaluation inside the completion transaction), `lifecycle` (incident/event writes), `management` (explicit closure when config changes) |
| `monitoring` | `security` (URL + address policy), `network` (guarded connections), `checker`, `executor`, `scheduler`, `store`, `types` |
| `models`, `db` | `MonitoredResource`, `ResourceStatus`; engine/session, declarative base |
| `core` | Settings, JSON logging, request-ID/logging middleware |

Dependencies point inward: `api → services → repositories → models`; `monitoring` is shared by the
API (manual checks) and the worker (scheduled checks), and depends only on `repositories`/`models`.
The scheduler and executor depend on a `CheckStore` protocol, so they are unit-tested against an
in-memory store and integration-tested against PostgreSQL.

### Data model

Two tables.

**`monitored_resources`**: configuration, the **latest** observation, scheduling (`next_check_at`),
and lease columns (`lease_token`, `lease_owner`, `lease_expires_at`). Constraints enforce positive
interval/timeout, `timeout <= interval`, status-code range, non-blank name, and the status enum. A
partial index on `next_check_at WHERE is_enabled` serves the scheduler's due scan; `(created_at, id)`
gives deterministic listing order.

**`resource_check_results`** (Phase 2): one immutable row per *accepted* check.
`resource_id` references `monitored_resources` with `ON DELETE CASCADE` (deleting a resource deletes
its history; orphans are impossible). Columns: `checked_at`, `status` (never UNKNOWN),
`http_status_code`, `response_time_ms`, `duration_ms`, `error_category`, `error_summary`, `source`
(`SCHEDULED`/`MANUAL`), `created_at`. Constraints reject negative times, out-of-range HTTP codes and
UNKNOWN. Two indexes only: `(resource_id, checked_at DESC, id DESC)` for history, summary and series
queries, and `(checked_at)` for retention deletes.

Time semantics: `checked_at` is the **event time** (when the result was accepted, database clock, the
transaction timestamp: identical to the resource's `last_checked_at` for that check); `created_at` is
physical insert time; `response_time_ms` is HTTP latency to response headers (null if none);
`duration_ms` is the execution time of the whole check. Numbers are `NUMERIC(10,2)`, rounded once in
Python. Only sanitized text is stored.

**`alert_rules`** (Phase 3): configuration plus persisted evaluation progress. `rule_type` is
`CONSECUTIVE_FAILURES`, `LATENCY_THRESHOLD` or `STATUS`; a database constraint requires exactly the
fields each type needs (and nothing else). Progress columns: `current_state`
(`INSUFFICIENT_DATA`/`OK`/`FIRING`), `failure_streak`, `recovery_streak`, `last_evaluated_check_id`,
`last_evaluated_at`, `last_triggered_at`. Invariants enforced by constraints: a disabled rule is reset
(never firing, counters 0) and a firing rule has a trigger time. Indexes: a partial index on enabled
rules by resource (the lookup done on every accepted check) and `(resource_id, created_at, id)` for
listing. Deleting a resource cascades to its rules.

**`incidents`** (Phase 3): one durable row per detected problem. `status` `OPEN`/`ACKNOWLEDGED`/
`RESOLVED` is tied to its timestamps and `resolution_reason` by a check constraint. It carries snapshots
(`resource_name`, `rule_name`, `rule_type`, never the URL) and **nullable** foreign keys to the
resource and rule (`ON DELETE SET NULL`), so history survives deletion; `opened_by_check_id` links to the
accepted measurement that opened it. A **partial unique index** on `alert_rule_id WHERE status IN
('OPEN','ACKNOWLEDGED')` allows at most one active incident per rule. Indexes for newest-first listing
(global and per resource) and a small partial index for active incidents.

**`incident_events`** (Phase 3): append-only timeline (`OPENED`, `ACKNOWLEDGED`, and one event per
resolution reason), with `actor` (`SYSTEM`/`MANUAL`, no authenticated identity) and small JSON
`details`. Cascades only with its incident.

### Health states

`UNKNOWN` (no completed check) · `HEALTHY` (expected status) · `DEGRADED` (answered with another
status; redirects are not followed) · `DOWN` (could not complete: timeout, DNS, connection, TLS, or
blocked target). Error summaries are fixed strings per category; raw exception text never reaches
storage, API responses, or logs.

### Scheduling and consistency

The database is authoritative for *what is due* and *who is working on it*:

1. **Claim** — `UPDATE … WHERE id IN (SELECT … due … FOR UPDATE SKIP LOCKED LIMIT n)` stamps a
   fresh lease token and an expiry of `timeout + grace`. Manual checks claim a single id the same way.
2. **Check** — runs with no DB connection held, under a hard wall-clock deadline.
3. **Complete** — one transaction: `UPDATE … WHERE id = :id AND lease_token = :token` (latest state;
   `next_check_at` becomes `now() + interval` on the database clock), then, only if that matched a
   row, `INSERT` the history row, then commit. No matching row ⇒ the result is discarded and **no
   history is written**.

Because API updates (disable, reconfigure) clear the lease, and deletes remove the row, a check that
finishes afterwards matches nothing and cannot resurrect, overwrite, or misattribute state. A crashed
executor's lease simply expires and the resource is claimed again. Two workers started by mistake
cannot double-check a resource (verified by a test with two competing schedulers); the supported
deployment is a single worker because it is the simplest thing that is correct.

The worker loop is bounded (max concurrent checks), survives per-poll and per-check failures
(poll failures back off), drains in-flight checks on SIGTERM within a grace period, then cancels
and releases remaining leases.

**Why a separate worker rather than a scheduler inside the API?** An embedded scheduler runs once
per API worker process, so scaling the API would multiply every check. A dedicated process makes
"who polls" explicit, and it is the same image with a different command, so no code or dependency
is duplicated. **Why no Redis/Celery/APScheduler?** The state (due time, lease) already lives in the
database, which gives restart recovery and multi-process safety with one `UPDATE`; a broker would add
infrastructure without adding capability at this scale.

### Atomic history persistence

`repo.complete()` (called only by `SqlCheckStore`, for scheduled and manual checks alike) is the single
place a result becomes authoritative. The lease-guarded state `UPDATE` is the gate for the history
`INSERT`, and both are in one transaction, so:

- an insert failure rolls the state update back too (the lease then expires and the check is retried);
- discarded results (lost lease, deleted/disabled/reconfigured resource) leave no measurement;
- completing a claim twice, or two workers racing on one claim, records exactly one row (the second
  `UPDATE` re-evaluates against the committed row and matches nothing);
- the network request is outside the transaction: no lock or transaction spans the HTTP call.

There is no second history-writing path. These properties have real-PostgreSQL tests, including
concurrent completion and competing schedulers.

### One check, end to end

```mermaid
sequenceDiagram
  participant W as Worker
  participant DB as PostgreSQL
  participant T as Target service
  W->>DB: claim due resources (FOR UPDATE SKIP LOCKED), stamp lease token and expiry
  DB-->>W: claimed resources
  W->>W: resolve the host, check every address against the policy, pin the address
  W->>T: HTTP GET (outside any transaction)
  T-->>W: status line, or an error / timeout
  W->>DB: BEGIN
  W->>DB: update the latest state, only if the lease token still matches
  W->>DB: insert the history row
  W->>DB: evaluate enabled rules, update counters, open or resolve an incident, append events
  W->>DB: COMMIT
  Note over W,DB: Any failure rolls the measurement back too, then the lease expires and the check is retried
```

### Alert rule state and incident lifecycle

```mermaid
stateDiagram-v2
  direction LR
  [*] --> INSUFFICIENT_DATA
  INSUFFICIENT_DATA --> OK: first observation that does not match
  INSUFFICIENT_DATA --> FIRING: failure streak reaches the trigger count
  OK --> FIRING: failure streak reaches the trigger count
  FIRING --> OK: recovery streak reaches recovery_successes
  FIRING --> OK: rule disabled, deleted or reconfigured, or resource disabled or deleted
```

While a rule is `FIRING` it has exactly one active incident: `OPEN`, then `ACKNOWLEDGED` by hand (which
does not resolve it), then `RESOLVED` automatically with a reason (`RECOVERED`, `RULE_DISABLED`,
`RULE_RECONFIGURED`, `RULE_DELETED`, `RESOURCE_DISABLED` or `RESOURCE_DELETED`) and a matching timeline
event. Details are in the next section.

### Alert evaluation

Three concepts: a **rule** (configured condition), its **state** (firing now?), and an **incident**
(durable record). Evaluation is a pure function (`alerting/evaluator.py`): each accepted observation is
classified for the rule as MATCH, RECOVER or NEUTRAL, which advances two persisted counters and the
state machine (`INSUFFICIENT_DATA → OK → FIRING → OK`). Missing latency is neutral for latency rules (it
resets a streak and cannot resolve an incident); STATUS rules fire on one matching result and recover on
`recovery_successes` consecutive HEALTHY checks. Because the counters are columns, a restart loses
nothing, and no scan of history is needed: evaluation touches only the resource's enabled rules.

It runs **inside `repo.complete()`'s transaction**, after the lease-gated state update and the history
insert (so only for accepted results), and persists rule progress, incident changes and events before the
commit. Failure anywhere rolls the *measurement* back too; the unreleased lease expires and the existing
retry path re-checks. The HTTP request is still outside any transaction.

Concurrency design:

- **Serialization point:** the resource row lock. The completion's `UPDATE` takes it; rule create/edit/
  delete and resource disable/delete take it first. Order: **resource → rules (by id) → incidents (by id)**,
  so there is no lock cycle. Acknowledgement locks only its incident row.
- **Backstop:** the partial unique index. Even bypassing the application locks, two writers cannot both
  open an incident for a rule (tested).
- **Acknowledge vs recovery:** serialized on the incident row; whichever commits first wins and the other
  sees the new state (ack → `409` if already resolved; recovery still resolves an acknowledged incident).
  Recovery stamps `clock_timestamp()` rather than the transaction-start `now()`, because it may have waited
  on the incident lock: otherwise `RECOVERED` could be recorded as earlier than the acknowledgement it
  followed (found by a race test).
- **Bounded cost:** one indexed rule query, one incident query only when a rule is firing, a single `now()`
  read, one batched `UPDATE` for all evaluated rules and (if needed) one for incident `last_observed_at`,
  so cost does not grow in statements with the number of rules (capped at 20 per resource).

Explicit terminal dispositions: disabling or deleting a rule, editing a trigger/recovery setting, and
disabling or deleting a resource each close the active incident with a distinct `resolution_reason` and a
matching timeline event, in the same transaction as the change. Incidents are kept when rules or resources
are deleted (snapshots + nullable FKs); they are not subject to retention.

### Reading history

Everything is computed in PostgreSQL over half-open `[start, end)` windows on `checked_at`:

- **History**: keyset pagination on `(checked_at DESC, id DESC)`: stable under concurrent inserts, no
  deep-offset scans, no total count. The `id` tie-break is asserted on the statement itself because
  the index would otherwise mask its absence.
- **Summary**: one aggregate row (`count … FILTER`, `avg/min/max`, `percentile_cont`). Availability is
  check-based (`healthy / total`, DEGRADED not healthy, null when no checks); latency covers checks that
  received a response.
- **Time series**: `date_bin` buckets aligned to a UTC origin, only non-empty buckets returned (a gap
  means no observations, never downtime), worst-case bucket count bounded by configuration, totals
  consistent with the summary.

Query statements are built by functions in `repositories/check_results.py` so tests can `EXPLAIN` the
exact SQL the endpoints run.

### Retention

`RetentionTask` runs inside the worker (no new service): once at start, then every
`METRICS_CLEANUP_INTERVAL_HOURS`. It deletes results older than `METRICS_RETENTION_DAYS` on the database
clock in batches of `METRICS_CLEANUP_BATCH_SIZE`, one short transaction per batch, with
`FOR UPDATE SKIP LOCKED` so concurrent cleaners take disjoint rows. It is idempotent, restart-safe,
touches only the history table, and runs under runtime policy, never in a migration.

### Outbound request safety

User-supplied URLs are an SSRF surface, so the policy is enforced where it cannot be bypassed:

- At registration: scheme, credentials, IP literals, internal names, malformed hosts rejected (no DNS).
- At connection time: `GuardedNetworkBackend` (an httpcore network backend) resolves the host **once**,
  requires **every** returned address to pass classification, then connects to that validated IP. The
  HTTP client never resolves the name itself, which removes the DNS-rebinding race; TLS verification
  still uses the original hostname. Redirects are never followed; environment proxies are ignored.
- `MONITORING_ALLOWED_LOCAL_HOSTS` relaxes only loopback/private ranges for listed hosts, never
  metadata/link-local/multicast, and is rejected at startup in staging/production.

`HttpChecker` swaps the pool inside httpx's `AsyncHTTPTransport` (httpx offers no network-backend
hook). That is a private attribute, so httpx is pinned and the checker tests exercise the real
transport end to end (including a real TLS-handshake failure and DNS-rebinding scenarios).

### Observability

JSON logs to stdout. Monitoring events (`cloudpulse.monitoring`) carry `resource_id`, `target_host`
(never the full URL), `check_source`, `check_status`, `error_category`, `http_status_code`,
`response_time_ms`, `duration_ms`, `stored`. The HTTP client's own request logging is disabled
because it prints full URLs. Idle scheduler ticks log nothing; claims and completions do.

## Frontend architecture (Phase 4)

A single-page app in `frontend/src`, built with Vite and served as static files by nginx
(`try_files … /index.html`, so deep links work). It calls the REST API directly from the browser; there
is no backend-for-frontend.

| Folder | Responsibility |
| --- | --- |
| `app/` | Root providers (error boundary, TanStack Query, toasts, router) and lazy route table |
| `features/<name>/` | One folder per area (overview, resources, metrics, alerts, incidents, system): pages, forms, and the query/mutation hooks for that area |
| `components/ui`, `components/layout`, `components/charts` | Shared primitives (badges, dialogs built on native `<dialog>`, fields, states, pagers), the app shell, chart wrappers |
| `lib/api` | Wire types mirroring the backend schemas, the typed client (timeout, cancellation, error classification), one function per endpoint |
| `lib/` | Polling config, query client and keys, formatting and rule-description helpers |
| `styles/` | Design tokens (paper, ink, pen and status colours) and plain CSS; the Archivo font is self-hosted in `assets/fonts/` |

**Routes:** `/`, `/resources`, `/resources/:id`, `/alerts`, `/incidents`, `/incidents/:id` (pages are
code-split; the chart library loads only with the resource detail page).

**Server state** is TanStack Query only; there is no client-side copy of server data. Filters, search,
pagination offsets and the chart period live in the URL so views are linkable. Polling intervals
(`lib/polling.ts`) are per data type, configurable at build time, and pause while the tab is hidden.
Paged histories poll only their first page. Mutations invalidate the queries they affect; a deleted
resource's queries are cancelled and dropped rather than refetched.

**Errors** are classified once (network, timeout, 404, 409, 422 with per-field messages, 503, other) so
each screen can say something accurate. Retries apply only to transient failures.

**Data honesty:** buckets are expanded onto the time grid with *null* gaps, never zero; availability is
labelled check-based; a period with no checks is "unknown". Monitoring URLs are displayed as host and
path only.

**Security boundary:** the app is unauthenticated and stores nothing in browser storage. It must stay
on a trusted local network. Request URLs and query strings are never placed in UI or error text.

### Endpoints added for the dashboard

Read-only, no migration: `GET /api/v1/overview` (SQL aggregates over all rows plus the per-resource rule
limit), `GET /api/v1/alert-rules` (global list with filters and the resource name),
`GET /api/v1/resources?q=` (escaped, case-insensitive name search), and `GET /api/v1/incidents?active=`.

### Frontend testing

Vitest + Testing Library against an in-memory fake of the API (`src/test/mockApi.ts`), and Playwright
(`frontend/e2e`) against the real Docker stack: the full add → check → rule → incident → acknowledge →
recover → delete workflow, API-outage behaviour, and layout/accessibility at six viewport widths, with a
per-test audit for console errors and external requests. CI runs the Playwright suite in the docker job.

## Deployment architecture (Phase 5)

The same five services run in two Compose configurations. Both are local; nothing is deployed to a cloud.

```
 Development                                     Hardened (docker-compose.hardened.yml)
 ───────────                                     ──────────────────────────────────────
 127.0.0.1:3000  nginx (SPA)                     127.0.0.1:3000  nginx (SPA + reverse proxy)
 127.0.0.1:8000  API  ◄── browser (CORS)                            │ /api  /health  /ready
 127.0.0.1:5432  PostgreSQL                                         ▼ (internal network only)
                                                                   API ──► PostgreSQL ◄── worker
```

- **One published port in the hardened profile.** nginx serves the SPA and forwards only `/api/`,
  `/health` and `/ready` to the backend (resolved per request through Docker's DNS, so a recreated
  backend is found again). The frontend is built with `VITE_API_URL=same-origin`, so there is no CORS and
  the API and database have no host ports. API docs are off (`API_DOCS_ENABLED=false`) and nginx answers
  404 for them.
- **Container hardening** (hardened profile): read-only root filesystems with tmpfs only where a process
  must write (`/tmp`, PostgreSQL's socket directory), all capabilities dropped (PostgreSQL's entrypoint keeps
  CHOWN, DAC_OVERRIDE, FOWNER, SETGID, SETUID), `no-new-privileges`, memory and PID limits, rotated logs.
  The images themselves run as non-root users in both profiles.
- **Browser hardening**: a Content-Security-Policy allowing scripts only from the page's own origin,
  `X-Frame-Options: DENY`, `nosniff`, a referrer policy and a permissions policy, sent by nginx.
- **Configuration fails closed.** With `ENVIRONMENT=staging|production` the API refuses a short or
  placeholder database password and the private-address allowlist. `scripts/init_env.py` generates a strong
  password; the password never enters an image, a log or the frontend bundle (verified on the running stack).
- **Startup contract**: `db` healthy, then the `migrate` job must complete successfully (a failure keeps the
  API and worker from starting; re-running it on an existing database changes nothing), then `backend` and
  `worker`, then `frontend`. Verified on a fresh volume, an existing volume, and across a switch between the
  two profiles on one volume.
- **Worker outage behaviour** (unchanged code, verified): when the database is unreachable the scheduler logs
  each failed poll with exponential backoff capped near 30 s; the worker's heartbeat file stops updating, so
  its health check turns unhealthy after about a minute; when the database returns it recovers by itself.
- **Backup and recovery** (`scripts/db_backup.py`): `pg_dump -Fc` executed inside the database container
  (no credentials leave it), never overwriting, validated and checksummed; `verify` restores into a
  disposable container with no volume or published port; `restore` writes only into a new or empty
  database. See the README for the recovery runbook.
- **Static showcase** (`site/` + `scripts/build_site.py` + `.github/workflows/pages.yml`): script-free
  HTML and CSS with relative URLs, a no-scripts/no-connections Content-Security-Policy, a builder that
  refuses broken or unsafe content, and a deploy job that runs from `main` (Pages is enabled for this repository).
  GitHub Pages cannot host the API, worker or database, so the showcase has no live data.
- **CI** has four jobs plus the showcase workflow: backend (with `pip-audit`), frontend (with `npm audit`),
  the development-stack smoke test and browser tests, and the hardened-stack port audit, smoke test,
  backup verification and browser tests.

Scope boundary: the future cloud design lives in
[`cloud-reference-architecture.md`](cloud-reference-architecture.md) and is **not implemented**.

### Known limitations

No authentication on the API or the dashboard (do not expose either; incident `MANUAL` actors are not verified identities); no notifications (incidents are records shown in the dashboard and API); incidents are never pruned; a target that flaps faster than the configured streaks can open repeatedly; one worker; history retained for a bounded period only
(no downsampling, so no long-term trends); availability is check-based, not continuous uptime; plain
PostgreSQL tables without partitioning (adequate for portfolio scale, to be revisited if volume grows);
`GET`-only checks with timing to response headers; the httpx transport hook above is an implementation
dependency.

## Planned (later phases)

- **Notifications** (not scheduled): delivery of incident events by email/chat/webhook. It should consume
  `incident_events` outside the check transaction with its own retries, so a slow provider can never delay
  or fail a check.
- **Authentication and authorization** (a candidate next phase): a prerequisite for any public backend. See
  [`cloud-reference-architecture.md`](cloud-reference-architecture.md), which is a design only: no cloud
  resources exist and none are planned without an owner budget decision.

New infrastructure (queues, caches, extra schedulers) will be introduced only when a phase
requires it, with the reasoning recorded here.
