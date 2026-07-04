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
- [ ] `GET /auth/discord` → redirect to Discord authorize; `GET /auth/discord/callback` →
  code exchange server-side, upsert `accounts` row (provider, providerUserId, displayName,
  avatar, createdAt, bannedAt NULL), set signed httpOnly session cookie; `GET /auth/me`;
  `POST /auth/logout`. GitHub identical shape behind `/auth/github` (config-gated: providers
  with missing env creds are hidden from `/auth/providers`).
- [ ] `DEV_FAKE_AUTH=1` enables `/auth/fake?name=X` issuing a real cookie against a fake
  provider — probes/tests only; hard-disabled when NODE_ENV=production.
- [ ] No secrets in the client bundle; cookie is httpOnly + SameSite=Lax; state param checked
  (CSRF).
- [ ] Unit tests: callback exchange (mocked fetch), cookie sign/verify, banned account
  rejected at login.

### S56.2 — Upload gate: auth + rate limit + size cap + validation

**ACs:**
- [ ] `POST /api/tracks` requires a valid account cookie → 401 otherwise, with a UI-surfaceable
  reason; track rows gain `accountId` ownership.
- [ ] Rate limit: 2 uploads per rolling 24 h per account (updates/re-publish of an EXISTING
  own track don't count); clear 429 reason with time-until-next.
- [ ] Size cap: reject bundles > 1.5 MB (413, reason); server-side shape validation of the
  bundle (required fields, sane mapSize/node counts/decoration counts — bounds documented)
  → 422 with the first violation named.
- [ ] TrackManagerOverlay publish flow surfaces all three reasons inline (P090 pattern);
  logged-out publish shows a "Sign in with Discord" call-to-action.
- [ ] Unit tests: each gate; probe: fake-auth account uploads, second upload OK, third 429.

### S56.3 — Moderation queue + admin surface

**ACs:**
- [ ] Track rows gain `status`: `pending` (default on upload) | `approved` | `rejected`
  (+ `moderatedAt/By`, `rejectReason`). Community browse lists ONLY `approved`; authors see
  their own pending/rejected rows with status badges (and can still share direct `?track=`
  links to pending tracks — documented tradeoff for playtest friction).
- [ ] Admin allowlist via env (`ADMIN_DISCORD_IDS`); `/admin` page (behind admin account):
  pending queue with track thumbnail/name/author/size, Approve / Reject-with-reason buttons;
  ban button on the author (bans block login + hide their tracks).
- [ ] Report button on community tracks (any logged-in account, 1 report per track per
  account); ≥ 3 distinct reports auto-quarantine back to `pending` and surface at the top of
  the admin queue.
- [ ] Unit tests: status transitions, visibility rules, report threshold; probe: upload →
  invisible to client B → admin approves (fake admin) → visible to B.

### S56.4 — Login UI + status polish

**ACs:**
- [ ] "Sign in with Discord" (and GitHub if configured) in the menu/gear area; signed-in state
  shows avatar + name; logout works; anonymous play completely unaffected.
- [ ] Leaderboard rows for signed-in players use the account displayName (claimed identity);
  anonymous rows keep the free-text name (documented as spoofable until claimed).
- [ ] Probe covers the full journey on fake auth: sign in → upload → pending badge → approve →
  community-visible → report → quarantine. Full suite + jest at baseline.
