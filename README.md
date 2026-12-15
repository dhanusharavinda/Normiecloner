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

Open [Portfolio studio](http://127.0.0.1:4177/studio). The local interactive builder also offers **Make this my portfolio** on a completed result.

1. Enter a public website URL, reuse a saved interactive build locally or open **Browse templates**. The gallery includes ten built-in designs and any listed imports. Preview a design with sample content and choose **Use template**. New URLs use the single-page capture and production check from the ZIP builder. Studio opens the first page offline, waits for the intro and finds editable elements. A blank page, persistent loader or visible scene error stops matching without using a credit.
2. Upload a text-based PDF, DOCX or TXT résumé (up to 5 MB). Review the extracted text and trim it if needed to 9,000 characters and 160 lines. Add an optional photo. Scanned documents need a text version.
3. AI matches résumé evidence to representative page elements. It can ask up to three questions at a time about missing details. Enter the exact public wording you want or skip optional items. A name and headline are required. When the AI has supplied a usable mapping, Studio applies valid direct answers to those fields without another model request. The final optional question offers **Skip and finish**.
4. Choose **Edit portfolio**. On a clone, use **Inspect** to click a layer, or search **Layers** for a section, image, video or phrase. Choose **Select parent** to edit the surrounding layout. Use **Interact** to try the site's controls. Check the full width and phone previews.
5. Review the original text, links and artwork that remain. Use **Review and publish** to create a link. Later edits stay in the local draft until you publish changes to the same address.

### Creating reusable templates

On the desktop, open **Start** and choose **Import URL** or **Import a template from a URL**. Hosted Studio limits this action to the [configured curator](deploy/README.md#template-curator). Each installation has its own library.

1. Enter a public portfolio URL you can reuse and give it a name. **Capture and map with AI** verifies the interactive page and sends the model short text excerpts and layout details. One model request creates a draft without using a résumé or a portfolio credit. Provider usage applies.
2. Click a phrase or image in the live sample to find its assignment. Use **Linked**, **Cleared** and **Original** to review each group. Correct the mapping, keep the original content or clear text. Check the original artwork, links, branding and any content the model missed. A draft can be reopened in **Drafts**.
3. **List template** makes the design selectable. The gallery cover shows the original capture. The interactive preview shows fictional sample details. Selecting the template reuses the saved ZIP and field assignments. Each applicant's résumé match creates their own editable portfolio and costs one credit on completion.
4. **Save changes** updates future selections. **Unlist** returns a template to drafts. **Delete template** removes the library entry. Existing generated portfolios keep their own field assignments and access to their capture.

Imports preserve the captured frontend. Missing assets, custom canvas lettering and text baked into imagery can still need manual work. Only list templates whose retained content is suitable for reuse.

### Reopening saved projects

On the desktop, choose **Browse templates → Saved builds** in Studio or open [Downloads](http://127.0.0.1:4177/dashboard). **Preview** plays the saved ZIP locally. **Edit build** opens the layer inspector for an interactive build. You can try changes to the design before adding a résumé. The first publication requires a completed match. Previewing, editing and reopening an existing match use no credits.

On this device, Studio saves design and portfolio drafts separately in the browser, keyed by owner and the contents of the ZIP. Two captures of one site can have different edits. Use the same browser profile to reopen them. A completed match keeps changes you made to the design. **Rematch résumé** begins a fresh match from the saved design and costs one credit on completion. Publishing again updates the public site.

Matching considers the source wording, nearby headings, controls, and project cards. The model can adapt phrasing to the design using résumé evidence. Select an edited text layer and expand **Original text** to compare. Check facts and links before publishing. Identical alternate layouts can share a field. Studio matches up to two projects. When it recognises a project list, it hides unused sibling content in **Layers** under **Removed**. Check any remaining artwork and sections yourself.

### Editing layers

- **Remove** takes a layer and its children out of the layout. Use **Layers** then **Removed** to restore them. The eye button toggles the same setting. Removal is reversible and does not erase original assets or private details from the saved project. Clear information you do not want to share before publishing.
- Drag a layer within its group or use the up and down arrows. **+ Add** inserts a heading, text, link, section, image or video after the selected layer. A clone can have up to 40 added blocks. The navigator shows up to 750 layers at once and prioritizes selected and edited items.
- Edit a linked field across the portfolio, or choose **Edit only this layer**. Changes to fonts, colours, borders, alignment, spacing, size and layout appear in the preview. Copy and paste custom styles between layers. Visitors open custom web links through the profile panel.
- Switching between desktop and phone widths restarts the clone preview so animations can initialise for that screen size. Your edits and undo history stay in the editor.
- Use the **Size and layout** sliders or type a precise number. The preview reports the rendered size, and grey values show measured defaults where available. One drag makes one undo step. Reset an individual value with its × button. Templates have paired sliders and number fields under **Appearance and spacing**.
- Select media and upload a JPEG, PNG or WebP up to 10 MB, or reuse a portrait or project photo. Studio compresses images in the browser with a total image budget of roughly 1 MB after compression. **Hide this image** preserves the space while **Remove** collapses it.
- Replace videos with a still image or a browser-compatible MP4 or WebM up to 20 MiB. Choose controls, looping, mute and autoplay. Each owner can store up to 16 uploads totalling 80 MiB. Unpublished uploads expire after seven days without use. The media player supports seeking.
- Use Ctrl or Command with Z to undo and Shift with that combination to redo. While inspecting, Escape returns to Layers, Alt+Up selects the parent and Delete removes the selection. Shortcuts leave typing controls alone.

All ten built-in templates offer a separate **Template layers** selector. You can hide and restore sections, cards and individual parts, change their styles, replace photos and reorder sections. Templates keep two project slots. Adding arbitrary blocks and uploading video are clone features.

New interactive portfolios use the verified capture itself. The editor and visitor page both load its saved HTML, styles, assets and scripts in a sandboxed frame on a separate origin. The editor applies changes to elements in that running page, preserving animation and interaction state. The profile button opens the full set of portfolio details, including fields without a suitable place in the original. Forms and external navigation are restricted. Templates keep their own layout and design controls. For a draft made with the earlier static renderer, reopen the saved build and match the résumé again.

For Elementor pages, Normie retains observed WordPress runtime scripts from compatible static mirrors even when styles are inlined. Older ZIPs missing those scripts can recover vertical scroll effects from saved Elementor settings in the isolated preview. The original ZIP and its historical verification report stay unchanged. Rebuild for a downloadable copy with the captured runtime.

The page analyzer records up to 100 elements and sends a representative subset to the model. Text painted into video, images and arbitrary WebGL scenes is generally outside the editor's reach. The Alche and Andrey captures have specific support for scene lettering and selected visual elements. Older Bombay Dreamer captures missing Framer code can show saved artwork with a CSS carousel. Missing scripts, remote APIs and changes in third-party markup can affect fidelity. Verify the result and your rights to any retained media before publishing.

### AI and privacy

On Windows, double-click **Connect OpenAI.cmd** and paste a project API key into the masked dialog. Choose **Verify and save**, then refresh Studio. The dialog checks model access with OpenAI. Matching also requires permission to create Responses. The local server reads the key from `%LOCALAPPDATA%\Normie\openai.dpapi`, encrypted for your Windows account. Other programs running as the same Windows user can also decrypt it. Run the dialog again to replace the saved key. Delete that file to disconnect the desktop key. Revoke a compromised key in OpenAI.

On the VPS, configure `OPENAI_API_KEY` in the server's own secret environment. A server key takes precedence over the desktop key. Hosted mode never reads desktop credentials. The default model is `gpt-6-luna`. Optional `OPENAI_MODEL` selects another compatible structured-output model. Only set `NORMIE_OLLAMA_MODEL` if you want to run an installed model locally when no OpenAI key is configured. Normie never installs a model or changes providers after a failed request.

The browser reads the résumé file. The server processes extracted text, design labels and answers in memory. OpenAI mode sends these to OpenAI with `store: false`, subject to [API data controls](https://developers.openai.com/api/docs/guides/your-data). Inactive interviews expire after about 20 minutes. The browser saves the draft locally. Captured scripts run inside the separate frame with access to displayed fields and images during editing and after publication. Only include information intended for public display.

The server saves account and credit records, clone selectors and field mappings, and published fields, edits and images in SQLite. It retains verified ZIPs under `playback/` in the data directory. Unpublished mappings expire after 90 days without editor activity, tracked daily. Unreferenced archives become eligible for hourly cleanup after 24 hours. Published builds remain available until unpublished or replaced. Clearing local browser cookies loses ownership of local links.

If a connection drops during matching, the same tab checks the original job before starting another request. Reload promptly. Completed results stay available for about three minutes on the running server. The tab keeps a temporary reference to the job without saving the résumé or interview answers. Reopening an unfinished interview may require a new upload.

Each owner has 10 credits per UTC calendar month. A completed AI-generated draft costs one credit, including follow-up answers. Checking a clone, failed matches, edits and publishing cost no credits. The local ZIP builder remains a separate single-user tool.

### Self-hosted portfolios

Follow the [Linux deployment and rollback guide](deploy/README.md) for a systemd service, HTTPS proxy and release checks. From the service environment, run `npm run studio:check` before releasing. Monitor `/healthz` and `/readyz` on the editor host. Verify model access separately.

Use one non-root Node process with a persistent data directory, Chromium sandbox support and an HTTPS reverse proxy. Install dependencies with `npm ci`, run `npm run setup`, and install the OS dependencies for Chromium if needed. Run `npm run studio` with these environment variables.

| Variable | Purpose |
| --- | --- |
| `NORMIE_STUDIO_ORIGIN` | Required HTTPS editor origin, for example `https://builder.example.org` |
| `NORMIE_SITES_DOMAIN` | Required for hosted interactive clones. Use a separate domain such as `example-sites.org` with wildcard DNS and TLS for portfolio and `play-*` hosts. Templates can use the editor origin under `/p/name` without it. |
| `NORMIE_DATA_DIR` | Writable persistent directory. Defaults to `work/hosted-studio`. Use SQLite backups. |
| `NORMIE_STUDIO_PORT` | Loopback port, default 4179 |
| `NORMIE_CAPTURE_WORKERS` | Concurrent browser limit from 1 to 4, default 1. Start small and measure memory on your server. |
| `NORMIE_TEMPLATE_OWNER` | Account ID allowed to import and manage shared designs on a hosted installation. Leave empty to disable hosted curation. |
| `OPENAI_API_KEY` | Server-side key for résumé matching. Keep it outside the checkout. |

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
