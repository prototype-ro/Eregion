# Going live

One machine running docker compose: Caddy (HTTPS) in front of the site, the API and Postgres. Rate limit counts live
in the database, so more API instances can run behind the proxy later if one is not enough.

Two ways to run it:

- **One machine** runs everything (`docker compose --profile app`). The steps below, from "Before the first deploy".
- **Free hosting**: the site on Vercel, the API on Render (`render.yaml`), the database and uploaded art on Supabase,
  all on free plans. See "Free hosting" at the end.

## Before the first deploy

1. A server with Docker (2 GB of memory is enough to start) and a domain whose DNS points at it. Open ports 80 and
   443 only.
2. A mail provider that speaks SMTP (Postmark, Mailgun, Amazon SES, Resend...). The API will not start in
   production without one: confirming an email and resetting a password depend on it.
3. Fill in who runs the site in `frontend/src/lib/site.ts` (operator name, contact email). The privacy policy and
   terms show a "Draft" warning until you do.
4. A `.env` next to `docker-compose.yml` (never committed):

   ```bash
   EREGION_DOMAIN=eregion.example
   EREGION_PUBLIC_URL=https://eregion.example
   EREGION_JWT_SECRET=...            # openssl rand -base64 48
   EREGION_DB_PASSWORD=...           # openssl rand -base64 24
   SPRING_MAIL_HOST=smtp.example.com
   SPRING_MAIL_PORT=587
   SPRING_MAIL_USERNAME=...
   SPRING_MAIL_PASSWORD=...
   EREGION_MAIL_FROM=Eregion <no-reply@eregion.example>
   EREGION_MODERATION_EMAIL=you@example.com   # every deck report is sent here
   # EREGION_ASSISTANT_ENABLED stays off when deployed: the art prompt and lore assistant runs
   # Claude Code on a personal Claude subscription, for local single-user use only
   ```

   The database password is read when the database volume is first created. Set it before the first start, or
   change it inside Postgres as well.

## Deploy

```bash
git pull
docker compose --profile app up -d --build
docker compose ps        # db, backend, frontend and proxy should be "healthy" or "running"
```

On a new database the API fills the card catalog by itself: functional tags after 1 minute, bracket flags after 2,
Scryfall's bulk card file after 3. Searches answer from Scryfall directly until then. Give it about an hour before
announcing, and check `docker compose exec db psql -U eregion -d eregion -c "select * from app_sync_state"`.

After every deploy, try once by hand: sign up, receive the confirmation email, reset the password, import a list,
save two versions, compare them, publish, open the public page signed out.

## Backups

`deploy/backup.sh` writes a compressed dump and keeps 14 days of them. Run it nightly from cron and copy the backup
directory off the machine. The privacy policy promises that deleted data leaves backups within 30 days, so keep no
more than that.

Restore into a scratch database once before launch and time it:

```bash
docker compose exec -T db createdb -U eregion restore_check
docker compose exec -T db pg_restore -U eregion -d restore_check < /var/backups/eregion/eregion-<stamp>.dump
docker compose exec -T db dropdb -U eregion restore_check
```

Flyway has no down migrations: rolling back a release that changed the schema means restoring the dump taken before it.

### Uploaded art

Art lives in the database unless `EREGION_ART_STORE=s3` points it at a private bucket (see `.env.example`). Use the
bucket: art is most of the database today, so moving it makes every dump smaller and faster to restore. After
switching, a job moves the existing art 25 images a minute; `/admin` shows the database shrink as it goes (the dump
shrinks at once, the files on disk after `VACUUM FULL custom_printings`).

