/**
 * Settings page.
 *
 * The only interesting part is the permission handling: the extension ships
 * with access to localhost only, and asks for anything else at the moment the
 * user actually points it somewhere else.
 */
(function () {
  'use strict';

  var fields = {
    apiBase: document.getElementById('apiBase'),
    ingestToken: document.getElementById('ingestToken'),
    dashboardUrl: document.getElementById('dashboardUrl'),
    dedupeHours: document.getElementById('dedupeHours'),
    enabled: document.getElementById('enabled')
  };
  var statusEl = document.getElementById('status');
  var dataStatusEl = document.getElementById('data-status');

  function send(message) {
    return new Promise(function (resolve) {
      chrome.runtime.sendMessage(message, function (response) {
        void chrome.runtime.lastError;
        resolve(response || null);
      });
    });
  }

  function say(text, isError) {
    statusEl.textContent = text;
    statusEl.style.color = isError ? 'var(--bad)' : 'var(--muted)';
    if (!isError) {
      setTimeout(function () {
        statusEl.textContent = '';
      }, 2500);
    }
  }

  /** Erasure results are worth reading, so they stay put rather than fading. */
  function sayData(text, isError) {
    dataStatusEl.textContent = text;
    dataStatusEl.style.color = isError ? 'var(--bad)' : 'var(--muted)';
  }

  function isLocal(origin) {
    return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
  }

  /** Ask for host access to a non-localhost API, at the moment it is chosen. */
  function ensurePermission(apiBase) {
    var origin;
    try {
      origin = new URL(apiBase).origin;
    } catch (err) {
      return Promise.reject(new Error('That is not a valid address.'));
    }
    if (isLocal(origin)) return Promise.resolve(true);

    return new Promise(function (resolve, reject) {
      chrome.permissions.request({ origins: [origin + '/*'] }, function (granted) {
        if (granted) resolve(true);
        else reject(new Error('Permission to reach ' + origin + ' was declined.'));
      });
    });
  }

  async function load() {
    var status = await send({ type: 'REAL_MRP_STATUS' });
    var settings = (status && status.settings) || {};
    fields.apiBase.value = settings.apiBase || 'http://localhost:8000';
    fields.ingestToken.value = settings.ingestToken || '';
    fields.dashboardUrl.value = settings.dashboardUrl || '';
    fields.dedupeHours.value = settings.dedupeHours || 6;
    fields.enabled.checked = settings.enabled !== false;
  }

  document.getElementById('save').addEventListener('click', async function () {
    var apiBase = fields.apiBase.value.trim().replace(/\/+$/, '');
    var hours = Number(fields.dedupeHours.value);
    if (!apiBase) return say('An API address is required.', true);
    if (!isFinite(hours) || hours < 1) return say('Hours must be a positive number.', true);

    try {
      await ensurePermission(apiBase);
    } catch (err) {
      return say(err.message, true);
    }

    await send({
      type: 'REAL_MRP_SET_SETTINGS',
      settings: {
        apiBase: apiBase,
        ingestToken: fields.ingestToken.value.trim(),
        dashboardUrl: fields.dashboardUrl.value.trim().replace(/\/+$/, ''),
        dedupeHours: hours,
        enabled: fields.enabled.checked
      }
    });
    say('Saved.');
  });

  document.getElementById('forget').addEventListener('click', async function () {
    if (
      !window.confirm(
        'Ask the tracker to unlink every snapshot this browser has sent?\n\n' +
          'The prices stay in the history. Only the connection to this browser is erased, ' +
          'and it cannot be undone.'
      )
    ) {
      return;
    }

    sayData('Asking the tracker…');
    var result = await send({ type: 'REAL_MRP_FORGET_SERVER' });

    if (!result || result.status === 'error') {
      return sayData('Could not erase it: ' + ((result && result.detail) || 'no reply'), true);
    }
    if (result.status === 'nothing') {
      return sayData(result.detail);
    }
    sayData(
      result.unlinked +
        ' snapshot' +
        (result.unlinked === 1 ? '' : 's') +
        ' no longer linked to this browser.'
    );
  });

  document.getElementById('clear').addEventListener('click', async function () {
    if (!window.confirm('Delete the install id, settings and recent-product record kept in this browser?')) return;
    await send({ type: 'REAL_MRP_CLEAR_LOCAL' });
    await load();
    sayData('Local data cleared. A new install id is generated on the next snapshot.');
  });

  load();
})();
