import { useCallback, useEffect, useMemo, useState } from 'react';
import { loadStory, searchProducts } from './api.js';
import { RETAILER_LABELS, longDate, percent, rupees, sinceNow } from './format.js';
import DiscountBars from './components/DiscountBars.jsx';
import PriceChart from './components/PriceChart.jsx';
import ProductList from './components/ProductList.jsx';
import VerdictStamp from './components/VerdictStamp.jsx';

const WATCHLIST_KEY = 'real-mrp:watchlist';

/**
 * The watchlist is deliberately anonymous: a list of product ids in this
 * browser, no account, no server-side profile. If it ever needs to follow
 * someone between devices, that is the moment to introduce sign-in — not before.
 */
function readWatchlist() {
  try {
    const raw = window.localStorage.getItem(WATCHLIST_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id) => Number.isInteger(id)) : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [query, setQuery] = useState('');
  const [retailer, setRetailer] = useState('');
  const [tab, setTab] = useState('all');
  const [products, setProducts] = useState([]);
  const [listError, setListError] = useState(null);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedId, setSelectedId] = useState(null);
  const [story, setStory] = useState(null);
  const [storyError, setStoryError] = useState(null);
  const [watchlist, setWatchlist] = useState(readWatchlist);

  useEffect(() => {
    window.localStorage.setItem(WATCHLIST_KEY, JSON.stringify(watchlist));
  }, [watchlist]);

  // Debounced so that typing in the search box does not fire a request per key.
  useEffect(() => {
    let cancelled = false;
    setLoadingList(true);
    const timer = setTimeout(() => {
      searchProducts({ search: query, retailer })
        .then((rows) => {
          if (cancelled) return;
          setProducts(rows);
          setListError(null);
        })
        .catch((error) => {
          if (!cancelled) setListError(error.message);
        })
        .finally(() => {
          if (!cancelled) setLoadingList(false);
        });
    }, query ? 250 : 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, retailer]);

  useEffect(() => {
    if (selectedId === null) {
      setStory(null);
      return undefined;
    }
    let cancelled = false;
    setStoryError(null);
    loadStory(selectedId)
      .then((result) => {
        if (!cancelled) setStory(result);
      })
      .catch((error) => {
        if (!cancelled) {
          setStory(null);
          setStoryError(error.status === 404 ? 'That product is no longer in the tracker.' : error.message);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const toggleWatch = useCallback((id) => {
    setWatchlist((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  }, []);

  const visible = useMemo(
    () => (tab === 'watchlist' ? products.filter((product) => watchlist.includes(product.id)) : products),
    [products, tab, watchlist]
  );

  // Pick something to show as soon as there is something to show.
  useEffect(() => {
    if (selectedId === null && visible.length) setSelectedId(visible[0].id);
  }, [visible, selectedId]);

  return (
    <div className="app">
      <header className="masthead">
        <div>
          <h1>Real MRP</h1>
          <p className="tagline">Was it ever actually that price?</p>
        </div>
        <p className="masthead-note muted">
          Prices come from the product pages you visit with the Real MRP extension installed. Nothing
          is scraped, and nothing about you is recorded.
        </p>
      </header>

      <div className="layout">
        <aside className="sidebar">
          <div className="controls">
            <label className="field">
              <span className="field-label">Search tracked products</span>
              <input
                type="search"
                value={query}
                placeholder="kurta, earbuds, water bottle…"
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Retailer</span>
              <select value={retailer} onChange={(event) => setRetailer(event.target.value)}>
                <option value="">All</option>
                {Object.entries(RETAILER_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'all'}
              className={tab === 'all' ? 'active' : undefined}
              onClick={() => setTab('all')}
            >
              All products
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'watchlist'}
              className={tab === 'watchlist' ? 'active' : undefined}
              onClick={() => setTab('watchlist')}
            >
              Watchlist{watchlist.length ? ` (${watchlist.length})` : ''}
            </button>
          </div>

          {listError ? (
            <p className="error">
              Could not reach the tracker: {listError}. Is the API running on this host?
            </p>
          ) : loadingList ? (
            <p className="muted empty">Loading…</p>
          ) : (
            <ProductList
              products={visible}
              selectedId={selectedId}
              onSelect={setSelectedId}
              watchlist={watchlist}
              onToggleWatch={toggleWatch}
              emptyMessage={
                tab === 'watchlist'
                  ? 'Nothing on the watchlist yet. Star a product to keep an eye on it.'
                  : query || retailer
                    ? 'No tracked product matches that.'
                    : 'Nothing tracked yet. Install the extension and open a product page on Flipkart, Myntra or Amazon.in.'
              }
            />
          )}
        </aside>

        <main className="detail">
          {storyError ? (
            <p className="error">{storyError}</p>
          ) : !story ? (
            <p className="muted empty">Pick a product to see what it has actually been costing.</p>
          ) : (
            <Story story={story} watched={watchlist.includes(story.product.id)} onToggleWatch={toggleWatch} />
          )}
        </main>
      </div>

      <footer className="disclaimer muted">
        <p>
          <strong>Independent tool.</strong> Real MRP is not affiliated with, endorsed by, or
          connected to Flipkart, Myntra, Amazon or any retailer. Product names and trade marks
          belong to their owners.
        </p>
        <p>
          Every figure here is an observation recorded by the extension from a page someone opened,
          not a feed from the retailer. Readings can be missing, stale, or wrong where a site has
          changed its layout, and a verdict is a reason to look closer rather than a statement of
          fact. Check the retailer's own page before buying.
        </p>
        <p>
          <a href="/privacy.html">Privacy policy</a> ·{' '}
          <a href="https://github.com/materrrrr/mrp-tracker" target="_blank" rel="noreferrer noopener">
            source code
          </a>
        </p>
      </footer>
    </div>
  );
}

function Story({ story, watched, onToggleWatch }) {
  const { product } = story;
  const first = story.series[0];
  const last = story.series[story.series.length - 1];

  return (
    <article>
      <div className="detail-head">
        <div>
          <p className="muted detail-retailer">
            {RETAILER_LABELS[product.retailer] || product.retailer}
            {product.category ? ` · ${product.category}` : ''}
          </p>
          <h2>{product.title}</h2>
          <p className="muted">
            Tracked since {first ? longDate(first.capturedAt) : '—'} · last seen {sinceNow(product.last_seen_at)}
            {product.url ? (
              <>
                {' · '}
                <a href={product.url} target="_blank" rel="noreferrer noopener">
                  open on {RETAILER_LABELS[product.retailer] || product.retailer}
                </a>
              </>
            ) : null}
          </p>
        </div>
        <button
          type="button"
          className={`watch-toggle large${watched ? ' watching' : ''}`}
          aria-pressed={watched}
          onClick={() => onToggleWatch(product.id)}
        >
          {watched ? '★ Watching' : '☆ Watch'}
        </button>
      </div>

      <VerdictStamp verdict={story.verdict} headline={story.headline} />
      <p className="explanation">{story.explanation}</p>

      <section className="panel">
        <div className="figures">
          <Figure label="Today" value={rupees(last?.price)} />
          <Figure label="MRP shown" value={rupees(story.mrp_shown)} />
          <Figure
            label="Usual price"
            value={story.stable_avg ? rupees(story.stable_avg) : 'not established'}
            soft={!story.stable_avg}
            hint={
              story.stable_window_snapshots
                ? `mean of ${story.stable_window_snapshots} snapshot${
                    story.stable_window_snapshots === 1 ? '' : 's'
                  } before the sale window`
                : 'needs prices from before the current sale window'
            }
          />
          <Figure
            label="Real discount"
            value={story.real_discount === null ? '—' : percent(story.real_discount)}
            hint={story.advertised_discount === null ? 'no MRP advertised' : `advertised as ${percent(story.advertised_discount)}`}
          />
        </div>

        <DiscountBars
          advertised={story.advertised_discount ?? null}
          real={story.real_discount ?? null}
          mrpShown={story.mrp_shown}
          stableAvg={story.stable_avg}
          gap={story.gap}
        />
      </section>

      <section className="panel">
        <h3>Price history</h3>
        <PriceChart series={story.series} stableWindowEnd={story.stable_window_end} />
        <p className="muted chart-note">
          {story.snapshot_count} snapshot{story.snapshot_count === 1 ? '' : 's'} over{' '}
          {story.history_days >= 1 ? `${Math.round(story.history_days)} days` : 'less than a day'}. Each
          point is one visit to the product page, so the line is as dense as the shopping was.
        </p>
      </section>
    </article>
  );
}

function Figure({ label, value, hint, soft = false }) {
  return (
    <div className="figure">
      <span className="figure-label muted">{label}</span>
      <span className={soft ? 'figure-value figure-value-soft' : 'figure-value'}>{value}</span>
      {hint ? <span className="figure-hint muted">{hint}</span> : null}
    </div>
  );
}
