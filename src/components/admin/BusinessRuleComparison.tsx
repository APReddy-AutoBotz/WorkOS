import { useLayoutEffect, useRef, useState } from 'react';
import type { BusinessRuleDraft } from './BusinessRuleFields';
import type { SystemSettings } from '../../types';

const labels = {
  utilizationThresholdHigh: 'Over-allocation trigger (%)',
  utilizationThresholdLow: 'Balanced floor (%)',
  benchThreshold: 'Bench threshold (%)',
  expectedWeeklyHours: 'Standard weekly hours',
  blockOverAllocation: 'Block over-allocation',
  demoSubmissionMode: 'Admin demo submission mode',
};
type Key = keyof typeof labels;
const format = (value: number | boolean | '') => value === '' ? 'Not entered' : typeof value === 'boolean' ? (value ? 'On' : 'Off') : String(value);

export type RuleReview = {
  submitted: SystemSettings;
  conflict: boolean;
  current?: SystemSettings;
};

type Props = {
  baseline: SystemSettings;
  draft: BusinessRuleDraft;
  review: RuleReview;
  refresh: () => void;
  apply: (current: SystemSettings, next: BusinessRuleDraft) => void;
};

export function BusinessRuleComparison({baseline, draft, review, refresh, apply}: Props) {
  const {current, conflict, submitted} = review;
  const title = useRef<HTMLHeadingElement>(null);
  const [choices, setChoices] = useState<Partial<Record<Key, 'saved' | 'draft'>>>({});
  useLayoutEffect(() => { title.current?.focus(); }, [current]);
  const keys = (Object.keys(labels) as Key[]).filter(key => current && (
    baseline[key] !== current[key] || draft[key] !== baseline[key] || draft[key] !== submitted[key]
  ));
  const edited = (key: Key) => draft[key] !== baseline[key] || draft[key] !== submitted[key];
  const overlaps = (key: Key) => current && edited(key) && current[key] !== baseline[key] && current[key] !== draft[key];
  const matches = keys.every(key => current?.[key] === draft[key]);
  const unresolved = keys.some(key => overlaps(key) && !choices[key]);
  const combine = () => {
    if (!current || unresolved) return;
    const next: BusinessRuleDraft = {...current};
    for (const key of keys) {
      if (edited(key) && choices[key] !== 'saved') Object.assign(next, {[key]: draft[key]});
    }
    apply(current, next);
  };

  return (
    <div role="region" aria-labelledby="compare-rules" className="space-y-4 rounded-2xl border border-amber-300 bg-amber-50/50 p-4">
      <div>
        <h3 ref={title} tabIndex={-1} id="compare-rules" className="text-base font-semibold text-heading">
          {conflict ? 'Business rules changed before this save' : 'The save could not be verified'}
        </h3>
        <p className="mt-1 text-sm text-slate-700">
          {conflict ? 'Your request made no changes.' : 'Check the saved values before submitting again.'}
          {' '}Your edits are still here.
        </p>
      </div>
      {!current ? <>
        <p role="alert" className="text-sm text-danger">Current business rules are unavailable. Reload them to continue.</p>
        <button type="button" className="btn-secondary min-h-11 px-4" onClick={refresh}>Reload current rules</button>
      </> : <>
        <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white px-3">
          {keys.map(key => (
            <div key={key} className="space-y-2 py-3 text-sm">
              <h4 className="font-semibold text-heading">{labels[key]}</h4>
              <dl className="grid grid-cols-3 gap-1 tabular-nums sm:gap-3">
                {([['Original', baseline], ['Saved now', current], ['Your draft', draft]] as const).map(([label, values]) => (
                  <div key={label} className={`rounded-lg p-1.5 sm:p-2 ${values[key] !== baseline[key] ? 'bg-primary/5 ring-1 ring-inset ring-primary/20' : ''}`}>
                    <dt className="text-xs text-slate-600">{label}</dt>
                    <dd className="font-semibold">{format(values[key])}</dd>
                  </div>
                ))}
              </dl>
              {overlaps(key) && (
                <fieldset>
                  <legend className="font-medium">Choose which value to keep<span className="sr-only"> for {labels[key]}</span></legend>
                  <div className="flex flex-wrap gap-x-5">
                    {(['saved', 'draft'] as const).map(choice => (
                      <label key={choice} className="flex min-h-11 items-center gap-2">
                        <input type="radio" name={'resolve-' + key} checked={choices[key] === choice}
                          onChange={() => setChoices(previous => ({...previous, [key]: choice}))} />
                        {choice === 'draft' ? 'Your draft' : 'Saved now'} · {format((choice === 'draft' ? draft : current)[key])}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
          ))}
        </div>
        {matches ? <>
          <p className="text-sm text-slate-700">Your draft already matches the saved rules. No further save is needed.</p>
          <button type="button" className="btn-secondary min-h-11 px-4" onClick={() => apply(current, current)}>Use verified rules</button>
        </> : <>
        <p className="text-sm text-slate-700">Merging keeps your edits and picks up other saved changes. Review the form before saving. Neither option sends a change.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary min-h-11 px-4" disabled={unresolved} onClick={combine}>Merge into draft</button>
          <button type="button" className="btn-secondary min-h-11 px-4" onClick={() => apply(current, current)}>Discard draft and use saved rules</button>
        </div>
        </>}
      </>}
    </div>
  );
}
