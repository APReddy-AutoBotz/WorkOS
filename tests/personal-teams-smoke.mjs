import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {activity,authorization,key,settings,serviceUrl,discovery} from './support/personal-teams-fixture.mjs';
import {createTeamsConnector,teamsSettings} from '../server/modules/integrations/teams-connector.mjs';
import {personalAnswer,personalCommand,loadSignal} from '../server/modules/integrations/personal-week.mjs';
import {capacityAnswer} from '../server/modules/integrations/personal-capacity.mjs';
import {changeAnswer} from '../server/modules/integrations/personal-change.mjs';
import {reconcileWork} from '../server/modules/integrations/personal-gaps.mjs';
import {fitPlan} from '../server/modules/planning/team-fit.mjs';
import {capacityWindowAnswer} from '../server/modules/integrations/personal-capacity-window.mjs';
import {shiftCapacityDate} from '../shared/worker-capacity.mjs';
import {approvedAnswer} from '../server/modules/integrations/personal-actual.mjs';
import {calculateActualWork} from '../shared/actual-work.mjs';
import {actualCapacityDefinition,actualFixtureCapacity} from './support/actual-work-test.mjs';
import {prepareRelativeWork} from '../server/modules/integrations/personal-entry.mjs';

assert.equal(teamsSettings({}),null);
assert.throws(()=>teamsSettings({WORKOS_TEAMS_CHAT:'true'}));
const env={WORKOS_TEAMS_CHAT:'true',TEAMS_BOT_APP_ID:settings.app,TEAMS_TENANT_ID:settings.tenant,
  TEAMS_BOT_SECRET:settings.secret,APP_URL:settings.origin};
assert.equal(teamsSettings(env).hour,null);
for (const bad of [{APP_URL:'http://example.invalid'},{WORKOS_TEAMS_LOW_PERCENT:'101'},
  {WORKOS_TEAMS_BRIEF_UTC:'24'},{ENTRA_TENANT_ID:randomUUID()}]) assert.throws(()=>teamsSettings({...env,...bad}));
const calls = [];
const connector = createTeamsConnector(settings,async(url,label,options)=>{
  calls.push(label);
  assert.equal(url.startsWith('https://'),true);
  if (label === 'Bot discovery') return discovery;
  if (label === 'Bot keys') return {keys:[key]};
  if (label === 'Bot authentication') {
    assert.equal(options.fetchOptions.body.get('client_id'),settings.app);
    return {access_token:randomUUID(),expires_in:3600};
  }
  assert.ok(url.startsWith(serviceUrl+'v3/conversations/a%3Asynthetic/activities'));
  assert.equal(JSON.parse(options.fetchOptions.body).text,'Synthetic reply');
  return {id:'receipt'};
});
const header = await authorization(), body = activity('my utilization');
const message = await connector.authenticate(header,body);
assert.equal(message.oid,body.from.aadObjectId);
assert.equal(await connector.authenticate(header,{...body,type:'conversationUpdate'}),null);
for (const overrides of [{aud:randomUUID()},{iss:settings.origin},{serviceurl:serviceUrl+'x'},
  {exp:1},{nbf:Math.floor(Date.now()/1000)+300}])
  await assert.rejects(connector.authenticate(await authorization(overrides),body),{statusCode:403});
for (const token of ['',header.slice(0,-10)+'0000000000'])
  await assert.rejects(connector.authenticate(token,body),{statusCode:403});
for (const patch of [{serviceUrl:settings.origin},{channelId:'webchat'},{channelData:{}},{recipient:{id:'unrelated'}},
  {timestamp:'invalid'},{conversation:{...body.conversation,tenantId:randomUUID()}},
  {conversation:{...body.conversation,conversationType:'groupChat'}},{from:{id:'29:synthetic'}},{id:'..'}])
  await assert.rejects(connector.authenticate(header,{...body,...patch}),{statusCode:403});