The dump no longer holds the art once it is in the bucket, so back the bucket up on its own, somewhere else: turn on
object versioning (or the provider's equivalent) and copy it to a second provider nightly, for example
`rclone sync r2:eregion-art b2:eregion-art-backup`. Expire old object versions after 30 days, as the privacy policy
promises for deleted data. A restored database points at objects by id (`art/<id>`), so a
restore needs the bucket copy from the same night or later.

## Watching it

- An outside uptime check (UptimeRobot, Better Stack...) on `https://<domain>/api/health` and `https://<domain>/`
  every minute, alerting you.
- Disk space on the server: the database holds uploaded art.
- `docker compose logs --since 1h backend` for errors. Each log line is one JSON object with a `requestId`; an error
  a player sees ends with "(reference xxxxxxxx)", the start of that id. Server logs hold email addresses of people who hit errors;
  the privacy policy says logs are kept up to 30 days, so rotate Docker's logs within that.

## Moderation

Reports are emailed to `EREGION_MODERATION_EMAIL` with the deck link. The accounts listed in `EREGION_ADMIN_EMAILS`
see a Moderation link at the top of the site (`/admin`): open reports with Take off Explore and Dismiss, finding an
account by email and disabling it (sign-in refused, sessions ended, public decks made private, nothing deleted), and
deleting a piece of uploaded art for a copyright claim. Every action is logged with who did it. Copyright claims
arrive at the contact address in the footer.

## Free hosting: Vercel, Supabase and Render

Nothing here costs money. The site runs on Vercel, the API on Render, and the database and uploaded art on Supabase.
The site gets an address like `eregiondecks.vercel.app`; the API has an address of its own that only the site uses. A
real domain can be added to Vercel later without changing anything else.

```
visitor -> eregiondecks.vercel.app (Vercel, cle1) -> /api/* -> eregion-api.onrender.com (Render, Ohio)
                                                               -> Supabase (us-east-2): Postgres and the art bucket
```

All three sit in the eastern United States, next to each other. The site's server code calls the API several times
for one page, and the API calls the database many times for one request, so those hops must be short; the one long
hop is from the visitor to Vercel. Keep every region below as written: a database in Sao Paulo with the API in
Ohio would make every page slow.

### 1. Database and art (Supabase, free)

1. Create a project at supabase.com, region **East US (Ohio)**. Keep the database password it asks for.
2. **Turn off the Data API** in the project's Data API settings. Supabase serves every table in the `public` schema
   through a REST API, reachable with the project's public key, for apps whose browser talks to the database.
   Eregion never does, and its tables hold email addresses and password hashes. The migrations also take every right
   on the tables away from the roles that API uses (`V28_19`), so this is a second lock, not the only one. After the
   first deploy, Supabase's Security Advisor may still list "RLS disabled" on the tables: with the Data API off and
   those rights gone, nothing reaches them that way.
3. **Connect**, then **Session pooler**. Note the host (`aws-1-us-east-2.pooler.supabase.com` or similar) and the
   user (`postgres.<project ref>`). Use the session pooler, not the others: the direct connection is IPv6 only on the
   free plan and Render cannot reach it, and the transaction pooler (port 6543) does not keep one database connection
   per app connection, which the scheduled jobs' locks need.
4. **Storage**, new bucket `eregion-art`, **private**. In Storage's S3 settings, note the endpoint and create an
   access key (key id and secret).

Free plan limits, on the project's Usage page: 500 MB of database, 1 GB of files, 5 GB of egress a month. With the
whole card catalog and no players yet the database is about 50 MB. Egress
counts everything the API reads from the database and every image it serves, so watch it first. A free project with
too little activity in a week is paused; the API's daily jobs keep it busy while the API is awake (step 2.4).

### 2. The API (Render, free)

1. Sign in at render.com with GitHub. **New**, **Blueprint**, and pick this repository: Render reads `render.yaml`.
2. It asks for the values that are not in the file:
   - `EREGION_DB_URL` = `jdbc:postgresql://<pooler host>:5432/postgres?sslmode=require`
   - `EREGION_DB_USER` = `postgres.<project ref>`, `EREGION_DB_PASSWORD` = the database password
   - `EREGION_PROXY_SECRET` = `openssl rand -hex 32`; the same value goes into Vercel
   - `SPRING_MAIL_*` and `EREGION_MAIL_FROM` (step 3), `EREGION_MODERATION_EMAIL`, `EREGION_ADMIN_EMAILS`
   - `EREGION_ART_S3_ENDPOINT`, `EREGION_ART_S3_ACCESS_KEY`, `EREGION_ART_S3_SECRET_KEY` from Supabase Storage

   The JWT secret is generated by Render. If the name `eregion-api` is taken, Render adds a suffix to the address:
   use the address it shows wherever this guide says `eregion-api.onrender.com`.
3. The first deploy builds the image (several minutes), then the API creates the tables on Supabase and fills the
   card catalog as on any new database (see "Deploy" above). Check it:

   ```bash
   curl -s https://eregion-api.onrender.com/api/health                                    # {"status":"ok"}
   curl -s -o /dev/null -w "%{http_code}\n" https://eregion-api.onrender.com/api/explore  # 404: no secret, as it should be
   ```

   With `EREGION_PROXY_SECRET` set, the API answers only requests that carry it, so nobody can skip the site and its
   limits. Only `/api/health` stays open, for Render's health check and the uptime monitor.
4. **Keep it awake.** A free instance stops after 15 minutes without requests and takes about two minutes to start
   again, and while it sleeps the scheduled jobs (catalog, prices) do not run and Supabase sees no activity. Add a free
   uptime monitor (UptimeRobot, Better Stack...) on `https://eregion-api.onrender.com/api/health` every 5 minutes; it
   doubles as the alert when the API is down. One instance awake all month uses about 744 of the 750 free hours a
   Render workspace gets, so run nothing else on Render's free plan.

A free instance has 512 MB of memory and a tenth of a CPU. `render.yaml` sizes Java for that, with a fixed 256 MB
heap. At that size the API starts in about 110 seconds and peaked at about 365 MB while filling the card catalog on a
new database. Logs are in the service's **Logs** tab, one JSON object per line as described in "Watching it".

### 3. Email (Brevo, free)

Render's free plan blocks outgoing mail on ports 25, 465 and 587, so a mail provider that also listens on another
port is needed. Brevo's free plan sends 300 emails a day and listens on 2525, which `render.yaml` already uses.

1. Sign up at brevo.com. Under **Senders**, add the site's address (for example a Gmail account made for the site)
   and confirm it with the code Brevo emails to it. Brevo may send mail from a free address such as Gmail under its
   own domain, so it does not land in spam.
2. **SMTP & API**, **SMTP**: note the **Login** (`…@smtp-brevo.com`) and click **Generate SMTP key** (shown once).
3. In Render: `SPRING_MAIL_HOST=smtp-relay.brevo.com`, `SPRING_MAIL_USERNAME=` the login, `SPRING_MAIL_PASSWORD=`
   the key, `EREGION_MAIL_FROM=Eregion <the-site@gmail.com>`.

The API always sends mail over STARTTLS and gives up on an unreachable mail server after 10 seconds.

### 4. The site (Vercel, free)

1. Import the repository at vercel.com (the free Hobby plan).
2. **Root Directory**: `frontend`. Vercel finds Next.js by itself; `frontend/vercel.json` runs the server code in
   Cleveland (cle1), next to the API.
3. **Environment variables**:
   - `BACKEND_URL` = `https://eregion-api.onrender.com`
   - `EREGION_PROXY_SECRET` = the same value as on Render
   - `SITE_URL` = `https://eregiondecks.vercel.app` (the address Vercel gives the project; rename it in the project's
     Domains settings). If it differs, change `EREGION_PUBLIC_URL` and `EREGION_CORS_ORIGINS` on Render to match.
4. Deploy, open the site, and run the hand check from "Deploy" above: sign up, the confirmation email, a password
   reset, import a list, save two versions, compare them, publish, open the public page signed out.

Vercel's free plan is for non-commercial use: keep `donateUrl` in `frontend/src/lib/site.ts` empty while on it.
Custom art uploads are capped at 10 MB, but Vercel passes on at most 4.5 MB per request: on Vercel, art between 4.5 and
10 MB is refused before it reaches the API.

### 5. Backups

Do not count on the free plan's own backups. Run `deploy/backup.sh` against Supabase from any computer with Docker,
your own included, nightly from cron or by hand:

```bash
export EREGION_BACKUP_DB_URL='postgresql://postgres.<ref>:<password>@<pooler host>:5432/postgres?sslmode=require'
BACKUP_DIR=~/eregion-backups deploy/backup.sh
```

Characters such as `@`, `:` or `/` in the password must be percent-encoded in that address. The dump holds the app's
tables only, not Supabase's own schemas, so it restores into any Postgres 17, such as the local `docker compose` one.
Drop the new database's empty `public` schema first; the dump brings its own:

```bash
docker compose exec -T db createdb -U eregion restore_check
docker compose exec -T db psql -U eregion -d restore_check -c 'DROP SCHEMA public'
docker compose exec -T db pg_restore -U eregion -d restore_check --no-owner < ~/eregion-backups/eregion-<stamp>.dump
```

Art is in the bucket, not in the dump: copy the bucket too, for example with
`rclone sync` from Supabase's S3 endpoint to a folder next to the dumps, and keep 30 days at most, as the privacy
policy promises for deleted data.

### Another way: the API on a machine of its own

Any machine with Docker can take Render's place: `docker compose --profile api up -d --build` runs the API, Postgres
and Caddy (`deploy/Caddyfile.api`), which gets an HTTPS certificate for `EREGION_API_DOMAIN` (a free DuckDNS name
works). Open ports 80 and 443, put the same settings as on Render in a `.env` (see `.env.example`), and set Vercel's
`BACKEND_URL` to `https://<EREGION_API_DOMAIN>`. The database then lives on that machine: back it up with
`deploy/backup.sh` as in "Backups" above.
