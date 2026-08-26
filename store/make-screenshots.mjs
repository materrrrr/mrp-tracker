/**
 * Generate the Chrome Web Store screenshots.
 *
 *   cd backend && rm -f mrp-demo.db* && .venv/bin/python seed_demo.py
 *   DATABASE_URL=sqlite:///./mrp-demo.db \
 *     DASHBOARD_DIR=../frontend/dist .venv/bin/uvicorn app.main:app --port 8000 &
 *   node store/make-screenshots.mjs
 *
 * Reseed first: the run logs one product of its own, and a stale database would
 * accumulate those across runs and show them in the dashboard shot.
 *
 * Everything shown is the real extension driven against a real backend — the
 * store forbids mocked-up screenshots, and a mock would go stale anyway. The
 * data behind it is the seeded demo set (`backend/seed_demo.py`), so no real
 * retailer's prices are published in the listing.
 *
 * The store wants 1280×800. The popup is 340px wide, so each popup shot is
 * captured at its own size and then composed onto a 1280×800 board with a
 * caption.
 */

import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.join(HERE, '..', 'extension');
const OUT = path.join(HERE, 'screenshots');
const PROMO = path.join(HERE, 'promo');
const API = 'http://localhost:8000';
const CHROMIUM = process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium';

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(PROMO, { recursive: true });

// The demo product with the most interesting story: flat price, doubled MRP.
const KURTA = {
  retailer: 'flipkart',
  retailerLabel: 'Flipkart',
  external_id: 'itmdemo0001',
  title: 'Cotton Kurta - Blue, Size M',
  price: 1949,
  mrp: 4000,
  sources: { price: 'page-state', mrp: 'page-state' },
  url: 'https://www.flipkart.com/example-kurta/p/itmdemo0001'
};

/** A board that frames a captured panel, so the shot fills 1280×800. */
function board({ title, blurb, imageDataUri, imageWidth, background, ink, sub }) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; }
    body {
      width: 1280px; height: 800px; display: flex; align-items: center; gap: 64px;
      padding: 0 80px; background: ${background}; color: ${ink};
      font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      -webkit-font-smoothing: antialiased; overflow: hidden;
    }
    .copy { flex: 1; max-width: 520px; }
    h1 { font-size: 42px; line-height: 1.12; letter-spacing: -0.02em; margin-bottom: 18px; }
    p { font-size: 19px; color: ${sub}; }
    .shot {
      border-radius: 14px; overflow: hidden; display: block; width: ${imageWidth}px;
      box-shadow: 0 4px 12px rgba(0,0,0,.10), 0 24px 60px rgba(0,0,0,.16);
    }
    img { display: block; width: 100%; }
  </style></head><body>
    <div class="copy"><h1>${title}</h1><p>${blurb}</p></div>
    <div class="shot"><img src="${imageDataUri}"></div>
  </body></html>`;
}

function dataUri(file) {
  return 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
}

const LIGHT = { background: '#eef1f5', ink: '#141821', sub: '#4d5765' };
const DARK = { background: '#0e1218', ink: '#e7eaee', sub: '#98a2b0' };

const ctx = await chromium.launchPersistentContext(path.join(HERE, '.profile'), {
  executablePath: CHROMIUM,
  headless: true,
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]
});

const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 20000 }));
const id = new URL(sw.url()).host;

/** Capture the popup as it looks on a given product page. */
async function capturePopup(snapshot, file) {
  const page = await ctx.newPage();
  await page.addInitScript((snap) => {
    // A popup opened as its own tab cannot query the tab it is anchored to, so
    // stand in for the page it would have asked.
    const patch = () => {
      chrome.tabs.query = (_q, cb) => cb([{ id: 99, url: snap.url }]);
      chrome.tabs.sendMessage = (_t, _m, cb) => cb({ snapshot: snap });
    };
    if (globalThis.chrome?.tabs) patch();
  }, snapshot);
  await page.setViewportSize({ width: 340, height: 600 });
  await page.goto(`chrome-extension://${id}/popup.html`);
  await page.waitForTimeout(2000);

  // Trim to the content: a real popup is exactly as tall as what is in it, and
  // a band of empty white under the footer would look like a rendering bug.
  const height = await page.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height));
  await page.setViewportSize({ width: 340, height });
  await page.waitForTimeout(200);
  await page.screenshot({ path: file });
  await page.close();
}

/**
 * Log a few products through the real pipeline, so the popup's footer counter
 * shows a genuine number rather than an untouched install.
 */