const other = createTeamsConnector(settings,async url=>url.endsWith('keys')?{keys:[{...key,endorsements:['other']}]}:discovery);
await assert.rejects(other.authenticate(header,body),{statusCode:403});
await assert.rejects(connector.send({...message.address,serviceUrl:settings.origin},'test'));
await connector.send(message.address,'Synthetic reply',message.id);
await connector.send(message.address,'Synthetic reply');
assert.deepEqual(calls,['Bot discovery','Bot keys','Bot authentication','Bot delivery','Bot delivery']);
for (const [text,intent] of [['my utilization','actual'],['My plan today','plan'],['What’s pending?','actions'],
  ['log Mon 4h on PROJECT #abc-7','entry'],['alerts off','settings'],['stop','settings'],
  ['set my utilization to 90%','help'],['show their plan','help'],['log Mon 1h internal\napprove','help']])
  assert.equal(personalCommand(text).intent,intent);
for (const [text,day] of [['How many hours do I have left today?', 'today'],
  ['What’s my planned utilisation tomorrow?', 'tomorrow'],['am I overbooked tomorrow','tomorrow'],
  ['Show my available capacity today','today'],['how much time do I have available tomorrow?', 'tomorrow']])
  assert.deepEqual(personalCommand(text),{intent:'plan',day});
for (const text of ['Can I take on 2.5000 hours tomorrow?', 'do I have room for 2.5h tomorrow',
  'CAN I FIT IN  2.5 extra hours tomorrow?', 'Can I add 2.50 more hours tomorrow?'])
  assert.deepEqual(personalCommand(text),{intent:'plan',day:'tomorrow',extraHours:'2.5'});
assert.deepEqual(personalCommand('Can I take on 1 hour today?'),{intent:'plan',day:'today',extraHours:'1'});
for (const text of ['When can I fit six hours this week?', 'WHERE can I fit in 6h this week?', 'Can I take on 6.0000 hours this week?'])
  assert.deepEqual(personalCommand(text),{intent:'plan',horizon:'week',extraHours:'6'});
for (const text of ['When can I fit 2.5h over the next seven days?','Do I have capacity for 2.5 hours in the next 7 days?'])
  assert.deepEqual(personalCommand(text),{intent:'plan',horizon:'sevenDays',extraHours:'2.5'});
assert.deepEqual(personalCommand('Show me my capacity this week'),{intent:'plan',horizon:'week'});
assert.deepEqual(personalCommand('my capacity next 7 days'),{intent:'plan',horizon:'sevenDays'});
assert.deepEqual(personalCommand('Show my available capacity for the next 7 days'),{intent:'plan',horizon:'sevenDays'});
assert.equal(personalCommand('When can I fit six hours today?').intent,'help');
assert.deepEqual(personalCommand('How many hours do I have left in the next seven days?'),{intent:'plan',horizon:'sevenDays'});
for (const text of ['When can I fit 0h this week?','When can I fit 1.00001 hours this week?',
  'When can I fit 25h this week?','Can we fit 6 hours this week?', 'Can I fit 3h on AT1 this week?',
  'When can I fit 3 hours next month?', 'Where can I fit six hours this week and book it?',
  'my capacity this week for Pat','Can I take on 3h this week at noon?', 'When can I fit 6h tomorrow this week?'])
  assert.equal(personalCommand(text).intent,'help',text);
{
  const start='2026-12-30';
  const days=['7','0','3.9999','4','2','8','1'].map((plannedHours,index)=>({
    date:shiftCapacityDate(start,index),plannedHours,eligibleHours:index===1 ? '0' : '6',
  }));
  const end=days.at(-1).date;
  const show=hours=>capacityWindowAnswer(start,end,days,hours);
  assert.match(show('2.0001'),/Earliest day for 2\.0001h · Fri 2027-01-01[\s\S]*0h left/);
  assert.match(show('2.0002'),/Earliest day for 2\.0002h · Sun 2027-01-03/);
  assert.match(show('6'),/No single day has 6h[\s\S]*Fri 2027-01-01 · 2\.0001h\nSat 2027-01-02 · 2h\nSun 2027-01-03 · 1\.9999h\nBased/);
  assert.match(show('13.0002'),/13\.0001h remaining across all days · 0\.0001h short/);
  assert.match(show(),/13\.0001h remaining across 4 days/);
  assert.doesNotMatch(show(),/Thu|Mon/);
  const zero=days.map(d=>({...d,eligibleHours:'0',plannedHours:'0'}));
  assert.match(capacityWindowAnswer(start,end,zero,'1'),/No eligible capacity/);
  assert.match(capacityWindowAnswer(start,start,[days[0]],'1'),/No remaining capacity/);
  for (const incomplete of [null,days.slice(0,5),days.toReversed(),days.map((d,i)=>i===5?{...d,plannedHours:null}:d)]) {
    const answer=capacityWindowAnswer(start,end,incomplete,'1');
    assert.match(answer,/couldn’t verify the full plan/);
    assert.doesNotMatch(answer,/remaining|split|Earliest|eligible/);
  }
}
for (const text of ['Can I take on another two hours tomorrow?', 'What if I add two hours tomorrow?'])
  assert.deepEqual(personalCommand(text),{intent:'plan',day:'tomorrow',extraHours:'2'});
