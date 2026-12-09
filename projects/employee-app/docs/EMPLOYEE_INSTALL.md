# Open the employee test app

This release runs a responsive browser app with one authoritative SQLite database per environment. The reproducible local installation below uses one Windows or Linux computer; phones and tablets use its authenticated HTTPS service over the shop's private LAN. A separately provisioned owner-private Sites project can supply managed test access after deployment verification. No app-store release, cloud subscription purchase or live shop cutover is performed by these installation steps.

Use Node **22.16 or later within Node 22** and the checked-in dependency lock. Run commands from `projects/employee-app`. Install Node 22 from the official installer on Windows, or a pinned Node 22 distribution on Linux. `node --version` must report `v22.x`. Run `npm ci` before starting. In this managed workspace the verified executable is `/home/agent/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin/node`; use that full executable path if `node` points to Node 24.

## Create a private synthetic runtime

Linux in this managed workspace, from the app directory:

```sh
node scripts/setup-employee-test.mjs --runtime-root /workspace/ownertracker-employee-test-runtime --port 18879
node scripts/start-employee-test.mjs --runtime-root /workspace/ownertracker-employee-test-runtime
```

On an ordinary Linux computer without a writable `/workspace`, use `--runtime-root "$HOME/OwnerTrackerEmployeeTest"` in both commands instead. Keep this directory outside the source checkout. Substitute your chosen runtime consistently in all backup commands below.

Windows PowerShell, after checking out the app to a separate test folder:

```powershell
node scripts/setup-employee-test.mjs --runtime-root C:\OwnerTrackerEmployeeTest --port 18879
icacls C:\OwnerTrackerEmployeeTest /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F"
node scripts/start-employee-test.mjs --runtime-root C:\OwnerTrackerEmployeeTest
```

Open **http://127.0.0.1:18879/** on that computer. It redirects to the employee workspace. Confirm the prominent **TEST APP — NOT LIVE** banner before entering fictional information. The launcher remains running; Ctrl+C stops it. Restarting the same command preserves the test database and uploads.

Check `http://127.0.0.1:18879/health` for an HTTP 200 response with `ok:true` and `testMode:true`. A build or health response does not verify staff permissions, photo persistence or signing. From the source directory, `npm run check` checks JavaScript syntax and `npm test` runs the disposable regression suite; the full suite also invokes Bash scripts, so run it in Linux or an appropriately configured Windows development environment with Bash. Physical device tests and the separately documented browser QA remain distinct from these checks.

Setup prints paths, never passwords. Read `credentials.json` privately with your local editor, select one of `owner-test`, `frontdesk-test`, `tech-test`, or `other-tech-test`, and use its independently generated password. Treat the owner password as privileged. Never paste this file, `runtime.json`, keys, signatures, photos, backups, or browser cookies into chat or Git. Unix files are created with mode 0600 and directories 0700; Windows must use the ACL command above under the account running Node. The script refuses an existing runtime. For a clean scenario set create another new directory and port; there is no reset command that can target production.

The private runtime contains:

| File or directory | Purpose |
| --- | --- |
| `runtime.json` | Explicit test configuration and test-only keys |
| `credentials.json` | Four separate role credentials |
| `.employee-test-runtime.json` | Environment identity and generated-secret fingerprints |
| `scenario-guide.json` | Fictional work-order, vehicle and role IDs |
| `data/employee-test.sqlite` | Authoritative persistent database for this environment |
| `uploads/` | Private original photos, display copies and signed receipts |
| `backups/` | Private encrypted snapshots and isolated restore rehearsals |

Setup includes a returning customer with two machines, new intake, incomplete signature, declined repair, representative drop-off, waiting parts, failed-upload recovery exercise, QC failure, ready-but-unpaid, completed pickup, and an unrelated technician's job. Seeded scenario history is explicitly fictional; create a fresh intake to measure the full accepted workflow. A failed-upload exercise starts without a falsely saved image: choose an unsupported file, observe the failure, then retry a supported image.

## Optional owner-private Sites test origin

The separately provisioned private test project has one permitted canonical origin: `https://ownertracker-employee-test.coastliquidators.chatgpt.site`. Provision its independently stored runtime explicitly:

