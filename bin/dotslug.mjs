#!/usr/bin/env node

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DEFAULT_API_URL = 'https://dotslug.com'
const TLD_PRESETS = new Set(['core', 'brand', 'tech', 'creator', 'all'])
const HANDLE_PRESETS = new Set(['core', 'dev', 'creator', 'social', 'all'])
const DEEP_SOCIAL_HANDLES = new Set(['instagram', 'linkedin', 'reddit', 'producthunt'])
const STANDARD_BATCH_MAX = 50
const DEEP_SOCIAL_BATCH_MAX = 10
const API_REQUEST_TIMEOUT_MS = 60_000

function readPackageVersion() {
  try {
    const pkgPath = resolve(__dirname, '..', 'package.json')
    const raw = readFileSync(pkgPath, 'utf8')
    const pkg = JSON.parse(raw)
    return typeof pkg.version === 'string' && pkg.version ? pkg.version : '0.1.0'
  } catch {
    return '0.1.0'
  }
}

const VERSION = readPackageVersion()

const HELP_TEXT = `dotslug v${VERSION} — Check domains, neutral 3-year registrar pricing, and handles in <1s.

Usage:
  dotslug <name> [name2 ...] [options]
  dotslug --file <names.txt> [options]

Options:
  --preset <name>       TLD preset: core | brand | tech | creator | all (default: core)
  --tlds <csv>          Explicit comma-separated TLDs (e.g. com,ai,dev,io)
  --handles <preset>    Handle preset: core | dev | creator | social | all
                        or comma-separated platforms (e.g. github,x,npm,pypi) or "none"
  --deep-social         Include Instagram, LinkedIn, Reddit, Product Hunt (prepaid credits)
  --force-refresh       Bypass cache for live lookups (Extended: 2 units/name)
  -f, --file <path>     Read candidate names from file (use "-" for stdin; max 50/request)
  --json                Output raw JSON response
  --csv                 Output RFC 4180 CSV
  --md                  Output GitHub-Flavored Markdown table
  --no-color            Disable ANSI colors
  -k, --api-key <key>   Dotslug API key (default: $DOTSLUG_API_KEY)
  --api-url <url>       API base URL (default: $DOTSLUG_API_URL or ${DEFAULT_API_URL})
  -v, --version         Show CLI version
  -h, --help            Show this help message

Examples:
  npx github:dotslug/dotslug launchgrid
  npx github:dotslug/dotslug launchgrid voxly kova --preset core
  npx github:dotslug/dotslug --file names.txt --handles dev --csv > results.csv
  DOTSLUG_API_KEY=dsl_live_... npx github:dotslug/dotslug launchgrid --preset all --handles all --deep-social
  (or use "npx dotslug ..." once published to npm)

Docs & API keys: https://dotslug.com/docs · https://dotslug.com/account
`

function createStyler(enabled) {
  const wrap = (code) => (text) => (enabled ? `\x1b[${code}m${text}\x1b[0m` : String(text))
  return {
    bold: wrap('1'),
    dim: wrap('2'),
    green: wrap('32'),
    red: wrap('31'),
    yellow: wrap('33'),
    cyan: wrap('36'),
    magenta: wrap('35'),
    gray: wrap('90'),
  }
}

