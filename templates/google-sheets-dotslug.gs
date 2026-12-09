/**
 * Dotslug for Google Sheets (MIT License, 2026 Dotslug)
 *
 * Paste into Google Sheets -> Extensions -> Apps Script, save, and reload the sheet.
 * Provides:
 *   1. Custom formula: =DOTSLUG_CHECK(A2) or =DOTSLUG_CHECK(A2, "core", "dev")
 *   2. Top menu: Dotslug -> Bulk Check Selected Rows (up to 50)
 *
 * API keys are stored per-user in PropertiesService (never hardcoded in the sheet).
 * Get a free key at https://dotslug.com/account
 */

var DOTSLUG_API_ENDPOINT = 'https://dotslug.com/api/v1/check';
var DOTSLUG_API_KEY_PROP = 'DOTSLUG_API_KEY';
var DOTSLUG_MAX_BULK_ROWS = 50;

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Dotslug')
    .addItem('Bulk Check Selected Rows (up to 50)', 'dotslugBulkCheckSelection')
    .addSeparator()
    .addItem('Set API Key', 'dotslugPromptApiKey')
    .addItem('Clear API Key', 'dotslugClearApiKey')
    .addToUi();
}

function dotslugPromptApiKey() {
  var ui = SpreadsheetApp.getUi();
  var current = PropertiesService.getUserProperties().getProperty(DOTSLUG_API_KEY_PROP);
  var hint = current
    ? 'A key is currently saved (' + current.slice(0, 12) + '...). Enter a new dsl_live_... key:'
    : 'Enter your Dotslug API key (dsl_live_...). Get one at https://dotslug.com/account:';

  var response = ui.prompt('Dotslug API Key', hint, ui.ButtonSet.OK_CANCEL);
  if (response.getSelectedButton() !== ui.Button.OK) return;

  var key = response.getResponseText().trim();
  if (!key) {
    ui.alert('No key entered. Existing configuration kept.');
    return;
  }

  PropertiesService.getUserProperties().setProperty(DOTSLUG_API_KEY_PROP, key);
  SpreadsheetApp.getActiveSpreadsheet().toast('Dotslug API key saved.', 'Dotslug', 4);
}

function dotslugClearApiKey() {
  PropertiesService.getUserProperties().deleteProperty(DOTSLUG_API_KEY_PROP);
  SpreadsheetApp.getActiveSpreadsheet().toast('Dotslug API key cleared.', 'Dotslug', 4);
}

/**
 * Check domain availability, best 3-year registrar price, and handles for a single candidate name.
 *
 * @param {string} name Candidate project name or domain (e.g. "launchgrid").
 * @param {string=} tldPreset Optional TLD preset: core | brand | tech | creator | all.
 * @param {string=} handlePreset Optional handle preset: core | dev | creator | social | all.
 * @return {string} Compact summary of available TLDs, best 3-yr registrar price, and 3-state handles.
 * @customfunction
 */
function DOTSLUG_CHECK(name, tldPreset, handlePreset) {
  var cleaned = String(name || '').trim();
  if (!cleaned) return '';

  var cacheKey = 'dotslug:v1:' + cleaned.toLowerCase() + ':' + (tldPreset || '') + ':' + (handlePreset || '');
  var cache = CacheService.getScriptCache();
  var cached = cache.get(cacheKey);
  if (cached) return cached;

  var payload = { name: cleaned };
  if (tldPreset) payload.tldPreset = String(tldPreset).trim().toLowerCase();
  if (handlePreset) payload.handlePreset = String(handlePreset).trim().toLowerCase();

  var res = dotslugCallApi_(payload);
  if (!res.ok) {
    return dotslugFormatErrorShort_(res);
  }

  var formatted = dotslugFormatRowSummary_(res.data);
  var summaryText = formatted.availableTlds + ' | ' + formatted.bestThreeYear + ' | ' + formatted.handles;
  cache.put(cacheKey, summaryText, 600);
  return summaryText;
}

/**
 * Bulk-check up to 50 selected candidate names in a single API call.
 * Writes 4 columns immediately to the right of the selected column:
 *   [Available TLDs, Best 3-yr Price, Handles (3-state), Direct Buy URL]
 */
function dotslugBulkCheckSelection() {
  var sheet = SpreadsheetApp.getActiveSheet();
  var range = sheet.getActiveRange();
  var ui = SpreadsheetApp.getUi();

  if (!range) {
    ui.alert('Select a column of candidate names (up to 50 rows) first.');
    return;
  }

  var values = range.getValues();
  var entries = [];
  for (var r = 0; r < values.length; r++) {
    var raw = String(values[r][0] || '').trim();
    if (raw) {
      entries.push({ rowIndex: r, name: raw });
    }
  }

  if (entries.length === 0) {
    ui.alert('No candidate names found in the first column of your selection.');
    return;
  }

  if (entries.length > DOTSLUG_MAX_BULK_ROWS) {
    ui.alert(
      'Select at most ' + DOTSLUG_MAX_BULK_ROWS + ' rows per bulk check (' + entries.length + ' selected).'
    );
    return;
  }

  var names = entries.map(function (item) {
    return item.name;
  });

  var res = dotslugCallApi_({ names: names });
  if (!res.ok) {
    ui.alert('Dotslug API Error', dotslugFormatErrorFull_(res), ui.ButtonSet.OK);
    return;
  }

  var results = Array.isArray(res.data && res.data.results) ? res.data.results : [];
  var output = [];
  for (var i = 0; i < values.length; i++) {
    output.push(['', '', '', '']);
  }

  for (var idx = 0; idx < entries.length; idx++) {
    var entry = entries[idx];
    var result = results[idx];
    if (!result) continue;
    var summary = dotslugFormatRowSummary_(result);
    output[entry.rowIndex] = [
      summary.availableTlds,
      summary.bestThreeYear,
      summary.handles,
      summary.buyUrl
    ];
  }

  var targetRange = sheet.getRange(
    range.getRow(),
    range.getColumn() + 1,
    values.length,
    4
  );
  targetRange.setValues(output);

  var toastMsg = 'Checked ' + results.length + ' name(s).';
  if (res.remaining !== null) {
    toastMsg += ' Remaining credits: ' + res.remaining + '.';
  }
  SpreadsheetApp.getActiveSpreadsheet().toast(toastMsg, 'Dotslug', 5);
}