for (const text of ['my plan yesterday','my plan tomorrow for Sam','my actual utilization tomorrow',
  'Can I take on some hours tomorrow?', 'what if I add 2 more hours tomorrow and submit',
  'Can I take on 2 hours tomorrow and book it?', 'can i take on 1h tomorrow\nstop',
  'can i fit in -1h today','can i fit in 0h today','can i fit in 24.01h tomorrow',
  'can i take on 1.23456 hours today','can i take on 1e2h tomorrow','can I take on 8 hours',
  'how much time does Alex have left today?','my capacity tomorrow at 4pm','log 2 hours tomorrow'])
  assert.equal(personalCommand(text).intent,'help',text);

for (const question of ['my daily check','Preview my daily check','What needs my attention today?', 'What should I follow up on?'])
  assert.deepEqual(personalCommand(question),{intent:'actions',previewChecks:true});
for (const question of ['show their daily check','my daily check and opt in','my daily check tomorrow','alerts on and my daily check'])
  assert.equal(personalCommand(question).intent,'help');
assert.deepEqual(personalCommand('what’s pending?'),{intent:'actions'});
for (const question of ['Explain my utilization', 'Break down my last approved utilisation.',
  '  HOW is  my actual utilization calculated? ', 'Why is my utilisation at that level?', 'Why is my utilization unavailable?'])
  assert.deepEqual(personalCommand(question),{intent:'actual'});