function stripAnsi(str) {
  return String(str).replace(/\x1b\[[0-9;]*m/g, '')
}

function padEndVisible(str, width) {
  const len = stripAnsi(str).length
  if (len >= width) return String(str)
  return String(str) + ' '.repeat(width - len)
}

function padStartVisible(str, width) {
  const len = stripAnsi(str).length
  if (len >= width) return String(str)
  return ' '.repeat(width - len) + String(str)
}

function computeThreeYearTotalUsd(quote) {
  return Number((quote.firstYearUsd + quote.renewalUsd * 2).toFixed(2))
}

function pickBestThreeYearQuote(domainResult) {
  const quotes = Array.isArray(domainResult.registrars) ? domainResult.registrars : []
  if (quotes.length > 0) {
    const sorted = [...quotes].sort(
      (a, b) =>
        computeThreeYearTotalUsd(a) - computeThreeYearTotalUsd(b) ||
        a.renewalUsd - b.renewalUsd ||
        a.firstYearUsd - b.firstYearUsd ||
        Number(Boolean(b.atCost)) - Number(Boolean(a.atCost)) ||
        String(a.registrarName).localeCompare(String(b.registrarName)),
    )
    return sorted[0]
  }
  return domainResult.cheapestRenewal ?? domainResult.cheapestFirstYear ?? null
}

function formatUsd(amount) {
  return `$${Number(amount).toFixed(2)}`
}

function formatUnitPrice(quote) {
  if (!quote) return '-'
  if (quote.firstYearUsd === quote.renewalUsd) {
    return `${formatUsd(quote.firstYearUsd)}/yr`
  }
  return `${formatUsd(quote.firstYearUsd)} 1st / ${formatUsd(quote.renewalUsd)} ren`
}

function parseNamesFromText(text) {
  const names = []
  const lines = String(text).split(/\r?\n/)
  for (const rawLine of lines) {
    const withoutComment = rawLine.replace(/#.*$/, '').trim()
    if (!withoutComment) continue
    const parts = withoutComment.split(/[,\t;]+/)
    for (const part of parts) {
      const cleaned = part.trim()
      if (cleaned) names.push(cleaned)
    }
  }
  return names
}

function dedupePreserveOrder(items) {
  const seen = new Set()
  const out = []
  for (const item of items) {
    const key = item.trim().toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(item.trim())
  }
  return out
}

function parseArgs(argv) {
  const opts = {
    names: [],
    file: null,
    preset: null,
    tlds: null,
    handles: null,
    deepSocial: false,
    forceRefresh: false,
    format: 'table',
    noColor: Boolean(process.env.NO_COLOR),
    apiKey: process.env.DOTSLUG_API_KEY?.trim() || '',
    apiUrl: (process.env.DOTSLUG_API_URL?.trim() || DEFAULT_API_URL).replace(/\/+$/, ''),
    help: false,
    version: false,
  }

  const takeValue = (arg, next, flagName) => {
    const eqIndex = arg.indexOf('=')
    if (eqIndex !== -1) {
      const val = arg.slice(eqIndex + 1)
      if (!val) throw new Error(`Missing value for ${flagName}.`)
      return { value: val, consumedNext: false }
    }
    if (next === undefined || next.startsWith('-')) {
      if (flagName === '--file' && next === '-') {
        return { value: '-', consumedNext: true }
      }
      throw new Error(`Missing value for ${flagName}.`)
    }
    return { value: next, consumedNext: true }
  }

  let positionalOnly = false
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (positionalOnly) {
      opts.names.push(arg)
      continue
    }
    if (arg === '--') {
      positionalOnly = true
      continue
    }
    if (arg === '-h' || arg === '--help') {
      opts.help = true
      continue
    }
    if (arg === '-v' || arg === '--version') {
      opts.version = true
      continue
    }
    if (arg === '--deep-social') {
      opts.deepSocial = true
      continue
    }
    if (arg === '--force-refresh') {
      opts.forceRefresh = true
      continue
    }
    if (arg === '--json') {
      opts.format = 'json'
      continue
    }
    if (arg === '--csv') {
      opts.format = 'csv'
      continue
    }
    if (arg === '--md') {
      opts.format = 'md'
      continue
    }
    if (arg === '--no-color') {
      opts.noColor = true
      continue
    }

    const flag = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg

    if (flag === '--preset') {
      const { value, consumedNext } = takeValue(arg, argv[i + 1], '--preset')
      if (consumedNext) i += 1
      const normalized = value.trim().toLowerCase()
      if (!TLD_PRESETS.has(normalized)) {
        throw new Error(
          `Invalid --preset "${value}". Use one of: core, brand, tech, creator, all.`,
        )
      }
      opts.preset = normalized
      continue
    }

    if (flag === '--tlds') {
      const { value, consumedNext } = takeValue(arg, argv[i + 1], '--tlds')
      if (consumedNext) i += 1
      const list = value
        .split(',')
        .map((t) => t.trim().toLowerCase().replace(/^\.+/, ''))
        .filter(Boolean)
      if (list.length === 0) {
        throw new Error('Provide at least one TLD for --tlds (e.g. --tlds com,ai,dev).')
      }
      opts.tlds = list
      continue
    }

    if (flag === '--handles') {
      const { value, consumedNext } = takeValue(arg, argv[i + 1], '--handles')
      if (consumedNext) i += 1
      opts.handles = value.trim().toLowerCase()
      continue
    }

    if (flag === '-f' || flag === '--file') {
      const { value, consumedNext } = takeValue(arg, argv[i + 1], '--file')
      if (consumedNext) i += 1
      opts.file = value
      continue
    }

    if (flag === '-k' || flag === '--api-key') {
      const { value, consumedNext } = takeValue(arg, argv[i + 1], '--api-key')
      if (consumedNext) i += 1
      opts.apiKey = value.trim()
      continue
    }

    if (flag === '--api-url') {
      const { value, consumedNext } = takeValue(arg, argv[i + 1], '--api-url')
      if (consumedNext) i += 1
      opts.apiUrl = value.trim().replace(/\/+$/, '')
      continue
    }

    if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}. Run "dotslug --help" for usage.`)
    }

    opts.names.push(arg)
  }

  return opts
}

function buildPayloadOptions(opts) {
  const payload = {}
  if (opts.preset) payload.tldPreset = opts.preset
  if (opts.tlds) payload.tlds = opts.tlds
  if (opts.handles !== null) {
    if (opts.handles === 'none' || opts.handles === '') {
      if (opts.deepSocial) {
        throw new Error(
          '--deep-social cannot be combined with --handles none. Omit --handles or pass --handles all|social|creator or a deep platform (instagram, linkedin, reddit, producthunt).',
        )
      }
      payload.handles = []
    } else if (HANDLE_PRESETS.has(opts.handles)) {
      if (opts.deepSocial && !['all', 'social', 'creator'].includes(opts.handles)) {
        throw new Error(
          `--deep-social requires --handles all|social|creator or an explicit deep platform (got "--handles ${opts.handles}"). Omit --handles to include all 30 handles.`,
        )
      }
      payload.handlePreset = opts.handles
    } else {
      const list = opts.handles
        .split(',')
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean)
      if (opts.deepSocial && !list.some((h) => DEEP_SOCIAL_HANDLES.has(h))) {
        throw new Error(
          '--deep-social requires at least one deep platform (instagram, linkedin, reddit, producthunt) in --handles, or omitting --handles.',
        )
      }
      if (list.length > 0) {
        payload.handles = list
      }
    }
  } else if (opts.deepSocial) {
    payload.handlePreset = 'all'
  }
  if (opts.deepSocial) payload.deepSocial = true
  if (opts.forceRefresh) payload.forceRefresh = true
  return payload
}

function chunkArray(items, size) {
  const chunks = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

async function callCheckApi({ apiUrl, apiKey, body }) {
  const endpoint = `${apiUrl}/api/v1/check`
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json',
    'user-agent': `dotslug-cli/${VERSION}`,
  }
  if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`
  }

  let response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(API_REQUEST_TIMEOUT_MS),
    })
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'TimeoutError'
    const detail = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      status: 0,
      headers: {},
      error: {
        code: isTimeout ? 'request_timeout' : 'network_error',
        message: isTimeout
          ? `Request to ${endpoint} timed out after ${API_REQUEST_TIMEOUT_MS / 1000}s.`
          : `Failed to reach ${endpoint}: ${detail}`,
      },
    }
  }

  const metaHeaders = {
    remaining: response.headers.get('x-dotslug-remaining'),
    plan: response.headers.get('x-dotslug-plan'),
    unitsCharged: response.headers.get('x-dotslug-units-charged'),
    refundStatus: response.headers.get('x-dotslug-refund-status')?.trim() || null,
    warning: response.headers.get('x-dotslug-warning'),
    retryAfter: response.headers.get('retry-after'),
  }

  let rawText = ''
  try {
    rawText = await response.text()
  } catch (err) {
    return {
      ok: false,
      status: response.status,
      headers: metaHeaders,
      error: {
        code: 'response_read_error',
        message: `Failed to read response body from ${endpoint}: ${err instanceof Error ? err.message : String(err)}`,
      },
    }
  }

  let parsed = null
  try {
    parsed = rawText ? JSON.parse(rawText) : null
  } catch {
    parsed = null
  }

  if (!response.ok) {
    const structured =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.error && typeof parsed.error === 'object'
        ? parsed.error
        : {
            code: `http_${response.status}`,
            message:
              (parsed && typeof parsed.message === 'string' && parsed.message) ||
              rawText.slice(0, 200) ||
              response.statusText ||
              `HTTP ${response.status}`,
          }
    return {
      ok: false,
      status: response.status,
      headers: metaHeaders,
      error: structured,
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      status: response.status,
      headers: metaHeaders,
      error: {
        code: 'invalid_response',
        message: `Expected JSON object from ${endpoint} (HTTP ${response.status}).`,
      },
    }
  }

  if (Array.isArray(body.names)) {
    const expectedNames = body.names
    const okBatch =
      typeof parsed.count === 'number' &&
      parsed.count === expectedNames.length &&
      typeof parsed.durationMs === 'number' &&
      Number.isFinite(parsed.durationMs) &&
      parsed.durationMs >= 0 &&
      Array.isArray(parsed.results) &&
      parsed.results.length === expectedNames.length &&
      parsed.results.every((item, idx) => isValidNameResult(item, expectedNames[idx]))
    if (!okBatch) {
      return {
        ok: false,
        status: response.status,
        headers: metaHeaders,
        error: {
          code: 'invalid_response',
          message: `Unexpected batch response from ${endpoint}: expected ${expectedNames.length} ordered result(s) with count and finite durationMs.`,
        },
      }
    }
  } else if (!isValidNameResult(parsed, body.name)) {
    return {
      ok: false,
      status: response.status,
      headers: metaHeaders,
      error: {
        code: 'invalid_response',
        message: `Unexpected name-check response shape from ${endpoint}.`,
      },
    }
  }

  return {
    ok: true,
    status: response.status,
    headers: metaHeaders,
    data: parsed,
  }
}

