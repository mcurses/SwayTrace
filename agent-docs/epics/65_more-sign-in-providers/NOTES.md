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

## S65.4 — Apple sign-in (2026-11-17)

- **Settings.** `APPLE_TEAM_ID`, `APPLE_SERVICES_ID` (the client id), `APPLE_KEY_ID`, and the key as
  `APPLE_PRIVATE_KEY` (PEM text; `\n` in an env file is turned back into line breaks) or
  `APPLE_PRIVATE_KEY_PATH` (the `.p8` file). With none of them set Apple is simply off. With some set,
  or with a key that does not read or is not a P-256 key, Apple stays off and the server logs one line
  through the limited error logger, naming the missing setting; the line never contains the key. The key
  lives only in a `KeyObject` inside `src/server/appleSignIn.ts`.
- **Client secret.** An ES256 JWT (`kid` = key id; `iss` = team id; `aud` = `https://appleid.apple.com`;
  `sub` = services id), signed with `crypto.sign` in the raw r||s form JWTs use. It lives 30 minutes and
  is reused until 5 minutes before it runs out (Apple would allow six months; short keeps a leaked one
  nearly worthless).
- **The return is a cross-site POST.** Asking for the name makes Apple come back with
  `response_mode=form_post`: Apple's page posts a form to `/auth/apple/callback`. Browsers do not send a
  `SameSite=Lax` cookie on a cross-site POST, so for Apple only the login cookie is `SameSite=None;
  Secure` (still HttpOnly, path `/auth/apple`, 15 minutes). The check itself is the same as for every
  provider (S65.2): signed state for `apple`, not older than 15 minutes, nonce equal to the cookie.
  Nothing else changed for the others; their cookie stays Lax. The account cookie also stays Lax. The
  form body is read by a parser on this one route only, at most 16 kB. The redirect back to the app is
  a 303 so the browser follows it with a GET.
- **id_token.** Only the one from Apple's token endpoint is used (the copy in the posted form is
  ignored). Checked: issuer `https://appleid.apple.com`, audience = services id, not expired, not issued
  more than a minute in the future, nonce. The nonce sent to Apple is the login nonce. Apple's documented
  rule is followed: a nonce that is present must match; a missing one is refused when the token says
  `nonce_supported: true`, and accepted otherwise (Apple reports some Safari sign-ins without one).
  `sub` is the account id.
- **Signature not checked (decision).** The id_token comes back in the reply to our own TLS request to
  Apple's token endpoint, authenticated with our client secret. OpenID Connect Core 1.0 §3.1.3.7 item 6
  allows exactly this: "If the ID Token is received via direct communication between the Client and the
  Token Endpoint ..., the TLS server validation MAY be used to validate the issuer in place of checking
  the token signature." Checking it would mean fetching and caching Apple's public keys (another network
  dependency and failure mode) for no added protection. If id_tokens ever arrive from the browser, the
  signature must be checked; the code does not read those.
- **Name.** Apple sends the name only on the very first sign-in, in a `user` form field. Taken from
  there (first and last name, cleaned, at most 32 characters). If Apple sends none: a returning
  account keeps its name (`upsertOAuthAccount(..., { keepExistingName: true })`); a new account takes
  the player's in-game name if the start link carried `?name=` (kept in the signed state), else
  "Player " and four hex characters derived from `sub`. No avatar. The email in `user` and in the
  id_token is never read into the account.
- **Cancelled sign-in.** Apple posts `error=user_cancelled_authorize` with the state; the state is
  checked first, then the app gets `authError=cancelled`, and Apple is not called.
- **What tests cannot show.** That a real Apple services id, key and return address are accepted by
  Apple; that a real id_token carries `nonce` from the token endpoint (research: likely, about 80 %,
  forum evidence only; if it is missing with `nonce_supported: true`, sign-in fails with
  `exchange-failed` and that would be the place to look); and that a real browser sends the
  `SameSite=None` cookie on Apple's post (the standard behaviour, not something a unit test can show).
  Apple also does not accept `localhost` return addresses, so it cannot be tried on a dev machine
  without an HTTPS tunnel (see the guide).
- Tests: `src/server/__tests__/authApple.test.ts` (key pair made in the test, Apple's token endpoint
  stubbed): settings and bad keys, the client secret verifies with the public key and is cached, the
  id_token checks, the name rules, the round trip, cancel, and nothing secret in the log.

## S65.5 — the moderator list works for any provider (2026-11-17)

- **The hole that was there.** `ADMIN_DISCORD_IDS` was compared with the provider user id of an account
  of *any* provider. A GitHub, Google or Apple account whose id was the same string as a listed Discord
  id would have been a moderator. Its real size was small: Discord ids are 17 to 20 digit snowflakes,
  GitHub ids are shorter numbers (today about 9 digits), Google `sub`s are 21 digits, and Apple `sub`s
  contain dots, and nobody chooses their own id. So no collision was likely. But the check
  was wrong by design and would have become a real hole with any provider whose ids people can pick.
