# Student Research Topic and Project Repository

The existing React/Vite + Express + Supabase application now supports a centralized server model. In production, Express serves the built frontend and its `/api` endpoints from one LAN port. Supabase Postgres and Storage remain the centralized database/file service; only the backend holds its secret key.

## Network architecture

```mermaid
flowchart LR
  C1[Student / Researcher browser]
  C2[Faculty / Admin browser]
  S[ResearchHub server\nExpress + built React\nLAN TCP 4000]
  DB[(Supabase Auth + Postgres + Storage)]
  C1 -->|HTTP on trusted LAN| S
  C2 -->|HTTP on trusted LAN| S
  S -->|HTTPS outbound| DB
```

Browsers use the server's private IP. They do not connect directly to Supabase and do not need Node.js installed. The server makes the Supabase requests using values in `server/.env`.

## One-time server configuration

1. Reserve a private LAN IP for the server in the router's DHCP reservation page. This keeps the server address stable. Choose an unused address in the router's LAN range; do not guess a static IP or gateway.
2. Find the current address in PowerShell:

   ```powershell
   ipconfig
   ```

   Find the active Ethernet/Wi-Fi adapter's **IPv4 Address** (example `192.168.1.50`). Use your actual address below.
3. Copy `server/.env.example` to `server/.env`. Keep the existing Supabase values private. Set:

   ```env
   PORT=4000
   HOST=0.0.0.0
   AUTH_REDIRECT_URL=http://192.168.1.50:4000
   ```

   Replace `192.168.1.50` with the reserved server IP. In Supabase **Authentication → URL Configuration**, set the Site URL to the same URL and add it to allowed Redirect URLs. For public deployment, use the final HTTPS domain instead.

## Run as the centralized LAN server

On the server PC, in the project root:

```powershell
npm install
npm --prefix client install
npm --prefix server install
npm run build
npm start
```

The server should report `ResearchHub listening on 0.0.0.0:4000 (frontend bundle enabled)`. If you see `frontend bundle enabled` missing, run `npm run build` first. Keep this terminal/process running while clients use the app.

On other computers connected to the same trusted LAN, open:

```text
http://192.168.1.50:4000
```

Replace the sample IP with the server's reserved IPv4 address. Users sign in with their own accounts; topic changes are stored centrally in Supabase and become available to all users on refresh.

## Windows Firewall

Run PowerShell **as Administrator** on the server PC. For production/server mode, allow the application port only from the local subnet and only on the Private network profile:

```powershell
New-NetFirewallRule -DisplayName "ResearchHub LAN TCP 4000" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 4000 -RemoteAddress LocalSubnet -Profile Private
```

For development mode only, Vite uses port 5173 and the API uses 4000. To test from other LAN computers, add a temporary rule for Vite:

```powershell
New-NetFirewallRule -DisplayName "ResearchHub Vite LAN TCP 5173" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 5173 -RemoteAddress LocalSubnet -Profile Private
```

Remove the development rule after testing:

```powershell
Remove-NetFirewallRule -DisplayName "ResearchHub Vite LAN TCP 5173"
```

