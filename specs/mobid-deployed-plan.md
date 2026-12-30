# MoBid Deployed Read-Only Test Plan

## Application Overview

Read-only browser test plan for the deployed MoBid marketplace using frontend/e2e-deployed/seed.spec.ts. Cover initial load, bottom-tab navigation, live/upcoming auction browsing, search/category/price/sort filters, auction card/details behavior when pre-existing listings are available, authentication validation without creating accounts, network/console/image health, and Desktop Chrome plus Mobile Chrome layout. Production safety is mandatory: never register, bid, checkout, submit seller/admin mutations, upload listing data, or create/delete records. Exploration observed zero live and upcoming auctions, so card/details checks are conditional on already-existing public data; do not seed production to satisfy that precondition.

## Test Scenarios

### 1. Desktop Chrome — Marketplace browsing

**Seed:** `frontend\e2e-deployed\seed.spec.ts`

#### 1.1. Initial load and bottom-tab navigation

**File:** `frontend\e2e-deployed\mobid-deployed.spec.ts`

**Steps:**
  1. Start from a fresh, unauthenticated browser state and open the deployed site through the seed test.
    - expect: The page loads with title MoBid and the Home tab selected.
    - expect: The initial loading indicator resolves to auction content or a clear empty/error state; it does not remain indefinitely loading.
    - expect: The bottom tabs Home, Explore, Sell, My Bids, and Profile are visible and each tab navigates to its matching view.
    - expect: My Bids and Profile show their sign-in gates when unauthenticated; navigating to Sell does not submit or populate its listing form.
  2. Navigate through Explore, My Bids, Profile, Sell, and back to Home using only the bottom tabs.
    - expect: Each tab displays the expected page heading/content without a broken route or blank screen.
    - expect: No bid, listing, account, payment, admin, or seller mutation is triggered.

#### 1.2. Live and Upcoming auction switcher

**File:** `frontend\e2e-deployed\mobid-deployed.spec.ts`

**Steps:**
  1. On Home, select Live Auctions, note the heading and result count, then select Upcoming Auctions and return to Live Auctions.
    - expect: The selected state and heading match the chosen status each time.
    - expect: Requests use the corresponding live/upcoming status and successful responses render cards or a clear empty state.
    - expect: With the currently observed deployment data, both lists show zero auctions and an explicit no-match/empty message; do not create listings to change this.

#### 1.3. Search, category, price filters, sorting, and empty results

**File:** `frontend\e2e-deployed\mobid-deployed.spec.ts`

**Steps:**
  1. On Home, enter an unlikely unmatched phrase in Search auctions.
    - expect: The query is reflected in the field and the matching result count becomes zero with a clear empty-state message.
    - expect: The UI remains responsive and does not show a false auction card.
  2. Select the available Live Auction Test category, then use its Clear control to remove the category filter.
    - expect: The category selection is reflected in the UI and results are scoped accordingly.
    - expect: Clear restores the unfiltered category state without losing the ability to browse.
  3. Set a minimum/maximum price range and verify a boundary case where the minimum exceeds the maximum; clear the inputs afterward.
    - expect: Price fields accept valid numeric input and the displayed results or empty state correspond to the range.
    - expect: An invalid/inverted range is handled clearly without a crash, misleading results, or a mutating request.
  4. Choose each available sort option: Ending soon, Newest, Price: low, and Price: high.
    - expect: The selected sort label is retained and auction results are ordered consistently when cards exist.
    - expect: With no matching listings, the empty state remains clear and sorting does not produce an error.

#### 1.4. Auction cards and details view (pre-existing listings only)

**File:** `frontend\e2e-deployed\mobid-deployed.spec.ts`

**Steps:**
  1. On Home or Explore, inspect cards returned by the existing public auction data. If none exist, record the details-view portion as blocked by unavailable production data and stop; do not create or seed auctions.
    - expect: For the current observed deployment, zero live/upcoming cards and the corresponding empty messages are expected; this is not permission to create production records.
    - expect: Any card that is already available has readable title, status, price, timing, and image content, with an accessible way to open its details.
  2. If a pre-existing public auction card is available, open its details view and inspect the visible information; do not click bid, checkout, or seller/admin actions.
    - expect: The details view corresponds to the selected card and shows the relevant item and auction information.
    - expect: Back navigation returns to the listing state without losing the selected status/filter unexpectedly.
    - expect: No bid, checkout, login-protected mutation, or database write is initiated.

