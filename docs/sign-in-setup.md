# Switching on sign-in (Discord, GitHub, Google, Apple)

Players only need to sign in to publish a track and to report one. The game runs fully without
it. Each provider stays off until its settings exist on the server. A provider that is off answers
503 on its routes and does not appear in `/auth/providers`. With no provider at all, the game says
"sharing tracks is not available on this server".

You can switch on any subset, in any order. The steps marked **unconfirmed** come from guides
or forum posts, not from the provider's own documentation (checked 2026-11-17). Consoles change
their labels often, so expect small differences.

## 0. Once: where the settings go on the server

`npm run deploy` overwrites `~/code/swaytrace/ecosystem.config.js` on every deploy, so the settings
do not go in that file. They go in a file that the deploy never touches:

```
~/.config/swaytrace/swaytrace.env
```

To use another path, point `SWAYTRACE_ENV_FILE` at it in the shell that runs pm2.

Create the file once on the server:

```bash
mkdir -p ~/.config/swaytrace && chmod 700 ~/.config/swaytrace
touch ~/.config/swaytrace/swaytrace.env && chmod 600 ~/.config/swaytrace/swaytrace.env
```

The format is one `KEY=VALUE` per line. Lines starting with `#` are comments, and quotes around a
value are allowed. The file must always contain the session secret. In production the server
refuses to start without it.

```
SWAYTRACE_AUTH_SECRET=<output of: openssl rand -hex 32>
SWAYTRACE_PUBLIC_URL=https://cars.puhoy.net
```

`SWAYTRACE_PUBLIC_URL` builds the return address the providers send players back to. Without it,
the server guesses the address from the request, which can come out as `http://` behind nginx.
Set it.

**Restart after every edit of the file.** pm2 reads the file each time it loads the config:

```bash
cd ~/code/swaytrace && pm2 startOrReload ecosystem.config.js --update-env
```

**Check** which providers are on:

```bash
curl -s https://cars.puhoy.net/auth/providers
# e.g. {"providers":["discord","google"]}
```

If a provider you set up is missing from the list, look at the log:
`pm2 logs swaytrace --lines 50`. Apple writes a warning there that names the missing setting. The
warning never contains the key.

The file must never be committed, and its values must never be pasted anywhere. The repo ignores
`*.env` and `*.p8`.

## Local testing on your Mac

The game server runs on `http://localhost:3000`. Its return addresses are
`http://localhost:3000/auth/<provider>/callback`. Put the test values in a file in the repo, for
example `local.env` (ignored by git), and start the server with them:

```bash
set -a; . ./local.env; set +a; npx ts-node server.ts
```

Then run `npm run serve` and open `http://localhost:9000`.

Discord, GitHub and Google accept a localhost return address next to the live one. Apple does not;
see the Apple section.

## Discord

1. Open https://discord.com/developers/applications and click **New Application**. Give it a name,
   then **Create**.
2. In the sidebar, open **OAuth2**. Copy the **Client ID**. Copy the **Client Secret** too; if it is
   hidden, use **Reset Secret** to get a new one *(the button name is unconfirmed)*.
3. Under **OAuth2 → Redirects**, add the return address and save. Discord compares it character for
   character, so a trailing slash makes it a different address.
   - Live: `https://cars.puhoy.net/auth/discord/callback`
   - Local: `http://localhost:3000/auth/discord/callback` *(unconfirmed: Discord's guides use
     `http://127.0.0.1/...`; if localhost is refused, test only on the live site)*
4. Settings:
   ```
   DISCORD_CLIENT_ID=<Client ID>
   DISCORD_CLIENT_SECRET=<Client Secret>
   ```
5. The game asks Discord only for `identify` (name and avatar), never for the email.

**Your own id for the moderator list.** In Discord, open User Settings → Advanced and turn on
Developer Mode. Then right-click your own name and choose **Copy User ID** *(the label is
unconfirmed)*. The entry is `discord:<that number>`.

## GitHub

1. On GitHub, go to your profile → **Settings → Developer settings → OAuth Apps → New OAuth App**
   (shown as "Register a new application" when you have none yet).
2. Fill in:
   - **Application name**: anything.
   - **Homepage URL**: `https://cars.puhoy.net`.
   - **Authorization callback URL**: `https://cars.puhoy.net/auth/github/callback`.

   Leave "Enable Device Flow" off. Click **Register application**.
3. Copy the **Client ID**. Create a secret with **Generate a new client secret** *(the label is
   unconfirmed)* and copy it. It is shown only once.
