import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { rupees, shortDate, longDate } from '../format.js';

/**
 * Price over time, with the MRP as a dashed line above it.
 *
 * Drawn by hand rather than with a chart library: the shape is fixed, the data
 * is small, and this keeps the dashboard dependency-free. The one piece of
 * interaction that earns its keep is the crosshair — the whole argument of this
 * project is "look what it cost in July", and that needs a readable value.
 */
/** The nearest 1 / 2 / 5 × 10ⁿ at or above `rough`. */
function niceStep(rough) {
  if (!Number.isFinite(rough) || rough <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalised = rough / magnitude;
  const factor = normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 5 ? 5 : 10;
  return factor * magnitude;
}

export default function PriceChart({ series, stableWindowEnd, height = 260 }) {
  const wrapperRef = useRef(null);
  const [width, setWidth] = useState(720);
  const [hover, setHover] = useState(null);

  useLayoutEffect(() => {
    const node = wrapperRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect?.width;
      if (next) setWidth(Math.max(320, Math.round(next)));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const geometry = useMemo(() => {
    const points = series.filter((row) => Number.isFinite(row.price));
    if (points.length === 0) return null;

    const pad = { top: 16, right: 16, bottom: 28, left: 62 };
    const innerW = Math.max(1, width - pad.left - pad.right);
    const innerH = Math.max(1, height - pad.top - pad.bottom);

    const times = points.map((p) => p.capturedAt.getTime());
    const values = points.flatMap((p) => (p.mrp ? [p.price, p.mrp] : [p.price]));
    const minT = Math.min(...times);
    const maxT = Math.max(...times);
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);

    // Give the line room to breathe, and always include a sensible zero-ish
    // baseline gap so a ₹50 wobble on a ₹2,000 product does not look like a cliff.
    const span = rawMax - rawMin || rawMax * 0.1 || 1;
    const minV = Math.max(0, rawMin - span * 0.25);
    const maxV = rawMax + span * 0.15;

    const x = (t) => pad.left + ((t - minT) / (maxT - minT || 1)) * innerW;
    const y = (v) => pad.top + innerH - ((v - minV) / (maxV - minV || 1)) * innerH;

    const line = (key) => {
      const parts = [];
      points.forEach((p) => {
        const value = key === 'price' ? p.price : p.mrp;
        if (!Number.isFinite(value)) return;
        parts.push(`${parts.length ? 'L' : 'M'}${x(p.capturedAt.getTime()).toFixed(1)} ${y(value).toFixed(1)}`);
      });
      return parts.length > 1 ? parts.join(' ') : null;
    };

    const area = () => {
      const path = line('price');
      if (!path) return null;
      const first = points[0];
      const last = points[points.length - 1];
      return `${path} L${x(last.capturedAt.getTime()).toFixed(1)} ${(pad.top + innerH).toFixed(1)} L${x(
        first.capturedAt.getTime()
      ).toFixed(1)} ${(pad.top + innerH).toFixed(1)} Z`;
    };

    // Round tick values to something a person would say out loud: ₹1,050, not
    // ₹1,051.50.
    const ticks = [];
    const step = niceStep((maxV - minV) / 4);
    for (let value = Math.ceil(minV / step) * step; value <= maxV; value += step) {
      ticks.push({ value: Math.round(value * 100) / 100, y: y(value) });
    }

    const dateTicks = [];
    const dateCount = Math.min(5, points.length);
    for (let i = 0; i < dateCount; i += 1) {
      const t = minT + ((maxT - minT) * i) / Math.max(1, dateCount - 1);
      dateTicks.push({ t, x: x(t) });
    }

    return { points, pad, innerW, innerH, x, y, minT, maxT, line, area, ticks, dateTicks };
  }, [series, width, height]);

  if (!geometry) {
    return <p className="muted">No snapshots recorded yet.</p>;
  }

  const { points, pad, innerW, innerH, x, y, line, area, ticks, dateTicks } = geometry;
  const saleStart = stableWindowEnd ? new Date(stableWindowEnd).getTime() : null;
  const saleX = saleStart && saleStart > geometry.minT && saleStart < geometry.maxT ? x(saleStart) : null;

  function handleMove(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * width;
    let nearest = points[0];
    let best = Infinity;
    points.forEach((p) => {
      const distance = Math.abs(x(p.capturedAt.getTime()) - px);
      if (distance < best) {
        best = distance;
        nearest = p;
      }
    });
    setHover(nearest);
  }

  const hoverX = hover ? x(hover.capturedAt.getTime()) : null;
  const tooltipAnchor = hover ? (hoverX > width * 0.6 ? 'end' : 'start') : 'start';

  return (
    <div ref={wrapperRef} className="chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        role="img"
        aria-label={`Price history: ${points.length} snapshots between ${longDate(
          points[0].capturedAt
        )} and ${longDate(points[points.length - 1].capturedAt)}`}
        onMouseMove={handleMove}
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((tick) => (
          <g key={tick.value}>
            <line
              className="grid"
              x1={pad.left}
              x2={pad.left + innerW}
              y1={tick.y}
              y2={tick.y}
            />
            <text className="axis" x={pad.left - 8} y={tick.y + 4} textAnchor="end">
              {rupees(tick.value)}
            </text>
          </g>
        ))}

        {saleX !== null && (
          <>
            <rect
              className="sale-window"
              x={saleX}
              y={pad.top}
              width={Math.max(0, pad.left + innerW - saleX)}
              height={innerH}
            />
            <text className="axis sale-label" x={saleX + 6} y={pad.top + 12}>
              sale window
            </text>
          </>
        )}

        {area() && <path className="area" d={area()} />}
        {line('mrp') && <path className="mrp-line" d={line('mrp')} />}
        <path className="price-line" d={line('price')} />

        {points.map((p) => (
          <circle
            key={p.capturedAt.getTime()}
            className="dot"
            cx={x(p.capturedAt.getTime())}
            cy={y(p.price)}
            r={hover === p ? 4.5 : 2.5}
          />
        ))}

        {dateTicks.map((tick) => (
          <text
            key={tick.t}
            className="axis"
            x={tick.x}
            y={height - 8}
            textAnchor={tick.x < pad.left + 20 ? 'start' : 'middle'}
          >
            {shortDate(new Date(tick.t))}
          </text>
        ))}

        {hover && (
          <g>
            <line className="crosshair" x1={hoverX} x2={hoverX} y1={pad.top} y2={pad.top + innerH} />
            <text
              className="tooltip"
              x={tooltipAnchor === 'end' ? hoverX - 8 : hoverX + 8}
              y={pad.top + 14}
              textAnchor={tooltipAnchor}
            >
              {rupees(hover.price)}
              {hover.mrp ? ` · MRP ${rupees(hover.mrp)}` : ''}
            </text>
            <text
              className="tooltip muted-text"
              x={tooltipAnchor === 'end' ? hoverX - 8 : hoverX + 8}
              y={pad.top + 30}
              textAnchor={tooltipAnchor}
            >
              {longDate(hover.capturedAt)}
            </text>
          </g>
        )}
      </svg>

      <div className="legend">
        <span className="legend-item">
          <span className="swatch price" /> price paid
        </span>
        <span className="legend-item">
          <span className="swatch mrp" /> MRP shown
        </span>
      </div>
    </div>
  );
}