```sh
node scripts/setup-employee-test.mjs --runtime-root /workspace/ownertracker-employee-sites-test-runtime --port 18879 --public-base-url https://ownertracker-employee-test.coastliquidators.chatgpt.site
```

This records the exact permitted origin in the test marker and enables trusted-proxy handling; Node still binds only to loopback, and all sandbox/provider/path/credential restrictions remain active. Other public hosts, subdomains, ports, URL paths and query strings are rejected. This command prepares configuration only: the project must be deployed and its private access, persistent storage, proxy and native signing/upload workflow verified before its URL is reported as working. Use the owner's Sites access control and independently generated credentials; do not publish the private runtime files as site assets.

## Private HTTPS for phones and the signing tablet

The backend deliberately binds to loopback. Do not expose port 18879 or the database to the LAN or internet. Use Caddy on the **same computer**, with the included `deploy/employee-test.Caddyfile`. Download Caddy from its official site. Its internal CA is free and test-only; there is no public DNS or cloud hosting cost.

1. Find the server's stable private IPv4 address (`ipconfig` on Windows; `ip -4 addr` on Linux), for example `192.168.1.20`. Reserve this address in the router. Keep all pilot devices on the same private Wi-Fi; guest Wi-Fi may block access. A hostname such as `employee.test` works only when the router/local DNS resolves it to this address.
2. Stop Node. In the private `runtime.json`, change only `env.PUBLIC_BASE_URL` to `https://192.168.1.20` (substitute the actual address) and `env.TRUST_PROXY` to `"true"`. Keep `HOST` at `127.0.0.1` and keep all database, upload, backup, marker and secret values unchanged. Restart Node with the launcher.
3. Start Caddy. Linux:

   ```sh
   export EMPLOYEE_TEST_HOST=192.168.1.20
   export EMPLOYEE_TEST_PORT=18879
   caddy run --config deploy/employee-test.Caddyfile --adapter caddyfile
   ```

   Windows PowerShell:

   ```powershell
   $env:EMPLOYEE_TEST_HOST='192.168.1.20'
   $env:EMPLOYEE_TEST_PORT='18879'
   caddy run --config deploy/employee-test.Caddyfile --adapter caddyfile
   ```

   Binding port 443 can require an elevated Caddy process or the platform's service configuration. Run Node under its ordinary dedicated account. Allow inbound TCP 443 only from the private LAN in the host firewall; do not configure router port forwarding. On Windows an administrator can run `New-NetFirewallRule -DisplayName 'Employee test HTTPS private LAN' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 443 -RemoteAddress LocalSubnet -Profile Private`.
4. Caddy logs its application data directory. Locate only `pki/authorities/local/root.crt` inside it: normally `$HOME/.local/share/caddy/` on Linux and `%APPDATA%\Caddy\` on Windows when run interactively. A Caddy service uses its service account's data directory. Transfer **only root.crt** to each pilot device through a trusted private channel. Never transfer the CA private key or the runtime credentials together. Trust the certificate on Windows (`certutil -user -addstore Root root.crt`), on iPhone/iPad by installing the profile and enabling it under Settings → General → About → Certificate Trust Settings, and on Android under its security certificate settings. Android paths vary by manufacturer. Remove this test CA after the pilot.
5. Open `https://192.168.1.20/` on Windows, iPad, iPhone and Android. Confirm the browser shows a trusted certificate and the test banner. If it still warns, stop and correct certificate trust/hostname; do not use a click-through warning as the installation workflow. Log in with the device's named role. Add to Home Screen if offered; this shortcut is not offline storage.

An actual LAN address, firewall access, Caddy installation and trusted-device certificates must be supplied on the pilot network. This workspace cannot verify physical Windows/iPhone/iPad/Android access or install trust profiles. Automated browser emulation is separate evidence.

## Isolation, backups and restoration

The launcher loads only the generated runtime file and strips inherited provider credentials and `NODE_OPTIONS`; it never sources a source `.env`. Startup rejects live email/SMS/payment/signature/supplier/calendar/printer credentials, external webhook destinations, import switches, mismatched keys, linked paths, source-tree paths, production/review runtimes and a non-loopback backend. Cookies have an instance-specific name. Both feature flags default to false in the existing app; the generated test configuration explicitly enables both.

