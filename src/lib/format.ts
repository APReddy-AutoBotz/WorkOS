import {formatMetric} from '../../shared/metric-display.mjs';
export {roundMetric, formatMetric, formatPercent} from '../../shared/metric-display.mjs';

export const formatHours = (value: number, decimals = 1) => `${formatMetric(value, decimals)}h`;

export const formatFte = (value: number, decimals = 1) => `${formatMetric(value, decimals)} FTE`;

const currencyPlaces = new Map<string, number>();

// Use currency metadata only for padding. Keep every significant server digit,
// including amounts beyond the safe integer range and sub-minor-unit credits.
export function formatNativeAmount(currency: string, amount: string): string {
  if (!/^[A-Z]{3}$/.test(currency) || !/^-?\d+(?:\.\d+)?$/.test(amount)) return amount;
  let places = currencyPlaces.get(currency);
  if (places === undefined) {
    places = new Intl.NumberFormat('en', { style: 'currency', currency })
      .resolvedOptions().minimumFractionDigits ?? 2;
    currencyPlaces.set(currency, places);
  }
  const [whole, fraction = ''] = amount.split('.');
  const digits = fraction.replace(/0+$/, '').padEnd(places, '0');
  return digits ? `${whole}.${digits}` : whole;
}
