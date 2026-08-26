/**
 * Shared parsing helpers.
 *
 * Loaded as a plain script in the content script, the popup and the options
 * page, so it attaches to the global rather than exporting a module.
 */
(function (root) {
  'use strict';

  // Above this, whatever was matched is not a price — it is a pincode, an order
  // number, or a selector that grabbed the wrong node.
  var MAX_REASONABLE_PRICE = 100000000;

  function sane(value) {
    if (!isFinite(value) || value <= 0 || value > MAX_REASONABLE_PRICE) return null;
    return Math.round(value * 100) / 100;
  }

  /**
   * Pull a rupee amount out of whatever a retailer put on the page.
   *
   * Handles "₹1,999", "Rs. 1999.00", "INR 1,29,999" and stray surrounding text.
   * Percentages are stripped first so that "50% off" cannot be read as ₹50.
   */
  function parsePrice(raw) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'number') return sane(raw);

    var text = String(raw).replace(/[   ]/g, ' ');
    text = text.replace(/\d+(?:\.\d+)?\s*%/g, ' ');

    // Digits in Indian grouping: 1,999 and 1,29,999, plus the occasional page
    // that separates with a space. A space-separated group must be a full three
    // digits, so "₹1,999 2 left" cannot be read as 19992.
    var NUMBER = '[0-9]+(?:,[0-9]{2,3}| [0-9]{3})*(?:\\.[0-9]{1,2})?';
    var withSymbol = text.match(new RegExp('(?:₹|\\bRs\\.?|\\bINR)\\s*(' + NUMBER + ')', 'i'));
    var match = withSymbol || text.match(new RegExp('(?:^|[^\\w.])(' + NUMBER + ')(?![\\w])'));
    if (!match) return null;

    // "₹-500" is a refund line or a coupon deduction, not a price.
    var before = text.slice(0, match.index + match[0].indexOf(match[1])).replace(/\s+$/, '');
    if (/[-−–]$/.test(before)) return null;

    return sane(Number(match[1].replace(/[, ]/g, '')));
  }

  function cleanText(value) {
    if (!value) return null;
    var text = String(value).replace(/\s+/g, ' ').trim();
    return text || null;
  }

  /** Text of the first selector that matches and is non-empty. */
  function textFromSelectors(doc, selectors) {
    for (var i = 0; i < selectors.length; i += 1) {
      var nodes = doc.querySelectorAll(selectors[i]);
      for (var j = 0; j < nodes.length; j += 1) {
        var text = cleanText(nodes[j].textContent);
        if (text) return { text: text, selector: selectors[i], node: nodes[j] };
      }
    }
    return null;
  }

  function priceFromSelectors(doc, selectors) {
    for (var i = 0; i < selectors.length; i += 1) {
      var nodes = doc.querySelectorAll(selectors[i]);
      for (var j = 0; j < nodes.length; j += 1) {
        var value = parsePrice(nodes[j].textContent);
        if (value !== null) return { value: value, selector: selectors[i] };
      }
    }
    return null;
  }

  function metaContent(doc, names) {
    for (var i = 0; i < names.length; i += 1) {
      var node =
        doc.querySelector('meta[property="' + names[i] + '"]') ||
        doc.querySelector('meta[name="' + names[i] + '"]');
      if (node && cleanText(node.getAttribute('content'))) {
        return cleanText(node.getAttribute('content'));
      }
    }
    return null;
  }

  /** Every JSON-LD object on the page, flattened out of @graph and arrays. */
  function jsonLdObjects(doc) {
    var out = [];
    var scripts = doc.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < scripts.length; i += 1) {
      var parsed;
      try {
        parsed = JSON.parse(scripts[i].textContent);
      } catch (err) {
        continue; // Malformed JSON-LD is common; it is not our problem to fix.
      }
      collect(parsed, out);
    }
    return out;
  }

  function collect(value, out) {
    if (!value) return;
    if (Array.isArray(value)) {
      value.forEach(function (item) {
        collect(item, out);
      });
      return;
    }
    if (typeof value !== 'object') return;
    out.push(value);
    if (value['@graph']) collect(value['@graph'], out);
  }

  function typeIncludes(obj, wanted) {
    var type = obj && obj['@type'];
    if (!type) return false;
    if (Array.isArray(type)) return type.indexOf(wanted) !== -1;
    return type === wanted;
  }

  /** The Product node of a page's JSON-LD, if it has one. */
  function jsonLdProduct(doc) {
    var objects = jsonLdObjects(doc);
    for (var i = 0; i < objects.length; i += 1) {
      if (typeIncludes(objects[i], 'Product')) return objects[i];
    }
    return null;
  }

  function jsonLdPrice(product) {
    if (!product || !product.offers) return null;
    var offers = Array.isArray(product.offers) ? product.offers : [product.offers];
    for (var i = 0; i < offers.length; i += 1) {
      var value = parsePrice(offers[i].price || offers[i].lowPrice);
      if (value !== null) return value;
    }
    return null;
  }

  function firstImage(product) {
    if (!product || !product.image) return null;
    var image = Array.isArray(product.image) ? product.image[0] : product.image;
    if (image && typeof image === 'object') image = image.url;
    return typeof image === 'string' ? image : null;
  }

  /** Text of every <script> on the page, for reading server-embedded state. */
  function scriptTextContaining(doc, needle) {
    var scripts = doc.querySelectorAll('script');
    for (var i = 0; i < scripts.length; i += 1) {
      var text = scripts[i].textContent;
      if (text && text.indexOf(needle) !== -1) return text;
    }
    return null;
  }

  function isStruckThrough(node) {
    if (!node) return false;
    var el = node;
    for (var depth = 0; el && depth < 4; depth += 1) {
      var tag = el.tagName;
      if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') return true;
      try {
        // Both properties have to be read: browsers disagree about which one
        // carries the value, and one of them reports "none" rather than "".
        var style = getComputedStyle(el);
        var decoration = (style.textDecorationLine || '') + ' ' + (style.textDecoration || '');
        if (decoration.indexOf('line-through') !== -1) return true;
      } catch (err) {
        /* getComputedStyle can throw on detached nodes */
      }
      el = el.parentElement;
    }
    return false;
  }

  /**
   * Last-resort extraction, used when a retailer's selectors have all rotted.
   *
   * Rests on two things that hold across redesigns far better than class names:
   * the sale price is the visually largest rupee amount on the page, and the MRP
   * is struck through.
   */
  function heuristicPrices(doc) {
    var nodes = doc.querySelectorAll('div, span, strong, b, s, del, p, h1, h2, h3');
    var normal = [];
    var struck = [];
    var limit = Math.min(nodes.length, 4000);

    for (var i = 0; i < limit; i += 1) {
      var node = nodes[i];
      if (node.children.length > 0) continue; // leaf nodes only
      var text = cleanText(node.textContent);
      if (!text || text.length > 24 || text.indexOf('₹') === -1) continue;
      var value = parsePrice(text);
      if (value === null) continue;

      var size = 0;
      try {
        var style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        size = parseFloat(style.fontSize) || 0;
      } catch (err) {
        /* ignore */
      }
      (isStruckThrough(node) ? struck : normal).push({ value: value, size: size });
    }

    normal.sort(function (a, b) {
      return b.size - a.size;
    });
    struck.sort(function (a, b) {
      return b.value - a.value;
    });

    return {
      price: normal.length ? normal[0].value : null,
      mrp: struck.length ? struck[0].value : null
    };
  }

  root.RealMRPParse = {
    MAX_REASONABLE_PRICE: MAX_REASONABLE_PRICE,
    parsePrice: parsePrice,
    cleanText: cleanText,
    textFromSelectors: textFromSelectors,
    priceFromSelectors: priceFromSelectors,
    metaContent: metaContent,
    jsonLdProduct: jsonLdProduct,
    jsonLdPrice: jsonLdPrice,
    firstImage: firstImage,
    scriptTextContaining: scriptTextContaining,
    isStruckThrough: isStruckThrough,
    heuristicPrices: heuristicPrices
  };
})(typeof window !== 'undefined' ? window : self);
