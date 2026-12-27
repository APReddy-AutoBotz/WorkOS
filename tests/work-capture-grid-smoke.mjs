// Run with the existing tsx loader after validation is authorized.
import assert from 'node:assert/strict';
import {reviewId,reviewPath} from '../src/services/teamsReturn.ts';
import {suggestWork, weekQuestion} from '../src/services/weeklyAssistant.ts';
import {relativeWork,prepareRelativeWork} from '../server/modules/integrations/personal-entry.mjs';

const previewId = '745b72ef-265a-4333-a9f9-a091f46fb16d';
assert.equal(reviewPath(reviewId('?teamsPreview='+previewId)),'/timesheets?teamsPreview='+previewId);
assert.equal(reviewPath(reviewId('?teamsPreview=//example.invalid')),'/');
assert.equal(reviewId('?teamsPreview='+previewId+'%2Fextra'),null);

for (const [question,answer] of [
  ['What’s my utilization?', 'actual'], ['Show my last approved utilisation', 'actual'],
  ['My plan today', 'plan'], ['What is my planned load?', 'plan'], ["What's pending for me?", 'actions'],
  ['What was my utilization last month?', null], ['Show team utilization', null], ['Set my utilization to 90%', null],
  ['Approve my week', null], ['My plan today and submit', null],
]) assert.equal(weekQuestion(question),answer,question);

const assignment = {id:'syn-a',name:'Atlas Delivery',code:'AT1',startsOn:'2026-12-14',endsOn:'2026-12-16',billable:false};
const scope = {weekStart:'2026-12-12',today:'2026-12-17',visibleDays:[2,3,4,5,6],projects:[assignment],
  occupied:()=>false,dayHours:()=>'0'};
const proposed = prepareRelativeWork(relativeWork('I worked 90 minutes on AT1 yesterday #ISS-1'),
  scope.today,scope.today+'T08:00:00Z');
const handoff = suggestWork(proposed.entry,scope);
assert.equal(handoff.hours,'1.5');
assert.equal(handoff.items[0].date,'2026-12-16');
assert.equal(handoff.items[0].reference,'ISS-1');
assert.equal(handoff.items[0].project.id,assignment.id);
const hiddenYesterday = suggestWork(proposed.entry,{...scope,visibleDays:[5]});
assert.deepEqual(hiddenYesterday.hiddenDay,{day:4,date:'2026-12-16'});
assert.ok(hiddenYesterday.error && !hiddenYesterday.items,'a date hint never adds a row');
const saturday = suggestWork('log Sat 1.5h internal',scope);
assert.deepEqual(saturday.hiddenDay,{day:0,date:'2026-12-12'});
assert.ok(saturday.error && !saturday.items);
for (const line of ['Fri 1h internal','Sat 25h internal','Sun 0h internal','Sat 1h internal\nMon 2h internal']) {
  const failed = suggestWork(line,{...scope,visibleDays:[3]});
  assert.ok(failed.error && !failed.hiddenDay && !failed.items, line);
}
assert.match(suggestWork(proposed.entry,{...scope,occupied:()=>true}).error,/already has an entry/);
assert.match(suggestWork(proposed.entry,{...scope,projects:[]}).error,/No active assignment/);
const preview = suggestWork('Mon 4.25h on at1 #AT-42\nMonday 2 hours internal\nTue 0.1h on Atlas Delivery',scope);
assert.equal(preview.hours,'6.35');
assert.deepEqual(preview.items.map(row=>[row.date,row.hours,row.project?.id,row.reference]),[
  ['2026-12-14','4.25','syn-a','AT-42'],['2026-12-14','2',undefined,null],['2026-12-15','0.1','syn-a',null],
]);
assert.equal(preview.items[0].project.billable,false);
assert.equal(suggestWork('Sat 0.25h internal',{...scope,visibleDays:[0]}).items[0].date,'2026-12-12');
assert.equal(suggestWork('Wed 0.0000000000000001h on AT1',{...scope,dayHours:()=> '23.9999999999999999'}).hours,'0.0000000000000001');
for(const [text, overrides] of [
  ['Mon 0h internal'],['Mon -1h internal'],['Mon 1e2h internal'],['Mon 24.0000000000000001h internal'],
  ['Fri 1h internal'],['Sun 3h internal'],['Thu 1h on AT1'],['Mon 2h on Atlas'],
  ['Mon 2h on AT1',{visibleDays:[3]}],['Mon 4h on AT1',{projects:[assignment,{...assignment,id:'syn-b'}]}],
  ['Mon 4h internal',{occupied:()=>true}],['Mon 4h on AT1\nMon 1h on Atlas Delivery'],
  ['Mon 4h internal\nMon 21h on AT1'],['Mon 1h internal',{dayHours:()=> '23.0000000000000001'}],
  ['Mon 2h internal\nsubmit'],['Mon 2h internal #'+ 'a'.repeat(201)],['Mon 1h internal\n'.repeat(11)],
  ['Mon 1h on '+ 'x'.repeat(1600)],['Mon 4h internal #A\tB'],['Mon 4h on AT1 #A and approve'],
]) {
  const invalid = suggestWork(text,{...scope,...overrides});
  assert.ok(invalid.error && !invalid.items,'Reject the whole preview for '+text);
}
import pg from 'pg';
import {hydrateWorkCaptureGrid,parseCaptureHourInput,canonicalCaptureHourInput,captureCalendarDate} from '../src/services/workCaptureGrid.ts';
import {currentFridayWorkWeek} from '../shared/own-work-actions.mjs';
import {normalizeTimesheetSummary} from '../src/services/apiClient.ts';
const common = {employeeId: 'worker-synthetic', workType: 'Project Work', projectId: 'project-synthetic',
  date: '2026-10-19', status: 'Draft', billable: false, weekEnding: '2026-10-23', hours: 0.25};
