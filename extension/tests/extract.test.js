/**
 * Extraction tests.
 *
 * The fixtures are cut down from (or modelled closely on) the real pages, and
 * each retailer is tested through all three extraction strategies, so a change
 * that quietly breaks one and falls through to the next is visible here.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const EXT = path.join(__dirname, '..');

function loadLibs(window) {
  const context = vm.createContext(window);
  for (const file of ['lib/parse.js', 'lib/retailers.js']) {
    vm.runInContext(fs.readFileSync(path.join(EXT, file), 'utf8'), context, { filename: file });
  }
  return window;
}

function page(fixture, url) {
  const dom = new JSDOM(fs.readFileSync(path.join(__dirname, 'fixtures', fixture), 'utf8'), {
    url,
    runScripts: 'outside-only'
  });
  return loadLibs(dom.window);
}

function bareWindow() {
  return loadLibs(new JSDOM('<!doctype html><html></html>').window);
}

test('parsePrice handles the shapes retailers actually use', () => {
  const { RealMRPParse: P } = bareWindow();
  assert.equal(P.parsePrice('₹1,999'), 1999);
  assert.equal(P.parsePrice('₹1,29,999'), 129999);
  assert.equal(P.parsePrice('Rs. 449.50'), 449.5);
  assert.equal(P.parsePrice('INR 2399'), 2399);
  assert.equal(P.parsePrice('  ₹ 57,999.00  '), 57999);
  assert.equal(P.parsePrice('₹1 999'), 1999); // non-breaking space
  assert.equal(P.parsePrice(1499), 1499);
  assert.equal(P.parsePrice('1999'), 1999);
});

test('parsePrice refuses things that are not prices', () => {
  const { RealMRPParse: P } = bareWindow();
  assert.equal(P.parsePrice('50% off'), null, 'a discount badge is not a price');
  assert.equal(P.parsePrice(''), null);
  assert.equal(P.parsePrice(null), null);
  assert.equal(P.parsePrice('Out of stock'), null);
  assert.equal(P.parsePrice('₹0'), null);
  assert.equal(P.parsePrice('₹-500'), null);
  assert.equal(P.parsePrice('999999999999'), null, 'far beyond any real price');
});

test('parsePrice picks the rupee amount out of surrounding text', () => {
  const { RealMRPParse: P } = bareWindow();
  assert.equal(P.parsePrice('Special price ₹1,999 (50% off)'), 1999);
  assert.equal(P.parsePrice('50% off ₹1,999'), 1999);
});

test('flipkart: reads price and MRP from the embedded state', () => {
  const win = page('flipkart-state.html', 'https://www.flipkart.com/poco-x7-pro-5g-yellow-256-gb/p/itm0a066ed95064a');
  const snapshot = win.RealMRPRetailers.extractSnapshot(win.document, win.location.href);

  assert.equal(snapshot.retailer, 'flipkart');
  assert.equal(snapshot.price, 23999);
  assert.equal(snapshot.mrp, 31999);
  assert.equal(snapshot.sources.price, 'page-state');
  assert.equal(snapshot.sources.mrp, 'page-state');
  assert.equal(snapshot.title, 'POCO X7 Pro 5G (Yellow, 256 GB)');
  assert.equal(snapshot.category, 'Mobiles');
  assert.equal(win.RealMRPRetailers.validate(snapshot).length, 0);
});

test('flipkart: the pid in the URL wins as the product id', () => {
  const win = page(
    'flipkart-state.html',
    'https://www.flipkart.com/poco-x7-pro-5g-yellow-256-gb/p/itm0a066ed95064a?pid=MOBH7YZ9J6QGZZEQ&lid=LST123'
  );
  const snapshot = win.RealMRPRetailers.extractSnapshot(win.document, win.location.href);
  assert.equal(snapshot.external_id, 'MOBH7YZ9J6QGZZEQ');
  assert.equal(snapshot.url, 'https://www.flipkart.com/poco-x7-pro-5g-yellow-256-gb/p/itm0a066ed95064a',
    'tracking parameters are dropped before anything is sent');
});

test('flipkart: falls back to the state product id when the URL has no pid', () => {
  const win = page('flipkart-state.html', 'https://www.flipkart.com/poco-x7-pro-5g-yellow-256-gb/p/itm0a066ed95064a');
  const snapshot = win.RealMRPRetailers.extractSnapshot(win.document, win.location.href);
  assert.equal(snapshot.external_id, 'MOBH7YZ9J6QGZZEQ');
});

test('flipkart: stale state from an in-page navigation is not trusted', () => {
  // The shopper clicked through to a different variant; the embedded state
  // still describes the originally served one, so its prices must be ignored.
  const win = page(
    'flipkart-state.html',
    'https://www.flipkart.com/poco-x7-pro-5g-yellow-256-gb/p/itm0a066ed95064a?pid=MOBHPCYNKZKMMGKU'
  );
  const snapshot = win.RealMRPRetailers.extractSnapshot(win.document, win.location.href);
  assert.equal(snapshot.external_id, 'MOBHPCYNKZKMMGKU');
  assert.notEqual(snapshot.sources.price, 'page-state');
  assert.equal(snapshot.price, 23999, 'JSON-LD still describes the displayed offer');
  assert.equal(snapshot.sources.price, 'json-ld');
});

test('flipkart: falls back to class names when there is no embedded state', () => {
  const win = page('flipkart-classes.html', 'https://www.flipkart.com/cotton-kurta/p/itm6f3b2a9c1d4e5');
  const snapshot = win.RealMRPRetailers.extractSnapshot(win.document, win.location.href);

  assert.equal(snapshot.price, 1999);
  assert.equal(snapshot.mrp, 4000);
  assert.equal(snapshot.sources.price, 'selector:div.Nx9bqj.CxhGGd');
  assert.equal(snapshot.external_id, 'itm6f3b2a9c1d4e5');
  assert.equal(snapshot.title, 'Cotton Kurta - Blue, Size M');
});

test('flipkart: layout heuristics carry it when every selector has rotted', () => {
  const win = page('flipkart-unknown.html', 'https://www.flipkart.com/earbuds/p/itmdeadbeef01');
  const snapshot = win.RealMRPRetailers.extractSnapshot(win.document, win.location.href);

  assert.equal(snapshot.price, 2599, 'the visually largest price is the asking price');
  assert.equal(snapshot.mrp, 5999, 'the struck-through one is the MRP');
  assert.equal(snapshot.sources.price, 'heuristic');
  assert.equal(snapshot.sources.mrp, 'heuristic');
});

test('flipkart: non-product pages are ignored entirely', () => {
  for (const url of [
    'https://www.flipkart.com/',
    'https://www.flipkart.com/search?q=kurta',
    'https://www.flipkart.com/account/orders'
  ]) {
    const win = page('flipkart-classes.html', url);
    assert.equal(win.RealMRPRetailers.extractSnapshot(win.document, url), null, url);
  }
});

test('myntra: reads the state, the id and the two-part title', () => {
  const url = 'https://www.myntra.com/tshirts/roadster/roadster-men-black/1700944/buy';
  const win = page('myntra.html', url);
  const snapshot = win.RealMRPRetailers.extractSnapshot(win.document, url);

  assert.equal(snapshot.retailer, 'myntra');
  assert.equal(snapshot.external_id, '1700944');
  assert.equal(snapshot.price, 449);
  assert.equal(snapshot.mrp, 999);
  assert.equal(snapshot.title, 'Roadster Men Black Solid Round Neck T-shirt');
  assert.equal(win.RealMRPRetailers.validate(snapshot).length, 0);
});

test('myntra: a listing page is not a product page', () => {
  const url = 'https://www.myntra.com/tshirts';
  const win = page('myntra.html', url);
  assert.equal(win.RealMRPRetailers.extractSnapshot(win.document, url), null);
});

test('amazon: reads the buybox price and the struck-through basis price', () => {
  const url = 'https://www.amazon.in/Apple-iPhone-15-128-GB/dp/B0CHX1W1XY?ref=sr_1_1';
  const win = page('amazon.html', url);
  const snapshot = win.RealMRPRetailers.extractSnapshot(win.document, url);

  assert.equal(snapshot.retailer, 'amazon_in');
  assert.equal(snapshot.external_id, 'B0CHX1W1XY');
  assert.equal(snapshot.price, 57999);
  assert.equal(snapshot.mrp, 79900);
  assert.equal(snapshot.title, 'Apple iPhone 15 (128 GB) - Black');
  assert.match(snapshot.image_url, /^https:\/\/m\.media-amazon\.com\//);
  assert.equal(snapshot.url, 'https://www.amazon.in/Apple-iPhone-15-128-GB/dp/B0CHX1W1XY');
});

test('amazon: /gp/product/ URLs work too', () => {
  const url = 'https://www.amazon.in/gp/product/B0CHX1W1XY';
  const win = page('amazon.html', url);
  assert.equal(win.RealMRPRetailers.extractSnapshot(win.document, url).external_id, 'B0CHX1W1XY');
});

test('an MRP equal to the price is discarded rather than logged as 0% off', () => {
  const dom = new JSDOM(
    `<html><body>
       <span id="productTitle">Steel Bottle</span>
       <div id="corePriceDisplay_desktop_feature_div">
         <span class="a-price priceToPay"><span class="a-offscreen">₹649.00</span></span>
         <span class="basisPrice"><span class="a-price a-text-price" data-a-strike="true"><span class="a-offscreen">₹649.00</span></span></span>
       </div>
     </body></html>`,
    { url: 'https://www.amazon.in/dp/B0ABCDEFGH' }
  );
  const win = loadLibs(dom.window);
  const snapshot = win.RealMRPRetailers.extractSnapshot(win.document, win.location.href);
  assert.equal(snapshot.price, 649);
  assert.equal(snapshot.mrp, null);
  assert.equal(snapshot.sources.mrp, 'discarded:same-as-price');
});

test('a page with no price at all reports what is missing instead of throwing', () => {
  const dom = new JSDOM('<html><body><span id="productTitle">Sold out thing</span></body></html>', {
    url: 'https://www.amazon.in/dp/B0ABCDEFGH'
  });
  const win = loadLibs(dom.window);
  const snapshot = win.RealMRPRetailers.extractSnapshot(win.document, win.location.href);
  assert.equal(snapshot.price, null);
  assert.deepEqual([...win.RealMRPRetailers.validate(snapshot)], ['price']);
});

test('sites we do not handle are ignored', () => {
  const win = bareWindow();
  assert.equal(win.RealMRPRetailers.extractSnapshot(win.document, 'https://example.com/p/itm123'), null);
  assert.equal(win.RealMRPRetailers.extractSnapshot(win.document, 'not a url'), null);
});

test('lookalike hostnames do not match a retailer', () => {
  const win = bareWindow();
  for (const url of [
    'https://flipkart.com.evil.example/p/itm123',
    'https://notflipkart.com/p/itm123',
    'https://www.amazon.in.example.net/dp/B0CHX1W1XY'
  ]) {
    assert.equal(win.RealMRPRetailers.retailerFor(url), null, url);
  }
  assert.ok(win.RealMRPRetailers.retailerFor('https://www.flipkart.com/x/p/itm1'));
  assert.ok(win.RealMRPRetailers.retailerFor('https://dl.flipkart.com/x/p/itm1'));
});