4. Local testing: GitHub OAuth apps take up to 10 callback URLs. Add
   `http://localhost:3000/auth/github/callback` with **Add callback URL**. GitHub recommends
   `127.0.0.1` over `localhost` but does not refuse localhost.
5. Settings:
   ```
   GITHUB_CLIENT_ID=<Client ID>
   GITHUB_CLIENT_SECRET=<client secret>
   ```

**Your own id.** The id is the number, not the login name. Open
`https://api.github.com/users/<your login>` in a browser and take the `"id"` field. The entry is
`github:<that number>`. *(GitHub's docs show the field, but not this exact way of looking it up,
so this is unconfirmed.)*

## Google

1. In the Google Cloud console, create a project or pick one. Open **Google Auth Platform**.
2. **Branding**: app name, user support email, developer contact email. Add `puhoy.net` as an
   authorized domain.
3. **Audience**: choose **External**. An app that asks only for `openid` and `profile` (which is all
   this game asks for) needs no test users, shows no "unverified app" warning, and does not expire
   after 7 days. You can still press **Publish app** to leave testing mode. That the verification
   step is skipped for these scopes is implied by Google's docs, not stated outright.
4. **Data Access**: add the scopes `openid` and `.../auth/userinfo.profile`. Do not add email.
5. **Clients → Create client**, type **Web application**.
   - **Authorized JavaScript origins**: leave empty. The sign-in runs on the server.
   - **Authorized redirect URIs**: `https://cars.puhoy.net/auth/google/callback`, and for local tests
     `http://localhost:3000/auth/google/callback`. Google allows http only for localhost.
   - Click **Create**. A change can take from 5 minutes to a few hours to take effect.
6. Copy the client ID and the client secret straight away. Google shows the full secret only once,
   then only its last 4 characters. If it is lost, add a new secret in the client and delete the
   old one. Google deletes a client that is unused for 6 months.
7. Settings:
   ```
   GOOGLE_CLIENT_ID=<…apps.googleusercontent.com>
   GOOGLE_CLIENT_SECRET=<client secret>
   ```

**Your own id.** Google's id (`sub`) is a long number that Google shows nowhere in its own
interface *(unconfirmed that there is no other way)*. Sign in once on the site with Google, then
read it from the server (see "Finding an id after signing in" below). The entry is
`google:<sub>`.

## Apple

You need a paid Apple Developer membership *(likely required, unconfirmed)* and the Account Holder
or Admin role on that team. Sign in with Apple for the web hangs off an App ID that has the
capability. Apple calls this the "primary App ID".

1. **App ID.** In Certificates, Identifiers & Profiles → **Identifiers**, open an App ID (or create
   one), tick **Sign in with Apple**, and keep it as a primary App ID. Save.
2. **Services ID** (this is the web "client id"). Click **Identifiers → +**, choose **Services IDs**,
   then Continue. Give it a description and an identifier such as `net.puhoy.cars.signin`, and
   register it. That identifier is `APPLE_SERVICES_ID`. It is case-sensitive.
3. **Return address.** Open the new Services ID, tick **Sign in with Apple**, then **Configure**.
   Pick the primary App ID from step 1.
   - **Domains and subdomains**: `cars.puhoy.net`.
   - **Return URLs**: `https://cars.puhoy.net/auth/apple/callback`.

   Then Done, Continue, Save. Apple's help page says no verification file has to be uploaded, but
   another Apple article still talks about verified domains *(unconfirmed)*. If the console asks for
   a file, it must be served at the path it names under `https://cars.puhoy.net/`.
4. **Key.** Under **Keys → +**, give the key a name, tick **Sign in with Apple**, click
   **Configure**, pick the primary App ID, then **Register**. **Download the `.p8` file now.** Apple
   lets you download it once and keeps no copy. The **Key ID** is the 10-character id on the key's
   page; that is `APPLE_KEY_ID`.
5. **Team ID**: 10 characters, shown under Membership details in your developer account *(location
   unconfirmed)*. That is `APPLE_TEAM_ID`.
6. Put the key on the server outside the app folder, readable only by you:
   ```bash
   # from your Mac
   scp AuthKey_XXXXXXXXXX.p8 quilton:~/.config/swaytrace/
   # on the server
   chmod 600 ~/.config/swaytrace/AuthKey_XXXXXXXXXX.p8
   ```
   Then delete the downloaded copy, or keep it in your password manager. Never put it in the repo.