async function logRealSnapshots() {
  const fixture = fs.readFileSync(path.join(EXT, 'tests', 'fixtures', 'flipkart-state.html'), 'utf8');
  await ctx.route('https://www.flipkart.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: fixture })
  );
  // One product, once: enough to make the counter real, few enough that the
  // dashboard's sidebar stays the known demo set.
  const page = await ctx.newPage();
  await page.goto('https://www.flipkart.com/poco-x7-pro-5g/p/itm0a066ed95064a?pid=MOBH7YZ9J6QGZZEQ');
  await page.waitForTimeout(3500);
  await page.close();
  await ctx.unroute('https://www.flipkart.com/**');
}

async function compose(file, spec) {
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.setContent(board(spec));
  await page.waitForTimeout(400);
  await page.screenshot({ path: file });
  await page.close();
  console.log('wrote', path.relative(process.cwd(), file));
}

await logRealSnapshots();

// 1 — the verdict, which is the whole pitch.
const popupRaw = path.join(OUT, '.popup.png');
await capturePopup(KURTA, popupRaw);
await compose(path.join(OUT, '01-verdict.png'), {
  ...LIGHT,
  title: 'Was it ever&nbsp;actually that&nbsp;price?',
  blurb:
    'A 51% discount measured against an MRP that doubled when the sale started is not a discount. Real MRP checks the banner against the product’s own price history.',
  imageDataUri: dataUri(popupRaw),
  imageWidth: 400
});

// 2 — the honest empty state, which is a feature rather than a gap.
const firstRaw = path.join(OUT, '.popup-new.png');
await capturePopup(
  { ...KURTA, external_id: 'B0DEMO0005', retailer: 'amazon_in', retailerLabel: 'Amazon.in',
    title: 'Ceramic Coffee Mug, 350ml', price: 449, mrp: 799 },
  firstRaw
);
await compose(path.join(OUT, '02-not-enough-data.png'), {
  ...LIGHT,
  title: 'It says so when it&nbsp;doesn’t know',
  blurb:
    'A product seen twice in one afternoon has no usual price. Rather than guessing, Real MRP tells you what history it still needs before it can answer.',
  imageDataUri: dataUri(firstRaw),
  imageWidth: 400
});

// 3 — the dashboard, in dark, showing the chart the popup summarises.
const dash = await ctx.newPage();
await dash.emulateMedia({ colorScheme: 'dark' });
await dash.goto(API + '/', { waitUntil: 'networkidle' });
await dash.getByText('Cotton Kurta').first().click();
await dash.waitForTimeout(1200);
// Selecting a product scrolls it into view; the masthead belongs in the shot.
await dash.evaluate(() => window.scrollTo(0, 0));
await dash.waitForTimeout(300);
await dash.screenshot({ path: path.join(OUT, '03-dashboard.png') });
console.log('wrote', path.relative(process.cwd(), path.join(OUT, '03-dashboard.png')));

// 4 — what it records, in the user's own words, from the settings screen.
const opts = await ctx.newPage();
await opts.setViewportSize({ width: 600, height: 900 });
await opts.goto(`chrome-extension://${id}/options.html`);
await opts.waitForTimeout(800);
const optsRaw = path.join(OUT, '.options.png');
// The panel itself, not a slice of the page: an element screenshot ends on a
// real boundary instead of halfway through a sentence, and stays legible.
await opts.locator('.panel').first().screenshot({ path: optsRaw });
await opts.close();
await compose(path.join(OUT, '04-privacy.png'), {
  ...DARK,
  title: 'Products, not&nbsp;people',
  blurb:
    'Prices go to a tracker you run yourself. No account, no analytics, and nothing about you — the author operates no service and receives no data at all.',
  imageDataUri: dataUri(optsRaw),
  imageWidth: 540
});

// Small promo tile, 440×280.
const tile = await ctx.newPage();
await tile.setViewportSize({ width: 440, height: 280 });
await tile.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  body {
    width: 440px; height: 280px; background: #115e3e; color: #fff;
    display: flex; flex-direction: column; justify-content: center; padding: 0 34px;
    font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  h1 { font-size: 38px; letter-spacing: -0.02em; margin-bottom: 8px; }
  p { font-size: 17px; opacity: .82; }
  .rule { width: 46px; height: 4px; background: #fff; opacity: .5; margin: 16px 0 14px; border-radius: 2px; }
</style></head><body>
  <h1>Real MRP</h1><div class="rule"></div>
  <p>Was it ever actually that price?</p>
</body></html>`);
await tile.waitForTimeout(300);
await tile.screenshot({ path: path.join(PROMO, 'small-tile.png') });
console.log('wrote', path.relative(process.cwd(), path.join(PROMO, 'small-tile.png')));

for (const tmp of [popupRaw, firstRaw, optsRaw]) fs.rmSync(tmp, { force: true });
await ctx.close();
