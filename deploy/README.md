# Portfolio Studio on a Linux VPS

This deployment runs one Node process behind Nginx. Use the hosted Studio entry point only. Keep the desktop ZIP builder on port 4177 private. The examples use Ubuntu, systemd, Node 22.13 or later at `/usr/bin/node` and a separate service user. The app code lives under `/opt/normie`. Persistent state lives under `/var/lib/normie`.

## Before the first release

1. Point `studio.example.org` and `*.example-sites.org` at the proxy. Use your own domains everywhere in these examples. The wildcard serves both published portfolios and temporary playback hosts. A single wildcard covers all users.
2. Install a TLS certificate that covers both names. Configure renewal and an Nginx reload after renewal. The Nginx example expects the full chain and key under `/etc/normie/tls/`. A DNS challenge can issue wildcard certificates. Only expose the HTTPS proxy and any ports required for administration and redirects.
3. Use a host that allows Chromium's sandbox under the service account. Restrict its network access to internal services. Allow the local browser and verifier to talk over loopback. Keep the SQLite database on persistent local storage.
4. For an existing installation, identify the active branch, service user, proxy and **current data directory** before changing anything. Back up the entire state directory. Point the new service at that existing directory or restore a complete copy before starting it. A fresh directory creates an empty Studio.

## Install from a clean checkout

Start as an administrator in the release checkout at `/opt/normie`. Use an existing service user if one is already provisioned. The following commands assume a new installation.

```sh
sudo useradd --system --user-group --home-dir /var/lib/normie --shell /usr/sbin/nologin normie
sudo install -d -o normie -g normie -m 0700 /var/lib/normie
sudo install -d -o normie -g normie -m 0750 work downloads
sudo install -d -m 0750 /etc/normie
sudo install -m 0600 deploy/studio.env.example /etc/normie/studio.env
sudoedit /etc/normie/studio.env
```

Set the two hostnames in the private environment file. An OpenAI key is optional for résumé extraction. Use plain `NAME=value` lines. Keep the real file outside Git. Set `NORMIE_CAPTURE_WORKERS=1` initially. Optional résumé extraction has its own queue. Increasing the capture limit also increases peak Chromium, build and disk usage. Captured templates require the wildcard playback domain.

Install the application dependencies as the checkout owner. The service user needs read access to code and dependencies and write access to the setup directories above. Use the same architecture and Node version for setup and runtime.

```sh
npm ci --include=optional
sudo /usr/bin/node node_modules/playwright-core/cli.js install-deps chromium
sudo -u normie -H npm run setup
sudo -u normie -H node --test --test-concurrency=2 *.test.mjs
```

The setup command installs Chromium and a pinned Next.js verification runtime. Run this release check with the service environment. It checks AI configuration without a billable request, SQLite integrity, writable storage and editor asset compilation. With the wildcard configured it also launches sandboxed Chromium and renders a production build. Resolve any errors before switching live traffic.

```sh
sudo systemd-run --wait --pipe --collect --uid=normie --gid=normie \
  --working-directory=/opt/normie \
  --property=EnvironmentFile=/etc/normie/studio.env \
  --setenv=HOME=/var/lib/normie --setenv=NODE_ENV=production \
  /usr/bin/node studio-check.mjs
```

## Template curator

Hosted Studio requires a wildcard playback domain for captured templates. To install the three approved captures, run `npm run templates:install -- /path/to/data /path/to/downloads` with the real persistent data directory and a directory containing the three Normie ZIPs as the non-root service account. Missing ZIPs will be captured again. Review usage rights before sharing any source media. For additional designs, use `/studio?manage=1` and assign fields manually. Create the curator's account first. On the server, look up the account ID using the actual data directory and username. The example uses the standard directory and an account called `designer`.

```sh
sudo -u normie -H node --input-type=module -e '
  import { DatabaseSync } from "node:sqlite"
  const db = new DatabaseSync(process.argv[1], {readOnly: true})
  console.log(db.prepare("SELECT id FROM studio_accounts WHERE username = ?").get(process.argv[2])?.id)
  db.close()
' /var/lib/normie/studio.sqlite designer
```

