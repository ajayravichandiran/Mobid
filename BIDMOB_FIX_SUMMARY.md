# BidMob stabilization and testing summary

## Verified local PowerShell results - 2026-11-23

The user verified the following locally; Codex did not independently execute this local run:

- Angular production build: **passed**. Browserslist and SCSS budget warnings remain non-blocking.
- Frontend unit tests: **16 passed, 0 failed**, across **15 passing test files**. All three previously failing `ActivatedRoute` component tests now pass, as do the Order Details synthetic error-handling tests.
- The earlier Codex sandbox filesystem-access failures remain documented separately below and describe different runs.
- Playwright E2E and manual browser testing for **Step 38** have not been reported as passed. The historical Phase 4 browser result below concerns an earlier prebuilt app and does not verify Step 38.


## Phase 4: isolated browser test update — 2026-11-18

- **Final browser run:** frontend `npm.cmd run test:e2e:isolated` — **8 passed, 0 failed**, Mobile Edge/Pixel 7 viewport, using the existing local `www` production build and synthetic mocked API. No production rebuild was performed in this phase.
- **Safety checks:** HTTP and WebSocket probes run before app navigation in each test; explicit negative tests block unexpected backend/external requests; checkout and Socket.IO are blocked. An occupied-port test confirmed Playwright refuses to reuse the dedicated server. The dedicated server exited after testing. Browser-level routing and DNS restrictions are not an OS-level firewall.
- **Other checks:** `npm.cmd run typecheck:e2e` passed; targeted ESLint on `e2e/isolated/fixtures.ts`, `e2e/isolated/marketplace.spec.ts` and `playwright.isolated.config.ts` passed. No dependency or browser installation was needed.
- **Initial failures:** the first six-test run had three selector failures and was interrupted during shutdown; a later run had one remaining ambiguous selector failure. Test selectors and test-server shutdown were corrected, with no application-code change. The final expanded eight-test run exited successfully.
- **Files added:** `frontend/playwright.isolated.config.ts`, `frontend/e2e/isolated/server.mjs`, `frontend/e2e/isolated/fixtures.ts`, `frontend/e2e/isolated/marketplace.spec.ts`. `frontend/package.json` adds `test:e2e:isolated`; `frontend/tsconfig.e2e.json` includes the new configuration. The existing production source and credentials were not changed.
- **Remaining:** real backend/database integration, live Socket.IO, gateway behavior, broader device/accessibility testing, the development constraint audit and, at that time, the post-fixture-change local frontend unit count remained unverified (see the November 23 results above). The audit was not run; it still requires separate authorization. Sandbox filesystem failures are documented separately from the reported local build and this prebuilt-app browser test.

---

## Phase 3 verification update — 2026-11-18

- **Passed:** dedicated PostgreSQL integration suite: **22/22**. New deadline tests cover a bid validated before expiry while the closer waits, and a bid queued before expiry that acquires its lock after expiry. Both assert one winner and one order using synthetic data and test-schema constraints.
- **Passed:** existing mock suite: **16/16**. The isolated PostgreSQL cluster was stopped after the run.
- **Audit prepared, not executed against development:** `backend/test/dev-constraint-audit.sql` and `backend/test/dev-constraint-audit.js` query catalog metadata with read-only and local `bidmob_db` guards. The SQL guard was exercised against `bidmob_test`; the runner also refused that database name before connecting. No development connection was made. Separate approval is needed before running `node test/dev-constraint-audit.js` from `backend` and comparing the results.
- **Fixtures inspected:** `provideRouter([])` appears in the Auction Details, Orders and Seller Auction Result specs. The post-change local unit result has not been supplied; run `npm.cmd run test:unit` from `frontend` and record the actual output. The earlier sandbox access-denied results remain distinct from the user's reported successful local build.
- **E2E proposed, not run:** see `BIDMOB_E2E_PROPOSAL.md` for fail-closed HTTP and WebSocket isolation, a dedicated non-reused app port, synthetic API behavior, and the requested journeys. No dependencies were installed.

Phase 3 changed only the isolated regression test, audit/proposal artifacts and reports. Development constraints, actual gateway configuration, browser journeys and exhaustive concurrency remain unverified.

---

Date: 2026-11-18

The five requested focused fixes are implemented. Backend mock and selected isolated PostgreSQL regressions pass. The user reports a successful local production build. This is **not** a complete regression certification: the latest sandbox frontend unit rerun was blocked before tests executed, E2E remains unisolated, and critical payment and concurrency integration cases remain to be built.

