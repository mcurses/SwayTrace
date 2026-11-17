# E65 — Notes

## Before starting

- Asked for by the owner on 2026-11-17: Google and Apple as one epic, plus the sign-in button check, the
  hosting-message fix and a set-up guide he can follow himself.

## Survey at epic start (2026-11-17)

- **Where the login state lives.** Not in a cookie. The `state` parameter is a signed (HMAC) blob holding
  a random nonce and the return origin; the return route checks the signature and nothing else. So the
  nonce is never compared with anything: a state fetched by one browser can finish a login in another
  (login CSRF: an attacker can sign a victim into the attacker's account), and a state never expires.
  This also means Apple's cross-site form POST would "work" today only because the check is weak.
  S65.2 binds the state to the browser that started the login and gives it a lifetime, for every
  provider.
- **Admin list.** `ADMIN_DISCORD_IDS` is compared with `providerUserId` of an account of *any* provider.
- **Client.** Provider labels are spelled out twice (`AccountSection` and `providerLabel` in
  `trackPublish.ts`, which the report dialog borrows); the "leave out fake" filter three times. The
  server's upload refusal says "sign in (Discord/GitHub)".
- **Garage** hides the whole account block when no provider is offered. The hosting question for a
  browser-only track always says "Sign in on the Garage tab first".
- **Deploy.** `deploy.sh` copies `scripts/deploy/ecosystem.config.js` over the host's copy on every
  deploy, while `agent-docs/DEPLOY.md` says to edit the settings into that file on the host. A setting
  put there is lost at the next deploy.
- **Tests.** The API tests start `server.ts` as a child process, so provider HTTP calls inside it cannot
  be stubbed. S65.1 moves the auth routes into a module that a test can mount on its own Express app
  with a stub `fetch`.

## S65.1 — sign-in routes in one module (2026-11-17)

- Code move under the Code Move Exception: no new tests, the suite stays green (155 suites, 1179 tests).
- `src/server/authRoutes.ts` exports `registerAuthRoutes(app, deps)`; the deps are the account store, the
  signing secret, the environment, `fetch`, a clock, the allowed return origins and the limited error
  logger. It returns `resolveAccount` and `isAdminAccount`, which `server.ts` keeps as thin wrappers for
  the upload, report and `/admin` routes. The secret check (E60.6) and the return-origin list (E60.1)
  stay in `server.ts`.
- The routes are typed (`Request`/`Response`), no `any`. One edge differs in theory: a query parameter
  given twice (`?state=a&state=b`) used to be joined into "a,b" and is now read as empty; both were and
  are refused.

## S65.2 — a login can only be finished in the browser that started it (2026-11-17)

- **The hole that was there.** The `state` was signed but bound to nothing, so its nonce was never
  checked. Anyone could fetch a valid state from `/auth/discord`, finish the login with their own code,
  and send a victim the return link: the victim would be signed into the attacker's account (login CSRF),
  and could then publish tracks under it. States also never expired.
- **Now.** Starting a login sets `swaytrace_login_<provider>` (HttpOnly, `Path=/auth/<provider>`,
  15 minutes) holding a 128-bit random nonce; the signed state carries the same nonce plus the provider
  and the issue time. The return route needs all four to agree (signature, provider, age at most
  15 minutes with one minute of clock skew, cookie equal to the nonce, compared in constant time) and
  clears the cookie on every return, good or bad. A refused state answers 400 before any provider call.
- The cookie is `SameSite=Lax` (plus `Secure` in production) for providers that come back with a GET.
  Apple comes back with a cross-site POST, where a Lax cookie is not sent; its cookie will be
  `SameSite=None; Secure` (S65.4). That weakens nothing: the cookie only carries the nonce, which is
  useless without the matching signed state, and it is HttpOnly and scoped to `/auth/apple`.
- Two logins started in the same browser for the same provider: the second replaces the first cookie, so
  only the last one can finish. Acceptable.
- `Set-Cookie` lines are now appended instead of set, so the nonce clear and the account cookie travel
  in the same response.
- A failed exchange logs only the error's kind and message (`errorSummary`), never the error object,
  which could carry a request or response.
- Tests: `src/server/__tests__/authLoginBinding.test.ts` mounts the routes with
  `src/server/testing/authHarness.ts` (tmp account database, scripted provider replies, a clock).

## S65.3 — Google sign-in (2026-11-17)

- Switched on by `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (both needed). Return address
  `/auth/google/callback`, a plain GET like Discord and GitHub, so it uses the same start/return routes
  (`registerCodeFlow`) and the same browser-bound state.
- Scope `openid profile`: the smallest set that gives `sub` (stable id), `name` and `picture`. The identity
  comes from Google's userinfo endpoint with the access token; the `id_token` in the token reply is not
  used. No email is requested; if a reply carried one, it is not read.
- The reply parsing is typed (`stringField`), no `any` in the new code.
- Tests (`authGoogle.test.ts`): inert with one or both settings missing; the redirect carries client id,
  scope, return address and state; a sign-in creates a `google` account; a refused exchange, a userinfo
  reply without `sub` and a throwing call all come back with `authError=exchange-failed`, and the log
  holds none of the secret, the access token, the code or the state.
