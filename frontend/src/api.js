/**
 * The real API, in place of the demo app's generateStory() simulator.
 *
 * Everything is served from a relative /api path so the dashboard can be hosted
 * next to the backend with no CORS setup; in development Vite proxies it.
 */

const BASE = import.meta.env.VITE_API_BASE || '';

async function get(path, params) {
  const url = new URL(BASE + path, window.location.origin);
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value);
  });

  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (response.status === 404) {
    const error = new Error('Not found');
    error.status = 404;
    throw error;
  }
  if (!response.ok) {
    throw new Error(`The tracker returned HTTP ${response.status}`);
  }
  return response.json();
}

export function searchProducts({ search, retailer, limit = 40 } = {}) {
  return get('/api/products', { search, retailer, limit });
}

/**
 * One product's whole story: the series for the chart plus the computed
 * verdict, flattened into the shape the chart, stamp and bars were built
 * against.
 */
export async function loadStory(productId) {
  const story = await get(`/api/product/${productId}/story`);
  return {
    product: story.product,
    series: story.series.map((row) => ({
      capturedAt: new Date(row.captured_at),
      price: Number(row.price),
      mrp: row.mrp === null ? null : Number(row.mrp)
    })),
    ...story.verdict
  };
}

export function health() {
  return get('/health');
}
