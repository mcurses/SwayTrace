# E65 — More sign-in providers

**Goal:** a player can sign in with Google or Apple as well as Discord and GitHub, every place that asks
for sign-in lists every provider the server offers, a server with no sign-in says so plainly, the
moderator list works for any provider, and the owner has one guide that takes him through switching
each provider on.

## Current state

The owner asked for it on 2026-11-17 ("yes, build google and apple as one epic"; for the set-up steps of
each provider, "do that"). Sign-in exists only to publish and to report a track (E56). Discord and GitHub
are built and switched on only by their credentials, which are configured nowhere yet. The survey of the
code at epic start is in `NOTES.md`.

## Findings Reference

- `server.ts` (auth block, about lines 1210–1400), `src/server/authService.ts`, `src/server/accountStore.ts`,
  `src/server/returnOrigin.ts`, `src/server/authSecret.ts`
- `src/net/AuthClient.ts`, `src/ui/components/AccountSection.tsx`, `src/editor/trackPublish.ts`,
  `src/editor/react/PublishDialog.tsx`, `src/ui/components/ReportTrackDialog.tsx`, `src/ui/sessionMessages.ts`,
  `src/ui/components/SessionPanel.tsx`
- `scripts/deploy/deploy.sh`, `scripts/deploy/ecosystem.config.js`, `agent-docs/DEPLOY.md`

## Non-Goals

- No account linking: a Google account and a Discord account of the same person stay two accounts
  (open owner decision, see NOTES).
- No email: nothing asks a provider for it and nothing stores it.
- No change to driving, the game loop, input or physics. The driving golden test stays green and is never
  regenerated.
- No new npm dependencies, no tsconfig changes. No real credentials anywhere.
- Nothing is deployed and no provider's sign-in endpoints are contacted; provider replies are stubbed in
  tests.

## Stories

### S65.1 — Sign-in routes in one module

Pure code move (no behaviour change): the auth routes and helpers leave `server.ts` for
`src/server/authRoutes.ts`, so they can be tested in-process with a stubbed `fetch`.

**ACs:**
- [x] `registerAuthRoutes(app, deps)` registers `/auth/providers`, the Discord and GitHub start and
      return routes, the fake provider, `/auth/me` and `/auth/logout`; `server.ts` keeps only the wiring.
- [x] Account lookup and the admin check used by uploads, reports and `/admin` come from the module.
- [x] Existing suite green (code-move exception: no new tests).

### S65.2 — A login can only be finished in the browser that started it

**ACs:**
- [x] Starting a sign-in sets a short-lived, HttpOnly cookie holding the login's nonce, scoped to that
      provider's `/auth/<provider>` path; the return route accepts the state only when the cookie matches
      the nonce in the signed state, then clears the cookie.
- [x] The signed state names the provider and the time it was issued; a state for another provider or
      older than 15 minutes is refused.
- [x] Tests: a valid round trip signs in; a missing cookie, a wrong cookie, a state for another provider,
      an expired state and a tampered state are each refused with 400 and no account is created.

### S65.3 — Google sign-in

**ACs:**
- [x] Enabled only when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set; otherwise both routes
      answer 503 and `/auth/providers` does not list it.
- [x] Authorization-code flow with scope `openid profile` only; identity from the userinfo endpoint:
      `sub` as the stable id, `name`, `picture`.
- [x] Tests with Google's HTTP replies stubbed: sign-in creates a `google` account; a failed exchange
      returns to the app with `authError=exchange-failed`; nothing secret is written to the log.

### S65.4 — Apple sign-in

**ACs:**
- [x] Enabled only when `APPLE_TEAM_ID`, `APPLE_SERVICES_ID`, `APPLE_KEY_ID` and a private key
      (`APPLE_PRIVATE_KEY` or `APPLE_PRIVATE_KEY_PATH`) are set and the key is a P-256 key; a bad key
      leaves Apple off with a warning that does not contain the key. Otherwise inert (503, not listed).
- [x] The client secret is an ES256 JWT made with Node's `crypto`, short-lived, cached until close to
      expiry.
- [x] The start route asks for scope `name` with `response_mode=form_post` and a nonce; the return is a
      `POST /auth/apple/callback` with a small form body; state is checked as in S65.2 (the nonce cookie
      is `SameSite=None; Secure` for Apple only, because a Lax cookie is not sent on Apple's cross-site
      POST).
- [x] The `id_token` from Apple's token endpoint is checked for issuer, audience, expiry and nonce;
      `sub` is the stable id. Whether the signature is also checked is decided and written in NOTES.
- [x] Name: from Apple's `user` field on the first sign-in; else the player's name if the start link
      carried it; else "Player <short id>"; a returning account keeps the name it has. Email is never read
      into the account or stored.
- [x] Tests with a key pair made in the test and Apple's replies stubbed: the client secret verifies with
      the public key; first sign-in with a name; return without a name keeps it; a bad issuer, audience,
      expiry or nonce is refused; a cancelled sign-in returns with an error.

### S65.5 — The moderator list works for any provider

**ACs:**
- [x] An entry can name its provider (`google:<id>`, `apple:<sub>`, `github:<id>`, `discord:<id>`); a bare
      id keeps meaning a Discord id (and the dev-only fake provider's name), so an existing setting works.
- [x] A Discord id no longer makes a GitHub, Google or Apple account with the same id string a moderator
      (the hole and its size are described in NOTES).
- [x] `SWAYTRACE_ADMINS` is read alongside `ADMIN_DISCORD_IDS`; tests cover both.

### S65.6 — Every sign-in place lists every provider

**ACs:**
- [x] One helper gives the order (Discord, GitHub, Google, Apple), the labels, and leaves out the
      dev-only fake provider; the Garage, the publish dialog and the report dialog use it.
- [x] No other place in the client spells out provider names; the server's upload refusal no longer
      says "Discord/GitHub".
- [x] Render tests show all four buttons in each place.

### S65.7 — No sign-in on this server: say so

**ACs:**
- [x] When the server offers no provider, the hosting question for a browser-only track says sharing is
      not available on this server and offers only "Host without sharing" (and Cancel); with sign-in
      offered the wording is unchanged.
- [x] The Garage shows one dimmed line "Sign-in is not set up on this server" instead of nothing.
- [x] Tests for both.

### S65.8 — Set-up guide

**ACs:**
- [ ] `docs/sign-in-setup.md` takes the owner through Discord, GitHub, Google and Apple: console steps,
      return addresses, environment variable names, where they go on the server, restart, check with
      `/auth/providers`, finding his own id for the moderator list, rotating the Apple key. Steps not
      confirmed from official documentation are marked "unconfirmed".
- [ ] The place the guide names for the settings survives `npm run deploy` (the deploy copies
      `ecosystem.config.js` over the host's copy each time).
- [ ] `agent-docs/DEPLOY.md` points to the guide; "Overall" counts in `agent-docs/findings/test-baseline.md`
      match a fresh `npm test`.
