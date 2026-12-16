# Dotslug CLI & MCP Kit

Check domain availability across **30 curated TLDs** (or any ICANN TLD), neutral **annual renewal, Year-1, and 3-year registrar pricing** across 7 registrars, and **30 developer & social usernames/handles** in under 1 second — from your terminal, AI coding agent, n8n workflow, or Google Sheet.

- **Zero dependencies** — pure Node 20+ native ESM (`npx github:dotslug/dotslug`; `npx dotslug` pending npm publish)
- **Zero affiliate links** — clean direct registrar URLs ranked by neutral annual renewal cost (with Year-1 and 3-year total included)
- **Honest 3-state verdicts** — `available`, `taken`, and `uncertain` (all-uncertain lookups charge `0` units)
- **One repo, every client** — npm CLI, Remote Streamable HTTP MCP (`https://dotslug.com/mcp`), Claude Code plugin, Cursor plugin, `skills.sh` skill, n8n template, and Google Sheets Apps Script

---

## 3-Second Quick Start

```bash
# Single name check (anonymous trial works immediately, no key required)
npx github:dotslug/dotslug launchgrid

# Check multiple candidates in parallel
npx github:dotslug/dotslug launchgrid voxly kova

# Check a list from a file (auto-chunks up to 50 names/request)
npx github:dotslug/dotslug --file names.txt --preset core --handles dev

# Once published to npm:
# npx dotslug launchgrid
```

### Example Output

Illustrative output. Availability changes over time; registrar prices come from the catalog snapshot verified on `2026-12-09`.

```text
shipkoala  4/10 domains available · 3/4 handles available · 412ms

DOMAIN         STATUS     BEST 3-YR    PRICE                   REGISTRAR / INFO
─────────────  ─────────  ───────────  ──────────────────────  ─────────────────────────────────────────────────
shipkoala.com  taken                -  -                       https://vaneform.com/?q=shipkoala.com&utm_source=dotslug&utm_medium=referral
shipkoala.ai   available  $240.00/3yr  $80.00/yr               Cloudflare (at-cost)
shipkoala.dev  available   $32.08/3yr  $6.84 1st / $12.62 ren  Spaceship
shipkoala.app  available   $36.60/3yr  $8.20 1st / $14.20 ren  Cloudflare (at-cost)

HANDLE  STATUS     PROFILE
──────  ─────────  ──────────────────────────────
GitHub  available  https://github.com/shipkoala
X       uncertain  https://x.com/shipkoala
npm     available  https://www.npmjs.com/package/shipkoala
PyPI    available  https://pypi.org/project/shipkoala/

Credits remaining: 14  |  Plan: anonymous  |  Charged: 1 unit(s)  |  412ms
```

---

## Batch Screening & Export Formats

Read candidate names from a file (newlines, commas, or `#` comments supported) or pipe from stdin (`--file -`), and export to JSON, CSV, or GitHub-Flavored Markdown:

```bash
# Export CSV for spreadsheets
npx github:dotslug/dotslug --file names.txt --csv > candidates.csv

# Export Markdown table for PRs, issues, or Notion
npx github:dotslug/dotslug launchgrid voxly kova --md

# Raw API JSON for jq / scripts
npx github:dotslug/dotslug launchgrid --json | jq '.domains[] | select(.status=="available") | .domain'

# Full 30 TLDs + all 30 handles incl. Deep Social (Instagram, LinkedIn, Reddit, Product Hunt; 4 units/name)
export DOTSLUG_API_KEY="dsl_live_your_key_here"
npx github:dotslug/dotslug launchgrid --preset all --handles all --deep-social
```

### CLI Options

| Flag | Description |
| --- | --- |
| `--preset <name>` | TLD preset: `core` (10), `brand` (8), `tech` (6), `creator` (6), `all` (30) |
| `--tlds <csv>` | Explicit comma-separated ICANN TLDs (e.g. `com,ai,dev,store`) |
| `--handles <preset>` | Handle preset (`core`, `dev`, `creator`, `social`, `all`), comma-separated platforms, or `none` |
| `--deep-social` | Enable `producthunt`, `instagram`, `reddit`, and `linkedin` checks (prepaid credits, 3–4 units/name, max 10 names/batch). Defaults `--handles` to `all` when omitted; rejects `--handles none`, `core`, `dev`, or handle lists without deep platforms. Explicit deep platforms in `--handles` also trigger Deep Social metering |
| `--force-refresh` | Bypass cache for live lookups (`2` units/name) |
| `-f, --file <path>` | Read candidates from file or `-` for stdin (auto-chunks up to 50 names/request) |
| `--json` / `--csv` / `--md` | Machine-readable JSON, RFC 4180 CSV, or Markdown table output |
| `--no-color` | Disable ANSI colors (also respects `NO_COLOR`) |
| `-k, --api-key <key>` | Dotslug API key (defaults to `$DOTSLUG_API_KEY`) |
| `--api-url <url>` | Custom API base URL (defaults to `$DOTSLUG_API_URL` or `https://dotslug.com`) |

---

## Remote MCP Server Setup

Connect any MCP-compatible coding agent directly to Dotslug's Streamable HTTP endpoint (`https://dotslug.com/mcp`). Anonymous Core queries work out of the box; pass a `dsl_live_...` key from [dotslug.com/account](https://dotslug.com/account) for higher quotas, 30 TLDs, Deep Social, and 50-name batches.

