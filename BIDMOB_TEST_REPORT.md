# BidMob project health and regression report

## Verified local PowerShell results - 2026-11-23

The user verified these results locally; Codex did not independently execute this local run:

- Angular production build: **passed**. Browserslist and SCSS budget warnings remain non-blocking.
- Frontend unit tests: **16 passed, 0 failed**, across **15 passing test files**. All three previously failing `ActivatedRoute` component tests now pass. The Order Details synthetic error-handling tests also pass.
- The earlier Codex sandbox filesystem-access failures remain documented separately below. They describe different runs and do not override these local results.
- These results do not establish a Playwright E2E pass or a manual browser-testing pass for **Step 38**. The historical Phase 4 isolated Playwright result below applies to its earlier prebuilt app and is not evidence for Step 38.


## Phase 4: isolated Playwright browser tests — 2026-11-18

**Final result:** `npm.cmd run test:e2e:isolated` from `frontend` completed successfully: **8 passed, 0 failed** in Mobile Edge using the Pixel 7 viewport. `npm.cmd run typecheck:e2e` passed, and targeted ESLint on the isolated config and TypeScript fixtures/spec passed. No browser or dependency was installed.

The dedicated harness uses `frontend/playwright.isolated.config.ts` and `frontend/e2e/isolated/`. Its Node server serves the existing locally produced `frontend/www` build at `127.0.0.1:43173`; it checks source timestamps and selected build configuration timestamps before starting. This phase did not rebuild the app, so the result applies to that existing production build. Playwright is configured with `reuseExistingServer: false`. A separate occupied-port check started the owned test server and attempted the suite a second time: Playwright refused the occupied readiness URL as expected. The test server stopped after the run.

Before application navigation in every test, browser-context HTTP and WebSocket routes are installed and negative probes verify that the normal backend, Razorpay checkout and an external host are intercepted and blocked. A dedicated negative test also verified unrecognized backend and external HTTP/WebSocket requests are blocked and registered as violations. Unknown traffic fails the fixture; service workers are blocked, browser background-network features are disabled, and a browser DNS rule restricts name resolution. The mock fulfills allowed API requests from per-test synthetic in-memory state; the checkout script and Socket.IO connections are blocked. No real gateway API or development backend connection was intentionally made. These are browser/harness controls, not an operating-system firewall or proof against every possible browser-process network channel.

**Observed coverage:** synthetic registration and login validation/error/success; auction list/detail and bid UI; watchlist save/remove and empty state; empty auctions and orders; orders API failure and retry; order history loading, empty, error and retry; synthetic seller shipping, buyer delivery and review; seller storefront and auction navigation. All UI scenarios use mock responses; they do not establish backend authorization, persistence, gateway behavior, or real-time socket delivery.