### 2. Desktop Chrome — Authentication validation and production safety

**Seed:** `frontend\e2e-deployed\seed.spec.ts`

#### 2.1. Blank login and registration fields remain safe

**File:** `frontend\e2e-deployed\mobid-deployed-auth.spec.ts`

**Steps:**
  1. From Profile, open Login / Register to reach the authentication page. Leave all login fields blank.
    - expect: The login submit control is disabled or local required-field validation is shown.
    - expect: No authentication request is sent while fields remain blank.
  2. Switch to Sign Up and leave Full Name, Email Address, and Password blank; inspect the form without submitting.
    - expect: The Create Account control is disabled or local required-field validation is shown.
    - expect: No account is created and no registration request is sent.

#### 2.2. Invalid email is rejected without submission

**File:** `frontend\e2e-deployed\mobid-deployed-auth.spec.ts`

**Steps:**
  1. On the login form, enter a malformed email such as not-an-email and leave the password blank.
    - expect: The email format is rejected by local validation or the Login control remains disabled.
    - expect: No login request is sent for the malformed address.

#### 2.3. Wrong-password login shows a safe authentication error

**File:** `frontend\e2e-deployed\mobid-deployed-auth.spec.ts`

**Steps:**
  1. Use a reserved invalid-domain address such as mobid-test-nonexistent@example.invalid and a clearly fake, non-secret password, then submit Login once.
    - expect: The page stays on the authentication view and displays a generic invalid-email-or-password message without exposing sensitive details.
    - expect: A single expected unauthorized login response (typically HTTP 401) may occur and is excluded from the general unexpected-error tally.
    - expect: No account is created and no other mutation or payment flow is triggered.

### 3. Desktop Chrome — Runtime and asset health

**Seed:** `frontend\e2e-deployed\seed.spec.ts`

#### 3.1. Console, network responses, and image loading

**File:** `frontend\e2e-deployed\mobid-deployed-health.spec.ts`

**Steps:**
  1. Load Home and exercise read-only tab navigation and browse filters. Collect console errors and network responses; separately identify the explicitly expected invalid-login response from its auth test.
    - expect: There are no unexplained JavaScript console errors.
    - expect: There are no unexpected HTTP 4xx/5xx responses; exclude the intentional invalid-login 401 only in that test.
    - expect: Treat a request canceled because a newer filter request superseded it as an aborted request, not an HTTP 4xx/5xx; investigate reproducible failed requests.
    - expect: All rendered images, including logos and any pre-existing auction-card images, complete successfully and have nonzero natural dimensions.

### 4. Responsive layout — Desktop Chrome and Mobile Chrome

**Seed:** `frontend\e2e-deployed\seed.spec.ts`

#### 4.1. Desktop Chrome layout and bottom tabs

**File:** `frontend\e2e-deployed\mobid-deployed-responsive.spec.ts`

**Steps:**
  1. Run the Home, Explore, authentication-entry, and empty-list views in the Desktop Chrome project at its configured viewport; inspect document and content widths.
    - expect: No horizontal page overflow occurs (document/content scroll width does not exceed the viewport except for intentionally scrollable controls).
    - expect: Bottom tabs are visible, reachable, and not obscured at the bottom of the viewport.
    - expect: Search, category, price, sort, status controls, and empty-state text remain readable and operable.

#### 4.2. Mobile Chrome layout and bottom tabs

**File:** `frontend\e2e-deployed\mobid-deployed-responsive.spec.ts`

**Steps:**
  1. Run the same fresh-state browse/navigation checks using the Mobile Chrome project (Pixel 7 configuration). Check Home, Explore, My Bids/Profile gates, and the authentication page without submitting registration.
    - expect: No horizontal page overflow occurs at the mobile viewport.
    - expect: The bottom tabs remain visible, tappable, and unobscured by page content or the device safe area.
    - expect: Search and filter controls fit the viewport or provide intentional usable scrolling; text, empty states, and auth fields are not clipped.
    - expect: No production mutation is performed.