const VALID_STATUSES = new Set(['available', 'taken', 'uncertain'])
const VALID_DOMAIN_METHODS = new Set(['rdap', 'whois', 'dns', 'upstream', 'cache'])
const VALID_HANDLE_METHODS = new Set(['http', 'registry', 'api', 'xfeed', `h${'op'}`, 'proxy', 'cache', 'skipped'])
const VALID_REGISTRARS = new Set(['cloudflare', 'porkbun', 'spaceship', 'dynadot', 'namecheap', 'namecom', 'godaddy'])
const VALID_HANDLE_PLATFORMS = new Set([
  'x', 'github', 'npm', 'pypi', 'youtube', 'bluesky', 'telegram', 'discord',
  'gitlab', 'huggingface', 'dockerhub', 'crates', 'rubygems', 'homebrew', 'devto', 'hackernews',
  'substack', 'medium', 'figma', 'dribbble', 'gumroad', 'linktree', 'buymeacoffee', 'producthunt',
  'tiktok', 'twitch', 'pinterest', 'instagram', 'reddit', 'linkedin',
])
const VALID_HANDLE_CATEGORIES = new Set(['core', 'dev', 'creator', 'social'])
const VALID_HANDLE_TIERS = new Set(['direct', 'xfeed', 'deep_proxy'])
const VALID_TLD_RE = /^[a-z]{2,24}$/
const UTC_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/
const ASCII_PRINTABLE_RE = /^[\x21-\x7e]+$/
const RAW_HTTP_AUTH_RE = /^https?:\/\/([^/?#]+)(?:[/?#]|$)/i
const DNS_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/
const NUMERIC_OR_HEX_LABEL_RE = /^(?:\d+|0[xX][0-9a-fA-F]*)$/
const NUMERIC_DOT_RE = /^[\d.]+$/
const STRICT_IPV4_RE = /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/
const SUMMARY_FIELDS = [
  'availableDomains',
  'takenDomains',
  'uncertainDomains',
  'availableHandles',
  'takenHandles',
  'uncertainHandles',
]

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function isNonNegativeFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isNonNegativeInt(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isValidIpv4(host) {
  return STRICT_IPV4_RE.test(host) && host.split('.').every((part) => Number(part) <= 255)
}

function isValidDnsHost(host) {
  const trimmed = host.endsWith('.') ? host.slice(0, -1) : host
  if (trimmed.length === 0 || trimmed.length > 253 || trimmed.includes('..')) return false
  const labels = trimmed.split('.')
  if (!labels.every((label) => DNS_LABEL_RE.test(label))) return false
  return !NUMERIC_OR_HEX_LABEL_RE.test(labels[labels.length - 1])
}

function isHttpUrl(value) {
  if (typeof value !== 'string' || !ASCII_PRINTABLE_RE.test(value)) return false
  const authMatch = RAW_HTTP_AUTH_RE.exec(value)
  if (!authMatch) return false
  const authority = authMatch[1]
  if (authority.includes('@')) return false

  let rawHost = authority
  if (authority.startsWith('[')) {
    const closeIdx = authority.indexOf(']')
    if (closeIdx <= 1) return false
    rawHost = authority.slice(0, closeIdx + 1)
    if (rawHost.includes('%')) return false
    const rest = authority.slice(closeIdx + 1)
    if (rest) {
      if (!/^:\d+$/.test(rest)) return false
      const p = Number(rest.slice(1))
      if (!Number.isInteger(p) || p < 1 || p > 65535) return false
    }
  } else {
    const colonIdx = authority.indexOf(':')
    if (colonIdx !== -1) {
      if (colonIdx === 0 || authority.indexOf(':', colonIdx + 1) !== -1) return false
      const portStr = authority.slice(colonIdx + 1)
      if (!/^\d+$/.test(portStr)) return false
      const p = Number(portStr)
      if (!Number.isInteger(p) || p < 1 || p > 65535) return false
      rawHost = authority.slice(0, colonIdx)
    }
  }

  try {
    const u = new URL(value)
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return false
    if (rawHost.startsWith('[')) {
      return u.hostname.startsWith('[') && u.hostname.endsWith(']') && !u.hostname.includes('%')
    }
    if (NUMERIC_DOT_RE.test(rawHost) || NUMERIC_DOT_RE.test(u.hostname)) {
      return isValidIpv4(rawHost) && isValidIpv4(u.hostname)
    }
    if (isValidIpv4(rawHost) && isValidIpv4(u.hostname)) return true
    return isValidDnsHost(rawHost) && isValidDnsHost(u.hostname)
  } catch {
    return false
  }
}

function isIsoDatetime(value) {
  if (typeof value !== 'string') return false
  const m = UTC_DATETIME_RE.exec(value)
  if (!m) return false
  const d = new Date(value)
  return (
    !Number.isNaN(d.getTime()) &&
    d.getUTCFullYear() === Number(m[1]) &&
    d.getUTCMonth() + 1 === Number(m[2]) &&
    d.getUTCDate() === Number(m[3]) &&
    d.getUTCHours() === Number(m[4]) &&
    d.getUTCMinutes() === Number(m[5]) &&
    d.getUTCSeconds() === Number(m[6])
  )
}

function isValidQuote(value) {
  return (
    isPlainObject(value) &&
    typeof value.registrar === 'string' &&
    VALID_REGISTRARS.has(value.registrar) &&
    typeof value.registrarName === 'string' &&
    value.registrarName.length > 0 &&
    typeof value.tld === 'string' &&
    VALID_TLD_RE.test(value.tld) &&
    isNonNegativeFinite(value.firstYearUsd) &&
    isNonNegativeFinite(value.renewalUsd) &&
    value.currency === 'USD' &&
    typeof value.atCost === 'boolean' &&
    isHttpUrl(value.buyUrl) &&
    (value.note === undefined || typeof value.note === 'string')
  )
}

function isValidSummary(value) {
  return isPlainObject(value) && SUMMARY_FIELDS.every((key) => isNonNegativeInt(value[key]))
}

function isValidMeta(value) {
  return (
    isPlainObject(value) &&
    (value.tldPreset === undefined || (typeof value.tldPreset === 'string' && TLD_PRESETS.has(value.tldPreset))) &&
    (value.handlePreset === undefined || (typeof value.handlePreset === 'string' && HANDLE_PRESETS.has(value.handlePreset))) &&
    (value.deepSocialIncluded === undefined || typeof value.deepSocialIncluded === 'boolean') &&
    (value.unitsCharged === undefined || isNonNegativeInt(value.unitsCharged))
  )
}

function isValidDomainResult(value) {
  return (
    isPlainObject(value) &&
    typeof value.domain === 'string' &&
    value.domain.length > 0 &&
    typeof value.tld === 'string' &&
    VALID_TLD_RE.test(value.tld) &&
    typeof value.status === 'string' &&
    VALID_STATUSES.has(value.status) &&
    typeof value.method === 'string' &&
    VALID_DOMAIN_METHODS.has(value.method) &&
    typeof value.cached === 'boolean' &&
    isIsoDatetime(value.checkedAt) &&
    isNonNegativeFinite(value.latencyMs) &&
    Array.isArray(value.registrars) &&
    value.registrars.every(isValidQuote) &&
    'cheapestFirstYear' in value &&
    (value.cheapestFirstYear === null || isValidQuote(value.cheapestFirstYear)) &&
    'cheapestRenewal' in value &&
    (value.cheapestRenewal === null || isValidQuote(value.cheapestRenewal)) &&
    'vaneformSlug' in value &&
    (value.vaneformSlug === null || typeof value.vaneformSlug === 'string') &&
    'vaneformUrl' in value &&
    (value.vaneformUrl === null || isHttpUrl(value.vaneformUrl)) &&
    (value.reason === undefined || typeof value.reason === 'string')
  )
}

function isValidHandleResult(value) {
  return (
    isPlainObject(value) &&
    typeof value.platform === 'string' &&
    VALID_HANDLE_PLATFORMS.has(value.platform) &&
    typeof value.platformLabel === 'string' &&
    value.platformLabel.length > 0 &&
    typeof value.handle === 'string' &&
    value.handle.length > 0 &&
    typeof value.status === 'string' &&
    VALID_STATUSES.has(value.status) &&
    isHttpUrl(value.profileUrl) &&
    typeof value.method === 'string' &&
    VALID_HANDLE_METHODS.has(value.method) &&
    typeof value.cached === 'boolean' &&
    isIsoDatetime(value.checkedAt) &&
    isNonNegativeFinite(value.latencyMs) &&
    (value.category === undefined || (typeof value.category === 'string' && VALID_HANDLE_CATEGORIES.has(value.category))) &&
    (value.tier === undefined || (typeof value.tier === 'string' && VALID_HANDLE_TIERS.has(value.tier))) &&
    (value.reason === undefined || typeof value.reason === 'string')
  )
}

function isValidNameResult(value, expectedName) {
  return (
    isPlainObject(value) &&
    typeof value.query === 'string' &&
    value.query.trim().length > 0 &&
    (expectedName === undefined || value.query === expectedName) &&
    typeof value.slug === 'string' &&
    value.slug.trim().length > 0 &&
    'requestedTld' in value &&
    (value.requestedTld === null || (typeof value.requestedTld === 'string' && VALID_TLD_RE.test(value.requestedTld))) &&
    isValidSummary(value.summary) &&
    isIsoDatetime(value.checkedAt) &&
    isNonNegativeFinite(value.durationMs) &&
    Array.isArray(value.domains) &&
    value.domains.every(isValidDomainResult) &&
    Array.isArray(value.handles) &&
    value.handles.every(isValidHandleResult) &&
    (value.meta === undefined || isValidMeta(value.meta))
  )
}

function headersToUsage(headers) {
  if (!headers) return null
  return {
    remaining: headers.remaining !== null ? Number(headers.remaining) : null,
    plan: headers.plan ?? null,
    unitsCharged: headers.unitsCharged !== null ? Number(headers.unitsCharged) : null,
    refundStatus: headers.refundStatus ?? null,
    warning: headers.warning ?? null,
  }
}

function writeJsonError(failure, completedUsage = null) {
  const payload = {
    error: failure.error ?? {},
    usage: headersToUsage(failure.headers),
    ...(completedUsage ? { completedUsage } : {}),
  }
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`)
}

function printStructuredError(failure, styler, completedUsage = null) {
  const err = failure.error ?? {}
  const statusLabel = failure.status ? `HTTP ${failure.status}` : 'Network error'
  const codeLabel = err.code ? ` (${err.code})` : ''
  const lines = []

  lines.push(styler.red(`${styler.bold(`Error [${statusLabel}${codeLabel}]:`)} ${err.message || 'Request failed.'}`))

  if (typeof err.remaining === 'number' || typeof err.requestedUnits === 'number') {
    const parts = []
    if (typeof err.remaining === 'number') parts.push(`remaining: ${err.remaining}`)
    if (typeof err.requestedUnits === 'number') parts.push(`requested: ${err.requestedUnits}`)
    if (err.recommendedPack) parts.push(`pack: ${err.recommendedPack}`)
    lines.push(`  ${styler.dim('Quota:')}   ${parts.join(' · ')}`)
  }

  if (err.agentHint) {
    lines.push(`  ${styler.yellow('Hint:')}    ${err.agentHint}`)
  }
  if (err.upgradeUrl) {
    lines.push(`  ${styler.cyan('Upgrade:')} ${err.upgradeUrl}`)
  }
  if (err.accountUrl) {
    lines.push(`  ${styler.cyan('Account:')} ${err.accountUrl}`)
  }
  if (failure.headers?.refundStatus) {
    lines.push(`  ${styler.yellow('Settlement:')} ${failure.headers.refundStatus}`)
  }
  if (completedUsage) {
    const completedParts = []
    if (completedUsage.unitsCharged !== null) completedParts.push(`${completedUsage.unitsCharged} unit(s)`)
    if (completedUsage.refundStatus) completedParts.push(`refund status: ${completedUsage.refundStatus}`)
    if (completedParts.length > 0) {
      lines.push(`  ${styler.dim('Completed:')} ${completedParts.join(' · ')}`)
    }
  }
  if (failure.headers?.retryAfter) {
    lines.push(`  ${styler.dim('Retry:')}   Wait ${failure.headers.retryAfter}s before retrying`)
  }

  process.stderr.write(`${lines.join('\n')}\n`)
}

function escapeCsvCell(value) {
  const raw = value === null || value === undefined ? '' : String(value)
  const text = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

function pickBestAvailableDomain(result) {
  const available = (result.domains || []).filter((d) => d.status === 'available')
  if (available.length === 0) return null

  let best = null
  for (const domain of available) {
    const quote = pickBestThreeYearQuote(domain)
    const threeYear = quote ? computeThreeYearTotalUsd(quote) : Number.POSITIVE_INFINITY
    if (!best || threeYear < best.threeYear) {
      best = { domain, quote, threeYear }
    }
  }
  return best
}

function renderCsv(results) {
  const header = [
    'slug',
    'available_tlds',
    'best_3yr_domain',
    'best_3yr_registrar',
    'best_3yr_total_usd',
    'best_3yr_first_year_usd',
    'best_3yr_renewal_usd',
    'available_handles',
    'taken_handles',
    'uncertain_handles',
    'duration_ms',
  ]
  const rows = [header.join(',')]

  for (const res of results) {
    const availDomains = (res.domains || []).filter((d) => d.status === 'available')
    const availTlds = availDomains.map((d) => `.${d.tld}`).join(' ')
    const best = pickBestAvailableDomain(res)
    const bestQuote = best?.quote ?? null
    const availHandles = (res.handles || [])
      .filter((h) => h.status === 'available')
      .map((h) => h.platform)
      .join(' ')
    const takenHandles = (res.handles || [])
      .filter((h) => h.status === 'taken')
      .map((h) => h.platform)
      .join(' ')
    const uncertainHandles = (res.handles || [])
      .filter((h) => h.status === 'uncertain')
      .map((h) => h.platform)
      .join(' ')

    rows.push(
      [
        res.slug,
        availTlds,
        best?.domain?.domain ?? '',
        bestQuote?.registrarName ?? '',
        bestQuote ? computeThreeYearTotalUsd(bestQuote).toFixed(2) : '',
        bestQuote ? bestQuote.firstYearUsd.toFixed(2) : '',
        bestQuote ? bestQuote.renewalUsd.toFixed(2) : '',
        availHandles,
        takenHandles,
        uncertainHandles,
        res.durationMs ?? '',
      ]
        .map(escapeCsvCell)
        .join(','),
    )
  }

  return `${rows.join('\n')}\n`
}

function formatHandleStateInline(handles, styler) {
  if (!Array.isArray(handles) || handles.length === 0) {
    return styler.dim('skipped')
  }
  return handles
    .map((h) => {
      const label = h.platform
      if (h.status === 'available') return styler.green(`${label}:available`)
      if (h.status === 'taken') return styler.red(`${label}:taken`)
      return styler.yellow(`${label}:uncertain`)
    })
    .join('  ')
}

function formatHandleStateMd(handles) {
  if (!Array.isArray(handles) || handles.length === 0) return 'skipped'
  return handles
    .map((h) => {
      const icon = h.status === 'available' ? '✓' : h.status === 'taken' ? '✗' : '?'
      return `${icon} ${h.platform} (${h.status})`
    })
    .join(', ')
}

function renderMarkdown(results, meta) {
  const lines = []
  lines.push('| Name | Available TLDs (Best 3-yr Total) | Handles |')
  lines.push('| --- | --- | --- |')

  for (const res of results) {
    const availDomains = (res.domains || []).filter((d) => d.status === 'available')
    let domainsCell = 'None available'
    if (availDomains.length > 0) {
      domainsCell = availDomains
        .map((d) => {
          const quote = pickBestThreeYearQuote(d)
          if (!quote) return `**${d.domain}**`
          const total3yr = formatUsd(computeThreeYearTotalUsd(quote))
          return `**${d.domain}** (${total3yr}/3yr · ${quote.registrarName} · ${formatUnitPrice(quote)})`
        })
        .join('<br>')
    }
    const handlesCell = formatHandleStateMd(res.handles)
    lines.push(`| \`${res.slug}\` | ${domainsCell} | ${handlesCell} |`)
  }

  const footerParts = []
  if (meta.remaining !== null) footerParts.push(`Credits remaining: **${meta.remaining}**`)
  if (meta.plan) footerParts.push(`Plan: \`${meta.plan}\``)
  if (meta.totalUnitsCharged !== null) footerParts.push(`Charged: **${meta.totalUnitsCharged}** unit(s)`)
  if (meta.refundStatus) footerParts.push(`Refund status: \`${meta.refundStatus}\``)
  if (footerParts.length > 0) {
    lines.push('')
    lines.push(`> ${footerParts.join(' · ')}`)
  }

  return `${lines.join('\n')}\n`
}

function renderAlignedTable(headers, rows, rightAlignCols = new Set()) {
  const widths = headers.map((h, idx) => {
    let max = stripAnsi(h).length
    for (const row of rows) {
      const len = stripAnsi(row[idx] ?? '').length
      if (len > max) max = len
    }
    return max
  })

  const formatRow = (cells) =>
    cells
      .map((cell, idx) => {
        if (idx === cells.length - 1 && !rightAlignCols.has(idx)) {
          return String(cell ?? '')
        }
        return rightAlignCols.has(idx)
          ? padStartVisible(cell ?? '', widths[idx])
          : padEndVisible(cell ?? '', widths[idx])
      })
      .join('  ')

  const sep = widths.map((w) => '─'.repeat(w)).join('  ')
  return [formatRow(headers), sep, ...rows.map(formatRow)].join('\n')
}

function renderSingleTerminal(result, meta, styler) {
  const lines = []
  const availCount = result.summary?.availableDomains ?? 0
  const totalDomains = (result.domains || []).length
  const availHandles = result.summary?.availableHandles ?? 0
  const totalHandles = (result.handles || []).length

  lines.push(
    `${styler.bold(styler.cyan(result.slug))}  ${styler.dim(
      `${availCount}/${totalDomains} domains available · ${availHandles}/${totalHandles} handles available · ${result.durationMs}ms`,
    )}`,
  )
  lines.push('')

  const domains = result.domains || []
  if (domains.length > 0) {
    const domainRows = domains.map((d) => {
      const statusText =
        d.status === 'available'
          ? styler.green('available')
          : d.status === 'taken'
            ? styler.red('taken')
            : styler.yellow('uncertain')

      if (d.status === 'available') {
        const best = pickBestThreeYearQuote(d)
        const total3yr = best ? `${formatUsd(computeThreeYearTotalUsd(best))}/3yr` : '-'
        const unit = best ? formatUnitPrice(best) : '-'
        const registrar = best
          ? `${best.registrarName}${best.atCost ? ' (at-cost)' : ''}`
          : '-'
        return [styler.bold(d.domain), statusText, styler.green(total3yr), unit, registrar]
      }
      if (d.status === 'taken') {
        return [styler.dim(d.domain), statusText, styler.dim('-'), styler.dim('-'), styler.dim(d.vaneformUrl || '-')]
      }
      return [d.domain, statusText, styler.dim('-'), styler.dim('-'), styler.yellow(d.reason || 'registry uncertain')]
    })

    lines.push(
      renderAlignedTable(
        [
          styler.dim('DOMAIN'),
          styler.dim('STATUS'),
          styler.dim('BEST 3-YR'),
          styler.dim('PRICE'),
          styler.dim('REGISTRAR / INFO'),
        ],
        domainRows,
        new Set([2]),
      ),
    )
    lines.push('')
  }

  const handles = result.handles || []
  if (handles.length > 0) {
    const handleRows = handles.map((h) => {
      const statusText =
        h.status === 'available'
          ? styler.green('available')
          : h.status === 'taken'
            ? styler.red('taken')
            : styler.yellow('uncertain')
      const detail = h.status === 'uncertain' && h.reason ? `${h.profileUrl} (${h.reason})` : h.profileUrl
      return [h.platformLabel || h.platform, statusText, styler.dim(detail)]
    })

    lines.push(
      renderAlignedTable(
        [styler.dim('HANDLE'), styler.dim('STATUS'), styler.dim('PROFILE')],
        handleRows,
      ),
    )
    lines.push('')
  }

  lines.push(renderFooter(meta, styler))
  return `${lines.join('\n')}\n`
}

function renderBatchTerminal(results, meta, styler) {
  const lines = []

  const rows = results.map((res) => {
    const allDomains = res.domains || []
    const availDomains = allDomains.filter((d) => d.status === 'available')
    const uncertainCount = allDomains.filter((d) => d.status === 'uncertain').length
    let domainsCell =
      uncertainCount > 0 && uncertainCount === allDomains.length
        ? styler.yellow(`${uncertainCount} uncertain`)
        : uncertainCount > 0
          ? `${styler.red('none')} ${styler.yellow(`(${uncertainCount} uncertain)`)}`
          : styler.red('none')
    if (availDomains.length > 0) {
      const formatted = availDomains.slice(0, 4).map((d) => {
        const best = pickBestThreeYearQuote(d)
        if (!best) return styler.green(`.${d.tld}`)
        const total3yr = formatUsd(computeThreeYearTotalUsd(best))
        const unit = best.firstYearUsd === best.renewalUsd
          ? `${formatUsd(best.firstYearUsd)}/yr`
          : `${formatUsd(best.firstYearUsd)}/${formatUsd(best.renewalUsd)}`
        return `${styler.green(`.${d.tld}`)} ${total3yr} ${styler.dim(`(${best.registrarName} ${unit})`)}`
      })
      if (availDomains.length > 4) {
        formatted.push(styler.dim(`+${availDomains.length - 4} more`))
      }
      if (uncertainCount > 0) {
        formatted.push(styler.yellow(`(${uncertainCount} uncertain)`))
      }
      domainsCell = formatted.join('  ')
    }

    const handlesCell = formatHandleStateInline(res.handles, styler)
    return [styler.bold(styler.cyan(res.slug)), domainsCell, handlesCell]
  })

  lines.push(
    renderAlignedTable(
      [
        styler.dim('NAME'),
        styler.dim('AVAILABLE TLDS (BEST 3-YR · REGISTRAR · PRICE)'),
        styler.dim('HANDLES (3-STATE)'),
      ],
      rows,
    ),
  )
  lines.push('')
  lines.push(renderFooter(meta, styler))
  return `${lines.join('\n')}\n`
}

function renderFooter(meta, styler) {
  const parts = []
  if (meta.remaining !== null) {
    parts.push(`${styler.bold('Credits remaining:')} ${styler.cyan(meta.remaining)}`)
  }
  if (meta.plan) {
    parts.push(`${styler.dim('Plan:')} ${meta.plan}`)
  }
  if (meta.totalUnitsCharged !== null) {
    parts.push(`${styler.dim('Charged:')} ${meta.totalUnitsCharged} unit(s)`)
  }
  if (meta.refundStatus) {
    parts.push(`${styler.yellow('Refund status:')} ${meta.refundStatus}`)
  }
  if (typeof meta.totalDurationMs === 'number') {
    parts.push(styler.dim(`${meta.totalDurationMs}ms`))
  }
  const baseLine = parts.length > 0 ? parts.join(styler.dim('  |  ')) : ''
  if (meta.warning) {
    return `${baseLine}\n${styler.yellow(`Notice: ${meta.warning}`)}`
  }
  return baseLine
}

function exitValidationError({ jsonMode, errStyler, code, message, plainText }) {
  if (jsonMode) {
    writeJsonError({ error: { code, message }, headers: null })
  } else {
    process.stderr.write(plainText ?? `${errStyler ? errStyler.red('Error:') : 'Error:'} ${message}\n`)
  }
  process.exit(2)
}

async function main() {
  const argv = process.argv.slice(2)
  const wantsJson = argv.includes('--json')
  let opts
  try {
    opts = parseArgs(argv)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    exitValidationError({ jsonMode: wantsJson, code: 'invalid_arguments', message })
  }

  if (opts.help) {
    process.stdout.write(HELP_TEXT)
    process.exit(0)
  }

  if (opts.version) {
    process.stdout.write(`dotslug v${VERSION}\n`)
    process.exit(0)
  }

  const useColor = !opts.noColor && Boolean(process.stdout.isTTY)
  const errColor = !opts.noColor && Boolean(process.stderr.isTTY)
  const outStyler = createStyler(useColor)
  const errStyler = createStyler(errColor)

  const fileNames = []
  if (opts.file) {
    try {
      const content =
        opts.file === '-'
          ? readFileSync(0, 'utf8')
          : readFileSync(resolve(process.cwd(), opts.file), 'utf8')
      fileNames.push(...parseNamesFromText(content))
    } catch (err) {
      const message = `Error reading file "${opts.file}": ${err instanceof Error ? err.message : String(err)}`
      exitValidationError({
        jsonMode: opts.format === 'json',
        errStyler,
        code: 'file_read_error',
        message,
        plainText: errStyler.red(`${message}\n`),
      })
    }
  }

  const allNames = dedupePreserveOrder([...opts.names, ...fileNames])
  if (allNames.length === 0) {
    const message = 'Provide at least one project name or --file <path>.'
    exitValidationError({
      jsonMode: opts.format === 'json',
      errStyler,
      code: 'missing_input',
      message,
      plainText: `${errStyler.red('Error:')} ${message}\nRun "dotslug --help" for usage.\n`,
    })
  }

  let sharedPayload
  try {
    sharedPayload = buildPayloadOptions(opts)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    exitValidationError({
      jsonMode: opts.format === 'json',
      errStyler,
      code: 'invalid_options',
      message,
    })
  }
  const isSingle = allNames.length === 1 && !opts.file

  if (isSingle) {
    const res = await callCheckApi({
      apiUrl: opts.apiUrl,
      apiKey: opts.apiKey,
      body: {
        name: allNames[0],
        ...sharedPayload,
      },
    })

    if (!res.ok) {
      if (opts.format === 'json') {
        writeJsonError(res)
      } else {
        printStructuredError(res, errStyler)
      }
      process.exit(1)
    }

    const meta = {
      remaining: res.headers.remaining,
      plan: res.headers.plan,
      totalUnitsCharged:
        res.headers.unitsCharged !== null ? Number(res.headers.unitsCharged) : null,
      refundStatus: res.headers.refundStatus,
      warning: res.headers.warning,
      totalDurationMs: res.data?.durationMs,
    }

    if (opts.format === 'json') {
      const payload = meta.refundStatus
        ? {
            ...res.data,
            usage: {
              remaining: meta.remaining !== null ? Number(meta.remaining) : null,
              plan: meta.plan,
              unitsCharged: meta.totalUnitsCharged,
              refundStatus: meta.refundStatus,
              warning: meta.warning,
            },
          }
        : res.data
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`)
    } else if (opts.format === 'csv') {
      process.stdout.write(renderCsv([res.data]))
      if (meta.refundStatus) {
        process.stderr.write(`Refund status: ${meta.refundStatus}\n`)
      }
    } else if (opts.format === 'md') {
      process.stdout.write(renderMarkdown([res.data], meta))
    } else {
      process.stdout.write(renderSingleTerminal(res.data, meta, outStyler))
    }
    return
  }

  const hasDeepHandles =
    Array.isArray(sharedPayload.handles) &&
    sharedPayload.handles.some((handle) => DEEP_SOCIAL_HANDLES.has(handle))
  const maxBatchSize =
    opts.deepSocial || hasDeepHandles ? DEEP_SOCIAL_BATCH_MAX : STANDARD_BATCH_MAX
  const chunks = chunkArray(allNames, maxBatchSize)
  const aggregatedResults = []
  let totalDurationMs = 0
  let totalUnitsCharged = 0
  let hasChargedHeader = false
  let lastRemaining = null
  let lastPlan = null
  let highestRefundStatus = null
  let lastWarning = null

  const refundStatusRank = { open: 1, refund_uncertain: 2, debit_uncertain: 3 }
  const pickHigherRefundStatus = (current, next) => {
    if (!next) return current
    if (!current) return next
    return (refundStatusRank[next] ?? 0) > (refundStatusRank[current] ?? 0) ? next : current
  }

  let completedChunks = 0

  for (const chunk of chunks) {
    const res = await callCheckApi({
      apiUrl: opts.apiUrl,
      apiKey: opts.apiKey,
      body: {
        names: chunk,
        ...sharedPayload,
      },
    })

    if (!res.ok) {
      const completedUsage =
        completedChunks > 0
          ? {
              remaining: lastRemaining !== null ? Number(lastRemaining) : null,
              plan: lastPlan,
              unitsCharged: hasChargedHeader ? totalUnitsCharged : null,
              refundStatus: highestRefundStatus,
              warning: lastWarning,
            }
          : null
      if (opts.format === 'json') {
        writeJsonError(res, completedUsage)
      } else {
        printStructuredError(res, errStyler, completedUsage)
      }
      process.exit(1)
    }

    completedChunks += 1

    const batchResults = res.data.results
    aggregatedResults.push(...batchResults)
    totalDurationMs += Number(res.data?.durationMs ?? 0)
    if (res.headers.unitsCharged !== null) {
      hasChargedHeader = true
      totalUnitsCharged += Number(res.headers.unitsCharged)
    }
    if (res.headers.remaining !== null) lastRemaining = res.headers.remaining
    if (res.headers.plan) lastPlan = res.headers.plan
    highestRefundStatus = pickHigherRefundStatus(highestRefundStatus, res.headers.refundStatus)
    if (res.headers.warning) lastWarning = res.headers.warning
  }

  const meta = {
    remaining: lastRemaining,
    plan: lastPlan,
    totalUnitsCharged: hasChargedHeader ? totalUnitsCharged : null,
    refundStatus: highestRefundStatus,
    warning: lastWarning,
    totalDurationMs,
  }

  if (opts.format === 'json') {
    const payload = {
      results: aggregatedResults,
      count: aggregatedResults.length,
      durationMs: totalDurationMs,
      ...(meta.refundStatus
        ? {
            usage: {
              remaining: meta.remaining !== null ? Number(meta.remaining) : null,
              plan: meta.plan,
              unitsCharged: meta.totalUnitsCharged,
              refundStatus: meta.refundStatus,
              warning: meta.warning,
            },
          }
        : {}),
    }
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`)
  } else if (opts.format === 'csv') {
    process.stdout.write(renderCsv(aggregatedResults))
    if (meta.refundStatus) {
      process.stderr.write(`Refund status: ${meta.refundStatus}\n`)
    }
  } else if (opts.format === 'md') {
    process.stdout.write(renderMarkdown(aggregatedResults, meta))
  } else {
    process.stdout.write(renderBatchTerminal(aggregatedResults, meta, outStyler))
  }
}

main().catch((err) => {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exit(1)
})