### Claude Code

```bash
claude mcp add --transport http dotslug https://dotslug.com/mcp \
  --header "Authorization: Bearer dsl_live_your_key_here"
```

### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "dotslug": {
      "url": "https://dotslug.com/mcp",
      "headers": {
        "Authorization": "Bearer dsl_live_your_key_here"
      }
    }
  }
}
```

### Codex CLI

```bash
export DOTSLUG_API_KEY="dsl_live_your_key_here"
codex mcp add dotslug \
  --url https://dotslug.com/mcp \
  --bearer-token-env-var DOTSLUG_API_KEY
```

### Windsurf (`mcp_config.json`)

```json
{
  "mcpServers": {
    "dotslug": {
      "serverUrl": "https://dotslug.com/mcp",
      "headers": {
        "Authorization": "Bearer dsl_live_your_key_here"
      }
    }
  }
}
```

### VS Code (`.vscode/mcp.json`)

```json
{
  "servers": {
    "dotslug": {
      "type": "http",
      "url": "https://dotslug.com/mcp",
      "headers": {
        "Authorization": "Bearer dsl_live_your_key_here"
      }
    }
  }
}
```

### Agent Skill (`skills.sh`)

Install the Dotslug naming verification skill so your agent always checks live domains and handles before suggesting project names:

```bash
npx skills add dotslug/dotslug
```

---

## Zero-Affiliate Neutrality

Dotslug earns revenue strictly from prepaid API/bulk check units. Every registrar quote across **Cloudflare, Porkbun, Spaceship, Dynadot, Namecheap, Name.com, and GoDaddy** uses clean direct registration URLs with zero affiliate tracking codes, zero sponsored placement, and transparent **annual renewal, Year-1, and 3-year total cost** (`1st year + 2 × renewal`) so teaser first-year pricing stays visible alongside true renewal cost.

---

## Transparent Prepaid Pricing

Credits never expire. No recurring subscriptions.

| Tier | Price | Credits | Limits & Capabilities |
| --- | --- | --- | --- |
| **Anonymous Trial** | Free | `15` units / 24h | Core preset, up to 3 names/batch, zero sign-up |
| **Free API Key** | Free | `100` signup units (never expires) | Core & Extended, up to 5 names/batch, 20 req/min |
| **Launch Pack** | **$5** | `2,500` units | All 30 TLDs + 30 handles (incl. Deep Social), up to 50 names/batch, 60 req/min, Card · Alipay · WeChat · Crypto |
| **Builder Pack** | **$19** | `12,000` units *(+15% first top-up = 13,800)* | All 30 TLDs + 30 handles, up to 50 names/batch, 100 req/min, Card · Alipay · WeChat · Crypto |
| **Scale Pack** | **$49** | `40,000` units *(+15% first top-up = 46,000)* | All 30 TLDs + 30 handles, up to 50 names/batch, 150 req/min, PDF invoice, Card · Alipay · WeChat · Crypto |

**Unit Metering (by resolved targets)**: Core (`<=10` TLDs, `<=8` non-deep handles, cached, zero deep targets) = `1` unit/name · Extended (`>10` TLDs, `>8` non-deep handles, or `forceRefresh`, including requests with `0` resolved deep targets) = `2` units/name · Deep Social (when resolved handles include `producthunt`, `instagram`, `reddit`, or `linkedin`; max `10` names/batch) = `3` units/name (`4` with Extended). Confirmed all-uncertain responses charge `0` units.

Get an API key at [dotslug.com/account](https://dotslug.com/account) · View pricing at [dotslug.com/pricing](https://dotslug.com/pricing) · Read full docs at [dotslug.com/docs](https://dotslug.com/docs).

---

## Official SDKs

Call the same `/api/v1/check` endpoint from code with typed results, honest 3-state verdicts, and registrar quote helpers:

| Language | Repository | Install |
| --- | --- | --- |
| Go (pure stdlib) | [dotslug/dotslug-go](https://github.com/dotslug/dotslug-go) | `go get github.com/dotslug/dotslug-go@v0.1.0` |
| Python (sync + async) | [dotslug/dotslug-python](https://github.com/dotslug/dotslug-python) | `pip install git+https://github.com/dotslug/dotslug-python` |
| TypeScript / JavaScript | [dotslug/dotslug-js](https://github.com/dotslug/dotslug-js) | `dotslug-sdk` (npm) · `@dotslug/sdk` (JSR) *(pending registry publish)* |

---

## Workflow Templates

- **n8n Bulk Name Screener** — [`templates/n8n-bulk-name-check.json`](./templates/n8n-bulk-name-check.json): Import into n8n, attach a Header Auth credential (`Authorization: Bearer dsl_live_...`), and automatically batch-screen candidate names for available `.com`/`.ai` domains + `github`/`npm` handles.
- **Google Sheets Add-On Script** — [`templates/google-sheets-dotslug.gs`](./templates/google-sheets-dotslug.gs): Paste into Extensions → Apps Script for `=DOTSLUG_CHECK(A2)` and a **Dotslug → Bulk Check Selected Rows (up to 50)** menu item.

---

## License

MIT © 2026 [Dotslug](https://dotslug.com)
