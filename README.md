# Normie

![Normie turns websites into editable code](normie-card.png)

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

For a fresh checkout, run `npm.cmd run templates:install` once after setup to populate the three cards. The public repository contains the installer and text assignments. Captured ZIPs and the local library stay on the machine that runs Normie.

Open [Templates](http://127.0.0.1:4177/studio?templates=1) for a portfolio. For a website capture, use [Build ZIP](http://127.0.0.1:4177/start) on the desktop. Each path works independently. A captured URL cannot be used directly for a new portfolio.

1. Open a card for **Animaticss**, **Patrick Tischendorf** or **Vandana**. The gallery shows a screenshot of the original. The interactive preview runs the verified capture with sample text.
2. Choose **Edit text · 1 credit**. Type directly into the fields or click a mapped phrase in the preview. Use **More page text** to find other labels. The same field can control several animated or mobile copies.
3. Optionally expand **Fill from résumé**. Choose a text-based PDF, DOCX or TXT file up to 5 MB or paste the text. Review it before clicking **Extract details**. Select the values to apply and use Undo to reverse the edit. The form works with no AI provider.
4. Switch to **Interact** to use site controls. Check the phone preview, original artwork, links, animations and remaining copy before sharing. Text baked into images and some animated scenes can still show the original branding.
5. **Download ZIP** exports a static site with the captured scripts, media and text overrides. Serve the extracted folder at the root of an isolated HTTP origin. Opening the HTML file directly can break modules and WebGL assets. **Publish** updates the link on this installation. Localhost links work on this machine while Normie runs.

### Creating reusable templates

Run `npm run templates:install` from the repository after setup. It takes the latest matching Normie ZIP for each of the three sources in `downloads/` and checks the live page structure using Normie's offline reader. Missing builds are captured with Normie. Use `npm run templates:install -- --recapture` to capture all three again. The installer stores the approved text positions and sample values in `work/studio/studio.sqlite`, with private archives in `work/studio/playback/`. The original downloads stay intact. The three entries are replaced together after validation. If the source structure changes, review the assignments in `real-template-maps.mjs` before installing.

For future designs, open the [curator library](http://127.0.0.1:4177/studio?manage=1) and choose **Import URL**. Hosted Studio limits this action to the [configured curator](deploy/README.md#template-curator). Each installation has its own library.

1. Enter a reusable portfolio URL and name, then click **Capture with Normie**. The result is a private draft. This step uses no AI or portfolio credits.
2. Assign fields in the preview. Use **Linked**, **Cleared** and **Original** to review them. Only text fields can be assigned.
3. **List template** shares this saved capture with applicants. **Unlist** returns a curator import to drafts. Existing projects keep their own field assignments.

Imports preserve the captured frontend. Missing assets, custom canvas lettering and text baked into imagery can still need manual work. Only list templates whose retained content is suitable for reuse.

### Reopening saved projects

On the desktop, choose **Templates → Saved builds** in Studio or open [Downloads](http://127.0.0.1:4177/dashboard). **Preview** plays the saved ZIP locally. **Edit build** opens the layer inspector for an interactive build. These local edits leave the captured ZIP unchanged. Use a listed design for a new publishable portfolio.

On this device, Studio saves design and portfolio drafts separately in the browser, keyed by owner and the contents of the ZIP. Two captures of one site can have different edits. Use the same browser profile to reopen them. Existing matched portfolios can still be edited and republished.

### Editing layers in saved builds and older projects

New captured templates use the text form. The full layer inspector remains available for saved interactive builds and older projects.

- **Remove** takes a layer and its children out of the layout. Use **Layers** then **Removed** to restore them. The eye button toggles the same setting. Removal is reversible and does not erase original assets or private details from the saved project. Clear information you do not want to share before publishing.
- Drag a layer within its group or use the up and down arrows. **+ Add** inserts a heading, text, link, section, image or video after the selected layer. A clone can have up to 40 added blocks. The navigator shows up to 750 layers at once and prioritizes selected and edited items.
- Edit a linked field across the portfolio, or choose **Edit only this layer**. Changes to fonts, colours, borders, alignment, spacing, size and layout appear in the preview. Copy and paste custom styles between layers. Visitors open custom web links through the profile panel.
- Switching between desktop and phone widths restarts the clone preview so animations can initialise for that screen size. Your edits and undo history stay in the editor.
- Use the **Size and layout** sliders or type a precise number. The preview reports the rendered size, and grey values show measured defaults where available. One drag makes one undo step. Reset an individual value with its × button. Templates have paired sliders and number fields under **Appearance and spacing**.
- Select media and upload a JPEG, PNG or WebP up to 10 MB, or reuse a portrait or project photo. Studio compresses images in the browser with a total image budget of roughly 1 MB after compression. **Hide this image** preserves the space while **Remove** collapses it.
- Replace videos with a still image or a browser-compatible MP4 or WebM up to 20 MiB. Choose controls, looping, mute and autoplay. Each owner can store up to 16 uploads totalling 80 MiB. Unpublished uploads expire after seven days without use. The media player supports seeking.
- Use Ctrl or Command with Z to undo and Shift with that combination to redo. While inspecting, Escape returns to Layers, Alt+Up selects the parent and Delete removes the selection. Shortcuts leave typing controls alone.

Older hand-built portfolios retain their template controls, media and export options. Captured portfolios use the verified HTML, scripts, styles and media on a separate origin. The editor sends text changes to that running page. Forms and external navigation are restricted.

For Elementor pages, Normie retains observed WordPress runtime scripts from compatible static mirrors even when styles are inlined. Older ZIPs missing those scripts can recover vertical scroll effects from saved Elementor settings in the isolated preview. The original ZIP and its historical verification report stay unchanged. Rebuild for a downloadable copy with the captured runtime.

The page analyzer records up to 100 elements and sends a representative subset to the model. Text painted into video, images and arbitrary WebGL scenes is generally outside the editor's reach. The Alche and Andrey captures have specific support for scene lettering and selected visual elements. Older Bombay Dreamer captures missing Framer code can show saved artwork with a CSS carousel. Missing scripts, remote APIs and changes in third-party markup can affect fidelity. Verify the result and your rights to any retained media before publishing.

### AI and privacy

On Windows, double-click **Connect OpenAI.cmd** and paste a project API key into the masked dialog. Choose **Verify and save**, then refresh Studio. The dialog checks model access with OpenAI. Résumé extraction also requires permission to create Responses. The local server reads the key from `%LOCALAPPDATA%\Normie\openai.dpapi`, encrypted for your Windows account. Other programs running as the same Windows user can also decrypt it. Run the dialog again to replace the saved key. Delete that file to disconnect the desktop key. Revoke a compromised key in OpenAI.

On the VPS, configure `OPENAI_API_KEY` in the server's own secret environment. A server key takes precedence over the desktop key. Hosted mode never reads desktop credentials. The default model is `gpt-6-luna`. Optional `OPENAI_MODEL` selects another compatible structured-output model. The browser reads your résumé file locally. Only the optional extraction request sends résumé text to the server and selected lines to OpenAI with `store: false`, subject to [API data controls](https://developers.openai.com/api/docs/guides/your-data). The model selects existing text. It never receives the captured site, its images or its field positions. The browser saves the draft locally. The scripts in the captured page can see the displayed data. Use information intended for public display.

The server saves account and credit records, clone selectors and field mappings, and published fields, edits and images in SQLite. It retains verified ZIPs under `playback/` in the data directory. Unpublished mappings expire after 90 days without editor activity, tracked daily. Unreferenced archives become eligible for hourly cleanup after 24 hours. Published builds remain available until unpublished or replaced. Clearing local browser cookies loses ownership of local links.

Each owner has 10 credits per UTC calendar month. Opening a new draft costs one credit. Each draft includes one successful optional résumé extraction. Failures leave the form editable and do not consume the extraction. Previews, edits, exports and publishing cost no additional credits.

### Self-hosted portfolios

Follow the [Linux deployment and rollback guide](deploy/README.md) for a systemd service, HTTPS proxy and release checks. From the service environment, run `npm run studio:check` before releasing. Monitor `/healthz` and `/readyz` on the editor host. Verify model access separately.

Use one non-root Node process with a persistent data directory, Chromium sandbox support and an HTTPS reverse proxy. Install dependencies with `npm ci`, run `npm run setup`, and install the OS dependencies for Chromium if needed. Run `npm run studio` with these environment variables.

| Variable | Purpose |
| --- | --- |
| `NORMIE_STUDIO_ORIGIN` | Required HTTPS editor origin, for example `https://builder.example.org` |
| `NORMIE_SITES_DOMAIN` | Required for hosted interactive clones. Use a separate domain such as `example-sites.org` with wildcard DNS and TLS for portfolio and `play-*` hosts. Older static projects can use the editor origin under `/p/name` without it. |
| `NORMIE_DATA_DIR` | Writable persistent directory. Defaults to `work/hosted-studio`. Use SQLite backups. |
| `NORMIE_STUDIO_PORT` | Loopback port, default 4179 |
| `NORMIE_CAPTURE_WORKERS` | Concurrent browser limit from 1 to 4, default 1. Start small and measure memory on your server. |
| `NORMIE_TEMPLATE_OWNER` | Account ID allowed to import and manage shared designs on a hosted installation. Leave empty to disable hosted curation. |
| `OPENAI_API_KEY` | Optional server-side key for résumé extraction. Keep it outside the checkout. |

Proxy the editor and wildcard hostnames to the studio listener only. Preserve the requested Host, overwrite X-Real-IP with the actual client IP and allow requests up to 1.5 MB. Allow 20 MiB on the video upload route `/studio/api/video`. Keep the local ZIP server on port 4177 private. Isolate the browser process from internal services at the network layer. Hosted accounts use usernames and passwords with no recovery flow. Each account owns one site. Changing its address or unpublishing releases the previous address. The in-memory queue expires on restart. Public URL captures can be reused for ten minutes. Identical archives share disk space. Back up the `playback/` and `videos/` directories alongside SQLite.

## Run a downloaded project

Extract the ZIP and open a terminal in the folder containing its package.json. Install dependencies with `npm install`, then run the command shown in Normie. Interactive exports serve playback at `/` and editable React at `/snapshot`. The default media setting uses saved files. Online media allows supported missing media to load remotely and requires internet access. Other scripts and live integrations can still depend on external services.

Use trusted public sites you have permission to copy. Captures can include executable third-party scripts. Review the contents before running or sharing them. A URL provides the browser-visible parts of a site. Private server logic, account features, protected streams, and some animation or WebGL behavior may be unavailable. Review the quality comparisons before publishing.

## Development

- Run `npm test` after setup for the capture, asset and verification tests.
- Run `npm run test:load -- 50` or `npm run test:load -- 100` to exercise concurrent Studio accounts. Each run starts a private loopback server and a disposable SQLite database under `work/`. It tests signup, matching, credit balances, editor and visitor playback, publishing, reopening and revocation. Website capture and AI use synthetic fixtures. No API key, existing account or running server is required. See the [capacity notes](deploy/README.md#checking-capacity) for interpretation.
- With Normie running, use `node quality-ui-test.mjs` to test desktop and phone layouts. When reports exist the test also opens recent comparisons.
- Keep the server on loopback. It is a local tool for a single user.
- New ZIPs go in `downloads/`. Reports, temporary builds and the verifier are in `work/`. Git ignores both directories and the optional local configuration.
- To include an earlier installation's downloads, set `previousBuilds` in `normie.local.json` to its absolute project directory. Leave the original directory in place.

## In-app preview

New builds open a preview on the result screen. To reopen a saved project, use **Preview** in Downloads or select the project title and click **Open preview**. Expired preview sessions reconnect when you return or restart playback. Only open captures from sites you trust.

New captures recognise VRM avatar assets. For the older Samsy capture missing its avatar, Normie labels the saved canvas artwork as a still preview. The image is replaceable in the editor. Rebuild to attempt a new capture of the live 3D scene.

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