- **Now** (`adminMatcher` in `src/server/authRoutes.ts`): `ADMIN_DISCORD_IDS` and the new
  `SWAYTRACE_ADMINS` are both read, comma-separated, either may hold either form. `provider:id`
  (`discord:`, `github:`, `google:`, `apple:`, `fake:`) matches only that provider. A bare id keeps its
  old meaning for Discord (and for the dev-only fake provider's name, which is off in production, so the
  existing tests and the browser probe keep their `modmax` / `probemod` moderators). An existing
  production setting therefore keeps working unchanged.
- Tests: `src/server/__tests__/authAdmins.test.ts`; the API test's fake moderator still passes.

## S65.6 — every sign-in place lists every provider (2026-11-17)

- `src/net/signInProviders.ts` is the one place that knows provider names: `signInProviders(offered)`
  keeps what the server lists in the order Discord, GitHub, Google, Apple (an unknown name goes last),
  drops the dev-only fake provider; `providerLabel` gives "Discord", "GitHub", "Google", "Apple".
- The Garage block (split into `AccountSectionBody` so it can be render-tested), the publish dialog
  (through `PublishController` and the dialog body) and the report dialog all use it. The old private
  `usableProviders` / `providerLabel` in `trackPublish.ts` and the inline Discord/GitHub labels in the
  Garage are gone; nothing else in the client names a provider.
- The Garage passes the player's in-game name with a sign-in (`loginUrl(provider, playerName)`), which
  Apple uses for a new account when it sends no name (S65.4).
- The server's upload refusal now says "sign in to upload tracks" instead of naming Discord/GitHub.

## S65.7 — no sign-in on this server: say so (2026-11-17)

- `hostPublishQuestion(localTrack, signedIn, signInOffered = true)` has a third answer,
  `sharing-unavailable`: "Your track "X" only exists in this browser, and sharing tracks is not available
  on this server. You can host without sharing: friends who join will not be able to load this track."
  Buttons: "Host without sharing" and Cancel. With sign-in offered, the old wording is unchanged.
- Whether hosting may share is now one rule, `hostMayShare(question)`: only with no question or after
  the player agreed to share. (Before, it was "anything but needs-sign-in", which a new kind would have
  slipped through.)
- The main menu asks `/auth/providers` once, the first time it opens. "Not offered" is only concluded
  from a real answer listing no real provider; not asked yet or unreachable keeps the old wording.
  `fetchProvidersResult()` tells "none" (`[]`) apart from "could not ask" (`null`).
- The Garage shows one dimmed line, "Sign-in is not set up on this server", when the server answered
  with no provider (the dev fake does not count); it shows nothing if the server could not be asked.
- The report dialog already said "Sign-in is not set up on this server." (S63.9); unchanged.
- Seen while running the suite: `src/editor/__tests__/editorDraft.test.ts` "writes {trackId, savedAt,
  bundle}" fails about one run in three, because `createEmptyBundle()` stamps `Date.now()` and the test
  builds the expected bundle a millisecond later. Already like that before this epic and unrelated to it;
  recorded in the test baseline, not fixed here.

## S65.8 — set-up guide (2026-11-17)

- The guide is `docs/sign-in-setup.md`: per provider the console steps, the live and local return
  addresses, the settings, restart, the check with `/auth/providers`, how to find one's own id for
  `SWAYTRACE_ADMINS`, and rotating the Apple key. Steps without an official source are marked
  "unconfirmed" (Discord's Reset Secret button, localhost and the Copy User ID label; GitHub's secret
  button label and the id lookup; that Google shows the `sub` nowhere; Apple's paid-membership need, the
  domain verification file and where the Team ID is shown).
- Where the settings live: `npm run deploy` copies `scripts/deploy/ecosystem.config.js` over the host's
  copy every time, so any secret written there would be lost on the next deploy. The config now reads a
  host-only file, `~/.config/swaytrace/swaytrace.env` (or `SWAYTRACE_ENV_FILE`), on every pm2 load:
  defaults first (`PORT=3001`), then the file, then `NODE_ENV=production` forced last so the file cannot
  switch production (and with it the dev fake sign-in guard) off. A missing file leaves the defaults.
  Test: `src/server/__tests__/ecosystemEnv.test.ts` (made-up values only).
- Own ids: `/auth/me` deliberately does not show the provider id, so the guide reads it from
  `accounts.db` read-only with the app's own better-sqlite3 (no sqlite3 tool needed on the host).
- Apple cannot be tried against localhost (https and a real domain only); the guide offers trying it on
  the live site or an https tunnel with `SWAYTRACE_PUBLIC_URL` set to the tunnel address.
- `agent-docs/DEPLOY.md` points to the guide and its settings table now lists Google, Apple and
  `SWAYTRACE_ADMINS`; the "Overall" counts in `test-baseline.md` are from the run below.
- Final checks: typecheck clean; 162 suites / 1235 tests passed; lint 0 errors, 27 warnings; build ok.
