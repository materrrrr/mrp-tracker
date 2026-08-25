# Dashboard — Real MRP

React + Vite. No chart library, no UI framework, no state library: the data
shape is fixed and small, and the components were built against it directly.

```bash
npm install
npm run dev      # http://localhost:5173
npm run build
```

`npm run dev` proxies `/api` to `http://localhost:8000`; override with
`VITE_API_TARGET`. In production the dashboard and API are meant to sit behind
one host, so requests stay on a relative path and there is no CORS to configure.
Set `VITE_API_BASE` if they must be split.

## What replaced the simulator

The demo app's `generateStory(name)` is now `loadStory(productId)` in
`src/api.js`, backed by real snapshots:

```js
export async function loadStory(productId) {
  const story = await get(`/api/product/${productId}/story`);
  return { product: story.product, series: story.series.map(…), ...story.verdict };
}
```

One request rather than two, because the backend can compute the verdict from
the rows it has already loaded for the chart. The chart, stamp, discount bars
and watchlist take the same shape they always did.

## Components

| File | Role |
|---|---|
| `App.jsx` | Search, retailer filter, tabs, selection, and the product story |
| `components/PriceChart.jsx` | Price line, MRP dashed line, shaded sale window, hover crosshair |
| `components/VerdictStamp.jsx` | The headline judgement |
| `components/DiscountBars.jsx` | Advertised against real, on one scale |
| `components/ProductList.jsx` | Sidebar rows, with the watchlist star |
| `format.js` | Rupees, percentages, dates, verdict tones |

The watchlist is a list of product ids in `localStorage`. No account, no
server-side profile — consistent with an extension that deliberately knows
nothing about who is shopping.

Light and dark are both handled through `prefers-color-scheme`.
