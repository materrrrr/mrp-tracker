/**
 * Service worker: the only part of the extension that talks to the network.
 *
 * It also owns the two pieces of state worth keeping — the anonymous install id
 * used for rate limiting, and the "already logged recently" record that keeps a
 * browsing session from writing the same price fifty times.
 */

'use strict';

// validate() and the retailer table live with the extraction code; the worker
// needs them to check a snapshot before spending a request on it.
importScripts('lib/parse.js', 'lib/retailers.js');

var DEFAULT_SETTINGS = {
  apiBase: 'http://localhost:8000',
  // Shared secret for a deployed tracker, matching its INGEST_TOKEN. Empty for
  // a local one, which needs no secret.
  ingestToken: '',
  enabled: true,
  dedupeHours: 6
};

var SEEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // prune the dedupe record after a month

function storageGet(keys) {
  return chrome.storage.local.get(keys);
}

function storageSet(values) {
  return chrome.storage.local.set(values);
}

async function getSettings() {
  var stored = await storageGet('settings');
  return Object.assign({}, DEFAULT_SETTINGS, stored.settings || {});
}

/**
 * A random id generated on first run, sent with each snapshot so the server can
 * rate-limit one misbehaving install without rate-limiting everyone behind the
 * same broadband connection. It identifies a browser profile, never a person,
 * and is never derived from anything about the user.
 */
async function getInstallId() {
  var stored = await storageGet('installId');
  if (stored.installId) return stored.installId;
  var installId = (crypto.randomUUID && crypto.randomUUID()) || String(Math.random()).slice(2);
  await storageSet({ installId: installId });
  return installId;
}

function apiUrl(settings, path) {
  return String(settings.apiBase).replace(/\/+$/, '') + path;
}

async function recordHealth(snapshot, outcome, detail) {
  var stored = await storageGet('health');
  var health = stored.health || {};
  health[snapshot.retailer] = {
    retailer: snapshot.retailer,
    at: new Date().toISOString(),
    url: snapshot.url,
    title: snapshot.title,
    price: snapshot.price,
    mrp: snapshot.mrp,
    externalId: snapshot.external_id,
    sources: snapshot.sources || {},
    missing: (self.RealMRPRetailers && self.RealMRPRetailers.validate(snapshot)) || [],
    outcome: outcome,
    detail: detail || null
  };
  await storageSet({ health: health });
}

async function bumpStats(patch) {
  var stored = await storageGet('stats');
  var stats = Object.assign({ logged: 0, skipped: 0, failed: 0 }, stored.stats || {});
  Object.keys(patch).forEach(function (key) {
    if (typeof patch[key] === 'number') stats[key] = (stats[key] || 0) + patch[key];
    else stats[key] = patch[key];
  });
  await storageSet({ stats: stats });
  return stats;
}

async function seenRecently(key, dedupeHours) {
  var stored = await storageGet('seen');
  var seen = stored.seen || {};
  var now = Date.now();

  var pruned = {};
  Object.keys(seen).forEach(function (k) {
    if (now - seen[k] < SEEN_TTL_MS) pruned[k] = seen[k];
  });

  var last = pruned[key];
  var isRecent = typeof last === 'number' && now - last < dedupeHours * 3600 * 1000;
  return { isRecent: isRecent, seen: pruned, lastAt: last || null };
}

async function markSeen(seen, key) {
  seen[key] = Date.now();
  await storageSet({ seen: seen });
}