for (const question of ['Explain my utilization for my team','explain my utilization today','Explain my planned utilization',
  'How is their utilization calculated?', 'Why is my utilization 72%?', 'Explain my utilization\nand submit', 'Break down my utilization for March'])
  assert.equal(personalCommand(question).intent,'help');
{
  const startsOn='2026-10-17',endsOn='2026-10-23',asOfDate='2026-10-26';
  const capacity=actualFixtureCapacity(endsOn,{},startsOn);
  const employeeId=capacity.employeeId;
  const included={date:endsOn,status:'Approved',hoursExact:'14',disposition:'included'};
  const excluded={...included,disposition:'excluded',hoursExact:'2.25'};
  const pending={...included,disposition:'unresolved',hoursExact:'1.5',reason:'APPROVED_CATEGORY_UNMAPPED'};
  const rows=[included,excluded,{...included,status:'Draft',hoursExact:'9'}];
  const period=(entries=rows,cap=capacity,sourceLimited=false)=>({
    ...calculateActualWork({employeeId,startsOn,endsOn,capacity:cap,rows:entries,sourceLimited}),
    sourceToken:randomBytes(32).toString('hex'),observedAt:asOfDate+'T12:00:00Z',
    sourceRefs:{capacityToken:cap.sourceToken,headerCount:2,entryCount:entries.length,submissionCount:1,decisionCount:1}
  });
  const answer=(result,id=employeeId,date=asOfDate)=>approvedAnswer({asOfDate:date,period:{worker:{id,name:'Private fixture'},result}},employeeId);
  const measured=period();
  const prevStart=shiftCapacityDate(startsOn,-7),prevEnd=shiftCapacityDate(endsOn,-7);
  const older=(hours,eligible='8')=>{
    const cap=actualFixtureCapacity(prevEnd,{profiles:[{id:randomUUID(),effectiveFrom:prevStart,
      definition:{...actualCapacityDefinition,calendarOverrideId:null,fullTimeWeeklyHoursExact:eligible==='8'?'56':'28',
        hoursByWeekdayExact:Array(7).fill(eligible)}}]},prevStart);
    const entries=[{...included,date:prevEnd,hoursExact:hours}];
    return {...measured,sourceRefs:{...measured.sourceRefs,capacityToken:cap.sourceToken,entryCount:1},
      ...calculateActualWork({employeeId,startsOn:prevStart,endsOn:prevEnd,capacity:cap,rows:entries})};
  };
  const compare=(before,after=measured)=>changeAnswer([before,after],employeeId,endsOn);
  assert.match(compare(older('28')),/Down 25 percentage points[\s\S]*Included work decreased by 14h[\s\S]*capacity stayed at 56h/);
  assert.match(compare(older('14','4')),/Down 25 percentage points[\s\S]*Included work stayed at 14h[\s\S]*capacity increased by 28h/);
  assert.match(compare(older('14.0001')),/Down less than 0\.01 percentage points/);
  assert.match(compare(older('0')),/Up 25 percentage points/);
  assert.match(compare(older('14')),/Unchanged/);
  assert.match(compare(older('0'),period([excluded])),/Unchanged[\s\S]*0%[\s\S]*0%/);
  assert.match(compare(older('1'),period([pending])),/couldn’t verify/);
  assert.match(compare(measured),/couldn’t verify/);
  assert.match(compare({...older('14'),employeeId:'other'}),/couldn’t verify/);
  assert.deepEqual(personalCommand('Why did my utilization drop compared with last week?'),{intent:'actual',change:true});
  assert.deepEqual(personalCommand('Compare my utilisation week over week'),{intent:'actual',change:true});
  assert.equal(personalCommand('Why did my utilization change for Sam?').intent,'help');
  const text=answer(measured);
  assert.match(text,/25%\n2026-10-17 to 2026-10-23\n16\.25h approved · 14h included · 2\.25h excluded by category\n56h eligible capacity/);
  assert.match(text,/included hours divided by eligible capacity\. Billable time is tracked separately/);
  assert.doesNotMatch(text,/9h|Private fixture|synthetic|[a-f0-9]{64}/);
  assert.match(answer(period([excluded])),/· 0%\n[\s\S]*0h included/);
  const noCapacity=actualFixtureCapacity(endsOn,{profiles:[{id:randomUUID(),effectiveFrom:startsOn,
    definition:{...actualCapacityDefinition,calendarOverrideId:null,utilizationEligible:false}}]},startsOn);
  assert.match(compare(older('14'),period(rows,noCapacity)),/no eligible capacity/);
  const zero=answer(period(rows,noCapacity));
  assert.match(zero,/Not applicable[\s\S]*0h eligible capacity/);
  assert.doesNotMatch(zero,/%|administrator/);
  const unclear=answer(period([...rows,pending]));
  assert.match(unclear,/Unavailable[\s\S]*17\.75h approved · 14h confirmed included · 2\.25h excluded by category\nNeeds verification · 1\.5h\n56h eligible capacity/);
  assert.match(unclear,/no recorded category[\s\S]*administrator/);
  assert.doesNotMatch(unclear,/%|APPROVED_|profile/);
  const limited=answer(period([],capacity,true));
  assert.match(limited,/56h eligible capacity[\s\S]*too many records/);
  assert.doesNotMatch(limited,/h approved|%|h included/);
  assert.equal(approvedAnswer({asOfDate,period:null},employeeId),'No approved week through '+asOfDate+'.');
  for (const invalid of [answer(measured,'other'),answer({...measured,employeeId:'other'}),answer(measured,employeeId,startsOn),
    answer(measured,employeeId,'invalid'),answer({...measured,capacity:{...capacity,reasonCodes:null}}),
    answer({...measured,controls:{...measured.controls,knownExcludedHoursExact:'1'}})])
    assert.equal(invalid,'Your latest approved week could not be verified.');
}
const preview=personalCommand('my daily check');
for (const [canSubscribe,hour] of [[false,0],[true,null]]) {
  const req={user:{},canSubscribe};
  const options={settings:{...settings,hour}};
  assert.equal(await personalAnswer(null,req,preview,options),'Daily checks are unavailable.');
  assert.doesNotMatch(await personalAnswer(null,req,{intent:'help'},options),/my daily check|alerts on/);
}
const date='2026-12-31';
const prepare=(input,day=date,sent=day+'T01:02:03Z')=>{
  const parsed=personalCommand(input);
  assert.equal(parsed.intent,'entry',input);
  return prepareRelativeWork(parsed.relative,day,sent);
};
for (const input of ['I worked 90 minutes on A-1 today #T-1','Log 1.50 hours today on A-1 #T-1',
  'add today 1.5h on A-1 #T-1','I spent 90min on A-1 today #T-1'])
  assert.deepEqual(prepare(input),{date,entry:'log Thu 1.5h on A-1 #T-1'});
