# vinext-starter

A clean full-stack starter running on [vinext](https://github.com/cloudflare/vinext), with optional Cloudflare D1 and Drizzle support.

## Prerequisites

- Node.js `>=22.13.0`
- Portable: Windows, macOS, or Linux; no Bash required
- Managed Linux: managed Linux runtime with Bash, `flock`, `curl`, `sha256sum`, and GNU `timeout`
- Git and `tar` (including Windows `tar.exe`) are required for publishing; portable publication does not require Bash

## Sites Lifecycle

The Sites initializer copies the shared starter and selects managed-linux only when `SITES_MANAGED_LINUX_CONTAINER=1`; otherwise it selects portable. It saves the selection only in ignored `.sites-runtime/execution-profile.json`. Both profiles copy/configure first, then use the plugin's separate `install-dependencies.mjs` step to measure installation independently. Edit source under `app/` and follow the Sites skill for installation, preview, builds, and publishing.

Run `node <plugin-root>/scripts/configure-execution-profile.mjs` only when the profile is unknown for the current checkout and environment. Profile changes do not alter tracked source or require reinstalling otherwise-valid dependencies; restart an existing preview to use the new selection. Do not commit or upload `.sites-runtime/`.

This starter does not use `wrangler.jsonc`.

Publish archives outside the source checkout or under its ignored `outputs/` directory. Local `.env*`, `.dev.vars*`, TypeScript build state, and tool runtime directories are ignored; keep the hosting manifest, migrations, and authored scripts in source control.

`install:ci` runs `npm ci` once against the shared lockfile, disables parent-workspace discovery, and includes required dev/optional dependencies despite production/omit settings. Sharp defaults to prebuilt binaries unless explicitly configured otherwise. Do not overlap installers.

- **Portable:** Preserve host HOME, npm cache, registry, proxy, temporary paths, retry/concurrency settings, and lifecycle-script policy. Use `--prefer-offline --no-audit --no-fund`.
- **Managed Linux:** Use the existing project-local HOME/cache/tmp setup and Linux install lock, tarball preflight, and timeout. Restore the image-seeded npm cache only when its lockfile hash matches; retain network fallback. Builds keep their existing timeout. These helpers are not invoked by the portable profile.

`scripts/sites-env.mjs` preserves the caller's HOME, npm cache, proxy, XDG, and temporary-directory configuration while defaulting Wrangler and Miniflare state to the checkout. If npm reports an unwritable cache, select a writable path with `npm_config_cache` for that install. The `dev` and `start` scripts also keep Wrangler logs inside the checkout. Generated `.sites-runtime/` and `.wrangler/` directories are disposable and ignored by Git.

On portable, `npm run dev` uses `vinext dev` with HMR, starting at port 5173. Vinext records the running server in ignored `.vinext/` state, rejects an ordinary duplicate launch, and recovers stale state after a stopped process; exactly simultaneous starts can race. Pass `--port <port>` or `--hostname <host>` after `npm run dev --` when needed; keep portable previews on loopback.

For managed Linux browser QA, follow the Sites skill's managed preview reference. The daemon runs the project's Vite dev script with `--host 0.0.0.0 --port 4173 --strictPort`; use the CLI's returned URL. The ignored local profile survives the daemon's cleared environment.

The Worker uses `vinext/server/fetch-handler`, including Vinext's config-aware image handling. After building, `npm start` runs that Worker locally through Wrangler on `127.0.0.1`, sharing `.wrangler/state` with dev preview and local D1 migrations; it does not deploy the site or simulate sign-in. Use the URL printed by the server. Pass `npm start -- --port <port>` to select a different built-preview port.

Local previews use Miniflare's placeholder `Request.cf` metadata without a network lookup. Set `CLOUDFLARE_CF_FETCH_ENABLED=true` to opt into fetching preview metadata; this setting does not change hosted request metadata.

Local tool usage metrics are disabled by default. Set `WRANGLER_SEND_METRICS=true` to opt in.

## Included Shape

- edit site code under `app/`
- `app/vitrine-auth.ts` provides email-and-password account sessions
- `.openai/hosting.json` declares optional Sites D1 and R2 bindings
- `vite.config.ts` simulates declared bindings for local development
- `worker/index.ts` is the production Worker entrypoint and preserves request-scoped connector bindings
- `scripts/vite/` contains the maintained Vite integrations and the vendored Sites plugin license
- `scripts/connector-preview/` contains the local connector preview Worker and session helpers
- the remaining `scripts/` files select execution profiles and run installation, development, and builds; the plugin's helpers orchestrate the Sites lifecycle
- `dist/` contains generated deployment output; `.vinext/`, `.wrangler/`, and `.sites-runtime/` contain ignored local tool state
- `db/index.ts` reads the D1 binding from the Cloudflare Worker environment
- `db/schema.ts` starts intentionally empty
- `@cloudflare/workers-types` provides Worker types; `cloudflare-env.d.ts` declares optional `DB`/`BUCKET` bindings—update these declarations if binding names change
- `examples/d1/` contains an optional D1 example surface
- `drizzle.config.ts` supports local migration generation when needed

## Workspace Auth Headers

Signed-in visitors receive both `oai-authenticated-user-id` and `oai-authenticated-user-email`. Private Sites require every visitor to sign in; public Sites may also have anonymous visitors, for whom neither header is present.

The user ID is stable for the same user on the same Site and different across Sites. Use it as the durable user key; use email and name for display or contact purposes.

SIWC-authenticated workspace sites may also receive `oai-authenticated-user-full-name` when the user's SIWC profile has a non-empty `name` claim. The full-name value is percent-encoded UTF-8 and is accompanied by `oai-authenticated-user-full-name-encoding: percent-encoded-utf-8`.

Treat the full name as optional and fall back to email when it is absent:

```tsx
import { headers } from "next/headers";

export default async function Home() {
  const requestHeaders = await headers();
  const userId = requestHeaders.get("oai-authenticated-user-id");
  const email = requestHeaders.get("oai-authenticated-user-email");
  const encodedFullName = requestHeaders.get("oai-authenticated-user-full-name");
  const fullName =
    encodedFullName &&
    requestHeaders.get("oai-authenticated-user-full-name-encoding") ===
      "percent-encoded-utf-8"
      ? decodeURIComponent(encodedFullName)
      : null;

  const displayName = fullName ?? email;
  // ...
}
```

## Vitrine accounts

Visitors create a Vitrine account at `/login?mode=register`. Workspaces use the account ID and a server-side session. Deployments use HTTPS for the secure session cookie.

For first-time setup, reserve the admin email in `VITRINE_ADMIN_EMAIL`. Configure the SHA-256 hex of a random one-time code as `VITRINE_ADMIN_SETUP_HASH` and its expiration as a Unix timestamp in milliseconds in `VITRINE_ADMIN_SETUP_EXPIRES`. The owner opens `/activate`, enters the code, and chooses a password. Once the reserved account is created, the code cannot create another account. Store these values in deployment secrets.

## Local D1 migrations

For a D1-backed local preview, generate SQL with `npm run db:generate`. Build once through the Sites skill's build entrypoint (or `npm run build` for standalone use) to generate `dist/server/wrangler.json`, rebuilding if bindings change. From the project root, apply each pending migration in order:

```sh
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_example.sql
```

Replace the filename with the pending migration and `DB` with your D1 binding name if different. Use `.wrangler/state`, not `.wrangler/state/v3`; Wrangler adds the versioned directories. Do not replay migrations already applied locally. This updates only the preview database; publishing applies production migrations separately.

## Diagnostic Commands

- `npm run install:ci`: perform the one locked dependency install
- `npm run dev`: start the Vite/Vinext development server
- `npm run build`: build the deployable Sites artifact
- `npm run start`: preview the built Worker locally with D1/R2 support
- `npm run db:generate`: generate Drizzle migrations after schema changes

When using the Sites plugin, follow its skill instructions for installation, builds, and publishing. These npm commands remain available for standalone use.

The portable build runs Vinext directly without a host `timeout` command. The managed-linux build uses `scripts/build-verified.sh` and its existing `SITES_BUILD_TIMEOUT` setting.

## Learn More

- [vinext Documentation](https://github.com/cloudflare/vinext)
- [Drizzle D1 Guide](https://orm.drizzle.team/docs/get-started/d1-new)

## Public website imports

Vitrine resolves Maps share links and matches the name and pin, or an exact street address, to its regional Overture Maps restaurant index. An Instagram or TikTok link matches only an exact indexed handle. TikTok's public oEmbed endpoint can also verify individual public creator profiles. The local index provides website and contact information where available, including matching social links. Google or Instagram account credentials are not required.

When Vitrine finds a business website, it imports linked public menus and reviews from that site. It follows a bounded set of pages, reads visible prices, structured data and text PDFs, and sends menu images to local browser OCR when it cannot find text prices. A supplied public menu URL or photo also works directly.

To refresh the open business directory, run `python -m pip install 'overturemaps==2.1.1'` and `python scripts/build-place-index.py`. The script selects regional shards through Overture's STAC catalog, reads only overlapping Parquet ranges, and writes `lib/vitrine-place-index.json`. The generated index records its release and regions. [Overture Maps attribution and licences](https://docs.overturemaps.org/attribution/#places).

`POST /api/source-preview` accepts `{ "source": "<link>", "website": "<optional official site>" }` from the Vitrine origin. It returns the resolved link, matching directory or verified profile details when available, and an import result or website-specific error. Draft menus save as editable rows. The import preview attributes photos and review excerpts to the publishing website.

### Google Maps reader

Run the [Gosom v1.30.1](https://github.com/gosom/google-maps-scraper/releases/tag/v1.30.1) Linux binary on a persistent Node.js host. Install its browser runtime with `PLAYWRIGHT_INSTALL_ONLY=1 /opt/vitrine/gosom`. Start the backend reader with:

```sh
VITRINE_GOSOM_BIN=/opt/vitrine/gosom node scripts/gosom-service.mjs
```

It listens on loopback port 8788. Set `VITRINE_PLAYWRIGHT_MODULE` to the absolute path of the installed Playwright driver's `package/index.mjs` to enable discovery of visible Maps menu and ordering links. The optional `VITRINE_CHROMIUM_BIN` points to an installed headless Chromium executable. These paths can reuse Gosom's Playwright runtime. The reader uses a fresh browser context and requires no Google API key or account.

Connect the service to Sites through a registered private HTTP tunnel using the alias `maps_import` to supply `CUSTOMER_HTTP_MAPS_IMPORT`. The regional directory remains available as a fallback. The preview displays up to five photos and three short review excerpts from the listing. Prices come from the restaurant's linked public menu or ordering storefront. Check imported prices before publishing.

### OpenAI Hybrid OCR & Autonomous AI Menu Scraper

Vitrine's internal admin tool includes a Google Maps Venue & Menu Scraper at `/admin/menu-scraper` (backed by `GET/POST /api/admin/menu-scraper`) and flat menu-dataset exports (`GET /api/batch-import?dataset=menus&format=csv|json|jsonl`). Both `/admin/menu-scraper` and `/admin/batch` support three extraction engines:

- **Hybrid (`hybrid`, default)**: runs free internal Tesseract OCR first (locally in Node or via sidecar `POST /ocr`), structures raw OCR text with a cheap text-only OpenAI call, and escalates to Vision only for photos where OCR fails or confidence is low.
- **Deep AI Agent (`ai_agent`)**: autonomous OpenAI tool-calling agent that inspects Google Maps, follows discovered links (website, PDFs, Link-in-Bio, Instagram/TikTok), runs internal OCR first, escalates to Vision only if needed, and returns a full venue profile, menu dataset, and step-by-step execution trace.
- **Direct Vision Only (`vision_only`)**: sends menu photos directly to Vision LLM.

Configure OpenAI / custom OpenAI-compatible LLMs via server environment secrets:

- `OPENAI_API_KEY`: Official OpenAI / ChatGPT API key (set in `.dev.vars` / `.env.local` locally, Cloudflare deployment secrets in production, or paste directly in `/admin/menu-scraper` for a session)
- `OPENAI_VISION_MODEL` / `VITRINE_VISION_MODEL`: Model ID (defaults to `gpt-6-luna`; supports `gpt-4o-mini`, `gpt-4o`, `gpt-4.1-mini`, `gpt-4.1`, or custom model IDs)
- `OPENAI_BASE_URL` / `VITRINE_VISION_BASE_URL`: Optional OpenAI-compatible endpoint (e.g. OpenRouter, Groq, Ollama, vLLM)
- `VITRINE_VISION_PROVIDER`: Optional explicit provider override (`openai`, `gemini`, or `anthropic`)
