# Eregion on the Windows PC, behind free Cloudflare quick tunnels (draft)

Everything runs in Docker on the PC: Postgres, MinIO (art store), the API, the site, the XMage
engine and the play bridge. Two cloudflared containers open free quick tunnels, one to the site
and one to the bridge's WebSocket. No Cloudflare account, no domain, no open router port.

A quick tunnel gets a new random `https://<name>.trycloudflare.com` address every time its
container starts. Nothing has to be rebuilt or restarted when that happens:

| Who needs an address | Where it comes from now |
| --- | --- |
| Players' browsers, the site | the site tunnel's address; share it by hand (see step 7) |
| Links in emails (verify, reset, digest, reports) | backend reads the site tunnel's metrics every 15 s (`EREGION_SITE_TUNNEL_METRICS`) |
| API's accepted origins (CORS and the cookie same-origin check) | the same: the current site tunnel address is accepted next to `EREGION_CORS_ORIGINS` |
| Sitemap and robots file | the address the request came in on (`SITE_URL` left unset) |
| Browsers' game socket | the bridge reads its own tunnel's metrics, announces it to the API (`PUT /api/play/bridge/address`), the API sends it with each ticket |
| Bridge's allowed page origin | the bridge reads the site tunnel's metrics (`EREGION_SITE_TUNNEL_METRICS`) next to `BRIDGE_ALLOWED_ORIGIN` |

Every address taken from a tunnel must be `https` on `*.trycloudflare.com` (or a host listed in
`EREGION_SITE_HOSTS` / `EREGION_PLAY_BRIDGE_HOSTS`, for a fixed domain later).

Settings that used to hold the public address, and what happens to them here:

- `EREGION_PUBLIC_URL` (backend): only the fallback until the site tunnel has an address. Set to `http://localhost:3000`.
- `EREGION_CORS_ORIGINS` (backend): fixed origins only; `http://localhost:3000` for the owner on the PC.
- `SITE_URL` (site): left unset; set it only for a fixed domain.
- `NEXT_PUBLIC_PLAY_BRIDGE_URL` (site, baked at build): not needed any more; leave unset.
- `BRIDGE_ALLOWED_ORIGIN` (bridge): fixed origins only; the site tunnel is added at run time.
- `EREGION_PLAY_PUBLIC_URL` (bridge): not used here (the bridge reads its tunnel's metrics).
- Login cookie: no domain is set, so it belongs to whatever host the site is on. A new site
  address means players sign in again (the old address's cookie is not sent to the new one).
- Render, Vercel and Supabase settings (`render.yaml`, `docs/deploy.md`, `EREGION_PROXY_SECRET`)
  are not used on the PC. `EREGION_PROXY_SECRET` stays unset: the site and the API are in the same
  Docker network and the API port is not published.

## Steps (Windows session, PowerShell)

1. Folders. `C:\eregion-server\src` holds a clone of the repository at the branch to run;
   `C:\eregion-server\secrets` holds one file per secret; `C:\eregion-server\pc` gets a copy of
   this folder's `docker-compose.yml`.

2. Secrets. Write each file once, with no trailing newline. For random values:

   ```powershell
   $dir = "C:\eregion-server\secrets"
   New-Item -ItemType Directory -Force $dir | Out-Null
   function New-Secret($name) {
     $bytes = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
     Set-Content -NoNewline -Encoding ascii -Path "$dir\$name" -Value ([Convert]::ToBase64String($bytes))
   }
   "EREGION_DB_PASSWORD","EREGION_JWT_SECRET","EREGION_PLAY_TICKET_SECRET","EREGION_PLAY_BRIDGE_SECRET","MINIO_ROOT_PASSWORD" | ForEach-Object { New-Secret $_ }
   Set-Content -NoNewline -Encoding ascii -Path "$dir\MINIO_ROOT_USER" -Value "eregion"
   Set-Content -NoNewline -Encoding ascii -Path "$dir\SPRING_MAIL_PASSWORD" -Value "<the mail provider's SMTP password>"
   ```

   If an existing Postgres volume already has data, `EREGION_DB_PASSWORD` must be its current
   password, not a new one. The four EREGION secrets must all differ (the API checks).

3. Fill in the two `FILL IN` services in `docker-compose.yml` (`engine`, `bridge`) from the
   existing `C:\eregion-server\play\docker-compose.yml`: image or build, volumes, command. Keep
   the environment shown in the draft for `bridge`. Or set `XMAGE_IMAGE` and `BRIDGE_IMAGE` in a
   `.env` next to the compose file if the images are all that is needed. If the existing Postgres
   volume has another name, use it (as an `external: true` volume) instead of `eregion-pgdata`.

4. Mail settings (not secret) in `C:\eregion-server\pc\.env`: `SPRING_MAIL_HOST`,
   `SPRING_MAIL_PORT`, `SPRING_MAIL_USERNAME`, `EREGION_MAIL_FROM`, and optionally
   `EREGION_ADMIN_EMAILS`, `EREGION_MODERATION_EMAIL`.

5. Stop the old play stack so ports and tunnels do not clash:
   `docker compose -f C:\eregion-server\play\docker-compose.yml down` (volumes are kept).

6. Start: `cd C:\eregion-server\pc; docker compose up -d --build`. The first build takes a while.

7. The current addresses:

   ```powershell
   (Invoke-RestMethod http://127.0.0.1:20241/quicktunnel).hostname   # the site: share https://<this>
   (Invoke-RestMethod http://127.0.0.1:20242/quicktunnel).hostname   # the bridge (players never type it)
   docker compose logs backend | Select-String "public address"      # backend saw both
   docker compose logs bridge  | Select-String "public address|site origin"
   ```

8. Check: open `https://<site>.trycloudflare.com`, sign up (the email link should point at the
   same address), start a lobby with two players and open the table; the browser's socket goes
   to `wss://<bridge>.trycloudflare.com/ws`.

After a reboot Docker starts everything again (`unless-stopped`); both tunnels come back with
new addresses within about a minute, and step 7 shows them.

## Not checked yet

- Nothing here has run on the PC. `docker compose config` passes on a Mac with placeholder images.
- `MINIO_ROOT_USER_FILE` / `MINIO_ROOT_PASSWORD_FILE` and Spring's `configtree` reading files
  without trailing newlines are as documented upstream, not tried here.
- That cloudflared passes the visitor's `Host` to the site (used for the sitemap) is expected
  but not seen.
- Visitor IPs for rate limits: with `EREGION_TRUST_PROXY=true` the API trusts one
  `X-Forwarded-For` hop; behind cloudflared plus the site's proxy, check in the API log that
  different visitors get different addresses.
- Quick tunnels are meant for testing: Cloudflare gives no uptime promise and may limit them.
