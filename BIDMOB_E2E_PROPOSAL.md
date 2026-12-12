# Isolated Playwright E2E proposal

This is a proposal; no browser tests have been implemented or run. The aim is to keep the browser and app server isolated from the development backend and Razorpay while covering realistic UI behavior.

## Isolation design

- Add a dedicated Playwright configuration and E2E-only fixtures, separate from the existing `frontend/playwright.config.ts`. Start an app server bound to `127.0.0.1` on a dedicated port such as `43173`, with `reuseExistingServer: false`; fail if that port is occupied. Disable live reload/HMR if supported by the installed Angular CLI. The runner must own and stop its server.
- Install network interception at browser-context creation **before any page navigation**, block service workers, and fail any unexpected HTTP request. Fulfill known API routes with an in-memory synthetic mock. The current frontend hardcodes `localhost:5000`; intercept every such request before it can leave the browser, and fail closed on unknown paths or methods. Explicitly block the remote Razorpay checkout script in `frontend/src/index.html` and all other external hosts.
- HTTP routing alone does not guarantee WebSocket isolation. Register Playwright WebSocket routes before page creation and block every unexpected connection, including `localhost:5000` Socket.IO. For live-bidding UI cases, either use a synthetic Socket.IO-compatible endpoint under the test harness with a strict allowlist, or implement a test WebSocket protocol fixture. Confirm through request/socket logs that no traffic reaches the development backend. No Razorpay SDK calls or gateway orders are allowed.
- An alternative with stronger process isolation is a dedicated container/network namespace with only the owned app and mock services reachable; on Windows, choose an equivalent reliable isolation mechanism before running. Do not rely solely on a port number, environment name, or Playwright's HTTP interception to prevent WebSocket/network access.
- Use independent synthetic buyer/seller identities and reset the in-memory mock between tests. Never copy customer data, tokens or payment records. Keep any temporary synthetic state within the test process. Validate guard behavior by attempting an unexpected request and ensuring the run fails before launching feature tests.

## Proposed test cases

1. Login validation, synthetic login/logout and rejected credentials; verify session expiry and API errors.
2. Auction list and details, winner data, empty/error states, navigation and mobile viewport.
3. Bid validation, accepted/rejected bid feedback and simulated live updates; assert requests contain synthetic IDs only.
4. Watchlist save, status, remove, repeated actions and failed API responses.
5. Purchases and sales, order details, history loading/empty/error/retry, and navigation across orders without stale state.
6. Seller shipping, buyer delivery confirmation, role-specific controls, duplicate responses, review submission and error responses. Use synthetic server state transitions only; never open checkout or initiate payments.
7. Seller storefront navigation, live/scheduled/ended listing visibility, review and reputation display, and unavailable seller/API errors.
8. Keyboard/focus checks and targeted accessibility/contrast checks, plus a small set of mobile and desktop viewport tests. Report automated checks separately from manual screen-reader or physical-device testing.

## Files and dependencies

Proposed new files: `frontend/playwright.isolated.config.ts`, E2E mock/fixtures under `frontend/e2e/isolated/`, and an isolated test entry in `frontend/package.json`. Existing Playwright is already declared; first inspect installed browser availability and use existing dependencies. Any new package or browser installation requires prior explanation and approval. No dependency installation has been performed.

The existing `frontend/e2e/app.spec.ts` checks stale starter text, and the existing config can reuse the normal server. Do not treat either as an isolated E2E pass. The local Angular unit rerun and actual production gateway configuration also remain separate verification items.
