import {extensionQuestion,previewExtension} from './personal-extension.mjs';
import {asksChange,utilizationChange} from './personal-change.mjs';
import {gapQuestion,missingTime} from './personal-gaps.mjs';
import {validFit} from '../../../shared/team-fit.mjs';
import {weekQuestion} from '../../../shared/week-question.mjs';
import {relativeWork} from './personal-entry.mjs';
import {findCapacity} from './personal-capacity-window.mjs';
import {approvedAnswer,asksAboutActual} from './personal-actual.mjs';
import {capacityAnswer,capacityQuestion,planText} from './personal-capacity.mjs';
import {currentFridayWorkWeek} from '../../../shared/own-work-actions.mjs';
import {shiftCapacityDate} from '../../../shared/worker-capacity.mjs';
import {actualPercent} from '../../../shared/actual-work.mjs';
import {readLatestActual} from '../planning/actual-work-router.mjs';
import {decimalDifference} from '../../../shared/work-hours.mjs';
import {dailyLoad,readDailyLoad,readPlannedDays} from '../planning/own-planned-load.mjs';

export function personalCommand(text) {
  const command = text.toLowerCase().replace(/\s+/g,' ');
  if (/^(?:(?:show |preview )?my daily check|daily check|what needs my attention(?: today)?|what should i follow up on)[?.]?$/.test(command.trim()))
    return {intent:'actions',previewChecks:true};
  if (/^(follow[ -]?ups|alerts) (on|off)$/.test(command) || command === 'stop')
    return {intent:'settings',topic:command === 'stop' ? 'both' : command.startsWith('alerts') ? 'utilization' : 'follow_ups',
      enabled:command.endsWith(' on')};
  const extension=extensionQuestion(text);
  if (extension) return extension;
  const gaps=gapQuestion(text);
  if (gaps) return gaps;
  const team=/^who can (?:accommodate|take on|fit) (\d{1,3}(?:\.\d{1,4})?) *(?:h|hours?) of ([a-z0-9][a-z0-9 +.#-]{0,99}) next week[?.]?$/i.exec(text.trim());
  if (team && validFit(team[2],team[1])) return {intent:'plan',team:{hours:team[1],skill:team[2]}};
  const relative = relativeWork(text);
  if (relative) return {intent:'entry',relative};
  if (/^(?:log|add) (?:sat(?:urday)?|sun(?:day)?|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?) \d{1,2}(?:\.\d{1,4})? *(?:h|hours?) (?:internal|on [\p{L}\p{N}._ -]{1,140})(?: #[a-z0-9_.-]{1,80})?$/iu.test(text))
    return {intent:'entry',entry:text};
  if (asksChange(text)) return {intent:'actual',change:true};
  if (asksAboutActual(text)) return {intent:'actual'};
  return capacityQuestion(text) ?? {intent:weekQuestion(text) ?? 'help'};
}

export function loadSignal(load,low) {
  if (load.status !== 'available' || load.plannedHours == null || load.eligibleHours == null) return null;
  const ratio = actualPercent(load.plannedHours,load.eligibleHours);
  if (!ratio) return null;
  const n = BigInt(ratio.numeratorExact), d = BigInt(ratio.denominatorExact);
  if (n > 100n*d) return 'over_capacity';
  return low && n < BigInt(low)*d ? 'spare_capacity' : null;
}

async function workSummary(c,req,today) {
  const {organizationId,legalEntityId} = req.organizationScope;
  const end = currentFridayWorkWeek(today);
  const {rows:[summary]} = await c.query(`
    select t.status,trim_scale(t.total_hours)::text hours,
      (select count(*)::int from timesheets r where (r.employee_id,r.organization_id,r.legal_entity_id)=($1,$2,$3)
        and r.status='Rejected' and r.week_ending <= $4::date and extract(dow from r.week_ending)=5) corrections
    from (select 1) anchor left join timesheets t
      on (t.employee_id,t.organization_id,t.legal_entity_id,t.week_ending)=($1,$2,$3,$4::date)`,
    [req.user.employeeRecordId,organizationId,legalEntityId,end]);
  return 'Week ending '+end+' · '+(summary.status ? summary.status+' · '+summary.hours+'h recorded' : 'No entry yet')+
    '\nWeeks returned for correction · '+summary.corrections;
}

export async function personalAnswer(c,req,command,options) {
  const {today,user:{employeeRecordId:id}} = req;
  const {origin,hour} = options.settings;
  switch (command.intent) {
    case 'plan': {
      if (command.extension) return await previewExtension(c,req,command.extension,options)+'\n'+origin;
      if (command.team) return 'Open Planning with an authorized role and check the exact skill and hours. No team information is shown in chat.\n'+
        origin+'/planning#team-fit?'+new URLSearchParams(command.team);
      if (command.horizon) return await findCapacity(c,req,command,options)+'\n'+origin;
      const date = command.day === 'tomorrow' ? shiftCapacityDate(today,1) : today;
      const load = await readDailyLoad(c,req,id,date,options);
      return capacityAnswer(date,load,command.extraHours)+'\n'+origin;
    }
    case 'actions':
      if (command.gaps) return missingTime(c,req,command.gaps,options);
      if (command.previewChecks) return previewDailyCheck(c,req,options);
      return await workSummary(c,req,today)+'\n'+origin+'/timesheets';
    case 'actual': {
      if (command.change) return await utilizationChange(c,req,options)+'\n'+origin;
      const latest = await readLatestActual(c,req,{id},options.buildEmployeeScopeWhere);
      return approvedAnswer(latest,id)+'\n'+origin;
    }
    default:
      return 'Try “Explain my utilization”, “Why did my utilization change?”, “my plan today” or “what’s pending?”.\n'+
        'Ask “Can I take on 2 hours tomorrow?” or “When can I fit six hours this week?” to check capacity without booking time.\n'+
        'Try “What if I extend AT1 by two weeks?” or “Who can take on 16 hours of Testing next week?”.\n'+
        'Ask “Show my missing hours this week” to compare saved work with daily capacity.\n'+
        'Try “log Mon 4h on PROJECT” or “I worked 90 minutes on AT1 today”. Review in the app before saving.'+
        (hour === null || !req.canSubscribe ? '' :
          '\nTry “my daily check” for a preview. Send “follow ups on” or “alerts on” for daily messages, or “stop” to end both.');
  }
}

// A preview is an ordinary inbound question. Only the scheduler may claim a daily delivery.
async function previewDailyCheck(c,req,options) {
  if (!req.canSubscribe || options.settings.hour === null) return 'Daily checks are unavailable.';
  const {organizationScope:{organizationId,legalEntityId},user:{sub,employeeRecordId}} = req;
  const {rows:[prefs]} = await c.query(`select follow_ups,utilization from personal_teams_subscriptions
    where (organization_id,legal_entity_id,account_id,employee_id,binding)=($1,$2,$3,$4,$5)`,
    [organizationId,legalEntityId,sub,employeeRecordId,req.binding]);
  const {lines,limits} = await checkItems(c,req,{follow_ups:true,utilization:true},options);
  const status = 'Follow-ups '+(prefs?.follow_ups?'on':'off')+' · Utilization alerts '+(prefs?.utilization?'on':'off');
  const summary = lines.length || limits.length ? [...lines,...limits] : ['No optional reminders or capacity alerts apply right now.'];
  return ['Preview of both daily checks · '+req.today+' UTC',...summary,
    status+'. No settings changed.',
    prefs?.follow_ups || prefs?.utilization ? 'Send “stop” to turn both off.' :
      'Send “follow ups on” or “alerts on” to opt in.'].join('\n');
}

// Optional employee digest. Never emit a second protected submission or approval event.
export async function personalBrief(c,req,subscription,options) {
  const {lines,signals} = await checkItems(c,req,subscription,options);
  if (!signals.length) return null;
  return {signals,text:'Your daily check · '+req.today+' UTC\n'+lines.join('\n')+'\n'+options.settings.origin+
    '\nSend “stop” to end personal checks.'};
}

async function checkItems(c,req,subscription,options) {
  const {today,user:{employeeRecordId:id},organizationScope:{organizationId,legalEntityId}} = req;
  const {low,origin} = options.settings;
  const lines = [], signals = [], limits = [];
  // One range read in the common case. A restricted later assignment must
  // neither leak nor suppress independent checks for the first two dates.
  const days = subscription.utilization
    ? await readPlannedDays(c,req,id,today,shiftCapacityDate(today,6),options) : null;
  const load = days ? dailyLoad(days[0]) : await readDailyLoad(c,req,id,today,options);
  if (load.status !== 'available') {
    limits.push(planText(today,load)+' Both checks are paused for today.');
    return {lines,signals,limits};
  }
  if (subscription.follow_ups) {
    const {rows:[work]} = await c.query(`
      select p.ends_on::text as ending, t.status
      from reporting_periods p
      left join timesheets t on (t.organization_id,t.legal_entity_id,t.employee_id,t.week_ending)
        =(p.organization_id,p.legal_entity_id,$3,p.ends_on)
      where (p.organization_id,p.legal_entity_id)=($1,$2) and p.frequency='Weekly' and p.status='Open'
        and p.ends_on between $4::date-35 and $4::date and extract(dow from p.ends_on)=5
        and (t.status in ('Draft','Rejected') or (t.id is null and exists (
          select 1 from work_period_notice_events n
          where (n.organization_id,n.legal_entity_id,n.employee_id,n.period_id)=($1,$2,$3,p.id)
            and n.event_key in ('work_period.submission_due','work_period.submission_overdue'))))
        and not exists (select 1 from work_period_notice_events n
          where (n.organization_id,n.legal_entity_id,n.employee_id,n.period_id)=($1,$2,$3,p.id)
            and n.created_at >= $4::date at time zone 'UTC')
        and not exists (select 1 from approval_records a where a.entity_type='Timesheet'
          and a.entity_id=t.id::text and a.status='Pending')
      order by (t.status='Rejected') desc nulls last,p.ends_on limit 1`,[organizationId,legalEntityId,id,today]);
    if (work) {
      signals.push(work.status === 'Rejected' ? 'correction' : work.status ? 'draft' : 'missing');
      lines.push((work.status === 'Rejected' ? 'Review returned work' : work.status ? 'Finish your draft' : 'Check missing work')+
        ' for the week ending '+work.ending+'.\n'+origin+'/timesheets'+(work.status ? '?savedWeek='+work.ending : ''));
    }
  }
  if (subscription.utilization) {
    if (!days) limits.push('The extended conflict check is unavailable.');
    for (let i=0;i<(days?.length ?? 2);i++) {
      const date = shiftCapacityDate(today,i);
      const day = days ? dailyLoad(days[i]) : i===0 ? load : await readDailyLoad(c,req,id,date,options);
      if (day.status !== 'available') {
        if (i<2) limits.push(planText(date,day));
        continue;
      }
      const signal = loadSignal(day,i<2 ? low : null);
      if (!signal) continue;
      if (!signals.includes(signal)) signals.push(signal);
      const excess = signal === 'over_capacity'
        ? ' · '+decimalDifference(day.plannedHours,day.eligibleHours)+'h over' : '';
      lines.push((signal === 'over_capacity' ? 'Over capacity' : 'Below '+low+'% planned')+' · '+planText(date,day)+excess);
    }
  }
  return {lines,signals,limits};
}
