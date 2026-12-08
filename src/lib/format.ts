import {formatMetric} from '../../shared/metric-display.mjs';
export {roundMetric, formatMetric, formatPercent} from '../../shared/metric-display.mjs';

export const formatHours = (value: number, decimals = 1) => `${formatMetric(value, decimals)}h`;

export const formatFte = (value: number, decimals = 1) => `${formatMetric(value, decimals)} FTE`;
