# Normie

![Normie — Turn websites into editable code](normie-card.png)

Normie turns a public website URL into an editable project you can preview and download. Choose a single page or up to five pages from one site. Compare screenshots at desktop and mobile sizes, inspect the quality report, and reopen earlier builds from Downloads.

## Start on Windows

Install Node.js 22.13 or newer and double-click `Start.cmd` in a writable project directory. The first launch installs dependencies and local verification tools, then opens [Normie](http://127.0.0.1:4177/). Normie uses Microsoft Edge when Playwright can find its desktop installation. Otherwise, setup downloads Chromium into `work/browsers/`. Keep the terminal open while building.

For manual setup, run the following in PowerShell from the project folder.

```powershell
New-Item -ItemType Directory -Force work | Out-Null
$env:TEMP = $env:TMP = "$PWD\work"
$env:npm_config_cache = "$PWD\work\npm-cache"
npm.cmd ci
npm.cmd run setup
npm.cmd start
```

## Portfolio studio

Open [Portfolio studio](http://127.0.0.1:4177/studio). Choose a template or enter an authorised public URL. Upload a résumé or paste a short profile to generate a draft. Text-based PDFs, DOCX and TXT are read in the browser. Scanned documents need pasted text. The server receives text for matching and briefly holds the mapped result in memory. Optional OpenAI matching sends a limited text excerpt under [OpenAI's API data controls](https://developers.openai.com/api/docs/guides/your-data). The editor saves drafts on this device. Published fields and images are saved in SQLite. Clearing local browser cookies loses ownership of local links.

The importer measures type, colour, layout, section order and motion. The renderer uses Normie's own components and effects. Choose the holographic motion preset and upload a portrait to apply a CSS effect to your own photo. Interactive ZIP playback is the separate option for preserving original browser scripts. Portfolio editing supports a portrait, two projects, contact links, experience, education, skills and section reordering. Click a preview element to find its field. Only filled fields appear on the site.

Each account gets 10 credits per UTC calendar month. A successful reference import or optional AI match costs one credit, including when combined. Templates, local text matching, edits and publishing are free. The local ZIP builder is a separate single-user tool. The OpenAI checkbox appears when the server has `OPENAI_API_KEY` set in its environment. Optional `OPENAI_MODEL` selects a compatible Responses model. The opt-in request selects lines from a bounded résumé excerpt. Check the content for personal information before sending.

### Self-hosted portfolios

Use one non-root Node process with a persistent data directory, Chromium sandbox support and an HTTPS reverse proxy. Install dependencies with `npm ci`, run `npm run setup`, and install the OS dependencies for Chromium if needed. Run `npm run studio` with these environment variables.

| Variable | Purpose |
| --- | --- |
| `NORMIE_STUDIO_ORIGIN` | Required HTTPS editor origin, for example `https://builder.example.org` |
| `NORMIE_SITES_DOMAIN` | Optional separate domain, for example `example-sites.org`. Configure wildcard DNS and TLS. Otherwise links use the editor origin under `/p/name`. |
| `NORMIE_DATA_DIR` | Writable persistent directory. Defaults to `work/hosted-studio`. Use SQLite backups. |
| `NORMIE_STUDIO_PORT` | Loopback port, default 4179 |
| `NORMIE_CAPTURE_WORKERS` | Concurrent browser limit from 1 to 4, default 1. Start small and measure memory on your server. |

Proxy the editor and wildcard hostnames to the studio listener only. Preserve the requested Host, overwrite X-Real-IP with the actual client IP and allow requests up to 1.5 MB. Keep the local ZIP server on port 4177 private. Isolate the browser process from internal services at the network layer. Hosted accounts use usernames and passwords with no recovery flow. Each account owns one site. Changing its address or unpublishing releases the previous address. The in-memory queue expires on restart. Only public design measurements are shared between users for up to ten minutes.

## Run a downloaded project

Extract the ZIP and open a terminal in the folder containing its package.json. Install dependencies with `npm install`, then run the command shown in Normie. Interactive exports serve playback at `/` and editable React at `/snapshot`. The default media setting uses saved files. Online media allows supported missing media to load remotely and requires internet access. Other scripts and live integrations can still depend on external services.

Use trusted public sites you have permission to copy. Captures can include executable third-party scripts. Review the contents before running or sharing them. A URL provides the browser-visible parts of a site. Private server logic, account features, protected streams, and some animation or WebGL behavior may be unavailable. Review the quality comparisons before publishing.

## Development

- Run `npm test` after setup for the capture, asset and verification tests.
- With Normie running, use `node quality-ui-test.mjs` to test desktop and phone layouts. When reports exist the test also opens recent comparisons.
- Keep the server on loopback. It is a local tool for a single user.
- New ZIPs go in `downloads/`. Reports, temporary builds and the verifier are in `work/`. Git ignores both directories and the optional local configuration.
- To include an earlier installation's downloads, set `previousBuilds` in `normie.local.json` to its absolute project directory. Leave the original directory in place.

## In-app preview

New builds open a preview on the result screen. To reopen a saved project, select it in Downloads and click **Open preview**. Only open captures from sites you trust.

Choose **Interactive** for sites that draw their interface with JavaScript or WebGL. Normie links saved entry scripts, module imports, styles, fonts and scene files to the local archive. It waits for recently loaded models and textures before comparing frames. A successful compilation alone cannot confirm that a page rendered. Check the playback errors and compare the screenshots, especially on sites with randomized or timed animation.

When an older export still points to a remote entry script that exists inside the ZIP, Normie can relink it for the preview without changing your download. Rebuild to update the ZIP and quality report. If all sampled frames were blank and the script cannot be relinked, the preview offers a labelled screenshot of the original and a playback option. A 3D scene inside an otherwise empty web component can appear as a responsive still image in the separate React layout. Its live animation needs the interactive route.

- **Preview** streams saved interactive pages and resources from the ZIP. Choose a page, resize the viewport to 1440, 768 or 390 pixels, restart playback or enter fullscreen. These are viewport sizes, not emulated phones.
- **Code** shows generated components, pages, CSS, captured page HTML and project files as plain text. Use the ZIP for files over 2 MB.
- **Compare** shows the original and generated screenshots from the verification run. Select a screen size or interaction state. **Quality** opens the detailed report.
- The link button copies a local result link for this computer. It does not publish the site or make a public link.

Each session uses a separate loopback port with a sandboxed iframe. Preview requests stream saved files without extracting the archive or running its installation scripts. Browser code from captured sites can run inside the frame. External resources, third-party services, uncaptured routes, forms and service workers may be unavailable. Sessions close when leaving the page or after about four minutes without a heartbeat.

New layout-only exports include rendered HTML under `reference/` for script-free layout previews. Older exports without playable HTML still support code browsing and downloading. Rebuild them to enable preview.

## Homepage metadata

The homepage includes a canonical link, social preview image, structured data, a web manifest and icons. The sitemap lists only the homepage. Project screens and local API responses request no indexing.

Set `NORMIE_PUBLIC_URL` to the HTTPS origin of a public landing page if you publish one with the same assets. It controls metadata URLs only. The builder stays local. Keep the project API, captured pages, downloads and history private.