function dotslugCallApi_(payload) {
  var apiKey = PropertiesService.getUserProperties().getProperty(DOTSLUG_API_KEY_PROP);
  var headers = {
    Accept: 'application/json'
  };
  if (apiKey) {
    headers.Authorization = 'Bearer ' + apiKey;
  }

  var response = UrlFetchApp.fetch(DOTSLUG_API_ENDPOINT, {
    method: 'post',
    contentType: 'application/json',
    headers: headers,
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  var status = response.getResponseCode();
  var respHeaders = response.getAllHeaders();
  var remaining = dotslugGetHeader_(respHeaders, 'x-dotslug-remaining');
  var rawBody = response.getContentText();
  var parsed = null;
  try {
    parsed = rawBody ? JSON.parse(rawBody) : null;
  } catch (e) {
    parsed = null;
  }

  if (status < 200 || status >= 300) {
    return {
      ok: false,
      status: status,
      remaining: remaining,
      error: (parsed && parsed.error) || { code: 'http_' + status, message: rawBody || 'Request failed.' }
    };
  }

  return {
    ok: true,
    status: status,
    remaining: remaining,
    data: parsed
  };
}

function dotslugGetHeader_(headers, lowerKey) {
  if (!headers) return null;
  var keys = Object.keys(headers);
  for (var i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === lowerKey) {
      return String(headers[keys[i]]);
    }
  }
  return null;
}

function dotslugThreeYearTotal_(quote) {
  return Number((quote.firstYearUsd + quote.renewalUsd * 2).toFixed(2));
}

function dotslugPickBestThreeYearQuote_(domain) {
  var quotes = Array.isArray(domain.registrars) ? domain.registrars : [];
  if (quotes.length === 0) {
    return domain.cheapestRenewal || domain.cheapestFirstYear || null;
  }
  var sorted = quotes.slice().sort(function (a, b) {
    return (
      dotslugThreeYearTotal_(a) - dotslugThreeYearTotal_(b) ||
      a.renewalUsd - b.renewalUsd ||
      a.firstYearUsd - b.firstYearUsd
    );
  });
  return sorted[0];
}

function dotslugFormatRowSummary_(result) {
  var domains = Array.isArray(result.domains) ? result.domains : [];
  var handles = Array.isArray(result.handles) ? result.handles : [];

  var availableDomains = domains.filter(function (d) {
    return d.status === 'available';
  });

  var availableTldsText =
    availableDomains.length > 0
      ? availableDomains
          .map(function (d) {
            return '.' + d.tld;
          })
          .join(', ')
      : 'None available';

  var bestDomain = null;
  var bestQuote = null;
  var bestTotal = Infinity;
  for (var i = 0; i < availableDomains.length; i++) {
    var d = availableDomains[i];
    var q = dotslugPickBestThreeYearQuote_(d);
    if (!q) continue;
    var total = dotslugThreeYearTotal_(q);
    if (total < bestTotal) {
      bestTotal = total;
      bestDomain = d;
      bestQuote = q;
    }
  }

  var bestThreeYearText = bestDomain && bestQuote
    ? bestDomain.domain + ' $' + bestTotal.toFixed(2) + '/3yr (' + bestQuote.registrarName + ')'
    : '-';

  var buyUrl = bestQuote && bestQuote.buyUrl ? bestQuote.buyUrl : '';

  var handlesText =
    handles.length > 0
      ? handles
          .map(function (h) {
            return h.platform + ':' + h.status;
          })
          .join(', ')
      : 'skipped';

  return {
    availableTlds: availableTldsText,
    bestThreeYear: bestThreeYearText,
    handles: handlesText,
    buyUrl: buyUrl
  };
}

function dotslugFormatErrorShort_(res) {
  var err = res.error || {};
  var parts = ['ERR ' + res.status + ': ' + (err.message || 'Request failed')];
  if (err.upgradeUrl) parts.push(err.upgradeUrl);
  return parts.join(' | ');
}

function dotslugFormatErrorFull_(res) {
  var err = res.error || {};
  var lines = ['HTTP ' + res.status + ' (' + (err.code || 'error') + '): ' + (err.message || 'Request failed.')];
  if (err.agentHint) lines.push('Hint: ' + err.agentHint);
  if (err.upgradeUrl) lines.push('Upgrade: ' + err.upgradeUrl);
  if (err.accountUrl) lines.push('Account: ' + err.accountUrl);
  return lines.join('\n');
}