7. Settings:
   ```
   APPLE_TEAM_ID=<Team ID>
   APPLE_SERVICES_ID=<Services ID identifier>
   APPLE_KEY_ID=<Key ID>
   APPLE_PRIVATE_KEY_PATH=/home/max/.config/swaytrace/AuthKey_XXXXXXXXXX.p8
   ```
   Instead of the path, `APPLE_PRIVATE_KEY` can hold the key itself, with its line breaks written as
   `\n`. The file path is safer. Apple stays off, with a warning in the log, until all four settings
   are present and the key reads as an Apple (P-256) key.

What the game asks Apple for: the name only, never the email. Apple sends the name only on the very
first sign-in. If none comes, the account takes the player's in-game name, or else
"Player <4 characters>". A returning account keeps the name it has.

**Testing Apple.** Apple accepts only https return addresses on a real domain: no `localhost`, no
IP address. So Apple cannot be tried against `localhost:3000`. The options are:
- Try it on the live site right after a deploy. This is the simplest. The rest of the game does not
  depend on it.
- Or put a second return address on the Services ID for an https tunnel to your Mac (for example a
  LocalCan or similar public URL). Start the local server with
  `SWAYTRACE_PUBLIC_URL=https://<tunnel address>` and open the game through that address. Remove the
  extra return address afterwards.

Signing in on Apple's page lands back on the game with a normal page load. If it comes back with
"sign-in failed", the log line `apple login refused` says whether Apple refused the code or the
returned token did not pass the checks.

**Your own id.** Apple's id (`sub`, which looks like `001234.abcdef….0123`) is shown nowhere. Sign
in once, then read it from the server (below). The entry is `apple:<sub>`. The id is tied to your
team: a new Services ID under the same team keeps it.

### Rotating the Apple key

Apple allows at most 2 keys per primary App ID, so a rotation fits without a gap:

1. Create a new key (step 4) and download its `.p8`.
2. Copy it to the server, `chmod 600` it, and change `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY_PATH` in
   `swaytrace.env` to the new key.
3. Restart (`pm2 startOrReload … --update-env`) and sign in with Apple once to check it works.
4. Only then **Keys → old key → Revoke**, and delete the old `.p8` from the server.

Do the same straight away if a key file was ever exposed. Revoke the exposed key once the new one
works.

## The moderator list

Moderators can approve tracks at `https://cars.puhoy.net/admin`. List them in the settings file:

```
SWAYTRACE_ADMINS=discord:123456789012345678,google:109876543210987654321,apple:001234.abcdef0123456789.0123
```

- Each entry is `provider:id`, with the providers `discord`, `github`, `google` and `apple`.
  Separate entries with commas.
- A bare number, with no `provider:` in front, still means a Discord id. Older settings in
  `ADMIN_DISCORD_IDS` keep working, and both lists are read.
- An entry only ever matches its own provider. A GitHub account whose id happens to equal your
  Discord id is not a moderator.
- Accounts are per provider: signing in with Google and with Discord gives two separate accounts.
  To moderate from both, list both.

### Finding an id after signing in

Sign in on the site with that provider once, then on the server:

```bash
cd ~/code/swaytrace && node -e "
const db = new (require('better-sqlite3'))(require('os').homedir() + '/.swaytrace/accounts.db', { readonly: true });
for (const r of db.prepare('SELECT provider, providerUserId, displayName, createdAt FROM accounts ORDER BY createdAt DESC LIMIT 10').all())
  console.log(r.provider + ':' + r.providerUserId, ' ', r.displayName, ' ', new Date(r.createdAt).toISOString());
"
```

Find your name and the time you signed in, and copy the `provider:id` from that line into
`SWAYTRACE_ADMINS`. Restart. `/auth/me` then shows `"admin":true` for that account.

## All settings at a glance

| Setting | For |
|---|---|
| `SWAYTRACE_AUTH_SECRET` | always (production refuses to start without it) |
| `SWAYTRACE_PUBLIC_URL` | the return addresses (`https://cars.puhoy.net`) |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Discord |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google |
| `APPLE_TEAM_ID`, `APPLE_SERVICES_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY_PATH` (or `APPLE_PRIVATE_KEY`) | Apple |
| `SWAYTRACE_ADMINS` (and the older `ADMIN_DISCORD_IDS`) | moderators |

The other server settings (ports, rate limits, data folder) are listed in `agent-docs/DEPLOY.md`.
