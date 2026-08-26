const RUPEES = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0
});

const RUPEES_PRECISE = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2
});

export function rupees(value, { precise = false } = {}) {
  if (value === null || value === undefined) return '—';
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  const hasPaise = Math.round(number * 100) % 100 !== 0;
  return precise || hasPaise ? RUPEES_PRECISE.format(number) : RUPEES.format(number);
}

export function percent(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return `${Number(value).toFixed(Math.abs(value) < 10 ? 1 : 0)}%`;
}

export function shortDate(date) {
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(date);
}

export function longDate(date) {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  }).format(date);
}

export function sinceNow(value) {
  if (!value) return 'never';
  const then = value instanceof Date ? value : new Date(value);
  const hours = (Date.now() - then.getTime()) / 3600000;
  if (hours < 1) return 'in the last hour';
  if (hours < 24) return `${Math.round(hours)} hours ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

export const RETAILER_LABELS = {
  flipkart: 'Flipkart',
  myntra: 'Myntra',
  amazon_in: 'Amazon.in'
};

export const VERDICT_TONE = {
  'MRP INFLATED': 'bad',
  'COSTS MORE THAN USUAL': 'bad',
  'PARTIALLY INFLATED': 'warn',
  'GENUINE SALE': 'good',
  'NO MRP ADVERTISED': 'neutral',
  'NOT ENOUGH DATA': 'neutral'
};
