# E56 — Accounts & upload moderation

**Goal:** track uploads stop being an open, abusable endpoint: uploading requires a Discord (or
GitHub) account, is rate-limited (2/day) and size-capped, and every upload goes through an
approval queue with a small admin surface before it appears in the community browser. This is
the prerequisite for posting the game publicly.

## Current state

- `POST /api/tracks` (E05) is fully open: no identity, no rate limit, no size cap beyond the
  body parser default, no moderation. Anyone could upload swastika tracks or megabyte-bombs.
- Identity today = localStorage sessionId (E28), impersonatable by design.
- Track bundles: JSON, ~100–500 KB typical with terrain (`src/editor/Serializer.ts`,
  `TrackBundle` shape in `src/editor/EditorState.ts`).
- `TrackManagerOverlay` Browse-server tab lists all server tracks (E30), `authorName` join
  exists.

## Approach

OAuth authorization-code flow implemented server-side (no client secrets in the bundle),
session cookie (httpOnly, signed) linking the browser to an `accounts` row; the existing
anonymous sessionId keeps working for play — accounts are ONLY required to upload (and own
uploads). A `DEV_FAKE_AUTH=1` env gate provides a fake provider so tests and probes can
exercise the whole pipeline without real credentials.

**USER HANDOFF:** creating the Discord application (client id + secret) in the Discord
developer portal is a user task (~5 min); until then everything runs on the fake provider.

## Findings Reference

- `server.ts` track endpoints; `src/server/sessionStore.ts` (sqlite patterns).
- `src/net/TrackSharingClient.ts`, `src/ui/TrackManagerOverlay.tsx`.
- P090 (publish reason surfacing) — reuse the error-surfacing pattern.

## Non-Goals

- Accounts for playing/racing (anonymous stays first-class; instant-drive untouched).
- Automated content moderation (ML/image scanning) — manual queue at playtest scale.
- Password auth (decided 2026-07-04: OAuth only).

## Stories

### S56.1 — OAuth backend + accounts table

**ACs:**
- [x] /auth/discord(+callback) with server-side code exchange, accounts upsert (unique per
  provider+providerUserId, profile refresh on login, bans persist), /auth/me, /auth/logout,
  /auth/github identical shape; /auth/providers hides unconfigured providers.
  DEVIATION (documented in authService.ts): credential = signed BEARER TOKEN (delivered via
  the OAuth redirect, localStorage) **plus** the httpOnly SameSite=Lax cookie — cookie-only
  can't reach the API in dev (:9000 UI vs :3000 API are cross-origin, no dev proxy); bearer
  is CSRF-immune, the cookie covers same-origin production.
- [x] `DEV_FAKE_AUTH=1` fake provider (redirect or `format=json`), hard-off in production;
  the probe harness spawns the dev server with it.
- [x] No secrets in the bundle (exchange is server-side); signed state carries a CSRF nonce +
  return origin; HMAC comparisons timing-safe; per-boot secret warns when
  SWAYTRACE_AUTH_SECRET is unset.
- [x] 8 authService unit tests (sign/verify/tamper, token, state, cookies, both exchanges
  with mocked fetch) + 4 AccountStore tests (upsert identity, ban persistence, quota window,
  distinct reports) + api tests for banned-login rejection.

### S56.2 — Upload gate: auth + rate limit + size cap + validation

**ACs:**
- [x] `POST /tracks` (actual route — the scaffold's /api prefix never existed) requires an
  account → 401 with a sign-in reason; tracks carry accountId + authorName ownership.
- [x] 2 NEW uploads per rolling 24 h; 429 with reason + retryAfterMs; re-publish of an own
  track (previousSharedId) is exempt, keeps the id, resets review to pending; 403 on someone
  else's id.
- [x] Size cap — DEVIATION: the P090 global 1 MB json parser already 413s larger bodies
  (documented in the handler); no second 1.5 MB check. Shape validation = the existing P090
  validateBundle (400 + first violation named — kept 400 over the scaffolded 422).
- [x] Publish flows surface every reason (P090 pattern, incl. the new host-path toast);
  the sign-in CTA lives in the gear popover (probe A5 asserts the logged-out refusal toast).
- [x] api tests: 401 anon, quota 429 + retryAfterMs, exempt re-publish, 403 theft; probe 37.

### S56.3 — Moderation queue + admin surface

**ACs:**
- [x] status pending|approved|rejected (+ moderatedAt, rejectReason) on the track json;
  community list = approved only (statusless legacy tracks grandfathered as approved);
  ?mine=1 shows own rows in every status with badges + reject reasons; direct ?track= links
  stay open (documented tradeoff).
- [x] ADMIN_DISCORD_IDS allowlist; self-contained /admin HTML page (name/author/size/status/
  report count, view link, approve / reject-with-reason / ban author); bans block future
  logins AND invalidate existing tokens. (No thumbnails — the track json has no image; the
  'view' link opens the track itself, which is more informative anyway.)
- [x] POST /tracks/:id/report: signed-in only, no self-reports, distinct per account;
  3 reports quarantine an approved track to pending, sorted to the top of the queue.
- [x] api tests: full lifecycle (pending→invisible→approve→visible→reject-with-reason),
  quarantine, duplicate/self report rejection, non-admin 403, ban; probe 37 A3/A4 cover the
  browser-side of the same journey.

### S56.4 — Login UI + status polish

**ACs:**
- [x] AccountSection in the gear popover: per-provider sign-in buttons (fake hidden), avatar +
  name + mod badge + sign-out, own uploads w/ status badges; anonymous play untouched (the
  section hides entirely when no provider is configured).
- [x] Signed-in players' account displayName claims the player name at boot (8-char cap) →
  leaderboard rows show it; anonymous names stay free-text (spoofable until claimed —
  documented).
- [x] Probe 37 (5/5 twice): token bootstrap + URL strip + name claim, popover account section,
  real publish path → pending + hidden-from-community + mine-visible, admin approve →
  community-visible, logged-out publish refused with toast. Report→quarantine is covered at
  the REST layer in api tests (browser adds nothing there). jest 660 pass + 3 baseline.
