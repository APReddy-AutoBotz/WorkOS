import { BarChart3, SlidersHorizontal } from 'lucide-react';
import { businessRules } from '../../../shared/deployment-business-rules.mjs';
import type { SystemSettings } from '../../types';

type Quantity = 'utilizationThresholdHigh' | 'utilizationThresholdLow' | 'benchThreshold' | 'expectedWeeklyHours';
type Switch = 'blockOverAllocation' | 'demoSubmissionMode';

// A cleared field can survive a concurrent save and comparison. Only a complete draft can be submitted.
export type BusinessRuleDraft = Omit<SystemSettings, Quantity> & Record<Quantity, number | ''>;

export function validBusinessRuleDraft(draft: BusinessRuleDraft): draft is SystemSettings {
  return businessRules.safeParse(draft).success;
}

type Editor = {
  draft: BusinessRuleDraft;
  edit: (next: BusinessRuleDraft) => void;
};

function NumberRule({draft, edit, field, label, help}: Editor & {field: Quantity; label: string; help: string}) {
  const rule = businessRules.shape[field];
  const value = draft[field];
  const invalid = !rule.safeParse(value).success;
  const hours = field === 'expectedWeeklyHours';
  const range = rule.minValue + '–' + rule.maxValue + (hours ? ' hours' : '%');
  return (
    <div className="grid min-w-0 items-center gap-x-4 gap-y-2 py-4 @xs:grid-cols-[1fr_8.25rem]">
      <div className="space-y-1">
        <label htmlFor={field} className="block text-sm font-semibold text-heading">
          {label}{!hours && <span className="sr-only"> (%)</span>}
        </label>
        <p id={field + '-hint'} className="text-sm leading-5 text-body">{help}</p>
      </div>
      <div className="relative">
        <input type="number" inputMode="decimal" id={field} required step="any"
          min={rule.minValue} max={rule.maxValue} value={value}
          aria-invalid={invalid}
          aria-describedby={field + '-hint' + (invalid ? ' ' + field + '-error' : '')}
          onChange={event => edit({...draft, [field]: event.target.value === '' ? '' : event.target.valueAsNumber})}
          className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white pl-3 pr-9 text-base font-semibold tabular-nums text-heading shadow-sm aria-invalid:border-red-700 aria-invalid:bg-red-50" />
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-body">
          {hours ? 'hrs' : '%'}
        </span>
      </div>
      {invalid && <p className="col-span-full text-sm font-semibold text-red-800" role="alert" id={field + '-error'}>
        {value === '' ? 'Required. Enter ' : 'Enter '}{range}.
      </p>}
    </div>
  );
}

function SwitchRule({draft, edit, field, label, help}: Editor & {field: Switch; label: string; help: string}) {
  const enabled = Boolean(draft[field]);
  return (
    <div className="flex min-w-0 items-center justify-between gap-4 py-4">
      <div className="min-w-0 space-y-1">
        <p id={field + '-label'} className="text-sm font-semibold text-heading">{label}</p>
        <p id={field + '-hint'} className="text-sm leading-5 text-body">{help}</p>
      </div>
      <button type="button" role="switch" aria-checked={enabled}
        aria-labelledby={field + '-label'} aria-describedby={field + '-hint'}
        onClick={() => edit({...draft, [field]: !enabled})}
        className="group inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center gap-2 rounded-lg text-sm font-semibold text-heading disabled:cursor-not-allowed">
        <span aria-hidden="true" className="hidden @xs:inline">{enabled ? 'On' : 'Off'}</span>
        <span aria-hidden="true" className="flex h-6 w-11 items-center rounded-full bg-slate-500 p-1 group-aria-checked:justify-end group-aria-checked:bg-primary">
          <span className="size-4 rounded-full bg-white shadow-sm" />
        </span>
      </button>
    </div>
  );
}

export function BusinessRuleFields({disabled, ...editor}: Editor & {disabled: boolean}) {
  const {benchThreshold, utilizationThresholdLow, utilizationThresholdHigh} = editor.draft;
  // The settings API permits independent limits. The forecast also needs ordered thresholds.
  const outOfOrder = validBusinessRuleDraft(editor.draft) &&
    (benchThreshold > utilizationThresholdLow || utilizationThresholdLow > utilizationThresholdHigh);
  return (
    <fieldset disabled={disabled} className="@container min-w-0">
      <div className="grid min-w-0 gap-5 @2xl:grid-cols-2 @2xl:gap-8">
        <section aria-labelledby="utilization-bands-title" className="@container min-w-0">
          <h3 id="utilization-bands-title" className="flex items-center gap-2 rounded-lg bg-bg-secondary px-3 py-2.5 text-base">
            <BarChart3 aria-hidden="true" size={18} className="text-primary" /> Utilization bands
          </h3>
          <div className="divide-y divide-border-light">
            <NumberRule {...editor} field="utilizationThresholdHigh" label="Over-allocation Trigger"
              help="Planned utilization above this level is overallocated." />
            <NumberRule {...editor} field="utilizationThresholdLow" label="Balanced Floor"
              help="The lower limit for balanced utilization." />
            <NumberRule {...editor} field="benchThreshold" label="Bench Threshold"
              help="Planned utilization at or below this level is on the bench." />
          </div>
          {outOfOrder && (
            <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
              Forecast bands will be unavailable. Set the balanced floor at or above the bench threshold and at or below the over-allocation trigger.
            </p>
          )}
        </section>
        <section aria-labelledby="work-policy-title" className="@container min-w-0">
          <h3 id="work-policy-title" className="flex items-center gap-2 rounded-lg bg-bg-secondary px-3 py-2.5 text-base">
            <SlidersHorizontal aria-hidden="true" size={18} className="text-primary" /> Work policy
          </h3>
          <div className="divide-y divide-border-light">
            <NumberRule {...editor} field="expectedWeeklyHours" label="Expected Weekly Hours"
              help="Standard workweek used to calculate actual utilization." />
            <SwitchRule {...editor} field="blockOverAllocation" label="Block Over-allocation"
              help="Block overlapping active assignments above 100% in total." />
            <SwitchRule {...editor} field="demoSubmissionMode" label="Admin Demo Submission Mode"
              help="Allow administrators to submit their own timesheets for testing." />
          </div>
        </section>
      </div>
    </fieldset>
  );
}