## Latest local and sandbox frontend results

- The user reports the local PowerShell Angular production build **passed**. Codex did not independently run that local build.
- The user reports the initial local unit run executed **16 tests: 13 passed and 3 failed**, with missing `ActivatedRoute` test-fixture providers. The user then applied `provideRouter` fixture changes, which are visible in the specs.
- Codex subsequently ran frontend `npm.cmd run test:unit` with a temporary TCP-blocking guard in the sandbox. It exited **1 before test execution** because bundling failed with `Cannot read directory "../../..": Access is denied`; no post-fix test pass count is available. The guard was removed.
- The earlier failed sandbox production build remains documented separately below. It does not invalidate the user's reported successful local build. The November 23 local results above subsequently verified the fixture changes.

## Files changed

- `backend/src/routes/seller-storefront.routes.js`: live, started, unexpired and published listing predicates.
- `backend/src/jobs/watchlist-reminders.js`: select `live` auctions.
- `backend/src/routes/marketplace.routes.js`: join auction results into auction details and return winner amount, winner presence and closed time.
- `backend/src/server.js`: start reminder worker after successful JWT validation, database check and listening callback.
- `frontend/src/app/order-details/order-details.page.ts` and `.html`: distinct history loading, error, empty and retry states; request generation protects against stale history responses.
- `frontend/src/app/order-details/order-details.page.spec.ts`: synthetic history pending/empty/error/retry tests. They compile; their individual execution results have not been independently verified.
- User-applied `provideRouter` fixture changes are present in the frontend specs; their post-change test results are not yet available.
- `backend/package.json`: built-in Node test runner commands, no new dependencies.
- `backend/test/marketplace-regressions.test.js`, `backend/test/security-regressions.test.js`: mock-only route, startup and webhook regressions. Mock tests explicitly forbid PostgreSQL client connections.
- `backend/test/isolated.integration.js`: fixed loopback/test-database configuration and cluster identity check before schema/data writes; self-contained minimal test schema and synthetic data.
- `BIDMOB_TEST_REPORT.md`: phase update preserving the original baseline.
- `qa-postgres/`: newly initialized, separate PostgreSQL cluster, test-only configuration and synthetic data. It contains the UTF-8 `bidmob_test` and the preserved initial `bidmob_test_win1252`. The server is stopped.

## Bugs fixed and evidence

- **Storefront eligibility:** live, scheduled, and ended fixtures were queried against PostgreSQL; only the eligible live fixture was returned.
- **Reminders:** a watched live fixture generated one notification, including after a repeat worker run, against PostgreSQL.
- **Winner details:** a stored synthetic result was returned by the auction detail handler against PostgreSQL.
- **Worker startup:** a child-process test forces initialization failure and verifies only the startup check runs; no reminder query begins.
- **Order history:** separate states and retry implemented, with stale-request protection. The unit specs compile, but their individual runtime results have not been independently verified; UI behavior still needs browser verification.

## Commands and outcomes

All paths below are relative to the workspace unless stated otherwise. Commands did not use development credentials or initiate Razorpay payments.

