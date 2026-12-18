import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {parseImportCsv} from '../shared/import-csv.mjs';
import {commercialDraftImportColumns, parseCommercialDraftCsv} from '../shared/commercial-draft-csv.mjs';

const templateDir = join('templates', 'import');

assert.deepEqual(parseImportCsv('\uFEFFname,remark,categoryCode,externalWorklogId,sourceNamespace\r\n' +
  ' Test ,"One, ""two""\r\nthree", 01 , 002 , source \r\n\r\n').rows, [
  {name:'Test', remark:'One, "two"\r\nthree', categoryCode:' 01 ', externalWorklogId:' 002 ', sourceNamespace:' source '},
]);
assert.deepEqual(parseImportCsv('id,name\n,\nA," space "\n').rows, [
  {id:'', name:''}, {id:'A', name:' space '},
]);
assert.throws(() => parseImportCsv('id," id "\nA,B'), /only once/);
assert.throws(() => parseImportCsv('id,,name\nA,B,C'), /column a name/);
assert.throws(() => parseImportCsv('id,name\nA,"one\ntwo"\nB'), /row 3 has 1 field\./);
assert.throws(() => parseImportCsv('id,name\nA,B,C'), /row 2 has 3 fields/);
assert.throws(() => parseImportCsv('id,name\nA,"B'), /Close the last/);
assert.throws(() => parseImportCsv('id,name\nA,"B"x'), /malformed/);
const draftHeaders = commercialDraftImportColumns.join(',');
const draftCells = commercialDraftImportColumns.map(key => key === 'name' ? '" Example, Inc. "' : '');
assert.equal(parseCommercialDraftCsv([draftHeaders, ',,', draftCells.join(',')].join('\n')).rows[0].name, 'Example, Inc.');
assert.throws(() => parseCommercialDraftCsv(draftHeaders + '\nA,B'), /template column count/);

const requiredHeaders = {
  'employees-template.csv': ['employeeId', 'name', 'email', 'designation', 'department', 'country', 'region', 'businessUnit', 'reportingManagerId', 'primaryCountryDirectorId', 'mappedCountryDirectorIds', 'utilizationEligible', 'joiningDate', 'exitDate', 'standardWeeklyHours', 'capacityType', 'contractType', 'entraObjectId', 'teamsUserId', 'roles', 'initialPassword', 'status'],
  'clients-template.csv': ['id', 'name', 'industry', 'accountOwnerId', 'countryDirectorIds', 'status'],
  'projects-template.csv': ['projectCode', 'name', 'clientId', 'client', 'managerId', 'startDate', 'endDate', 'status', 'billable', 'projectType', 'country', 'notes'],
  'allocations-template.csv': ['id', 'employeeId', 'projectId', 'roleOnProject', 'percentage', 'startDate', 'endDate', 'billable', 'status', 'comments'],
  'timesheets-template.csv': ['employeeId', 'weekEnding', 'workType', 'projectId', 'clientName', 'category', 'date', 'hours', 'remark', 'billable', 'status', 'rejectionReason'],
};

for (const [fileName, expectedHeaders] of Object.entries(requiredHeaders)) {
  const csv = readFileSync(join(templateDir, fileName), 'utf8').trim();
  assert.ok(csv, `${fileName} should not be empty`);
  const [headerLine, ...rows] = csv.split(/\r?\n/);
  const headers = headerLine.split(',');
  assert.deepEqual(headers, expectedHeaders, `${fileName} headers must match import contract`);
  assert.ok(rows.length >= 1, `${fileName} should include at least one example row`);
}

console.log(JSON.stringify({
  status: 'passed',
  templates: Object.keys(requiredHeaders),
}, null, 2));
