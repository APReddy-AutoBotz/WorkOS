import {useState} from 'react';
import type {CommercialStageNoticeHistory,CommercialStageNoticeSettings} from '../services/commercialReviewTiming';

export function commercialStageNoticesFromForm(form:HTMLFormElement):CommercialStageNoticeSettings|undefined {
  const data=new FormData(form);
  if (!data.has('stageNoticesEnabled')) return undefined;
  const value=(name:string)=>String(data.get(name)??'').trim();
  const userId=value('stageEscalationAccount'), role=value('stageEscalationRole');
  const subject=value('stageOverdueTitle'), body=value('stageOverdueBody');
  const reminder=value('stageReminderLead');
  return {locale:value('stageNoticeLocale'),
    ...(reminder?{reminderLeadMinutes:Number(reminder)}:{}),
    ...(userId||role?{escalation:{userId,role}}:{}),
    ...(subject||body?{overdueTemplate:{key:'approval.overdue_or_escalated',subject,body}}:{})};
}

export function CommercialReviewNoticeFields({duration,settings}:{
  key?:string|null;duration:string;settings?:CommercialStageNoticeSettings;
}) {
  const [enabled,setEnabled]=useState(Boolean(settings));
  return <fieldset className="space-y-2">
    <legend>Stage notifications</legend>
    <label><input type="checkbox" name="stageNoticesEnabled" checked={enabled}
      onChange={event=>setEnabled(event.target.checked)}/> Send overdue notifications to the work inbox</label>
    {enabled&&<>
      {Number(duration)>1&&<label>Remind approver before the deadline (minutes, optional)
        <input type="number" name="stageReminderLead" min="1" max={Number(duration)-1} step="1"
          defaultValue={settings?.reminderLeadMinutes}/>
      </label>}
      <label>Escalation account ID (optional)
        <input name="stageEscalationAccount" maxLength={36} defaultValue={settings?.escalation?.userId}/>
      </label>
      <label>Escalation active role (optional)
        <input name="stageEscalationRole" maxLength={80} defaultValue={settings?.escalation?.role}/>
      </label>
      <label>Overdue notification locale
        <input required name="stageNoticeLocale" maxLength={44} defaultValue={settings?.locale??'en'}/>
      </label>
      <p>Leave the title and body blank for the standard English message. Custom text supports {'{{sourceRef}}'} and {'{{stageNumber}}'}.</p>
      <label>Overdue notification title
        <input name="stageOverdueTitle" maxLength={200} defaultValue={settings?.overdueTemplate?.subject}/>
      </label>
      <label>Overdue notification body
        <textarea name="stageOverdueBody" maxLength={8000} defaultValue={settings?.overdueTemplate?.body}/>
      </label>
    </>}
  </fieldset>;
}

export function CommercialReviewNoticeHistory({rows}:{rows?:CommercialStageNoticeHistory}) {
  if (!rows?.length) return null;
  return <section aria-label="Stage notification history">
    <h4>Stage notification history</h4>
    <ul>{rows.map(row=><li key={`${row.stage}-${row.kind}`}>
      Stage {row.stage+1} · {row.kind} · {row.status} · Attempts {row.attempts}
    </li>)}</ul>
  </section>;
}