Sandbox communication previews accept only `.invalid` email addresses or reserved `+1…55501xx` test numbers, are kept in the database outbox, and report `sandbox_recorded`. They never report a real send, payment, supplier order or provider signature. Inspect the owner test outbox in the app/API at `/api/employee/test-outbox`. A customer-facing draft does not send anything; an explicit preview/send action is required and remains sandboxed.

Create an encrypted database + complete uploads backup and prove restoration into a separate directory:

```sh
node deploy/employee-test-maintenance.mjs backup --runtime-root /workspace/ownertracker-employee-test-runtime
node deploy/employee-test-maintenance.mjs restore-check --runtime-root /workspace/ownertracker-employee-test-runtime
```

On Windows substitute `C:\OwnerTrackerEmployeeTest`. `restore-check` uses the newest encrypted backup in this runtime, authenticates it with its independent backup key, validates checksums, restores to a new private directory, checks SQLite integrity and media hashes, and writes `restore-proof.json`; it cannot choose a live restoration target. To rehearse a particular retained snapshot, append `--backup ABSOLUTE_PATH_TO_ITS_OTB_FILE`; it must be in this runtime's `backups` directory. Stop new test writes during an acceptance snapshot so database records and files represent one completed workflow. Save a separate protected recovery copy of the runtime config/backup key and credentials: the encrypted data backup deliberately does not contain these secrets. Losing the backup key loses access to encrypted backups. Restore rehearsals contain decrypted private evidence; protect them like the database and include them in the approved retention review.

Automatic backup scheduling is **off by default** in the test runtime. Before staff pilot, schedule the exact backup command above at least daily using Windows Task Scheduler or a Linux user cron job with absolute executable/app/runtime paths. Retain 30 daily encrypted copies on a protected disk and a separately protected offline copy. A failed schedule, less than 20% free space, backup older than 24 hours, or missing restored receipt is a stop-and-escalate condition; check daily rather than assuming a scheduler proves success. Confirm disk encryption and recovery-key custody before real records are used.

If a test employee cannot sign in, first check the correct instance URL and private role credentials; a rotated password can differ from the initial credentials file. A remaining authorized owner can use the existing employee administration to reset or disable the account. If all owner access is lost, preserve the entire runtime, backup key and current backup before local recovery review. Do not run inherited recovery/setup scripts with default paths or edit the marker's secret fingerprints to bypass startup. A new synthetic runtime is safe for another exercise but does not recover records from the old runtime.

## Unavailable network or server

Internet loss does not stop a working local computer/LAN workflow; this release performs no live provider calls. The managed Sites preview requires internet access to its hosting and private gate. Wi-Fi loss prevents phone/tablet saves. Server loss prevents all clients from saving. The app does not finalize signatures, approvals or uploads offline. Keep the supported paper intake/authorization process available, mark the original server job/reference if known, and reconcile once from the desk after recovery. Do not create duplicate jobs on every device. A device draft is not the authoritative accepted record; wait for the server's saved confirmation and retrieve the receipt/photo before relying on it.

## Current owner-private managed test

Published test address: https://ownertracker-employee-test.coastliquidators.chatgpt.site/employee.html . The Site remains owner-private and the app additionally requires one of the independent generated role logins. This address serves the synthetic runtime only; it is not the shop database. Frontdesk, technician, other-technician and owner credentials are in the private runtime credentials.json, never in Git.

The managed Node 22 container has persistent test data/uploads, daily encrypted local backups retaining 30 scheduled copies, and a restart policy; its private HTTP bridge uses memory-only credentials. That managed schedule is separate from a fresh local setup, whose automatic backups start disabled. Workspace suspension stops this preview, and a container restart requires bridge reconnection. This is a test hosting limitation, not an always-on production service. The local trusted-HTTPS installation above is independent of this managed preview. No existing shop Site audience, data or service was changed. Managed Site gate access does not grant other employees an invitation; role accounts can be reviewed by the current owner. Broader pilot access requires an owner-approved access plan.

Inherited OwnerTracker Windows launcher and legacy setup remain in the source for compatibility; use the explicit employee test setup/start commands for this release. Never point this generated test configuration at shop data.