assert.deepEqual(prepare('I worked 3 min internal yesterday','2027-01-01'),{date,entry:'log Thu 0.05h internal'});
assert.equal(prepare('log yesterday 2h internal','2027-01-03').entry,'log Sat 2h internal');
assert.match(prepare('log yesterday 2h internal','2027-01-02').error,/previous work week/);
assert.match(prepare('log today 1h internal',date,'2026-12-30T23:59:59Z').error,/UTC day changed/);
assert.equal(prepare('log 1440 minutes internal today').entry,'log Thu 24h internal');
assert.equal(prepare('log 0.0001h internal today').entry,'log Thu 0.0001h internal');
for (const input of ['log 10 minutes internal today','add 0h on AT1 today','log today 24.0001h internal',
  'log 1443 minutes today on AT1']) assert.ok(prepare(input).error,input);
for (const input of ['log 2h on AT1','I spent 1h on AT1 today and submit','log today 1h on AT1 yesterday',
  'log tomorrow 2h on AT1','I worked 2h on AT1 tomorrow','log today 1h on AT1 and approve',
  'log 2h on AT1 today\nsubmit','I worked 2h on AT1 today for Alex','log today 1.5min internal'])
  assert.equal(personalCommand(input).intent,'help',input);
const load={status:'available',plannedHours:'6.1',eligibleHours:'8',displayPercent:'76.25'};
assert.equal(capacityAnswer(date,load),'2026-12-31 UTC · 6.1h planned / 8h eligible (76.25%) · 1.9h remaining.');
assert.match(capacityAnswer(date,load,'1.9'),/fits your daily capacity[\s\S]*8h planned \(100%\) · at capacity\. No time booked\./);
assert.match(capacityAnswer(date,load,'1.9001'),/exceeds your daily capacity[\s\S]*0.0001h over capacity/);
assert.match(capacityAnswer(date,load,'1.8999'),/fits your daily capacity[\s\S]*0.0001h remaining/);
assert.match(capacityAnswer(date,{...load,plannedHours:'8.2',displayPercent:'102.5'}),/0.2h over capacity/);
for (const unavailable of [{...load,status:'unavailable'},{...load,plannedHours:null},{...load,eligibleHours:null}])
  assert.equal(capacityAnswer(date,unavailable,'1'),date+' UTC · Planned load unavailable.');
