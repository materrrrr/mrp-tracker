/**
 * Runs on retailer product pages.
 *
 * Rules it plays by, in order of importance:
 *   - never block or slow the page: everything is wrapped, nothing is awaited by
 *     the site, and a failure is silent to the shopper;
 *   - one snapshot per page view, and nothing at all if this product was already
 *     logged in the last few hours;
 *   - product and price only. No URLs other than the product's own, no page
 *     content, no account details, nothing about the person browsing.
 */
(function () {
  'use strict';

  if (window.__realMrpLoaded) return;
  window.__realMrpLoaded = true;

  var Retailers = window.RealMRPRetailers;
  var MAX_WAIT_MS = 12000;
  var POLL_MS = 400;

  var lastHandledUrl = null;
  var lastSnapshot = null;
  var pending = null;

  function send(message) {
    return new Promise(function (resolve) {
      try {
        chrome.runtime.sendMessage(message, function (response) {
          // Reading lastError stops Chrome logging "Unchecked runtime.lastError"
          // into the page's console, which would be noise on someone else's site.
          void chrome.runtime.lastError;
          resolve(response || null);
        });
      } catch (err) {
        resolve(null);
      }
    });
  }

  /**
   * Retailer pages render the price after the shell, and Flipkart and Myntra
   * both swap it in place when a variant is picked. Poll until the price
   * settles rather than reading an empty node once.
   */
  function waitForSnapshot(startedAt) {
    var snapshot = null;
    try {
      snapshot = Retailers.extractSnapshot(document, location.href);
    } catch (err) {
      snapshot = null;
    }

    if (snapshot && Retailers.validate(snapshot).length === 0) return Promise.resolve(snapshot);
    if (Date.now() - startedAt > MAX_WAIT_MS) return Promise.resolve(snapshot);

    return new Promise(function (resolve) {
      setTimeout(function () {
        resolve(waitForSnapshot(startedAt));
      }, POLL_MS);
    });
  }

  function run(reason) {
    var url = location.href;
    if (url === lastHandledUrl) return;

    var context = Retailers.retailerFor(url);
    if (!context || !context.retailer.isProductPage(context.url)) return;
    lastHandledUrl = url;

    if (pending) clearTimeout(pending);
    // Let a variant switch settle before reading the price.
    pending = setTimeout(function () {
      waitForSnapshot(Date.now())
        .then(function (snapshot) {
          if (!snapshot) return null;
          snapshot.captured_at = new Date().toISOString();
          snapshot.reason = reason;
          lastSnapshot = snapshot;
          return send({ type: 'REAL_MRP_SNAPSHOT', snapshot: snapshot });
        })
        .catch(function () {
          /* never surface anything into the page */
        });
    }, 600);
  }

  // Flipkart and Myntra are single-page apps: a "new product page" is often just
  // a pushState away, with no page load to hook.
  function watchForNavigation() {
    ['pushState', 'replaceState'].forEach(function (method) {
      var original = history[method];
      if (typeof original !== 'function') return;
      history[method] = function () {
        var result = original.apply(this, arguments);
        setTimeout(function () {
          run('spa-navigation');
        }, 50);
        return result;
      };
    });
    window.addEventListener('popstate', function () {
      run('popstate');
    });
  }

  // The popup asks the page what it is looking at, rather than re-deriving it
  // from the tab URL — the product id sometimes only exists inside the page.
  chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (!message || message.type !== 'REAL_MRP_CURRENT') return false;
    if (lastSnapshot && lastSnapshot.url === location.origin + location.pathname) {
      sendResponse({ snapshot: lastSnapshot });
      return false;
    }
    waitForSnapshot(Date.now() - MAX_WAIT_MS + 2500).then(function (snapshot) {
      if (snapshot) lastSnapshot = snapshot;
      sendResponse({ snapshot: snapshot });
    });
    return true;
  });

  try {
    watchForNavigation();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        run('page-load');
      });
    } else {
      run('page-load');
    }
  } catch (err) {
    /* silence is the contract */
  }
})();
