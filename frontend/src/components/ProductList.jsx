import { RETAILER_LABELS, rupees, sinceNow } from '../format.js';

export default function ProductList({ products, selectedId, onSelect, watchlist, onToggleWatch, emptyMessage }) {
  if (!products.length) {
    return <p className="muted empty">{emptyMessage}</p>;
  }

  return (
    <ul className="product-list">
      {products.map((product) => {
        const watched = watchlist.includes(product.id);
        return (
          <li key={product.id} className={product.id === selectedId ? 'selected' : undefined}>
            <button type="button" className="product-button" onClick={() => onSelect(product.id)}>
              <span className="product-title">{product.title}</span>
              <span className="product-meta muted">
                {RETAILER_LABELS[product.retailer] || product.retailer}
                {' · '}
                {rupees(product.latest_price)}
                {product.latest_mrp ? <s className="strike"> {rupees(product.latest_mrp)}</s> : null}
                {' · '}
                {product.snapshot_count} snapshot{product.snapshot_count === 1 ? '' : 's'}
                {' · seen '}
                {sinceNow(product.last_seen_at)}
              </span>
            </button>
            <button
              type="button"
              className={`watch-toggle${watched ? ' watching' : ''}`}
              aria-pressed={watched}
              title={watched ? 'Remove from watchlist' : 'Add to watchlist'}
              onClick={() => onToggleWatch(product.id)}
            >
              {watched ? '★' : '☆'}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
