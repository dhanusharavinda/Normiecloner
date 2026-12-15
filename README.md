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

Open [Portfolio studio](http://127.0.0.1:4177/studio). The local interactive builder also offers **Make this my portfolio** on a completed result.

1. Enter a public website URL, reuse a saved interactive build locally or choose one of ten templates. A URL runs the single-page interactive capture and production verification used by the ZIP builder. The Studio checks the offline page for loading errors and blank output, measures rendered elements and shows a still preview. An unusable capture blocks matching. Templates supply their editable slots directly.
2. Upload a text-based PDF, DOCX or TXT résumé (up to 5 MB). Review the extracted text and trim it if needed to 9,000 characters and 160 lines. Add an optional photo. Scanned documents need a text version.
3. AI matches résumé evidence to representative page elements. It can ask up to three questions at a time about missing details. Answer in your own words or skip optional items. A name and headline are required. No manual matching fallback runs if AI fails.
4. Compare the original with your portfolio, click the preview to edit and use **Review and publish** to create a link. The editor supports two projects, professional links, experience, education, skills, a portrait and section ordering.

The renderer rebuilds supported portfolio elements using measured geometry, typography and visual styling. An AI-matched WebGL portrait uses an original animated particle effect with the applicant's photo or initials. The public page excludes copied scripts, forms, original media and arbitrary HTML. It cannot reproduce every interaction or edit objects inside a third-party WebGL scene.

### AI and privacy

On Windows, double-click **Connect OpenAI.cmd** and paste a project API key into the masked dialog. Choose **Verify and save**, then refresh Studio. The dialog checks model access with OpenAI. Matching also requires permission to create Responses. The local server reads the key from `%LOCALAPPDATA%\Normie\openai.dpapi`, encrypted for your Windows account. Other programs running as the same Windows user can also decrypt it. Run the dialog again to replace the saved key. Delete that file to disconnect the desktop key. Revoke a compromised key in OpenAI.

On the VPS, configure `OPENAI_API_KEY` in the server's own secret environment. A server key takes precedence over the desktop key. Hosted mode never reads desktop credentials. The default model is `gpt-6-luna`. Optional `OPENAI_MODEL` selects another compatible structured-output model. Only set `NORMIE_OLLAMA_MODEL` if you want to run an installed model locally when no OpenAI key is configured. Normie never installs a model or changes providers after a failed request.

The browser reads the file. The server processes extracted text, design labels and answers in memory. OpenAI mode sends these to OpenAI with `store: false`, subject to [API data controls](https://developers.openai.com/api/docs/guides/your-data). The portrait stays in the editor until publishing. Inactive interviews expire after about 20 minutes. The browser saves the draft locally. The server stores account and credit records and saves published fields and images in SQLite. Clearing local browser cookies loses ownership of local links.

Each owner has 10 credits per UTC calendar month. A completed AI-generated draft costs one credit, including follow-up answers. Checking a clone, failed matches, edits and publishing cost no credits. The local ZIP builder remains a separate single-user tool.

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