for (const empty of [{status:'not_applicable'},{...load,eligibleHours:'0'}])
  assert.equal(capacityAnswer(date,empty,'1'),date+' UTC · No eligible capacity.');

const signal=(plannedHours,eligibleHours,low=50,status='available')=>loadSignal({status,plannedHours,eligibleHours},low);
assert.equal(signal('8.0001','8'),'over_capacity');
assert.equal(signal('8','8'),null);
assert.deepEqual(personalCommand('What if I extend AT1 by two weeks?'),{intent:'plan',extension:{code:'AT1',weeks:2}});
assert.deepEqual(personalCommand('What happens if this assignment is extended by two weeks?'),
  {intent:'plan',extension:{code:null,weeks:2}});
assert.deepEqual(personalCommand('What if my XYZ.1 assignment is extended for 1 week?'),
  {intent:'plan',extension:{code:'XYZ.1',weeks:1}});
for(const text of ['Extend AT1 by two weeks','What if I extend AT1 by 5 weeks?', 'What if I extend AT1 by two weeks and save?',
  'What if I extend AT1 for Sam by two weeks?', 'What if I extend AT1 by 0 weeks?'])
  assert.equal(personalCommand(text).intent,'help');
assert.deepEqual(personalCommand("How many hours haven't I logged this week?"),{intent:'actions',gaps:'this week'});
assert.deepEqual(personalCommand('Show my missing hours last week'),{intent:'actions',gaps:'last week'});
assert.equal(personalCommand('Show my missing hours for Sam').intent,'help');
{
  const dates=['2027-01-04','2027-01-05'];
  const days=dates.map(date=>({date,status:'available',eligibleHoursExact:'4'}));
  const row={date:dates[0],ending:'2027-01-08',visible:true,hours:'8',total:'8',status:'Submitted'};
  const check=rows=>reconcileWork(...dates,days,rows);
  assert.match(check([row]),/Submitted[\s\S]*4h unrecorded across[\s\S]*2027-01-05 · 4h/);
  assert.match(check([]),/8h unrecorded/);
  for(const change of [{visible:false},{total:'9'},{date:'2027-01-01'}]) assert.match(check([{...row,...change}]),/couldn’t reconcile/);
  assert.match(reconcileWork(...dates,days.slice(1),[]),/couldn’t reconcile/);
}
{
  const days=Array.from({length:7},(_,i)=>({date:shiftCapacityDate('2027-01-02',i),eligibleHours:i===0?'0':'8',plannedHours:i===0?'0':'5.5'}));
  assert.deepEqual(fitPlan(days,'5.0001'),{remaining:'9.9999',parts:[
    {date:'2027-01-03',hours:'2.5'},{date:'2027-01-04',hours:'2.5'},{date:'2027-01-05',hours:'0.0001'}]});
  assert.equal(fitPlan(null,'1'),null);
  assert.equal(fitPlan(days,'15.0001'),null);
  assert.equal(fitPlan(days.with(6,{eligibleHours:'4',plannedHours:'4.0001'}),'1'),null);
  assert.equal(fitPlan(days.with(6,{eligibleHours:'4',plannedHours:null}),'1'),null);
}
assert.deepEqual(personalCommand('Who can accommodate 16 hours of Testing next week?'),
  {intent:'plan',team:{hours:'16',skill:'Testing'}});
for(const input of ['Who can fit 0h of QA next week?', 'Who can fit 169h of Testing next week?',
  'Who can fit 6h of A&B next week?', 'Who can fit 2h of QA next week and assign it?'])
  assert.equal(personalCommand(input).intent,'help');
assert.equal(signal('4','8'),null);
assert.equal(signal('3.9999','8'),'spare_capacity');
assert.equal(signal('1','0'),null);
assert.equal(signal('0','8',null),null);
assert.equal(signal('0','8',50,'unavailable'),null);
console.log('Teams authentication, tenant, private scope, endpoint restrictions, cache, commands and exact load checks passed.');
