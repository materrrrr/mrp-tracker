import { percent, rupees } from '../format.js';

/**
 * Advertised discount against real discount, on one shared scale.
 *
 * The gap between the two bars is the entire point of the project, so it is
 * labelled explicitly rather than left to be eyeballed.
 */
export default function DiscountBars({ advertised, real, mrpShown, stableAvg, gap }) {
  if (advertised === null && real === null) return null;
  const scale = Math.max(advertised ?? 0, real ?? 0, 1);
  const widthOf = (value) => `${Math.min(100, (Math.max(0, value ?? 0) / scale) * 100).toFixed(1)}%`;

  return (
    <div className="bars">
      <Row
        label="Advertised"
        sub={mrpShown ? `against an MRP of ${rupees(mrpShown)}` : 'no MRP shown'}
        value={advertised}
        width={widthOf(advertised)}
        tone="advertised"
      />
      <Row
        label="Real"
        sub={
          !stableAvg
            ? 'no settled price yet'
            : real !== null && real < 0
              ? `no saving at all — dearer than its usual ${rupees(stableAvg)}`
              : `against its usual ${rupees(stableAvg)}`
        }
        value={real}
        width={widthOf(real)}
        tone={real !== null && real < 0 ? 'negative' : 'real'}
      />
      {gap !== null && gap !== undefined && gap > 0 ? (
        <p className="bars-note">
          {percent(gap)} of the advertised discount comes from the MRP, not from the price coming down.
        </p>
      ) : null}
    </div>
  );
}

function Row({ label, sub, value, width, tone }) {
  return (
    <div className="bar-row">
      <div className="bar-head">
        <span className="bar-label">{label}</span>
        <span className="bar-sub muted">{sub}</span>
      </div>
      <div className="bar-track">
        <div className={`bar-fill bar-${tone}`} style={{ width }} />
      </div>
      <span className="bar-value">{percent(value)}</span>
    </div>
  );
}