async function handleSnapshot(snapshot) {
  var settings = await getSettings();
  if (!settings.enabled) {
    await recordHealth(snapshot, 'paused');
    return { status: 'paused' };
  }

  var missing = self.RealMRPRetailers.validate(snapshot);
  if (missing.length) {
    await recordHealth(snapshot, 'incomplete', 'missing ' + missing.join(', '));
    await bumpStats({ failed: 1, lastError: 'Could not read ' + missing.join(', ') });
    return { status: 'incomplete', missing: missing };
  }

  var key = snapshot.retailer + ':' + snapshot.external_id;
  var dedupe = await seenRecently(key, settings.dedupeHours);
  if (dedupe.isRecent) {
    await recordHealth(snapshot, 'skipped-recent');
    await bumpStats({ skipped: 1 });
    return { status: 'skipped', reason: 'logged within the last ' + settings.dedupeHours + 'h' };
  }

  var body = {
    retailer: snapshot.retailer,
    external_id: snapshot.external_id,
    title: snapshot.title,
    price: snapshot.price,
    mrp: snapshot.mrp === null ? undefined : snapshot.mrp,
    category: snapshot.category || undefined,
    url: snapshot.url || undefined,
    image_url: snapshot.image_url || undefined,
    captured_at: snapshot.captured_at
  };

  var headers = {
    'Content-Type': 'application/json',
    'X-Install-Id': await getInstallId()
  };
  if (settings.ingestToken) headers['X-Ingest-Token'] = settings.ingestToken;

  try {
    var response = await fetch(apiUrl(settings, '/api/price-log'), {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      var detail =
        response.status === 401
          ? 'the tracker rejected the access token — check it in Settings'
          : 'HTTP ' + response.status;
      await recordHealth(snapshot, 'rejected', detail);
      await bumpStats({ failed: 1, lastError: detail });
      return { status: 'error', detail: detail };
    }

    var saved = await response.json();
    // Only mark it seen once it is actually stored, so a failed request retries
    // on the next visit rather than being silently dropped for six hours.
    await markSeen(dedupe.seen, key);
    await recordHealth(snapshot, 'logged');
    await bumpStats({ logged: 1, lastLoggedAt: new Date().toISOString(), lastError: null });
    return { status: 'logged', product: saved.product };
  } catch (err) {
    var message = String((err && err.message) || err);
    await recordHealth(snapshot, 'error', message);
    await bumpStats({ failed: 1, lastError: message });
    return { status: 'error', detail: message };
  }
}

async function lookup(retailer, externalId) {
  var settings = await getSettings();
  var url =
    apiUrl(settings, '/api/lookup') +
    '?retailer=' +
    encodeURIComponent(retailer) +
    '&external_id=' +
    encodeURIComponent(externalId);
  var response = await fetch(url);
  if (response.status === 404) return { status: 'not-tracked' };
  if (!response.ok) return { status: 'error', detail: 'HTTP ' + response.status };
  return { status: 'ok', story: await response.json() };
}

/**
 * Ask the tracker to forget which browser recorded which prices.
 *
 * The server unlinks the snapshots rather than deleting them: a price is a fact
 * about a product, and other people's verdicts are computed from it. What goes
 * is the install id stamped on those rows, which is the only field on the server
 * that points back here.
 */
async function forgetOnServer() {
  var settings = await getSettings();
  var stored = await storageGet('installId');
  if (!stored.installId) {
    return { status: 'nothing', detail: 'This browser has no install id yet, so the tracker holds nothing for it.' };
  }

  var headers = {};
  if (settings.ingestToken) headers['X-Ingest-Token'] = settings.ingestToken;

  try {
    var response = await fetch(
      apiUrl(settings, '/api/install/' + encodeURIComponent(stored.installId)),
      { method: 'DELETE', headers: headers }
    );
    if (!response.ok) {
      return {
        status: 'error',
        detail:
          response.status === 401
            ? 'the tracker rejected the access token — check it in Settings'
            : 'HTTP ' + response.status
      };
    }
    var body = await response.json();
    return { status: 'ok', unlinked: body.snapshots_unlinked };
  } catch (err) {
    return { status: 'error', detail: String((err && err.message) || err) };
  }
}

async function getStatus() {
  var stored = await storageGet(['health', 'stats', 'settings', 'installId']);
  return {
    settings: Object.assign({}, DEFAULT_SETTINGS, stored.settings || {}),
    health: stored.health || {},
    stats: stored.stats || { logged: 0, skipped: 0, failed: 0 },
    hasInstallId: Boolean(stored.installId)
  };
}

var HANDLERS = {
  REAL_MRP_SNAPSHOT: function (message) {
    return handleSnapshot(message.snapshot);
  },
  REAL_MRP_LOOKUP: function (message) {
    return lookup(message.retailer, message.externalId);
  },
  REAL_MRP_STATUS: function () {
    return getStatus();
  },
  REAL_MRP_SET_SETTINGS: async function (message) {
    var settings = Object.assign(await getSettings(), message.settings || {});
    await storageSet({ settings: settings });
    return { status: 'ok', settings: settings };
  },
  REAL_MRP_FORGET_SERVER: function () {
    return forgetOnServer();
  },
  REAL_MRP_CLEAR_LOCAL: async function () {
    // Everything the extension has ever kept on this machine, gone. The install
    // id is regenerated on the next snapshot, so this really is a fresh start.
    await chrome.storage.local.clear();
    return { status: 'cleared' };
  }
};

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  var handler = message && HANDLERS[message.type];
  if (!handler) return false;
  Promise.resolve(handler(message, sender))
    .then(sendResponse)
    .catch(function (err) {
      sendResponse({ status: 'error', detail: String((err && err.message) || err) });
    });
  return true; // response is async
});

chrome.runtime.onInstalled.addListener(function (details) {
  if (details.reason === 'install') {
    getInstallId();
    chrome.runtime.openOptionsPage();
  }
});
