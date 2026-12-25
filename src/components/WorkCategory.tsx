import type {WorkCategoryReference} from '../types';
export function WorkCategory({value,code,readOnly}:{
  value?:WorkCategoryReference|null; code?:string|null; readOnly?:boolean;
}) {
  if (value) return <span className="block text-xs break-words">
    Category: {value.label} ({code??value.code}) · {value.kind.replaceAll('_',' ')} · {value.context.replaceAll('_',' ')} · utilization {value.includeInUtilization?'included input':'excluded input'} · catalog {value.sequence}, effective {value.effectiveFrom}
  </span>;
  if (!code) return <span className="block text-xs">{readOnly ? 'No category recorded' : 'Category: legacy / unmapped'}</span>;
  return <span className="block text-xs">{readOnly ? `Category code: ${code}` : `Category selected: ${code}; save and reload to confirm classification`}</span>;
}
