import assert from 'node:assert/strict';
import {test} from 'node:test';
import {categoryChoices,planAdditions} from '../src/services/workEntryPlan.ts';
import {categoryDefinition} from './support/work-category-test.mjs';

const support = categoryDefinition('S1','buyer_defined',['project'],{label:'Priority support',billability:'project_bound'});
const internal = categoryDefinition('I1','internal_delivery',['none','project'],{label:'Platform investment'});
const options = {
  target:{type:'Project Work',projectId:'p1',label:'Service desk'},
  projects:[{id:'p1',startsOn:'2026-12-21',endsOn:'2026-12-22',billable:true}],
  catalogs:['2026-12-21','2026-12-22'].map(date=>({date,enabled:true,categories:[support,internal]})),
  today:'2026-12-22',quantities:['1.25','2'],currentHours:['0','0'],code:'S1',requestBilling:true,
};
test('the same buyer activity can request billing or stay unbilled',()=>{
  assert.deepEqual(planAdditions(options).items.map(i=>i.billable),[true,true]);
  assert.deepEqual(planAdditions({...options,requestBilling:false}).items.map(i=>i.billable),[false,false]);
  const target = {type:'Non-client Work'};
  assert.deepEqual(categoryChoices(options.catalogs[0],target,options.projects),[internal]);
  assert.equal(planAdditions({...options,target,requestBilling:false,code:'I1'}).items[0].category.label,'Platform investment');
});
test('without a catalog the project name does not request billing',()=>{
  const input={...options,code:'',catalogs:options.catalogs.map(c=>({...c,categories:[],enabled:false}))};
  assert.deepEqual(planAdditions({...input,requestBilling:false}).items.map(i=>i.billable),[false,false]);
  assert.deepEqual(planAdditions(input).items.map(i=>i.billable),[true,true]);
});
test('all days must qualify before a multi-day addition changes the draft',()=>{
  for (const overrides of [
    {today:'2026-12-21'}, {target:{type:'Client Misc Task'}}, {code:'Unknown'},
    {projects:[]}, {projects:[{...options.projects[0],billable:false}]},
    {projects:[{...options.projects[0],endsOn:'2026-12-21'}]},
    {catalogs:[options.catalogs[0],{...options.catalogs[1],categories:[internal]}]},
    {quantities:['1','-1']}, {currentHours:['0','22.00000000000001']},
  ]) {
    const result=planAdditions({...options,...overrides});
    assert.ok(result.error);
    assert.deepEqual(result.items,[]);
  }
});
