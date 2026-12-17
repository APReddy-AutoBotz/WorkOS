import type {RiskNoticePolicy} from '../services/commercialDrafting';

export function RiskNoticePolicyFields({policy,today}:{policy:RiskNoticePolicy | null;today:string}) {
  const earliest = today.slice(0,10);
  const control = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base font-normal text-heading focus-visible:outline-2 focus-visible:outline-heading disabled:bg-bg-secondary @lg:text-sm';
  return (
    <div className="grid min-w-0 gap-4 text-sm font-semibold text-heading @lg:grid-cols-2">
      <label>Effective from
        <input className={control} type="date" name="date" min={earliest} required
          defaultValue={policy && policy.effectiveFrom > earliest ? policy.effectiveFrom : earliest} />
      </label>
      <label>Template locale
        <input className={control} name="locale" required maxLength={64} defaultValue={policy?.locale} placeholder="en-GB" />
      </label>
      <label className="col-span-full @2xl:col-span-1">Commercial manager user ID
        <input className={control} name="manager" required defaultValue={policy?.manager.userId} />
      </label>
      <label className="col-span-full @2xl:col-span-1">Commercial manager role
        <input className={control} name="managerRole" required maxLength={100} defaultValue={policy?.manager.role} />
      </label>
      <label className="col-span-full @2xl:col-span-1">Finance or billing owner user ID
        <input className={control} name="finance" required defaultValue={policy?.finance.userId} />
      </label>
      <label className="col-span-full @2xl:col-span-1">Finance or billing owner role
        <input className={control} name="financeRole" required maxLength={100} defaultValue={policy?.finance.role} />
      </label>
      <label className="col-span-full">Notification title
        <input className={control} name="title" maxLength={200} required defaultValue={policy?.title} />
      </label>
      <label className="col-span-full">Notification body
        <textarea className={control} name="body" rows={3} maxLength={2000} required defaultValue={policy?.body} />
      </label>
      <label className="col-span-full">Reason for change
        <input className={control} name="reason" minLength={3} maxLength={1000} required />
      </label>
    </div>
  );
}
