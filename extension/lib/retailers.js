/**
 * Per-retailer extraction.
 *
 * Retailer markup changes without notice, so each retailer is tried in order of
 * how durable the source is:
 *
 *   1. server-embedded state / JSON-LD  — survives redesigns, gives exact numbers
 *   2. CSS selectors                    — the traditional approach; rots fastest
 *   3. layout heuristics                — struck-through = MRP, biggest = price
 *
 * Every extraction records which of the three produced each field, and the popup
 * shows it. When a selector silently starts returning nothing, that is visible
 * on the next product page rather than months later in the data.
 *
 * Adding a retailer means adding one entry to RETAILERS and one match pattern to
 * manifest.json. Fixing a broken selector means editing one array.
 */
(function (root) {
  'use strict';

  var P = root.RealMRPParse;

  function findId(patterns, url) {
    for (var i = 0; i < patterns.length; i += 1) {
      var match = url.href.match(patterns[i]);
      if (match && match[1]) return match[1];
    }
    return null;
  }

  var RETAILERS = {
    flipkart: {
      id: 'flipkart',
      label: 'Flipkart',
      hosts: /(^|\.)flipkart\.com$/i,

      isProductPage: function (url) {
        return /\/p\/itm/i.test(url.pathname);
      },

      /**
       * Flipkart has two ids: `itm...` in the path identifies the listing page,
       * `pid` identifies the variant — and colours and storage sizes have
       * different prices, so the variant is the thing worth tracking. Prefer
       * the pid from the URL, then the one the page rendered, then the itm id.
       */
      externalId: function (url, page) {
        return (
          url.searchParams.get('pid') ||
          (page && page.stateProductId) ||
          findId([/\/p\/(itm[a-z0-9]+)/i], url)
        );
      },

      extract: function (doc, url) {
        var found = { sources: {} };
        var product = P.jsonLdProduct(doc);

        // 1. window.__INITIAL_STATE__, which carries both numbers exactly.
        var state = P.scriptTextContaining(doc, '__INITIAL_STATE__');
        if (state) {
          var ppd = state.match(/"ppd"\s*:\s*\{[^{}]*\}/);
          var stateId = state.match(/"productId"\s*:\s*"([A-Z0-9]{8,})"/);
          if (stateId) found.stateProductId = stateId[1];

          // After an in-page navigation the embedded state describes the page
          // that was originally served, not the one on screen. Only trust it
          // when its product id is the one in the address bar.
          var pid = url.searchParams.get('pid');
          var stateMatchesUrl = !pid || !stateId || pid === stateId[1];

          if (ppd && stateMatchesUrl) {
            try {
              var prices = JSON.parse(ppd[0].replace(/^"ppd"\s*:\s*/, ''));
              var finalPrice = P.parsePrice(prices.finalPrice || prices.fsp);
              var mrp = P.parsePrice(prices.mrp);
              if (finalPrice !== null) {
                found.price = finalPrice;
                found.sources.price = 'page-state';
              }
              if (mrp !== null) {
                found.mrp = mrp;
                found.sources.mrp = 'page-state';
              }
            } catch (err) {
              /* fall through to the selectors below */
            }
          }
        }

        // 2. JSON-LD covers the price but never the struck-through MRP.
        if (found.price === undefined) {
          var ldPrice = P.jsonLdPrice(product);
          if (ldPrice !== null) {
            found.price = ldPrice;
            found.sources.price = 'json-ld';
          }
        }

        // 3. Class names. Flipkart's are build hashes and change every deploy,
        //    which is exactly why they are third in this list.
        if (found.price === undefined) {
          var priceHit = P.priceFromSelectors(doc, [
            'div.Nx9bqj.CxhGGd',
            'div.Nx9bqj',
            'div._30jeq3._16Jk6d',
            'div._30jeq3'
          ]);
          if (priceHit) {
            found.price = priceHit.value;
            found.sources.price = 'selector:' + priceHit.selector;
          }
        }
        if (found.mrp === undefined) {
          var mrpHit = P.priceFromSelectors(doc, [
            'div.yRaY8j',
            'div._3I9_wc._2p6lqe',
            'div._3I9_wc'
          ]);
          if (mrpHit) {
            found.mrp = mrpHit.value;
            found.sources.mrp = 'selector:' + mrpHit.selector;
          }
        }

        found.title =
          (product && P.cleanText(product.name)) ||
          (P.textFromSelectors(doc, ['h1 span', 'h1']) || {}).text ||
          P.metaContent(doc, ['og:title']);
        found.image = P.firstImage(product) || P.metaContent(doc, ['og:image']);
        found.category = product && P.cleanText(product.category);
        return found;
      }
    },

    myntra: {
      id: 'myntra',
      label: 'Myntra',
      hosts: /(^|\.)myntra\.com$/i,

      isProductPage: function (url) {
        return /\/\d+\/buy\/?$/.test(url.pathname);
      },

      externalId: function (url) {
        return findId([/\/(\d+)\/buy\/?$/], url);
      },

      extract: function (doc, url) {
        var found = { sources: {} };

        // Myntra ships its product data in window.__myx.
        var state = P.scriptTextContaining(doc, 'pdpData');
        if (state) {
          var id = (url.pathname.match(/\/(\d+)\/buy\/?$/) || [])[1];
          var idInState = !id || state.indexOf('"id":' + id) !== -1;
          if (idInState) {
            var discounted = state.match(/"discounted"\s*:\s*([0-9.]+)/);
            var mrp = state.match(/"mrp"\s*:\s*([0-9.]+)/);
            if (discounted) {
              found.price = P.parsePrice(discounted[1]);
              found.sources.price = 'page-state';
            }
            if (mrp) {
              found.mrp = P.parsePrice(mrp[1]);
              found.sources.mrp = 'page-state';
            }
          }
        }

        if (found.price === undefined || found.price === null) {
          var priceHit = P.priceFromSelectors(doc, [
            '.pdp-price strong',
            '.pdp-price',
            '.pdp-discount-container .pdp-price'
          ]);
          if (priceHit) {
            found.price = priceHit.value;
            found.sources.price = 'selector:' + priceHit.selector;
          }
        }
        if (found.mrp === undefined || found.mrp === null) {
          var mrpHit = P.priceFromSelectors(doc, ['.pdp-mrp s', '.pdp-mrp', '.pdp-mrp span']);
          if (mrpHit) {
            found.mrp = mrpHit.value;
            found.sources.mrp = 'selector:' + mrpHit.selector;
          }
        }

        var brand = P.textFromSelectors(doc, ['.pdp-title', 'h1.pdp-title']);
        var name = P.textFromSelectors(doc, ['.pdp-name', 'h1.pdp-name']);
        found.title =
          [brand && brand.text, name && name.text].filter(Boolean).join(' ') ||
          P.metaContent(doc, ['og:title']);
        found.image = P.metaContent(doc, ['og:image']);
        return found;
      }
    },

    amazon_in: {
      id: 'amazon_in',
      label: 'Amazon.in',
      hosts: /(^|\.)amazon\.in$/i,

      isProductPage: function (url) {
        return /\/(?:dp|gp\/product|gp\/aw\/d)\/[A-Z0-9]{10}/i.test(url.pathname);
      },

      externalId: function (url, page) {
        return (
          findId([/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i], url) ||
          (page && page.asin) ||
          null
        );
      },

      extract: function (doc) {
        var found = { sources: {} };

        var asin = doc.querySelector('#ASIN, input#ASIN, [name="ASIN"]');
        if (asin && asin.value) found.asin = asin.value;

        // Amazon's .a-price/.a-offscreen pair has outlived several redesigns:
        // the visible price is split across spans, and .a-offscreen holds the
        // whole thing for screen readers.
        var priceHit = P.priceFromSelectors(doc, [
          '#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen',
          '#corePriceDisplay_desktop_feature_div .a-price .a-offscreen',
          '#corePrice_feature_div .a-price .a-offscreen',
          '#apex_desktop .a-price .a-offscreen',
          '#priceblock_ourprice',
          '#priceblock_dealprice',
          '#price_inside_buybox',
          '.a-price .a-offscreen'
        ]);
        if (priceHit) {
          found.price = priceHit.value;
          found.sources.price = 'selector:' + priceHit.selector;
        }

        var mrpHit = P.priceFromSelectors(doc, [
          '#corePriceDisplay_desktop_feature_div .basisPrice .a-offscreen',
          '.basisPrice .a-price.a-text-price .a-offscreen',
          'span.a-price.a-text-price[data-a-strike="true"] .a-offscreen',
          '#listPrice',
          '#priceblock_listprice'
        ]);
        if (mrpHit) {
          found.mrp = mrpHit.value;
          found.sources.mrp = 'selector:' + mrpHit.selector;
        }

        var title = P.textFromSelectors(doc, ['#productTitle', '#title span']);
        found.title = (title && title.text) || P.metaContent(doc, ['og:title']);
        var image = doc.querySelector('#landingImage, #imgTagWrapperId img');
        found.image =
          (image && (image.getAttribute('data-old-hires') || image.src)) ||
          P.metaContent(doc, ['og:image']);
        return found;
      }
    }
  };

  function retailerFor(href) {
    var url;
    try {
      url = new URL(href);
    } catch (err) {
      return null;
    }
    var keys = Object.keys(RETAILERS);
    for (var i = 0; i < keys.length; i += 1) {
      if (RETAILERS[keys[i]].hosts.test(url.hostname)) {
        return { retailer: RETAILERS[keys[i]], url: url };
      }
    }
    return null;
  }

  /**
   * Read one product page.
   *
   * Returns null when this is not a product page at all, and otherwise always
   * returns an object — including when extraction failed, because a failed
   * extraction is exactly what the popup's self-test needs to see.
   */
  function extractSnapshot(doc, href) {
    var context = retailerFor(href);
    if (!context) return null;

    var retailer = context.retailer;
    var url = context.url;
    if (!retailer.isProductPage(url)) return null;

    var found = {};
    try {
      found = retailer.extract(doc, url) || {};
    } catch (err) {
      found = { sources: {}, error: String(err && err.message ? err.message : err) };
    }
    found.sources = found.sources || {};

    // Layout heuristics, only for whatever is still missing.
    if (found.price === undefined || found.price === null || found.mrp === undefined || found.mrp === null) {
      var guessed = {};
      try {
        guessed = P.heuristicPrices(doc);
      } catch (err) {
        guessed = {};
      }
      if ((found.price === undefined || found.price === null) && guessed.price) {
        found.price = guessed.price;
        found.sources.price = 'heuristic';
      }
      if ((found.mrp === undefined || found.mrp === null) && guessed.mrp) {
        found.mrp = guessed.mrp;
        found.sources.mrp = 'heuristic';
      }
    }

    var externalId = null;
    try {
      externalId = retailer.externalId(url, found);
    } catch (err) {
      externalId = null;
    }

    // A struck-through price identical to the asking price is decoration, not
    // an MRP; sending it would invent a 0% "advertised discount".
    if (found.mrp && found.price && Number(found.mrp) === Number(found.price)) {
      found.mrp = null;
      found.sources.mrp = 'discarded:same-as-price';
    }

    return {
      retailer: retailer.id,
      retailerLabel: retailer.label,
      external_id: externalId,
      title: found.title || null,
      price: found.price === undefined ? null : found.price,
      mrp: found.mrp === undefined ? null : found.mrp,
      category: found.category || null,
      image_url: found.image || null,
      url: url.origin + url.pathname,
      sources: found.sources,
      error: found.error || null
    };
  }

  /** Is this snapshot complete enough to be worth sending? */
  function validate(snapshot) {
    var problems = [];
    if (!snapshot) return ['not a product page'];
    if (!snapshot.external_id) problems.push('product id');
    if (!snapshot.title) problems.push('title');
    if (snapshot.price === null) problems.push('price');
    return problems;
  }

  root.RealMRPRetailers = {
    RETAILERS: RETAILERS,
    retailerFor: retailerFor,
    extractSnapshot: extractSnapshot,
    validate: validate
  };
})(typeof window !== 'undefined' ? window : self);
