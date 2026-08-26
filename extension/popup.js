/**
 * Toolbar popup: what this page costs, what it usually costs, and whether the
 * extension is actually managing to read the page.
 *
 * The self-test matters as much as the chart. Retailers change their markup
 * without warning, and a scraper that silently starts logging nulls is worse
 * than one that visibly breaks — so if a field could not be read, or had to be
 * guessed from the layout, it is said here in plain words.
 */
(function () {
  'use strict';

  var main = document.getElementById('main');
  var statsEl = document.getElementById('stats');

  var STAMP_TONE = {
    'MRP INFLATED': 'bad',
    'COSTS MORE THAN USUAL': 'bad',
    'PARTIALLY INFLATED': 'warn',
    'GENUINE SALE': 'good',
    'NO MRP ADVERTISED': 'neutral',
    'NOT ENOUGH DATA': 'neutral'
  };

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (key === 'class') node.className = attrs[key];
      else if (key === 'text') node.textContent = attrs[key];
      else node.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) {
      if (child) node.appendChild(child);
    });
    return node;
  }

  function rupees(value) {
    if (value === null || value === undefined) return '—';
    var number = Number(value);
    if (!isFinite(number)) return '—';
    return '₹' + number.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }

  function send(message) {
    return new Promise(function (resolve) {
      chrome.runtime.sendMessage(message, function (response) {
        void chrome.runtime.lastError;
        resolve(response || null);
      });
    });
  }

  function askActiveTab() {
    return new Promise(function (resolve) {
      chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
        var tab = tabs && tabs[0];
        if (!tab || !tab.id) return resolve({ tab: null, snapshot: null });
        chrome.tabs.sendMessage(tab.id, { type: 'REAL_MRP_CURRENT' }, function (response) {
          void chrome.runtime.lastError; // no content script here: not a retailer page
          resolve({ tab: tab, snapshot: (response && response.snapshot) || null });
        });
      });
    });
  }

  /** A plain sparkline. One line for the price, a dashed one for the MRP. */
  function sparkline(series) {
    var points = series
      .map(function (row) {
        return { t: Date.parse(row.captured_at), price: Number(row.price), mrp: row.mrp === null ? null : Number(row.mrp) };
      })
      .filter(function (row) {
        return isFinite(row.t) && isFinite(row.price);
      });
    if (points.length < 2) return null;

    var width = 300;
    var height = 62;
    var pad = 6;
    var times = points.map(function (p) { return p.t; });
    var values = points.reduce(function (acc, p) {
      acc.push(p.price);
      if (p.mrp !== null && isFinite(p.mrp)) acc.push(p.mrp);
      return acc;
    }, []);
    var minT = Math.min.apply(null, times);
    var maxT = Math.max.apply(null, times);
    var minV = Math.min.apply(null, values);
    var maxV = Math.max.apply(null, values);
    var spanT = maxT - minT || 1;
    var spanV = maxV - minV || 1;

    function x(t) { return pad + ((t - minT) / spanT) * (width - pad * 2); }
    function y(v) { return height - pad - ((v - minV) / spanV) * (height - pad * 2); }

    function path(key) {
      var drawn = [];
      points.forEach(function (p) {
        var value = key === 'price' ? p.price : p.mrp;
        if (value === null || !isFinite(value)) return;
        drawn.push((drawn.length ? 'L' : 'M') + x(p.t).toFixed(1) + ' ' + y(value).toFixed(1));
      });
      return drawn.length > 1 ? drawn.join(' ') : null;
    }

    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'spark');
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('role', 'img');
    svg.setAttribute(
      'aria-label',
      'Price from ' + rupees(minV) + ' to ' + rupees(maxV) + ' over ' + points.length + ' recorded snapshots'
    );

    var mrpPath = path('mrp');
    if (mrpPath) {
      var mrpLine = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      mrpLine.setAttribute('d', mrpPath);
      mrpLine.setAttribute('fill', 'none');
      mrpLine.setAttribute('stroke', 'currentColor');
      mrpLine.setAttribute('stroke-opacity', '0.35');
      mrpLine.setAttribute('stroke-dasharray', '3 3');
      mrpLine.setAttribute('stroke-width', '1.5');
      svg.appendChild(mrpLine);
    }

    var priceLine = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    priceLine.setAttribute('d', path('price'));
    priceLine.setAttribute('fill', 'none');
    priceLine.setAttribute('stroke', 'currentColor');
    priceLine.setAttribute('stroke-width', '2');
    priceLine.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(priceLine);

    return svg;
  }

  function discountBars(verdict) {
    if (verdict.advertised_discount === null && verdict.real_discount === null) return null;
    var max = Math.max(verdict.advertised_discount || 0, verdict.real_discount || 0, 1);

    function row(label, value, tone) {
      var pct = value === null || value === undefined ? 0 : Math.max(0, value);
      return el('div', { class: 'bar-row' }, [
        el('span', { class: 'bar-label', text: label }),
        el('span', { class: 'bar-track' }, [
          el('span', {
            class: 'bar-fill ' + tone,
            style: 'width:' + Math.min(100, (pct / max) * 100).toFixed(1) + '%'
          })
        ]),
        el('span', {
          class: 'bar-value',
          text: value === null || value === undefined ? '—' : value.toFixed(0) + '%'
        })
      ]);
    }

    return el('div', { class: 'bars' }, [
      row('Advertised', verdict.advertised_discount, 'advertised'),
      row('Real', verdict.real_discount, 'real')
    ]);
  }

  /** Turn the extraction record into something a person can act on. */
  function selfTest(snapshot) {
    var missing = window.RealMRPRetailers.validate(snapshot);
    var notes = [];

    if (missing.length) {
      notes.push(
        'Could not read the ' +
          missing.join(' or ') +
          ' on this page. The site has probably changed its markup — see lib/retailers.js.'
      );
    }
    if (snapshot.mrp === null && !missing.length) {
      notes.push('No struck-through MRP on this page, so only the asking price was recorded.');
    }
    Object.keys(snapshot.sources || {}).forEach(function (field) {
      if (snapshot.sources[field] === 'heuristic') {
        notes.push('The ' + field + ' was guessed from the page layout, not a known selector. Worth checking.');
      }
    });
    if (snapshot.error) notes.push('Extraction error: ' + snapshot.error);

    if (!notes.length) return null;
    return el('div', { class: 'warning' }, notes.map(function (note) {
      return el('div', { text: note });
    }));
  }

  function renderProduct(snapshot, lookupResult) {
    var nodes = [
      el('div', { class: 'retailer', text: snapshot.retailerLabel || snapshot.retailer }),
      el('p', { class: 'title', text: snapshot.title || 'Unnamed product' }),
      el('div', { class: 'prices' }, [
        el('span', { class: 'price', text: rupees(snapshot.price) }),
        snapshot.mrp ? el('span', { class: 'mrp', text: rupees(snapshot.mrp) }) : null
      ])
    ];

    if (lookupResult && lookupResult.status === 'ok') {
      var story = lookupResult.story;
      var verdict = story.verdict;
      var tone = STAMP_TONE[verdict.verdict] || 'neutral';

      nodes.push(
        el('div', { class: 'panel' }, [
          el('span', { class: 'stamp ' + tone, text: verdict.verdict }),
          el('p', { class: 'explanation', text: verdict.explanation }),
          discountBars(verdict),
          sparkline(story.series),
          el('dl', { class: 'kv' }, [
            el('div', {}, [
              el('dt', { text: 'Usual price' }),
              el('dd', { text: verdict.stable_avg ? rupees(verdict.stable_avg) : 'not established yet' })
            ]),
            el('div', {}, [
              el('dt', { text: 'Snapshots' }),
              el('dd', {
                text:
                  verdict.snapshot_count +
                  ' over ' +
                  (verdict.history_days >= 1
                    ? Math.round(verdict.history_days) + ' days'
                    : 'less than a day')
              })
            ])
          ])
        ])
      );
    } else if (lookupResult && lookupResult.status === 'not-tracked') {
      nodes.push(
        el('div', { class: 'panel' }, [
          el('span', { class: 'stamp neutral', text: 'FIRST SIGHTING' }),
          el('p', {
            class: 'explanation',
            text:
              'This is the first time this product has been seen. Come back after a few visits over a couple of weeks and there will be a usual price to compare against.'
          })
        ])
      );
    } else {
      nodes.push(
        el('div', { class: 'panel' }, [
          el('p', {
            class: 'muted',
            text:
              'Could not reach the tracker' +
              (lookupResult && lookupResult.detail ? ' (' + lookupResult.detail + ')' : '') +
              '. Check the API address in Settings.'
          })
        ])
      );
    }

    var warning = selfTest(snapshot);
    if (warning) nodes.push(warning);
    return nodes;
  }

  function renderIdle(status) {
    var health = status.health || {};
    var retailers = Object.keys(health);
    var nodes = [
      el('p', {
        class: 'muted',
        text: 'Open a product page on Flipkart, Myntra or Amazon.in and its price will be recorded here.'
      })
    ];

    if (retailers.length) {
      nodes.push(
        el('div', { class: 'panel' }, [el('div', { class: 'retailer', text: 'Last read from each site' })].concat(
          retailers.map(function (key) {
            var entry = health[key];
            var problem = (entry.missing && entry.missing.length) || entry.outcome === 'error' || entry.outcome === 'rejected';
            return el('div', { class: 'bar-row' }, [
              el('span', { class: 'bar-label', text: key }),
              el('span', {
                class: problem ? 'warning' : 'muted',
                style: 'flex:1;border:0;padding:0;margin:0',
                text: problem
                  ? (entry.missing && entry.missing.length ? 'missing ' + entry.missing.join(', ') : entry.outcome)
                  : rupees(entry.price) + (entry.mrp ? ' of ' + rupees(entry.mrp) : '')
              })
            ]);
          })
        ))
      );
    }
    return nodes;
  }

  function renderStats(stats) {
    var parts = [];
    if (stats.logged) parts.push(stats.logged + ' logged');
    if (stats.skipped) parts.push(stats.skipped + ' skipped');
    if (stats.failed) parts.push(stats.failed + ' failed');
    statsEl.textContent = parts.join(' · ') || 'nothing logged yet';
  }

  async function main_() {
    var status = await send({ type: 'REAL_MRP_STATUS' });
    if (!status) return;
    renderStats(status.stats || {});

    var dashboard = String(status.settings.apiBase || '').replace(/\/+$/, '');
    var link = document.getElementById('dashboard-link');
    link.href = status.settings.dashboardUrl || dashboard + '/';

    document.getElementById('options-link').addEventListener('click', function (event) {
      event.preventDefault();
      chrome.runtime.openOptionsPage();
    });

    var active = await askActiveTab();
    main.textContent = '';

    if (!active.snapshot) {
      renderIdle(status).forEach(function (node) {
        main.appendChild(node);
      });
      return;
    }

    var nodes;
    if (!active.snapshot.external_id) {
      nodes = renderProduct(active.snapshot, null);
    } else {
      var lookupResult = await send({
        type: 'REAL_MRP_LOOKUP',
        retailer: active.snapshot.retailer,
        externalId: active.snapshot.external_id
      });
      nodes = renderProduct(active.snapshot, lookupResult);
    }

    if (!status.settings.enabled) {
      nodes.unshift(el('div', { class: 'warning', text: 'Logging is paused. Turn it back on in Settings.' }));
    }
    nodes.forEach(function (node) {
      if (node) main.appendChild(node);
    });
  }

  main_().catch(function (err) {
    main.textContent = 'Something went wrong: ' + ((err && err.message) || err);
  });
})();