**Intermediate failures:** the first six-test run showed three failures from test selectors (Ionic's accessible disabled button and duplicate text in cached Ionic pages) and was interrupted during server shutdown after individual results appeared. A subsequent run reported 5 passed and 1 failed due to another ambiguous cached-page selector; the owned server was stopped to complete teardown. The selectors were narrowed and an idle shutdown added to the test server. A six-test rerun passed; after adding registration, explicit negative network tests and DNS restriction, the final eight-test run passed and exited normally. No application code was changed to make the tests pass.

**Not covered or still unverified:** actual Socket.IO live updates and reconnect behavior, real API integration and authorization, real gateway settings and payments, desktop/multiple devices, automated contrast or screen-reader checks, and, at that time, the full frontend unit suite after the user's router fixture changes (see the November 23 local results above). The development database constraint audit remains pending separate authorization. Historical Codex sandbox build/access failures are preserved below and are distinct from the user's reported successful local build and this browser run.

---

## Phase 3: database audit preparation, unit fixtures and deadline races — 2026-11-18

**Isolated regression result:** `node --test --test-reporter=dot test/*.integration.js` passed **22 tests, 0 failed** in the dedicated `bidmob_test` cluster. The mock-only command `node --test --test-reporter=dot test/*.test.js` passed **16 tests, 0 failed**. The dedicated cluster was stopped after the run.

Two new PostgreSQL-backed tests exercise the deadline boundary in `backend/test/concurrency.integration.js`:

- A bid took the auction lock and was validated before the deadline; its transaction was held while the clock crossed the deadline and the closer attempted the lock. The bid completed successfully and the closer recorded that bidder as the sole winner with one order.
- A bid was queued before the deadline behind a test-held auction lock. Once the database clock passed expiry, the closer and bid competed for the lock; the late-validated bid was rejected and the existing highest bidder remained the sole winner with one order.

These two controlled interleavings passed against the synthetic schema and its assumed constraints. They are not exhaustive stress, crash-recovery, distributed-instance or production-schema verification. The test-only PostgreSQL schema and fixtures remain isolated; no development data, schema or gateway was touched.

**Development database audit: pending separate approval.** `backend/test/dev-constraint-audit.sql` and `backend/test/dev-constraint-audit.js` are prepared for review. The runner refuses non-loopback hosts and database names other than `bidmob_db`, configures read-only transactions and suppresses connection details; after approval its command would be `node test/dev-constraint-audit.js` from `backend`. The SQL begins a repeatable-read, read-only transaction, rechecks the database name, and queries catalog metadata for primary/unique/foreign-key constraints and index definitions, including partial predicates, validity and deferrability, for the ten requested tables. No application records are selected. Running the SQL against the dedicated `bidmob_test` cluster returned the expected `Refusing audit: connected database is not bidmob_db` error before any catalog results; a separate runner test configured for `bidmob_test` also refused before connecting. These are guard checks, not an audit of development constraints. Actual foreign keys, uniqueness, indexes and the comparison with Phase 2 assumptions remain **unverified**. No connection to `bidmob_db` was made.

**Frontend fixtures:** `provideRouter([])` is present in `frontend/src/app/auction-details/auction-details.page.spec.ts`, `frontend/src/app/orders/orders.page.spec.ts`, and `frontend/src/app/seller-auction-result/seller-auction-result.page.spec.ts`. The user previously reported 13/16 local unit tests passing before fixture changes; no post-change local result was provided. Inspection of providers does not prove the tests pass. A normal PowerShell rerun from `frontend` is `npm.cmd run test:unit`; record the final pass/fail/skip counts and failures when supplied. Earlier Codex sandbox build and test filesystem-access failures remain documented separately below.

**Browser E2E: proposed, not executed.** `BIDMOB_E2E_PROPOSAL.md` describes an owned dedicated server on a non-reused port, fail-closed mock HTTP and WebSocket interception, explicit Razorpay-script blocking, synthetic data, and the requested UI journeys. The existing configuration can reuse the development server and its single assertion is stale. No E2E implementation, additional dependency or browser installation, or browser test was performed. HTTP interception alone is insufficient to prove Socket.IO isolation.

---

## Phase 2: critical concurrency testing — 2026-11-18

**Result:** The final isolated PostgreSQL integration run passed **20 tests**: the six existing isolation/feature checks and 14 new concurrency and security checks. The existing mock-only suite passed **16 tests**. This is evidence for the tested paths under the test schema described below, not certification of the development or production database.

### Isolation and scope

The new suite is `backend/test/concurrency.integration.js`. It connects only to the workspace-local PostgreSQL cluster on `127.0.0.1:59487`, database `bidmob_test`, using fixed test-only settings. Every application connection checks the current database, user, port and workspace cluster data directory before setting a per-run synthetic schema. A socket guard rejects other outbound destinations, including Razorpay; a regression check explicitly exercises the guard. Razorpay events are constructed and signed locally with synthetic values. No Razorpay API was contacted and no payment was initiated. The dedicated cluster was stopped after the run.

The suite creates a new isolated schema per run and retains synthetic fixtures. Its tables and constraints are test-only, including unique bidder/request ID, unique provider payment/order IDs, unique webhook event ID and one result/order per auction. **These constraints were assumed for the test and have not been verified in `bidmob_db`.** Results do not establish actual development schema, indexes or constraint definitions. No application code, development records, credentials, or production schema was changed during Phase 2. Tests call handler functions directly with synthetic request/response objects, so they do not verify HTTP middleware registration or end-to-end authentication.

### Commands executed and results

- `node --check test/concurrency.integration.js`: passed.
- From `backend`, `node --test --test-reporter=dot test/*.integration.js`: **20 passed, 0 failed**, final run. This includes all 14 new checks and the previous six integration checks.
- From `backend`, `node --test --test-reporter=dot test/*.test.js`: **16 passed, 0 failed**, final run.
- Initial test-harness invocation failed before executing cases because the new network guard did not account for PostgreSQL's positional socket arguments; the test-only guard was corrected.
- The next concurrency run had **6 passed and 3 failed**: different synthetic orders incorrectly shared a synthetic payment ID, triggering the test schema's uniqueness constraint. The fixture was corrected to give each synthetic payment its own ID; those cases passed in subsequent runs. These were harness/fixture failures, not demonstrated application defects.
- The dedicated cluster was started from `qa-postgres/data` for the checks and stopped with `pg_ctl -D ... -m fast -w stop`. No other database was used.

### Passing PostgreSQL-backed checks

1. Six simultaneous deliveries of the same signed captured event produced one payment transition and one stored event; different event IDs for the same payment produced one transition and safe replays. Concurrent conflicting payment IDs produced one success and one reconciliation response, with one stored event.
2. Invalid signatures, unknown gateway orders and mismatched payload amounts/currencies did not mark the order paid. Mismatched stored order amount or attempt currency was rejected. Cross-order payment-ID reuse was rejected by the **test schema's unique constraint**, with no event or payment update on the second order.
3. A test-only order constraint deliberately failed the order update after the payment-attempt update; PostgreSQL rolled back the attempt update and webhook event as well as leaving the order unpaid.
4. Replay of an already confirmed payment preserved `paid`, `shipped` and `delivered` order states. Those states were set directly in the isolated fixture for this replay test; the fulfillment test separately exercised actual transitions.
5. Concurrent equal bids yielded one accepted bid. Five concurrent copies of one bid request produced one insert and four idempotent replies; conflicting reuse was rejected. Reuse of one bidder/request ID across two auctions produced at most one bid under the test schema's uniqueness constraint.
6. Two closing workers were synchronized so both selected the same expired auction. A late competing bid was rejected; the two closers produced one result, one winner and one order for the existing highest bid.
7. Unrelated users and a buyer could not ship; an unrelated user and the seller could not confirm delivery. Concurrent valid seller shipment and buyer delivery requests produced one shipment and one event per transition, with idempotent repeat responses.

### Remaining risks and unverified behavior

- Inspect actual database constraints and indexes through a separately authorized safe process before relying on these outcomes, particularly unique provider payment IDs, unique bidder/request IDs, and one result/order per auction. Cross-order payment-ID protection in this run depends on the test constraint.
- The closer test covers a **late bid after the deadline** racing two closers. It does not cover every pre-deadline bid/close interleaving, clock edge, process crash, multi-instance load or deadlock pattern. Stress and repeat the scenarios with realistic production-equivalent schema and transaction settings.
- Test real middleware and isolated HTTP/Socket.IO paths, payment gateway order creation/idempotency with mocks, malformed event variants, duplicate payment attempts, refunds and reconciliation. Production Razorpay settings and external delivery remain unverified.
- Positive fulfillment concurrency was tested in the test schema, but all status transitions, failure recovery, shipment conflicts and database constraints have not been exhaustively tested. Browser/E2E, accessibility and local frontend unit results remain separate outstanding items; no new local frontend result was provided.
- The isolated schema accumulates synthetic records each run. No automatic cleanup or schema reset was added. The local PowerShell build result and the separate Codex sandbox filesystem failures remain documented below.

---

## Local PowerShell results and subsequent sandbox rerun — 2026-11-18

- **Local production build:** the user reports that the Angular production build completed successfully. This result was obtained in the user's local PowerShell environment, not independently rerun in the Codex sandbox.
- **Initial local unit run, before fixture changes:** the user reports 16 tests executed, with **13 passed and 3 failed** because the test fixtures did not provide `ActivatedRoute`.
- **Fixture changes:** the user reports applying `provideRouter` changes. Inspection confirms `provideRouter([])` is present in the affected spec files. The effect on the three failures remains unverified.
- **Next attempted unit run, Codex sandbox:** `npm.cmd run test:unit`, with a temporary TCP-blocking guard, exited with code 1 during test-bundle generation. The Angular builder reported `Cannot read directory "../../..": Access is denied` and unresolved source files. **No tests executed in this rerun**, so there is no new pass/fail count for the changed fixtures. The guard was removed after the command.

The earlier sandbox production-build failure documented below remains an environment-specific observation and is separate from the successful local build. At that time, a fresh local unit run was still needed; the November 23 results above subsequently confirmed all three pass.

---

## Phase 1 update — 2026-11-18

This update supersedes the pre-change results and recommendations below; the remainder is retained as the original baseline. The five approved fixes have been implemented. `backend/npm.cmd test` now passes **16 mock-only tests**. `backend/npm.cmd run test:integration` passes **6 tests** against a separately initialized, workspace-local PostgreSQL 18 cluster and a synthetic UTF-8 `bidmob_test`, including a fail-closed configuration test, storefront visibility, winner fields, reminder deduplication, watchlist ownership and review authorization. The cluster was stopped after testing. No connection to the existing development database or Razorpay was made.

The first integration run exposed WIN1252 encoding in the newly initialized test cluster: its reminder test failed because the notification contains an emoji. The synthetic initial database was preserved as `bidmob_test_win1252`; a fresh UTF-8 `bidmob_test` was created in the same verified isolated cluster and the integration suite then passed. This does not establish the encoding of the development database.

Angular compiler commands `ngc -p tsconfig.app.json --noEmit` and `ngc -p tsconfig.spec.json --noEmit` pass, including configured strict template checks. The earlier sandbox production bundle and unit run were blocked: standalone esbuild reproduced access denial and Node confirmed the sandbox could not list an ancestor of the workspace. See the local results above for the successful user-reported build and subsequent test attempts. The history tests compiled; their individual results have not been independently verified. The initial full lint run failed with 286 errors; a later focused lint of the order details files reported 51 errors before the new history template was adjusted. These are not current project-wide totals. Playwright was not run; its configuration can reuse a normal application server and is not isolated.

Remaining coverage gaps include real database concurrency, webhook transactions and payment/order consistency, the full authentication and bidding paths, positive fulfillment transitions, visual and accessibility checks, and browser regression flows. The test-only schema is deliberately incomplete and is not evidence of production constraints. The test cluster's loopback trust configuration is for synthetic data only and is stopped when not testing. See [BIDMOB_FIX_SUMMARY.md](BIDMOB_FIX_SUMMARY.md) for exact changed files, commands, isolation instructions and remaining risks.

---

Date: 2026-11-18
Scope: repository snapshot in this workspace, before Step 37.
## Executive summary

**Not ready to certify for Step 37.** Static inspection identified four concrete functional defects: seller storefronts and watchlist reminders query the wrong auction status, auction details omit winner fields, and order activity can show a permanent loading message after an error. Frontend lint fails with 286 errors. Production build and unit test compilation failed with filesystem access errors in this execution environment, so neither a successful build nor feature-level unit results can be claimed. Backend JavaScript syntax checks and a small set of synthetic, mocked webhook checks passed.

This is a risk-focused inspection, not a complete runtime regression of every screen and endpoint. The source tree, routes, configuration, scripts, representative components, queries and existing tests were inventoried and inspected; every execution path was not independently exercised. No application code, gateway credentials or database records were intentionally changed. No connection to PostgreSQL or Razorpay was made. The repository contains no schema or migrations from which actual constraints and indexes can be established. A build was directed to a separate output location rather than the existing `frontend/www`; tooling may update its normal cache.

## Commands actually executed

- Repository inventory and targeted `rg`, PowerShell `Get-Content`, and script/configuration inspection, excluding environment contents, dependencies and binary uploads. `git status --short` reported that the workspace root is not a Git repository.
- `node --version`: v26.13.0.
- `node --check` on all 20 backend `src/**/*.js` files, including `src/server.js`: passed.
- Initial `npm` invocations for build, unit tests, and lint failed because PowerShell refused `npm.ps1`; subsequent invocations used `npm.cmd`.
- Frontend `npm.cmd run build -- --output-path ..\qa-build-output`: failed during bundling with `Cannot read directory "../../..": Access is denied` and unresolved source/styles. No conclusion about application compile correctness can be drawn.
- Frontend `npm.cmd run test:unit`, with a temporary Node TCP connection guard: compilation failed with the same access error before any specs executed. The first guarded attempt failed to locate the guard because of Windows path quoting; it was rerun using forward slashes.
- Frontend `npm.cmd run lint`: failed at ESLint: **286 errors, 0 warnings**. Because the script uses `&&`, its E2E TypeScript and Prettier stages did not run.
- Frontend `npm.cmd run typecheck:e2e`: passed independently. This checks the E2E TypeScript configuration, not the application or Angular templates.
- Two inline `node --input-type=module` synthetic webhook harnesses imported the handler, set synthetic test configuration and replaced `pool.connect` with in-memory fakes. No server or real gateway was started. They checked invalid signature, signed ignored event, malformed capture, unknown gateway order, duplicate event, shipped-order replay, internal order mismatch and normal captured-payment path. All assertions passed. These are handler-level checks against programmed fake responses, not a real PostgreSQL transaction or concurrency test.

## Tests passed and direct evidence

- All 20 backend JavaScript files passed Node syntax parsing; startup and module behavior are separate and remain untested.
- E2E TypeScript typecheck passed.
- Mocked webhook: an invalid HMAC returned 401 without a database call; a signed unrelated event returned 200 ignored; malformed capture returned 422; unknown gateway order returned 409. Duplicate event and already-succeeded payment on a shipped order caused no order/payment updates; a mismatched internal order was rejected; a valid mocked capture issued the two expected updates. Synthetic HMACs and IDs were used exclusively.
- Static evidence, **not runtime passes**: watchlist save/list logic uses `live` (`backend/src/routes/watchlist.routes.js:24`, `:108`); the reminder worker exists and is invoked (`backend/src/server.js:38`). JWT verification and private room assignment exist (`backend/src/server.js:40`, `:76`). Payment code and webhook require test-mode configuration and test-prefixed key IDs (`backend/src/routes/payment.routes.js:363`, `backend/src/routes/razorpay-webhook.js:23`); this does **not** verify deployed or local actual configuration.

## Tests failed or blocked

- **Lint failed:** 286 ESLint errors, including Angular control-flow preferences, import ordering/type imports and missing public method return types. Examples: `frontend/src/app/auction-details/auction-details.page.html:11`, `frontend/src/app/auction-details/auction-details.page.ts:75`. Prettier was not reached.
- **Production build failed in this environment:** access denied resolving ancestor directory and otherwise present sources. This is an observed environment/tooling failure; root cause and whether an unrestricted build would pass are unverified. Strict templates are configured in `frontend/tsconfig.json`, but were not successfully validated by this run. Browserslist also warns that several configured older browsers are outside Angular support.
- **Unit test command failed before execution:** same build-resolution access errors; no test result can be inferred. Existing component specs are predominantly creation checks, e.g. `frontend/src/app/orders/orders.page.spec.ts:14`.

## Bugs and proposed patch

Priorities indicate recommended urgency, not a claim of a tested production incident.

| Priority | Evidence and impact | Proposed patch, subject to approval |
| --- | --- | --- |
| P1 | `backend/src/routes/seller-storefront.routes.js:68` filters `a.status = 'active'`; creation writes `live` (`backend/src/routes/product.routes.js:98`). Live seller listings are excluded. | Filter `live`, and align `start_at`, `end_at` and published-product predicates with the main marketplace (`backend/src/routes/marketplace.routes.js:62`). Add storefront regression tests. |
| P1 | `backend/src/jobs/watchlist-reminders.js:29` uses `active` while auctions use `live`, so live auctions are not selected for reminders. Worker is actually present and started at `backend/src/server.js:38`. | Use `live`, align eligibility with watchlist semantics, and test time boundaries and deduplication with isolated data. Start the worker only after startup validation and database connectivity succeed. |
| P1 | Auction detail SELECT `backend/src/routes/marketplace.routes.js:101` omits `has_winner` and `winning_amount`; the list query includes them at `:42` and the UI treats absent `has_winner` as no winner (`frontend/src/app/auction-details/auction-details.page.html:65`). Ended auctions can incorrectly display no winner. | Join `auction_results` in the detail query and return the expected result fields, including explicit no-result semantics. Test a winning, no-bid and pending-close auction. |
| P2 | `frontend/src/app/order-details/order-details.page.html:226` equates an empty history with loading; `loadHistory` only logs failures (`frontend/src/app/order-details/order-details.page.ts:455`), so a failed history request leaves the loading text indefinitely. | Track loading, error and empty states separately, clear them on navigation and present retry feedback. Test success, empty and error responses. |
| P1 | API and Socket.IO URLs are hardcoded to `http://localhost:5000`, e.g. `frontend/src/app/core/services/auth.service.ts:25` and `frontend/src/app/auction-details/auction-details.page.ts:54`. On a mobile device localhost refers to the device, and remote production deployments cannot use this default. Server binds `127.0.0.1` (`backend/src/server.js:191`) and restricts CORS to localhost (`:119`). | Configure environment-specific API/socket origins, bind and CORS for the intended deployment, with HTTPS outside local development. Verify emulator and real device networking. Do not alter credentials. |
| P2 | Watchlist worker runs immediately at module initialization (`backend/src/server.js:38`, `backend/src/jobs/watchlist-reminders.js:102`), before JWT validation and `SELECT 1` startup checks (`backend/src/server.js:180`). If the status bug is fixed, importing/starting the server can write notifications even when startup subsequently fails. | Move startup after successful checks, provide lifecycle shutdown and make app construction separate from worker startup. Test failed startup without writes. |
| P2 | Frontend quality gate fails with 286 lint errors; backend `npm test` is a placeholder (`backend/package.json:7`). E2E asserts the starter text `Tab 1 page` (`frontend/e2e/app.spec.ts:3`) while the home page contains marketplace copy (`frontend/src/app/tab1/tab1.page.html:24`). | Repair the test harness and replace the stale E2E assertion; resolve or deliberately configure lint rules with review. |

## Security findings

- The webhook uses raw bytes, HMAC SHA-256, timing-safe comparison, verifies captured status/currency/amount, maps provider order to internal payment attempt and locks order then attempt (`backend/src/routes/razorpay-webhook.js:44`, `:55`, `:128`, `:151`). The mock checks cover selected branches only; uniqueness, actual transaction isolation, concurrent replay and cross-order behavior against real constraints are unverified.
- Only test-mode execution is allowed by the inspected payment and webhook guards. **Actual Razorpay mode, key type, remote account settings and deployed configuration were not examined**; test mode cannot be certified from source alone.
- Bid writes use parameters, validate money and request IDs, lock the auction and check seller ownership (`backend/src/routes/bid.routes.js:51`, `:101`, `:125`, `:157`). Uploads use size/count limits and file signature detection (`backend/src/routes/product.routes.js:179`, `:241`). These are source observations, not complete SQL-injection, authorization, race or upload-security tests.
- Real JWT authorization, ownership restrictions, private room isolation, review authorization, webhook replays, duplicate payment events, wrong-order captures, shipping/delivery state transitions and upload bypasses require isolated negative and concurrency tests. Do not assume secure behavior solely from the listed controls.

## Database and performance

No database connection was made: the request specifies isolated PostgreSQL or mocks for tests and no isolated database or schema definition was supplied. Consequently read-only schema inspection, foreign keys, uniqueness, indexes, consistency, query execution, plans and real PostgreSQL locking are **not verified**. No claim is made about existing records or schema. Creating a test DB, migrations or schema changes requires prior approval.

Potential performance concerns to measure, not confirmed defects: marketplace list uses correlated bid-count and image subqueries (`backend/src/routes/marketplace.routes.js:45`), and reminder scans watchers and notifications every minute (`backend/src/jobs/watchlist-reminders.js:14`, `:106`). Index availability and plans are unknown. Validate with representative isolated data and `EXPLAIN` before proposing indexes or migrations.

## Tests not executed and why

- Playwright: `frontend/playwright.config.ts` starts or reuses a server on port 4200 and the app points to the normal localhost backend; there is no network isolation or API mock in the existing E2E spec. Running it could interact with an existing service and would not safely test transactions. Its only assertion is a stale starter-page smoke test.
- Backend startup: server starts a write-capable reminder worker immediately and auction closer on startup; normal configuration could target development data. Backend `npm test` is a known placeholder, not a real suite.
- PostgreSQL schema/consistency, all real API and Socket.IO flows, payment/order concurrency, gateway settings and external integration: no isolated database or mock server was provided. No migration, dependency installation, live/test Razorpay payment or access to existing records was attempted.
- Mobile responsiveness, dark/light contrast, accessibility, keyboard and screen-reader behavior, registration/login and form validation, all marketplace screens and end-to-end buyer/seller journeys: not executed in a browser/device. Route definitions were inspected, but navigation behavior is unverified.
- Prettier check did not run because lint stopped at ESLint; application TypeScript and strict template correctness remain unverified because the build failed.

## Missing automated coverage and proposed suite

After approval, add a deterministic suite using synthetic identities, mocked HTTP/socket/payment providers, and an explicitly separate disposable PostgreSQL database with a hard safety check refusing `bidmob_db` and any non-test connection. Establish a reproducible versioned test schema only after approval for any schema/migration work. Never call Razorpay APIs.

1. API integration: auth, validation, injection inputs, ownership/IDOR and uploads; storefront and watchlist live/scheduled/ended; private Socket.IO rooms.
2. Auction and order concurrency: duplicate request IDs, bidding/closing races, one winner/order, unauthorized review and seller/buyer transitions.
3. Signed webhook tests: valid/invalid signatures and raw bodies, duplicate event IDs and payment IDs, amount/currency/order mismatch, concurrent captures, and replay after paid/shipped/delivered, checking persisted rows and rollback.
4. Angular component/service tests: error/loading states, winner display, watchlist, routes, forms and session changes; mock HTTP and sockets.
5. Playwright against a dedicated mock API: mobile navigation, listing/detail/bid and buyer/seller journeys, contrast and automated accessibility checks, plus targeted manual keyboard/screen-reader and real-device review.

## Recommended next steps before Step 37

- **P0:** Establish an isolated test environment and reproducible schema; independently verify payment safety and mode without initiating payments. P0 denotes release-blocking verification, not a proven payment vulnerability.
- **P1:** With approval, implement the storefront, reminder, auction-result and API configuration patches above; add regression coverage. Resolve environment access issues and rerun production compilation with strict templates.
- **P2:** Fix order history states and startup worker lifecycle; restore lint and meaningful backend/frontend test gates; implement safe browser tests.
- **P3:** Measure and tune queries/indexes after collecting isolated plans; expand visual, accessibility and device coverage.

Approval is requested before application patches, adding the proposed test suite, dependency installations, or schema/migration work. Step 37 should wait for the agreed critical checks to pass.
