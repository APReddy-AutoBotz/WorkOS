import {ChevronDown, SlidersHorizontal} from 'lucide-react';
import {useState} from 'react';
import type {CommercialDraftingContext, Engagement} from '../services/commercialDrafting';
import {EngagementNoticePolicy} from './FixedFeeNoticePolicy';
import {ServicePeriodMargin} from './ServicePeriodMargin';
import {ServicePolicyEditor} from './ServiceValuation';

const allowed = (context: CommercialDraftingContext) =>
  context.canViewServiceMargin || context.canSetServicePolicy || context.canConfigureMarginRiskNotices;
const panelId = (id: string) => 'managed-service-controls-'+id;

export function ServiceControlsLink({context, engagement}: {context:CommercialDraftingContext; engagement:string}) {
  if (!engagement || !allowed(context)) return null;
  const target = panelId(engagement);
  function open() {
    const panel = document.getElementById(target);
    if (!(panel instanceof HTMLDetailsElement)) return;
    panel.open = true;
    panel.querySelector('summary')?.focus({preventScroll:true});
    panel.scrollIntoView({block:'start'});
  }
  return <button type="button" aria-controls={target} onClick={open}
    className="min-h-11 text-sm font-semibold text-heading underline underline-offset-4">Open service controls</button>;
}

// Controls apply across versions. Delay mounting until first use and retain edits while collapsed.
export function ManagedServiceControls({context, engagement, today}: {
  context:CommercialDraftingContext; engagement:Engagement; today:string;
}) {
  const [visited,setVisited] = useState(false);
  if (!allowed(context)) return null;
  const {id,code} = engagement;
  return <details id={panelId(id)} onToggle={e=>{if (e.currentTarget.open) setVisited(true);}}
    className="group/service mt-3 min-w-0 scroll-mt-28 rounded-xl border border-border-light bg-bg-secondary text-sm text-heading">
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-heading [&::-webkit-details-marker]:hidden">
      <SlidersHorizontal aria-hidden="true" size={16}/>
      Service controls<span className="sr-only"> for {code}</span>
      <ChevronDown size={16} aria-hidden="true" className="ml-auto shrink-0 group-open/service:rotate-180"/>
    </summary>
    {visited && <div className="@container min-w-0 space-y-4 border-t border-border-light p-3 [overflow-wrap:anywhere]">
      <p className="text-slate-600">Applies across contract versions for <strong>{code}</strong>.</p>
      {context.canViewServiceMargin && <ServicePeriodMargin context={context} engagement={id} today={today}/>}
      {context.canSetServicePolicy && <ServicePolicyEditor context={context} engagement={id} today={today}/>}
      {context.canConfigureMarginRiskNotices && <div className="border-t border-border-light pt-3">
        <h4 className="text-base font-semibold">Monthly margin alerts</h4>
        <EngagementNoticePolicy context={context} engagement={id} today={today} model="managed_service"/>
      </div>}
    </div>}
  </details>;
}