for(const value of ['-1','1e999','Infinity','NaN','1foo','25','.'])assert.equal(parseCaptureHourInput(value),null);
assert.equal(canonicalCaptureHourInput('0.25000000000000001'),'0.25000000000000001');
assert.equal(canonicalCaptureHourInput('24.0000000000000001'),null);
const tiny='0.'+'0'.repeat(330)+'1';assert.equal(canonicalCaptureHourInput(tiny),tiny);
assert.equal(parseCaptureHourInput('0.'),0);assert.equal(parseCaptureHourInput('.25'),0.25);assert.equal(parseCaptureHourInput(''),0);
assert.equal(captureCalendarDate(new Date(2026,9,19)), '2026-10-19', 'local civil Monday must not become the previous UTC date');
assert.equal(currentFridayWorkWeek('2026-12-04'), '2026-12-04');
assert.equal(currentFridayWorkWeek('2026-12-05'), '2026-12-11');
assert.equal(currentFridayWorkWeek('2026-12-06'), '2026-12-11');
assert.equal(currentFridayWorkWeek('2026-12-31'), '2027-01-01');
assert.throws(() => currentFridayWorkWeek('2026-02-30'));
const entries = [{...common, id: 'entry-a', category: 'Category A', remark: 'Comment A'},
  {...common, id: 'entry-b', category: 'Category B', remark: 'Comment B'},
  {...common, id: 'entry-weekend', date: '2026-10-18', remark: 'Retained weekend'},
  {...common, id: 'entry-zero', hours: 0}];
const hydrated = hydrateWorkCaptureGrid(entries, '2026-10-19');
assert.equal(hydrated.rows.length, 2, 'same project/date does not overwrite distinct rows');
assert.deepEqual(hydrated.rows.map(row => [row.hours[0], row.remarks[0], row.category, row.billable]), [
  [0.25, 'Comment A', 'Category A', false], [0.25, 'Comment B', 'Category B', false],
]);
assert.deepEqual(hydrated.preservedEntries, entries.slice(2), 'unsupported grid dates and zero entries survive unchanged');
const summary = normalizeTimesheetSummary({id: 'header-synthetic', employee_id: common.employeeId, week_ending: common.weekEnding,
  total_hours: '0.25', billable_hours: '0.25', status: 'Draft', entries: [{id: 'entry-synthetic', work_type: 'Project Work', work_date: common.date,
    hours: '0.25', billable: true}]}, new Map());
assert.equal(summary.entries[0].hoursExact,'0.25');
const exactEntries=[{...common,id:'entry-precise',hours:0.25,hoursExact:'0.25000000000000001'},{...common,id:'entry-tiny',hours:0,hoursExact:tiny}];
const exactGrid=hydrateWorkCaptureGrid(exactEntries,'2026-10-19');assert.equal(exactGrid.rows.length,2);assert.deepEqual(exactGrid.rows.map(row=>row.exactHours[0]),['0.25000000000000001',tiny]);
assert.equal(summary.totalHours, 0.25); assert.equal(summary.billableHours, 0.25); assert.equal(summary.entries[0].hours, 0.25);
console.log('Compatibility capture grid preserves duplicate contexts, comments, billability, off-grid records and quarter-hour normalizers.');

const jsonTransport=pg.types.getTypeParser(114)(`{"id":"header-transport","employee_id":"worker-synthetic","week_ending":"2026-10-23","status":"Draft","entries":[{"id":"entry-transport","work_type":"Project Work","work_date":"2026-10-19","hours":0.25000000000000001,"hours_exact":"0.25000000000000001"}]}`);
assert.equal(normalizeTimesheetSummary(jsonTransport,new Map()).entries[0].hoursExact,'0.25000000000000001','nested PostgreSQL JSON must retain explicit numeric text before JS parsing');