Do not add a router port-forward for 4000 or 5173. The production rule is limited to `LocalSubnet`; Microsoft documents inbound firewall rules and the `New-NetFirewallRule` command in its [Windows Firewall guidance](https://learn.microsoft.com/en-us/powershell/module/netsecurity/new-netfirewallrule).

## Development mode and port roles

From the project root, run `npm run dev`. Vite serves the developer frontend on `5173` and Express serves APIs on `4000`. The Vite dev server is bound to `0.0.0.0` for LAN testing and is **not** the production server. Vite is configured to fail rather than silently switch to 5174 if 5173 is occupied. Official [Vite server options](https://vite.dev/config/server-options) describe LAN binding and proxy behavior.

For a multi-computer LAN demo in development, use `http://<server-private-ip>:5173` and keep both processes running. For normal shared use, prefer the production build on port 4000.

## LAN connection checks

1. On the server, verify the app is running and open `http://localhost:4000/api/health`. A healthy response includes `"status":"ok"` and `"database":"connected"`.
2. On a client PC on the same LAN, run:

   ```powershell
   Test-NetConnection 192.168.1.50 -Port 4000
   ```

   `TcpTestSucceeded` should be `True`. Replace the sample IP.
3. On that client, open `http://192.168.1.50:4000/api/health`, then `http://192.168.1.50:4000`.
4. Sign in on two separate computers, add/update a topic on one, and refresh the other to confirm the shared record is present.
5. If connection fails, check the server IP, that both devices are on the same LAN/VPN, the server process is still running, the Windows network profile is Private, and the firewall rule is enabled. Do not disable the firewall as a workaround.

## Secure remote internet access

For remote users, use a private VPN (such as an organization-managed WireGuard/Tailscale network) or deploy behind a managed reverse proxy/platform with HTTPS. Do **not** expose this development server by forwarding ports on a home router. For public hosting, terminate TLS at the proxy/platform, allow only HTTPS from the Internet, keep the Supabase secret key server-side, and update Supabase Site URL/Redirect URLs to the final HTTPS hostname. If Express is behind a proxy, configure `trust proxy` only for the exact proxy topology; Express warns against blindly trusting forwarded headers in its [proxy guidance](https://expressjs.com/en/guide/behind-proxies/).

## Accounts and roles

- Public sign-up supports Student and Researcher. Supabase Auth stores password hashes; the app does not store plain passwords.
- Faculty Adviser and Administrator roles are assigned by an administrator.
- The one-time admin bootstrap token belongs only in `server/.env` and must be removed after initial admin setup.
- Never commit or share `server/.env`. If a Supabase secret key is exposed, rotate it in Supabase and update the server environment.

## Automatic backups and recovery

The backup worker is part of the Express server. With the required values set in `server/.env`, it takes a real PostgreSQL custom-format dump and a copy of every object in the private `research-abstracts` Supabase Storage bucket. It encrypts each database/object file with AES-256-GCM. Backup metadata and activity logs contain actual completed or failed operations only. The archive folder is never served by Express.

Supabase platform daily backups are also available on paid plans; Pro currently retains seven days. Supabase platform backups cover database/Auth state but not the bytes of Storage objects, so this app’s off-site copy includes the abstract objects too. If using the free plan, the app worker is the scheduled backup path. Do not rely on a laptop that is normally shut down: run the backend continuously as a Windows service or on an always-on server.

### One-time install and configuration

1. Install PostgreSQL client tools on the machine running the backend. On Windows, install PostgreSQL (the server component is optional) and ensure `pg_dump.exe` and `pg_restore.exe` are on `PATH`. Confirm with `pg_dump --version` and `pg_restore --version`. Or set `PG_DUMP_PATH` and `PG_RESTORE_PATH` in `server/.env`.
2. In Supabase **Project Settings → Database**, get/reset the database password. In the project **Connect** dialog, copy the direct Postgres connection URI (or session pooler URI if direct IPv6 access is unavailable). Put it in `DATABASE_URL` in `server/.env`; percent-encode reserved characters in the password. Do not paste this URI into chat or commit `.env`.
3. Choose a private backup folder on a different disk or secured network share, for example `E:\ResearchHubBackups` or a protected NAS path. Set it as `BACKUP_DIR`. Do not put it under `client/public`, `client/dist`, or the repository. Restrict the folder ACL to the Windows service account and administrators.
4. Generate the encryption key locally in PowerShell:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   Set the output as `BACKUP_ENCRYPTION_KEY`. Store a second copy in a password manager or offline secrets vault **separate from the backup drive**. Without this key, encrypted backups cannot be read.
5. Keep `BACKUP_RETENTION=7`. The scheduled daily sets are pruned to the newest seven after a successful scheduled backup. Manual and pre-restore safety backups are retained separately.
6. Choose one scheduler:
   - For an always-on server, leave `BACKUP_SCHEDULE_MODE` unset and start the backend (`npm run dev` while developing or `npm start` in deployment). It runs shortly after startup if no recent scheduled snapshot exists, then every 24 hours.
   - On Windows, use Task Scheduler so the backup runs when the app server is stopped. Set `BACKUP_SCHEDULE_MODE=task-scheduler` in `server/.env` to disable the server timer. Create a daily trigger (repeat every 1 day), choose **Run whether user is logged on or not**, and set an action: Program `C:\Program Files\nodejs\node.exe`; arguments `src\backup-cli.js`; Start in `<project-folder>\server`. Use the Windows account that can access the protected backup destination. This task runs the real dump and updates the admin dashboard activity log.
7. Restart the backend after configuration. The admin dashboard reports missing configuration rather than claiming an empty backup is healthy.

Example values (replace placeholders locally; never commit them):

```env
DATABASE_URL=postgresql://postgres:ENCODED_PASSWORD@db.PROJECT_REF.supabase.co:5432/postgres
BACKUP_DIR=E:\ResearchHubBackups
BACKUP_ENCRYPTION_KEY=<64 hex characters generated locally>
BACKUP_RETENTION=7
BACKUP_SCHEDULE_MODE=task-scheduler
```

### Administrator dashboard

Sign in as an administrator and open **Backup management** on the Administrator dashboard. **Create backup now** runs the same verified dump plus Storage object copy as the scheduled job. The list displays only backup sets with a finished manifest, including their actual creation time, byte size, object count, and status. The activity log records actual backup and restore attempts and errors.

### Safe restore and restore drill

Restores are deliberately aimed at a **separate Supabase recovery/test project**. Create that project first and use its Postgres URL and server-only service role key. Set these values only in the backend `server/.env`:

```env
RESTORE_TARGET_DATABASE_URL=postgresql://postgres:ENCODED_TEST_PASSWORD@db.TEST_PROJECT_REF.supabase.co:5432/postgres
RESTORE_TARGET_SUPABASE_URL=https://TEST_PROJECT_REF.supabase.co
RESTORE_TARGET_SERVICE_ROLE_KEY=<test project server-only secret key>
```

The UI enables restore only after these settings are present. It requires the exact `RESTORE <backup-id>` confirmation, creates a new encrypted safety backup of the target database and target abstract bucket, then runs `pg_restore` on that target and uploads the abstract files. It validates that the target can query `public.topics` and logs the outcome. It refuses a target whose URL exactly matches production. Keep the recovery project isolated and never point this UI at production. Supabase manages some schemas; perform the restore drill against a disposable Supabase project first and inspect the result before relying on it as a recovery method.

For disaster recovery of a paid-plan Supabase project, Supabase’s **Restore to a new project** flow is the supported way to restore its physical backup including Auth user records. Supabase documents that Storage objects/settings are not copied; restore the saved objects separately. The application’s logical dump contains database schemas/data, while the encrypted object folder carries the Storage file bytes. Reconfigure Auth redirect URLs and project API keys after recovery. Do not restore a production database in place from this app.

### Backup verification procedure

1. Configure the source database, external backup folder, encryption key, and PostgreSQL tools; restart the API.
2. In the admin dashboard, click **Create backup now**. A completed list row must appear with a positive size and actual file count; inspect that the backup directory contains `database.dump.enc`, `manifest.enc`, `record.json`, and encrypted objects where abstracts exist.
3. Create a separate test Supabase project, configure the three `RESTORE_TARGET_*` settings, restart the API, and restore that row from the admin dashboard. Confirm the `restore` log says completed, the topics query is readable in the test project, and expected abstract files exist in the test bucket.
4. Confirm the source/production project remains unchanged. Keep the test project isolated, then delete it only after the drill is documented.
5. Leave the backend running until the next scheduled cycle; verify a second `scheduled` row is created after 24 hours. Confirm scheduled rows beyond seven are pruned while manual and safety snapshots remain.

A failure to install PostgreSQL tools, connect to the database, access Storage, or write to the off-site folder produces a failed activity entry and no completed backup row. Review the displayed/logged error, correct the relevant connection, permissions, network, or path, and retry manually.

## Final system testing and deployment report

This report separates checks that were actually observed from checks requiring the user’s live services. The backend previously returned `{"status":"ok","api":"ok","database":"connected"}` on this machine, and its frontend bundle returned HTTP 200. Those observations do not establish the results below for the current backup changes.

| Test case | Procedure | Expected output | Actual output | Result | Possible solution |
| --- | --- | --- | --- | --- | --- |
| Topic management | Create/edit/delete a topic using authorized accounts | Rows persist and authorization is enforced | Not re-run in this final pass | Not tested | Start the app and verify each role on Supabase data |
| Search and filters | Search title/keywords and filter field/year/status | Matching persisted topics only | Not re-run in this final pass | Not tested | Check backend `/api/topics` response and field values |
| Registration/login | Register and sign in with confirmed accounts | Supabase Auth session and profile | Not re-run in this final pass | Not tested | Check Auth email confirmation and browser/API errors |
| Role access | Call admin API as a student, then as admin | Student gets 403; admin gets data | Not re-run in this final pass | Not tested | Verify profile role and authorization response |
| Client/server | Start updated server and request its health/admin endpoints | UI loads, DB healthy, admin access protected | Updated server started on port 4001; backup route returned HTTP 401 without a session. Health returned HTTP 503 `database unavailable` after Supabase fetch failed. Existing server on port 4000 separately returned connected but is an older process. | Partial; auth guard passed, database connectivity failed on updated instance | Restart the updated backend on a machine with outbound Supabase access and verify admin routes with an admin session |
| LAN access | Open the server private IP from a second device | Page and API load across LAN | Not retested in this pass | Not tested | Check server IP, Private firewall rule, and router client isolation |
| HTTPS/TLS | Access a deployed HTTPS hostname and inspect certificate | Valid TLS, HTTP redirects to HTTPS | No public hostname/certificate available here | Not tested | Deploy behind managed TLS reverse proxy; do not expose dev Vite server |
| Database connection | GET `/api/health` on updated backend | `database: connected` | Updated backend on port 4001 returned `database: unavailable`; the older running port 4000 instance returned `database: connected` | Fail on updated instance; pass only on prior instance | Restart on the host with valid Supabase configuration and outbound access, then repeat |
| Automatic backup | Keep configured backend up for 24 hours | A scheduled encrypted backup row and files | Not run: PostgreSQL tools, `DATABASE_URL`, backup path, and encryption key are not configured here | Not tested | Complete backup setup above and inspect activity log |
| Manual backup | Use admin **Create backup now** | Completed manifest after dump and Storage copy | Not run: required backup configuration is absent | Not tested | Configure prerequisites, then run once |
| Restore drill | Restore into separate test Supabase project | Safety snapshot, restored topics/Auth data and abstracts in test project | Not run: no test project credentials configured | Not tested | Configure target project and run the documented restore drill |

### Local network deployment

Build the existing frontend and start the Express server from the project root:

```powershell
npm install
npm run build
npm start
```

Keep `PORT=4000` and `HOST=0.0.0.0`. Reserve the server computer’s LAN IP in the router, allow inbound TCP 4000 on the Windows **Private** profile, and have other devices open `http://<server-LAN-IP>:4000`. The server must stay powered on for automatic jobs. Keep TCP 4000 off the public internet; Supabase Postgres traffic is outbound from the server.

### Online deployment preparation

Deploy the Express server and built `client/dist` together on an always-on host. Set the required Supabase, backup, and restore secrets as host environment secrets; configure a private persistent disk or encrypted mounted object store for `BACKUP_DIR`; preserve the encryption key separately. Put a reverse proxy or managed platform TLS in front of Express, redirect HTTP to HTTPS, expose only TCP 443 publicly, and restrict administrative access. Configure Supabase Auth’s site URL and redirect allow-list to the public HTTPS origin. Confirm host restarts do not erase the backup volume and that backups run independently of the developer laptop. Complete the test-project restore drill before production release.

## Password reset

The sign-in page includes **Forgot password?**. It requests a Supabase Auth recovery email, then the recovery link opens the new-password form. The backend only changes the password for the user identified by the valid Supabase recovery access token; passwords remain managed and hashed by Supabase Auth. Reset requests use a generic response so the page does not reveal whether an email is registered.

For local development, `server/.env` uses:

```env
AUTH_PASSWORD_RESET_REDIRECT_URL=http://localhost:5173
```

In Supabase Dashboard, open **Authentication → URL Configuration** and add the matching redirect URL to the allowed Redirect URLs, for example `http://localhost:5173/**`. For a LAN app use the server's LAN origin; for deployment use the HTTPS site origin. Set the exact same origin in `AUTH_PASSWORD_RESET_REDIRECT_URL` and restart the backend. The user must open the recovery link on a device where that configured site is reachable. Do not put a service-role key in the frontend.

## Deploy the application to Vercel

This repository deploys as two Vercel projects because the React client and Express API have separate build/runtime settings. Vercel runs Express as a serverless function; it does not provide a continuously running server. The client uses `VITE_API_BASE_URL` to call the API project. The Express middleware allows only origins listed in `CORS_ALLOWED_ORIGINS`.

### Important backup limitation

The current backup implementation uses `pg_dump`, a local encrypted backup directory, and an in-process 24-hour timer. These are not durable or reliable inside Vercel Functions: their filesystem is read-only except temporary `/tmp` storage and functions can scale to zero. The app therefore disables file-based backup and restore routes on Vercel and does not start the in-process scheduler there. The admin page will show this limitation. Keep backups on a separate persistent worker with secure remote storage, or use an appropriate Supabase-managed backup plan; do not configure `/tmp` as if it were permanent backup storage.

### 1. Prepare credentials and source control

1. Rotate any Supabase secret/service-role key or database password that appeared in screenshots, logs, or chat attachments. Do not commit `.env` files.
2. Put the source in a private Git repository (or use the Vercel CLI from the local project folders). Confirm `.gitignore` excludes all local environment files.
3. Use a production Supabase project and confirm its schema, Auth, and private `research-abstracts` Storage bucket are ready.

### 2. Deploy the API project

Create a Vercel project with **Root Directory** set to `server`. Vercel detects the Express app at `src/index.js`. Add these variables under **Settings → Environment Variables** for Production (and Preview only if needed):

- `SUPABASE_URL` — project URL.
- `SUPABASE_SERVICE_ROLE_KEY` — server-only Supabase secret key; never add a `VITE_` prefix.
- `SUPABASE_ANON_KEY` — Supabase publishable/anon key used by server-side Auth calls.
- `CORS_ALLOWED_ORIGINS` — exact HTTPS origin of the frontend, such as `https://your-frontend.vercel.app`.
- `AUTH_REDIRECT_URL` and `AUTH_PASSWORD_RESET_REDIRECT_URL` — exact HTTPS frontend origin.

Do not add local `PORT`, `HOST`, `BACKUP_DIR`, `PG_DUMP_PATH`, or restore secrets to this Vercel project. Deploy a Preview first, then note the API deployment URL.

### 3. Deploy the frontend project

Create a second Vercel project from the same repository with **Root Directory** set to `client`. Keep the Vite build command `npm run build` and output directory `dist`. Add `VITE_API_BASE_URL` as the API deployment origin, for example `https://your-api.vercel.app` (no trailing slash). Deploy, then test login and role dashboards on the preview URL. The client includes a rewrite to `index.html` so direct visits to dashboard paths load the SPA.

After the production frontend URL is known, update the API project's `CORS_ALLOWED_ORIGINS`, `AUTH_REDIRECT_URL`, and `AUTH_PASSWORD_RESET_REDIRECT_URL`, then redeploy the API. In Supabase Dashboard → **Authentication → URL Configuration**, set the Site URL to the frontend HTTPS origin and add that origin plus `/**` to allowed redirect URLs. Redeploy the frontend if its API URL changes. Vercel environment-variable changes require a new deployment.

### 4. Verify before sharing

Open `https://<api-domain>/api/health` and expect `status: ok` and `database: connected`. On the HTTPS frontend, test sign-in, password reset, role assignment, topic search/creation, and abstract links with student and admin accounts. Never share a Vercel deployment until those checks pass. Test a Preview deployment first; a successful build alone does not prove Supabase connectivity.

### Deploy with Vercel CLI (no Git remote required)

After rotating the exposed Supabase secret key, install and sign into the Vercel CLI:

```powershell
npm install --global vercel
vercel login
```

Deploy the API first from the server folder:

```powershell
Set-Location C:\Users\mikko\Documents\Codex\2026-11-13\can-x20\server
vercel
```

Create a new Vercel project when prompted. Add the API environment variables in that project’s Vercel Settings (do not put secrets in commands or source files), then redeploy with `vercel --prod`. Copy the API’s public HTTPS origin.

Deploy the client as a separate project:

```powershell
Set-Location C:\Users\mikko\Documents\Codex\2026-11-13\can-x20\client
vercel
```

In that client project’s Vercel Settings, add `VITE_API_BASE_URL` with the API origin, then run `vercel --prod`. Copy the client’s production HTTPS origin. Add that origin to the API project’s `CORS_ALLOWED_ORIGINS`, `AUTH_REDIRECT_URL`, and `AUTH_PASSWORD_RESET_REDIRECT_URL`; redeploy the API, then test both URLs. Set the production frontend URL in Supabase Auth URL Configuration as described above.
