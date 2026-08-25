import { VERDICT_TONE } from '../format.js';

/** The headline judgement, in the largest type on the page. */
export default function VerdictStamp({ verdict, headline }) {
  const tone = VERDICT_TONE[verdict] || 'neutral';
  return (
    <div className={`stamp stamp-${tone}`} role="status">
      <span className="stamp-verdict">{verdict}</span>
      {headline ? <span className="stamp-headline">{headline}</span> : null}
    </div>
  );
}