Set `NORMIE_TEMPLATE_OWNER` to that account's UUID in the service environment and restart during a quiet period. Only this account can create drafts and manage the shared library. Leave it empty to allow selection of existing listed designs only. SQLite stores names, field assignments, original preview images and references to ZIPs under `playback/`. Include both locations in backups. Removing a template releases its archive for cleanup once other projects no longer reference it.

## Checking capacity

On a staging host with the same resources as production, run `npm run test:load -- 50` followed by `npm run test:load -- 100`. Each simulated owner has a separate IP address. Users sharing a public IP are still subject to the combined limit of 10 signups or login attempts per minute. Timings are in milliseconds. The p95 column shows the time that 95% of requests or workflows finished within.

The test uses HTTP on loopback with real password hashing, SQLite writes and ZIP playback. It preloads Studio assets just like the hosted listener. Capture and AI are simulated. The reported memory peak covers the server process only. Run `npm run test:load -- 100 --large-images` to increase the synthetic image data per owner from 64 KiB to 1.25 MiB. Measure a representative mix of real captures separately, including Chromium and verifier memory, disk space, queue wait and model latency.

One capture runs at a time by default. Up to 128 more distinct requests can wait. Requests for the same public design can share a capture. Start with one worker, then increase by one only if memory and CPU have headroom. In a burst of 100 distinct captures on one worker, the last user can wait for 99 builds. Templates skip this queue.

The process supports up to 256 simultaneous portfolio playback sessions. An editor and its published page use separate sessions. In-memory caches for playback HTML and visitor pages have budgets of 48 MiB and 24 MiB respectively. ZIP indexes, open files, temporary buffers, accounts and active jobs use additional memory. Monitor the whole service before raising limits.

## Start and verify

Adjust the domain names and certificate locations in a copy of `normie.conf`. Use the same port for the proxy and Studio. On a VPS with an existing proxy, merge the relevant host rules into that configuration. Only one listener should own the Studio database.

```sh
sudo install -m 0644 deploy/normie.service /etc/systemd/system/normie.service
sudo systemctl daemon-reload
sudo systemctl enable --now normie.service
curl -fsS -H 'Host: studio.example.org' http://127.0.0.1:4179/readyz
sudo install -m 0644 deploy/normie.conf /etc/nginx/conf.d/normie.conf
sudo nginx -t && sudo systemctl reload nginx
curl -fsS https://studio.example.org/healthz
curl -fsS https://studio.example.org/readyz
```

- `/healthz` reports process liveness. `/readyz` checks service readiness and a SQLite read. Both return minimal JSON on the editor host. Neither endpoint contacts the model or launches a browser.
- Preserve the original Host and overwrite X-Real-IP at the trusted proxy. Avoid logging preview query strings. Playback depends on browser fetch metadata, range requests and a separate frame origin. Avoid adding a blanket frame denial to playback hosts.
- Sign in with a test account and open a listed template. Starting a draft costs one credit. Edit text manually, publish, then open the result in a signed-out browser. Check both the HTTPS portfolio and its separate playback frame. If OpenAI is configured, try importing a fictional résumé and review the suggestions. Extraction may incur provider charges. Check monthly usage, reload the editor and unpublish the test site.
- Monitor disk space, memory, failed jobs, service restarts and `journalctl -u normie.service`. Account recovery is manual. There is no built-in password reset. Test a backup restore before inviting users.

## Updates and rollback

Prepare the next version in a separate clean directory and run the checks there. Avoid replacing installed packages in a running service. Schedule a quiet window. On shutdown the process stops accepting new connections and waits up to six minutes for existing work. Pending interviews, job results and playback sessions are in memory. Users may need to reopen Studio or restart a match after a restart. Published sites, account records and credits persist.

Stop the service before taking a filesystem backup for a release. Include SQLite and any WAL files, `playback/` and `videos/`. Protect backups like the live data. Keep the prior app directory and protect the private environment file separately. Start the new service with the same data path, verify readiness and revisit a published link. If checks fail, stop the new process and switch back to the previous checkout. Restore the matching state snapshot only when necessary and account for changes since the backup.