| Command | Outcome |
| --- | --- |
| Backend `npm.cmd test` | **16 passed**, mocked SQL/network. Includes authentication rejection and synthetic JWT, registration validation, watchlist save, bid validation and duplicate request, order access, unauthorized and repeated fulfillment, review validation, startup failure, webhook invalid signatures, unknown order, duplicate event, capture and paid/shipped/delivered replay branches. |
| Backend `npm.cmd run test:integration` | **6 passed**, dedicated UTF-8 test cluster; includes connection guard, storefront, auction winner, reminders, watchlist isolation and review authorization. Requires the dedicated cluster to be started as described below. |
| Backend `node --check src/server.js` | Passed. Earlier baseline checked all 20 existing backend JavaScript files. |
| Frontend `node node_modules/@angular/compiler-cli/bundles/src/bin/ngc.js -p tsconfig.app.json --noEmit` | Passed application TypeScript and configured Angular strict template compilation. This is not a production bundle. |
| Frontend `node node_modules/@angular/compiler-cli/bundles/src/bin/ngc.js -p tsconfig.spec.json --noEmit` | Passed test-source compilation. This does not run tests. |
| Frontend local production build | **Passed**, as reported by the user; executed outside the Codex sandbox. |
| Frontend initial local unit run | **13 passed, 3 failed** out of 16, as reported by the user, before the router fixture changes. |
| Frontend `npm.cmd run build -- --output-path ..\qa-build-output` in Codex sandbox | Failed before phase changes: esbuild could not read an ancestor directory. Kept separately from the successful local build. |
| Frontend `npm.cmd run test:unit` in Codex sandbox | Latest post-fixture-change attempt failed during bundling, before any tests executed, with the same access error. |
| Frontend standalone esbuild smoke | Reproduced `Cannot read directory "../../..": Access is denied`; Node directory probes show the workspace is readable but a parent user directory is denied. |
| Temporary-path workaround | Creating a junction under `C:\tmp` was denied, so the alternate-path build was not run. No junction was created. |
| Frontend full `npm.cmd run lint` | Baseline failed with 286 ESLint errors; later changes mean this is not a current total. The chained Prettier stage was not reached. |
| Frontend targeted ESLint on order details files | Failed with 51 errors before the final small history markup cleanup: mostly existing control-flow preferences, import organization and explicit return types. No indiscriminate auto-fixes were applied. |
| Frontend targeted Prettier check | Failed for the order-details TypeScript file; no broad formatting rewrite was applied. |
| Frontend `npm.cmd run typecheck:e2e` | Passed in baseline. Playwright itself was not run. |

The first PostgreSQL integration run had 2 passes and 1 failure because the newly created database inherited WIN1252 and could not encode the reminder emoji. The database was preserved under a test-only backup name, a UTF-8 `bidmob_test` was created and subsequent runs passed. This says nothing about the development database's encoding.

## Running the isolated tests

Mock tests run from `backend` with `npm.cmd test` and require no database or network. The integration suite is deliberately separate. It accepts no environment-provided database settings: before any writes it verifies `bidmob_test`, the dedicated user, loopback port `59487` and the exact `qa-postgres/data` directory. It creates only the `bidmob_qa` test schema and synthetic data. Do not point application development configuration at this cluster or use it for customer data.

The workspace cluster uses loopback trust authentication for the dedicated synthetic test user; keep it stopped outside testing. On this Windows host, from the workspace root, start it without a visible window:

```powershell
Start-Process -FilePath 'C:\Program Files\PostgreSQL\18\bin\postgres.exe' -ArgumentList '-D "C:\Users\AJAY RAVICHANDIRAN\Documents\BidMob\qa-postgres\data" -p 59487 -h 127.0.0.1' -WindowStyle Hidden -RedirectStandardOutput 'qa-postgres\stdout.log' -RedirectStandardError 'qa-postgres\stderr.log'
```

Run `npm.cmd run test:integration` in `backend`, then stop **only this cluster** from the workspace root:

```powershell
& 'C:\Program Files\PostgreSQL\18\bin\pg_ctl.exe' -D 'C:\Users\AJAY RAVICHANDIRAN\Documents\BidMob\qa-postgres\data' -m fast -w stop
```

If the port is occupied or cluster identity differs, stop and investigate; never bypass the guard. The schema is limited to these tests and is not a production migration. Each run leaves uniquely generated synthetic records, so repeated runs grow the test database. No cleanup has been performed.

## Remaining risks and next steps

1. Rerun frontend unit tests locally after the fixture changes and record the actual counts and failures. Verify history loading, empty, error, retry, navigation and stale response behavior in a browser. The sandbox bundling access issue remains separate from the successful local production build.
2. Expand the isolated schema and integration suite to cover real transactional authentication, bids/auction close, duplicate/concurrent bids, payment webhook duplicate events and mismatched amounts/orders, payment capture concurrency, and positive/repeated shipping and delivery transitions. Mock checks do not prove PostgreSQL locking or schema constraints.
3. Isolate Playwright from all existing services and gateway calls; cover mobile routes, buyer/seller journeys, accessibility, contrast and responsive layouts. Current E2E assertion is a stale starter-page assertion.
4. Work through lint in reviewed groups. Do not assume the baseline count is still current; rerun the full command when ready. Configure actual API origins for the intended mobile environment in a separate reviewed change.
5. Verify actual gateway mode and database constraints through an authorized, safe read-only process. Neither is established by this test cluster. Do not proceed to Step 37 on the basis of these partial checks alone.

No dependencies were installed, no production migration or deployment was performed, and no Git push was made.
