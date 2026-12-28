import assert from 'node:assert/strict';

// Production transport and DTO boundary, with browser-local fallback forbidden.
process.env.APP_MODE = process.env.VITE_APP_MODE = 'production';
process.env.ALLOW_TEST_FALLBACK = process.env.VITE_ALLOW_TEST_FALLBACK = 'false';
const storage = new Map(), localAccesses = [], events = [];
globalThis.sessionStorage = {getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key)};
const forbidden = (...args) => {localAccesses.push(args);throw new Error('Lifecycle must not use local records.');};
globalThis.localStorage = {getItem: forbidden, setItem: forbidden, removeItem: forbidden, clear: forbidden};
globalThis.window = {localStorage, location: {pathname: '/commercial-drafting', href: '/commercial-drafting'}, dispatchEvent: event => {events.push(event.type);return true;}};
const {commercialLifecycleService: service, captureCommercialLifecycleContext: capture, isCommercialLifecycleContextCurrent: current,
  normalizeLifecycleEvent, normalizeGovernedProject, normalizeCommercialLifecycleWorkspace: normalizeWorkspace,
  normalizeCommercialLifecycleHistory: normalizeHistory, normalizeCommercialLifecycleReadiness: normalizeReadiness} = await import('../src/services/commercialLifecycle.ts');
const {api, ApiClientError, getOrganizationScope, getToken, isDemoFallbackAllowed} = await import('../src/services/apiClient.ts');
const {getDefaultPermissionsForRole} = await import('../src/services/permissions.ts');
assert.equal(isDemoFallbackAllowed(), false);
const scope = {organizationId: 'synthetic-org-a', legalEntityId: 'synthetic-legal-a'};
const otherScope = {organizationId: 'synthetic-org-b', legalEntityId: 'synthetic-legal-b'};
const token = 'example-lifecycle-session-a';
const user = {id: 'synthetic-lifecycle-operator', employeeId: 'SYN-LIFECYCLE', name: 'Synthetic lifecycle operator', role: 'ProjectManager', permissionRole: 'ProjectManager',
  permissions: ['commercial.contracts.view', 'commercial.lifecycle.manage']};
const event = {id: 'lifecycle-a', sequence: 1, state: 'Active', effectiveOn: '2026-10-20', contractVersionId: 'terms-a',
  reason: 'Synthetic protected reason <script>inert</script>', approvalReference: 'SYN-APPROVAL', actorId: 'synthetic-actor', activeRole: 'ProjectManager', correlationId: 'synthetic-correlation', operationId: 'synthetic-operation'};
const contract = {id: 'contract-a', number: 'SYN-LIFECYCLE-A', clientId: 'client-a', contractVersionId: 'terms-a', name: 'Synthetic contract', startsOn: '2020-01-01', endsOn: '2099-12-31', lifecycle: event};
const engagement = {id: 'engagement-a', code: 'SYN-ENG-A', name: 'Synthetic engagement', contractVersionId: 'terms-a', startsOn: '2020-01-01', endsOn: '2099-12-31', billable: true, model: 'fixed_fee', clientId: 'client-a', managerId: 'owner-a', currency: 'GBP', lifecycle: event};
const project = {id: 'project/a ?', bindingId: 'binding-a', engagementId: 'engagement-a', code: 'SYN-PROJECT-A', name: 'Synthetic governed project', managerId: 'owner-a', startsOn: '2020-01-01', endsOn: '2099-12-31',
  model: 'fixed_fee', currency: 'GBP', budgetAllocation: '99999999999999.9999', billable: true, contractVersionId: 'terms-a', attributionId: null, origin: 'manual', lifecycle: event};
const closure = {available: false, unavailableEvidence: ['approved-unbilled register', 'commercial balances and PO consumption', 'milestone acceptance and settlement'], message: 'Missing evidence is unknown, never assumed zero.'};
const workspace = {asOf: '2026-10-20', contracts: [contract], engagements: [engagement], projects: [project],
  choices: {legacyProjects: [{id: 'legacy-a', code: 'SYN-LEGACY', name: 'Synthetic Proposed project', clientId: 'client-a', managerId: 'owner-a', startsOn: '2020-01-01', endsOn: '2099-12-31', billable: true, neutralMapped: true}], owners: [{id: 'owner-a', name: 'Synthetic owner'}]},
  limits: {pageSize: 200, truncated: Object.fromEntries(['contracts','engagements','projects','legacyProjects','owners'].map(key => [key, false]))}, closure};
const history = {entityType: 'Project', entityId: project.id, events: [event], limit: 200};
const readiness = {entityType: 'Project', entityId: project.id, available: false, checkedOn: '2026-10-20', evidence: {openAssignments: 2, draftSubmittedWorkLines: 3, pendingAssignmentApprovals:null,pendingTimesheetApprovals: 1, pendingInvoiceBatchApprovals:2,pendingInvoiceCreditReviews:1,unacceptedMilestones: 4, unconfirmedMilestoneItems: 2, tmBilling: {visibleUnconfirmedItems: 0,beforeRegistration:{withoutValuation:2,valuedWithoutRegistration:1,valuedTotals:null}}, unconfirmedContractItems: {FIXED_FEE_INSTALLMENT: 0, RETAINER_PERIOD: null}, draftPurchaseOrders: 5, ordersWithCommittedBalance: 1, outstandingInstallments:null, unregisteredApprovedRetainerPeriods:null, overlappingApprovedRetainerPeriods:false, unregisteredApprovedServicePeriods:null, unregisteredServiceUnitCharges:null, unregisteredApprovedCredits:null, purchaseOrderBalances:null, ownerActive: true}, unavailableEvidence: closure.unavailableEvidence, message: closure.message};
const transition = {expectedSequence: 0, state: 'Active', contractVersionId: 'terms-a', reason: event.reason, approvalReference: event.approvalReference};
const closureInput = {expectedSequence: 1, requestId: 'b4e98f99-cb52-4509-85c0-206872c8cb55', reason: 'Synthetic closure reason'};
const closedEvent = {...event, id: 'event-closed', sequence: 2, state: 'Closed', reason: closureInput.reason, approvalReference:null};
const readyToClose = {checkedOn:'2026-11-22', state: 'Active', sequence: 1, available: true, terminalBlockers: [], unresolvedChecks: []};
const preflightResult = {...readyToClose, entityType: 'Project', entityId: project.id};
const {createElement} = await import('react');
const {renderToStaticMarkup} = await import('react-dom/server');
const {ClosureCheckSummary} = await import('../src/components/ClosureCheckSummary.tsx');
const renderBlocked = terminalBlockers => renderToStaticMarkup(createElement(ClosureCheckSummary, {
  check:{...readyToClose, available:false, terminalBlockers},
}));
const pending = renderBlocked(['invoiceApprovalsAwaitingDecision','awaitingBillingConfirmation']);
assert.match(pending, /An invoice is awaiting approval/);
assert.match(pending, /Billing confirmation is outstanding/);
assert.doesNotMatch(pending, /could not be verified/);
assert.match(renderBlocked(['unverifiedFinanceApprovalSource']), /could not be verified/);
assert.match(renderBlocked(['creditReviewsAwaitingDecision']), /A credit is awaiting review/);
assert.match(renderBlocked(['approvedCreditsAwaitingRegistration']), /Approved credits still need to be registered/);
const projectInput = {engagementId: project.engagementId, projectId: null, code: project.code, name: project.name, managerId: project.managerId, startsOn: project.startsOn, endsOn: project.endsOn, billable: true, budgetAllocation: project.budgetAllocation, reason: 'Synthetic project creation'};
const extra = {organizationId: 'forged-org', legalEntityId: 'forged-legal', actorId: 'forged-actor', role: 'Admin', effectiveOn: '2000-01-01', status: 'Completed', lifecycle: {}, contractId: 'forged-contract', currency: 'USD', unexpected: true};
const prefix = '/api/v1/commercial-drafting/lifecycle';
const operations = [
  {name: 'workspace', method: 'GET', path: `${prefix}/workspace`, result: workspace, run: context => service.getWorkspace(context)},
  {name: 'history', method: 'GET', path: `${prefix}/Project/project%2Fa%20%3F/history`, result: history, run: context => service.getHistory('Project', project.id, context)},
  {name: 'readiness', method: 'GET', path: `${prefix}/Project/project%2Fa%20%3F/readiness`,
    result: {...readiness,evidence:{...readiness.evidence,unconfirmedBillingBalances:null,billingLedger:null,billingByContractVersion:null,billingEligibilityReviews:null,commercialSourceReviews:null,approvedPeriodRegistrationExceptions:null,milestoneSettlement:null,parentRegistrationModel:null}},
    run: context => service.getReadiness('Project', project.id, context)},
  {name: 'transition', method: 'POST', path: `${prefix}/Project/project%2Fa%20%3F/transitions`, body: transition, result: event, run: context => service.transition('Project', project.id, {...transition, ...extra}, context)},
  {name: 'create project', method: 'POST', path: `${prefix}/projects`, body: projectInput, result: project, run: context => service.createProject({...projectInput, ...extra}, context)},
  {name: 'explicit promotion', method: 'POST', path: `${prefix}/projects`, body: {...projectInput, projectId: project.id}, result: {...project, origin: 'explicit-legacy-promotion'}, run: context => service.createProject({...projectInput, projectId: project.id, ...extra}, context)},
  {name: 'closure', method: 'POST', path: `${prefix}/Project/project%2Fa%20%3F/close`, body: closureInput, result: closedEvent,
    run: context => service.close('Project', project.id, {...closureInput, ...extra}, context)},
];
const calls = [];
let payload, status, networkError, malformedJson, gate;
const errorPayload = {error: {code: 'SYNTHETIC_LIFECYCLE_FAILURE', message: 'Synthetic protected failure', correlationId: 'synthetic-correlation', operationId: 'synthetic-operation'}};
const setUser = value => storage.set('workos_session', JSON.stringify(value));
const setScope = value => storage.set('workos_organization_scope', JSON.stringify(value));
const snapshot = () => ({values: [...storage], href: window.location.href, events: [...events]});
const reset = () => {storage.clear();setUser(structuredClone(user));setScope(scope);storage.set('workos_api_token', token);calls.length = events.length = 0;
  window.location.href = window.location.pathname;payload = undefined;status = 200;networkError = null;malformedJson = false;gate = null;};
const deferred = () => {let resolve;const promise = new Promise(release => {resolve = release;});return {promise, resolve};};
const denied = error => error instanceof ApiClientError && error.status === 403;
const invalid = error => error instanceof ApiClientError && error.status === 502;
globalThis.fetch = async (url, init = {}) => {
  calls.push({url, init: {...init, headers: {...init.headers}}});
  assert(url.startsWith(prefix), 'direct lifecycle endpoint only, never health/demo/legacy fallback');
  const captured = {payload, status, networkError, malformedJson};
  if (gate) await gate.promise;
  if (captured.networkError) throw captured.networkError;
  return new Response(captured.malformedJson ? '{invalid synthetic json' : JSON.stringify(captured.status === 200 ? captured.payload : errorPayload), {status: captured.status, headers: {'Content-Type': 'application/json'}});
};
const assertRequest = (operation, expectedScope = scope, expectedToken = token) => {
  assert.deepEqual(calls, [{url: operation.path, init: {method: operation.method, credentials: 'include', headers: {'Content-Type': 'application/json',
    ...(expectedToken ? {Authorization: `Bearer ${expectedToken}`} : {}), 'X-Organization-Id': expectedScope.organizationId, 'X-Legal-Entity-Id': expectedScope.legalEntityId},
    ...(operation.body ? {body: JSON.stringify(operation.body)} : {})}}], `${operation.name}: one exact pinned request and command allowlist`);
};

for (const operation of operations) {
  reset();payload = {...operation.result, ignoredServerField: 'must be stripped'};const before = snapshot();
  assert.deepEqual(await operation.run(capture()), operation.result, `${operation.name}: exact DTO and decimal preservation`);assertRequest(operation);assert.deepEqual(snapshot(), before);
  for (const failureStatus of [400,401,403,404,409,422,500,502,503,504]) {
    reset();status = failureStatus;const beforeFailure = snapshot();
    await assert.rejects(operation.run(capture()), error => {assert(error instanceof ApiClientError);assert.equal(error.status, failureStatus);assert.equal(error.code, errorPayload.error.code);
      assert.equal(error.message, errorPayload.error.message);assert.equal(error.correlationId, errorPayload.error.correlationId);assert.equal(error.operationId, errorPayload.error.operationId);return true;});
    assertRequest(operation);assert.deepEqual(snapshot(), beforeFailure, 'including current-session 401: never clear session, scope, token, or navigate');
  }
  for (const bad of [null, [], {}, {unexpected: true}]) {reset();payload = bad;await assert.rejects(operation.run(capture()), invalid);assertRequest(operation);}
  reset();malformedJson = true;await assert.rejects(operation.run(capture()), invalid);assertRequest(operation);
  reset();networkError = new TypeError('Synthetic unavailable');const failure = networkError;await assert.rejects(operation.run(capture()), error => error === failure);assertRequest(operation);
  networkError = null;payload = operation.result;assert.deepEqual(await operation.run(capture()), operation.result, 'explicit retry can recover, never automatic fallback');
  for (const invalidate of [() => setScope(null), () => setScope({}), () => setScope({organizationId: scope.organizationId}), () => setScope({organizationId: 7, legalEntityId: scope.legalEntityId}),
    () => setScope({organizationId: ' ', legalEntityId: scope.legalEntityId}), () => setScope({organizationId: scope.organizationId, legalEntityId: []}), () => storage.set('workos_organization_scope', '{invalid'),
    () => setUser(null), () => storage.delete('workos_session'), () => storage.set('workos_session', '{invalid'), () => setUser({...user, permissions: []}), () => setUser({...user, permissions: ['commercial.lifecycle.manage']})]) {
    reset();invalidate();assert.equal(capture(), null);await assert.rejects(operation.run(null), denied);assert.equal(calls.length, 0, 'missing scope/identity/view permission fails before dispatch');
  }
  reset();await assert.rejects(operation.run(null), denied);assert.equal(calls.length, 0);
  reset();await assert.rejects(operation.run(capture(() => false)), denied);assert.equal(calls.length, 0, 'expired UI generation cannot dispatch');
  for (const permissions of [['commercial.contracts.view'], ['commercial.contracts.view','commercial.contracts.manage']]) {
    reset();setUser({...user, permissions});payload = operation.result;const reader = capture();assert(reader);assert.equal(reader.canManage, false);
    if (operation.method === 'POST') {await assert.rejects(operation.run(reader), denied);assert.equal(calls.length, 0, 'drafting management does not grant lifecycle authority');}
    else {assert.deepEqual(await operation.run(reader), operation.result);assertRequest(operation);}
  }
}
const changes = [
  ['actor', () => setUser({...user, id: 'synthetic-other'})], ['employee', () => setUser({...user, employeeId: 'SYN-OTHER'})], ['active role', () => setUser({...user, role: 'Admin'})],
  ['permission role', () => setUser({...user, permissionRole: 'HR'})], ['permissions', () => setUser({...user, permissions: [...user.permissions,'projects.view']})],
  ['management revoked', () => setUser({...user, permissions: ['commercial.contracts.view']})], ['view revoked', () => setUser({...user, permissions: ['commercial.lifecycle.manage']})],
  ['token', () => storage.set('workos_api_token', 'example-lifecycle-session-b')], ['missing token', () => storage.delete('workos_api_token')],
  ['organization', () => setScope({...scope, organizationId: otherScope.organizationId})], ['legal entity', () => setScope({...scope, legalEntityId: otherScope.legalEntityId})],
  ['missing identity', () => setUser(null)], ['missing scope', () => setScope(null)],
];
for (const operation of operations) for (const [reason, change] of changes) {
  reset();const owner = capture();change();assert.equal(current(owner), false, `${reason} invalidates lease`);await assert.rejects(operation.run(owner), denied);assert.equal(calls.length, 0);
  for (const resultStatus of [200,401,409]) {
    reset();payload = operation.result;status = resultStatus;gate = deferred();let owned = true;const context = capture(() => owned);
    const completion = assert.rejects(operation.run(context), resultStatus === 200 ? denied : error => error instanceof ApiClientError && error.status === resultStatus);
    assertRequest(operation);change();owned = false;const replacement = snapshot();gate.resolve();await completion;assertRequest(operation);
    assert.deepEqual(snapshot(), replacement, `${operation.name}: late ${resultStatus} cannot publish or alter replacement ${reason}`);
  }
}
for (const operation of operations) {reset();payload = operation.result;gate = deferred();let owned = true;const completion = assert.rejects(operation.run(capture(() => owned)), denied);owned = false;gate.resolve();await completion;assertRequest(operation);}
reset();const equivalent = capture();setUser({...user, name: 'Synthetic changed display', permissions: [...user.permissions].reverse()});setScope({...scope, organizationName: 'Synthetic display'});assert.equal(current(equivalent), true);
reset();storage.delete('workos_api_token');payload = workspace;assert.deepEqual(await service.getWorkspace(capture()), workspace);assertRequest(operations[0], scope, null);
for (const role of ['Admin','HR','CountryDirector','ProjectManager','TeamLead','Employee']) {
  assert(!getDefaultPermissionsForRole(role).includes('commercial.lifecycle.manage'));reset();setUser({id: 'synthetic-default', employeeId: 'SYN-DEFAULT', role});assert.equal(capture(), null);
}

// Requested identity, expected sequence and immutable pin must match the response.
for (const operation of operations.filter(item => ['history','readiness'].includes(item.name))) for (const delta of [{entityType: 'Contract'}, {entityId: 'foreign-record'}]) {
  reset();payload = {...operation.result, ...delta};await assert.rejects(operation.run(capture()), invalid);assertRequest(operation);
}
for (const delta of [{sequence: 3}, {state: 'On Hold', sequence: 2}, {contractVersionId: 'foreign-pin'}]) {
  reset();payload = {...event, ...delta};await assert.rejects(operations[3].run(capture()), invalid);assertRequest(operations[3]);
}
for (const [operation, delta] of [[operations[4], {engagementId: 'foreign-parent'}], [operations[5], {id: 'foreign-project'}], [operations[4], {lifecycle: {...event, sequence: 3}}]]) {
  reset();payload = {...operation.result, ...delta};await assert.rejects(operation.run(capture()), invalid);assertRequest(operation);
}
const clone = value => structuredClone(value);
reset();payload=preflightResult;
assert.deepEqual(await service.getClosurePreflight('Project',project.id,capture()),readyToClose);
assertRequest({name:'closure preflight',method:'GET',path:`${prefix}/Project/project%2Fa%20%3F/preflight`});
for (const delta of [{checkedOn:undefined},{checkedOn:'2026-02-30'},{checkedOn:'2026-11-22T12:00:00Z'},
  {entityId:'foreign-record'},{state:'Closed'},{sequence:0},{terminalBlockers:['openAssignments']},{unresolvedChecks:['registeredBilling']}]) {
  reset();payload={...preflightResult,...delta};await assert.rejects(service.getClosurePreflight('Project',project.id,capture()),invalid);
}
reset();setUser({...user,permissions:['commercial.contracts.view']});
await assert.rejects(service.getClosurePreflight('Project',project.id,capture()),denied);assert.equal(calls.length,0);
assert.equal(normalizeHistory({...history,events:[closedEvent,event]}).events[0].state,'Closed');
assert.throws(()=>normalizeHistory({...history,events:[{...event,sequence:3},closedEvent,event]}),invalid);
for (const [key, values] of Object.entries({id: ['',null,1], sequence: [0,201,1.5,'1'], state: ['Draft','Completed','On Hold'], effectiveOn: ['2026-02-30','2026-10-20T00:00:00Z'], contractVersionId: [undefined,42], reason: ['',null], approvalReference: [undefined,42], actorId: ['',null], activeRole: ['',null], correlationId: ['',null], operationId: ['',null]}))
  for (const value of values) assert.throws(() => normalizeLifecycleEvent({...event, [key]: value}), invalid, `malformed lifecycle ${key}`);
for (const delta of [{budgetAllocation: 1}, {budgetAllocation: '1e3'}, {budgetAllocation: '0.00001'}, {budgetAllocation: '100000000000000.0000'}, {billable: 'true'}, {currency: 'gbp'}, {origin: 'legacy-neutral'}, {model: 'legacy_unclassified'}, {contractVersionId: 'different-pin'}, {startsOn: '2026-02-30'}, {endsOn: '1900-01-01'}, {model: 'internal', billable: true}])
  assert.throws(() => normalizeGovernedProject({...project, ...delta}), invalid);
for (const model of ['internal','pre_sales']) {
  const internalEvent = {...event, contractVersionId: null};const internal = {...project, model, billable: false, contractVersionId: null, attributionId: 'synthetic-bu', budgetAllocation: '0.0000', lifecycle: internalEvent};
  assert.deepEqual(normalizeGovernedProject(internal), internal);for (const delta of [{attributionId: null},{budgetAllocation: '0.0001'},{billable: true},{contractVersionId: 'terms-a'}]) assert.throws(() => normalizeGovernedProject({...internal, ...delta}), invalid);
  for (const clientId of [null,'client-a']) {
    const internalEngagement = {...engagement, model, billable: false, contractVersionId: null, clientId, lifecycle: internalEvent};
    const value = {...workspace, engagements: [internalEngagement]};assert.deepEqual(normalizeWorkspace(value).engagements, [internalEngagement], 'internal/pre-sales retains its valid optional scoped client');
    for (const delta of [{billable: true},{contractVersionId: 'terms-a'}]) assert.throws(() => normalizeWorkspace({...value, engagements: [{...internalEngagement,...delta}]}), invalid);
  }
}
for (const delta of [{limit: 201}, {events: [event,event]}, {events: [{...event, sequence: 3}]}, {events: [{...event, sequence: 2, state: 'On Hold'}, {...event, contractVersionId: 'changed-pin'}]}, {events: [{...event, sequence: 2, state: 'On Hold'}, {...event, effectiveOn: '2027-01-01'}]}, {entityType: 'Unknown'}])
  assert.throws(() => normalizeHistory({...history, ...delta}), invalid);
assert.deepEqual(normalizeHistory({...history, events: []}), {...history, events: []});
for (const delta of [{available: true}, {checkedOn: '2026-02-30'}, {evidence: {...readiness.evidence, openAssignments: -1}}, {evidence: {...readiness.evidence, draftSubmittedWorkLines: '0'}}, {evidence: {...readiness.evidence, pendingTimesheetApprovals: 0.5}}, {evidence: {...readiness.evidence, ownerActive: 'unknown'}}, {unavailableEvidence: [null]}])
  assert.throws(() => normalizeReadiness({...readiness, ...delta}), invalid);
assert.equal(normalizeReadiness({...readiness, evidence: {...readiness.evidence, ownerActive: null}}).evidence.ownerActive, null, 'unknown owner evidence is not converted to false or zero');
for(const field of ['pendingInvoiceBatchApprovals','pendingInvoiceCreditReviews']) {
  const normalize=value=>normalizeReadiness({...readiness,evidence:{...readiness.evidence,[field]:value}}).evidence[field];
  assert.equal(normalize(undefined),null);
  assert.equal(normalize(0),0);
  assert.throws(()=>normalize(-1),invalid);
  assert.throws(()=>normalize('1'),invalid);
}
for (const value of [null, undefined]) {
  const evidence = {...readiness.evidence, ordersWithCommittedBalance:value};
  assert.equal(normalizeReadiness({...readiness,evidence}).evidence.ordersWithCommittedBalance,null);
  assert.equal(normalizeReadiness({...readiness,evidence:{...evidence,unconfirmedMilestoneItems:value}}).evidence.unconfirmedMilestoneItems,null);
}
assert.throws(() => normalizeReadiness({...readiness,evidence:{...readiness.evidence,ordersWithCommittedBalance:-1}}),invalid);
assert.throws(() => normalizeReadiness({...readiness,evidence:{...readiness.evidence,unconfirmedMilestoneItems:-1}}),invalid);
assert.equal(normalizeReadiness({...readiness,evidence:{...readiness.evidence,unconfirmedContractItems:undefined}}).evidence.unconfirmedContractItems,null);
const scheduled={contractVersionId:'test-version',currency:'GBP',dueCount:1,dueAmount:'12000',futureCount:1,futureAmount:'345.6789'};
const outstandingBalance={currency:'GBP',count:2,gross:'9007199254740993.0001',credits:'-9007199254740993.0001',net:'0'};
const outstanding={MILESTONE_ACCEPTANCE:[outstandingBalance], TM_SNAPSHOT:[], RETAINER_PERIOD:null};
const normalizeOutstanding=value=>normalizeReadiness({...readiness,evidence:{...readiness.evidence,unconfirmedBillingBalances:value}}).evidence.unconfirmedBillingBalances;
const normalizeLedger=billingLedger=>normalizeReadiness({...readiness,evidence:{...readiness.evidence,billingLedger}}).evidence.billingLedger;
const normalizeReviews=billingEligibilityReviews=>normalizeReadiness({...readiness,evidence:{...readiness.evidence,billingEligibilityReviews}}).evidence.billingEligibilityReviews;
const normalizeCommercialReviews=commercialSourceReviews=>normalizeReadiness({
  ...readiness,evidence:{...readiness.evidence,commercialSourceReviews},
}).evidence.commercialSourceReviews;
const commercialReviews={ContractTerms:{pending:1,awaitingApplication:2},Project:{pending:3,awaitingApplication:0}};
assert.deepEqual(normalizeCommercialReviews({...commercialReviews,Hidden:{pending:9}}),commercialReviews);
assert.equal(normalizeCommercialReviews(undefined),null);
for (const ContractTerms of [null,{pending:1},{pending:-1,awaitingApplication:0},{pending:0,awaitingApplication:'1'}]) {
  assert.throws(()=>normalizeCommercialReviews({ContractTerms}),invalid);
}
const scopedReviews={milestone:null,tm:{pending:2,needsRevalidation:1}};
assert.deepEqual(normalizeReviews(scopedReviews),scopedReviews);
assert.equal(normalizeReviews(undefined),null);
assert.throws(()=>normalizeReviews({milestone:null}),invalid);
for (const invalidCount of [-1,1.5,'2']) {
  assert.throws(()=>normalizeReviews({...scopedReviews,tm:{...scopedReviews.tm,pending:invalidCount}}),invalid);
}
const confirmedBalance={...outstandingBalance,state:'confirmed',confirmationExceptions:0};
const normalizeTermLedger=billingByContractVersion=>normalizeReadiness({...readiness,evidence:{...readiness.evidence,billingByContractVersion}}).evidence.billingByContractVersion;
const firstTerm={...confirmedBalance,contractVersionId:'stable-terms-a',contractVersion:1};
const secondTerm={...confirmedBalance,contractVersionId:'stable-terms-b',contractVersion:2};
const unverifiedTerm={...confirmedBalance,contractVersionId:null,contractVersion:null};
assert.deepEqual(normalizeTermLedger({MILESTONE_ACCEPTANCE:null,TM_SNAPSHOT:[firstTerm,secondTerm,unverifiedTerm]}),
  {MILESTONE_ACCEPTANCE:null,TM_SNAPSHOT:[firstTerm,secondTerm,unverifiedTerm]});
assert.equal(normalizeTermLedger(undefined),null);
for (const termRows of [[firstTerm,firstTerm],[{...firstTerm,contractVersion:null}],[{...firstTerm,contractVersion:0}],
  [{...firstTerm,contractVersionId:null}],[{...firstTerm,confirmationExceptions:1}]]) {
  assert.throws(()=>normalizeTermLedger({TM_SNAPSHOT:termRows}),invalid);
}
const awaitingBalance={...outstandingBalance,state:'awaitingConfirmation',confirmationExceptions:1};
assert.equal(normalizeLedger(undefined),null);
assert.deepEqual(normalizeLedger({TM_SNAPSHOT:[confirmedBalance,awaitingBalance],MILESTONE_ACCEPTANCE:null}),
  {TM_SNAPSHOT:[confirmedBalance,awaitingBalance],MILESTONE_ACCEPTANCE:null});
for (const invalidRows of [[confirmedBalance,confirmedBalance],[{...confirmedBalance,confirmationExceptions:1}],
  [{...awaitingBalance,confirmationExceptions:3}],[{...confirmedBalance,state:'paid'}]])
  assert.throws(()=>normalizeLedger({TM_SNAPSHOT:invalidRows}),invalid);
assert.deepEqual(normalizeOutstanding(outstanding),outstanding);
assert.equal(normalizeOutstanding(undefined),null);
assert.throws(()=>normalizeOutstanding({MILESTONE_ACCEPTANCE:[outstandingBalance,outstandingBalance]}),invalid);
for(const delta of [{count:0},{gross:'-1'},{credits:'1'},{net:0},{net:'0.00001'},{currency:'gbp'}])
  assert.throws(()=>normalizeOutstanding({MILESTONE_ACCEPTANCE:[{...outstandingBalance,...delta}]}),invalid);
const normalizeSchedule=value=>normalizeReadiness({...readiness,entityType:'Contract',evidence:{...readiness.evidence,outstandingInstallments:value}}).evidence.outstandingInstallments;
assert.deepEqual(normalizeSchedule(scheduled),scheduled);
assert.equal(normalizeSchedule(undefined),null);
for(const bad of [{dueCount:-1},{futureCount:121},{dueAmount:1},{currency:'gbp'}]) assert.throws(()=>normalizeSchedule({...scheduled,...bad}),invalid);
const normalizePeriodReviews=value=>normalizeReadiness({...readiness,entityType:'Contract',
  evidence:{...readiness.evidence,unregisteredApprovedServicePeriods:value}}).evidence.unregisteredApprovedServicePeriods;
const normalizePeriodExceptions=approvedPeriodRegistrationExceptions=>normalizeReadiness({
  ...readiness,evidence:{...readiness.evidence,approvedPeriodRegistrationExceptions},
}).evidence.approvedPeriodRegistrationExceptions;
const overlapping={currency:'GBP',count:1,amount:'3500',reason:'overlappingRegistration'};
const unmatched={currency:'GBP',count:2,amount:'100.025',reason:'noMatchingSource'};
assert.deepEqual(normalizePeriodExceptions({retainer:[overlapping,unmatched],managedService:null}),
  {retainer:[overlapping,unmatched],managedService:null});
assert.equal(normalizePeriodExceptions(undefined),null);
for (const exceptions of [[overlapping,overlapping],[{...overlapping,count:0}],[{...overlapping,amount:'-1'}],
  [{...overlapping,reason:'unknown'}]]) {
  assert.throws(()=>normalizePeriodExceptions({retainer:exceptions,managedService:[]}),invalid);
}
const periods=[{currency:'EUR',count:2,amount:'100000000000000.0001'},{currency:'GBP',count:1,amount:'100.025'}];
const normalizeCredits=value=>normalizeReadiness({...readiness,evidence:{
  ...readiness.evidence,unregisteredApprovedCredits:value,
}}).evidence.unregisteredApprovedCredits;
assert.deepEqual(normalizeCredits([{currency:'GBP',count:2,amount:'-3500'},{currency:'USD',count:1,amount:'-0.0001'}]),
  [{currency:'GBP',count:2,amount:'-3500'},{currency:'USD',count:1,amount:'-0.0001'}]);
assert.deepEqual(normalizeCredits([]),[]);
assert.equal(normalizeCredits(undefined),null);
for(const amount of ['12','-0','-0.0000','-0.00001'])assert.throws(()=>normalizeCredits([{currency:'GBP',count:1,amount}]),invalid);
assert.deepEqual(normalizePeriodReviews(periods),periods);
assert.deepEqual(normalizePeriodReviews([]),[]);
assert.equal(normalizePeriodReviews(undefined),null);
assert.deepEqual(normalizeReadiness({...readiness,entityType:'Engagement',
  evidence:{...readiness.evidence,unregisteredServiceUnitCharges:periods}}).evidence.unregisteredServiceUnitCharges,periods);
assert.deepEqual(normalizeReadiness({...readiness,entityType:'Contract',
  evidence:{...readiness.evidence,unregisteredApprovedRetainerPeriods:periods}}).evidence.unregisteredApprovedRetainerPeriods,periods);
const overlappingRetainers = {...readiness,entityType:'Contract',
  evidence:{...readiness.evidence,overlappingApprovedRetainerPeriods:true}};
assert.equal(normalizeReadiness(overlappingRetainers).evidence.unregisteredApprovedRetainerPeriods,null);
assert.equal(normalizeReadiness(overlappingRetainers).evidence.overlappingApprovedRetainerPeriods,true);
assert.throws(()=>normalizeReadiness({...overlappingRetainers,evidence:{...overlappingRetainers.evidence,
  unregisteredApprovedRetainerPeriods:periods}}),invalid);
for(const bad of [[periods[0],periods[0]],[{...periods[0],count:0}],[{...periods[0],amount:'0'}],[{...periods[0],amount:'2.12345'}]])
  assert.throws(()=>normalizePeriodReviews(bad),invalid);
const coverage=[{currency:'EUR',committed:'0',consumed:'1.1234',remaining:'99.0000',confirmationExceptions:{count:0,amount:'0'}},
  {currency:'USD',committed:'100000000000000.0001',consumed:'0',remaining:'0',
    confirmationExceptions:{count:2,amount:'100000000000000.0001'}}];
const normalizeBalances=value=>normalizeReadiness({...readiness,evidence:{...readiness.evidence,purchaseOrderBalances:value}}).evidence.purchaseOrderBalances;
assert.deepEqual(normalizeBalances(coverage),coverage);
assert.equal(normalizeBalances(undefined),null);
assert.deepEqual(normalizeBalances([{...coverage[0],confirmationExceptions:undefined}]),[{...coverage[0],confirmationExceptions:null}]);
for(const bad of [{},[coverage[0],coverage[0]],[{...coverage[0],remaining:0}],[{...coverage[0],currency:'usd'}]]) assert.throws(()=>normalizeBalances(bad),invalid);
for (const confirmationExceptions of [{count:-1,amount:'1'},{count:0,amount:'1'},{count:1,amount:'0.0000'},
  {count:1,amount:'-0.1'},{count:1,amount:1}]) {
  assert.throws(()=>normalizeBalances([{...coverage[0],confirmationExceptions}]),invalid);
}
assert.equal(normalizeReadiness({...readiness,evidence:{...readiness.evidence,tmBilling:undefined}}).evidence.tmBilling,null);
assert.deepEqual(normalizeReadiness({...readiness,evidence:{...readiness.evidence,tmBilling:{visibleUnconfirmedItems:null}}}).evidence.tmBilling,{visibleUnconfirmedItems:null,beforeRegistration:null});
assert.throws(()=>normalizeReadiness({...readiness,evidence:{...readiness.evidence,tmBilling:{visibleUnconfirmedItems:'0'}}}),invalid);
for(const bad of [{withoutValuation:-1,valuedWithoutRegistration:1},{withoutValuation:0},{withoutValuation:'0',valuedWithoutRegistration:0}])
  assert.throws(()=>normalizeReadiness({...readiness,evidence:{...readiness.evidence,tmBilling:{visibleUnconfirmedItems:0,beforeRegistration:bad}}}),invalid);
const normalizeTmTotals=valuedTotals=>normalizeReadiness({...readiness,evidence:{...readiness.evidence,tmBilling:{
  visibleUnconfirmedItems:0,beforeRegistration:{withoutValuation:1,valuedWithoutRegistration:3,valuedTotals},
}}}).evidence.tmBilling.beforeRegistration.valuedTotals;
const valuedTm=[{currency:'EUR',count:2,amount:'9007199254740993.0001'},{currency:'USD',count:1,amount:'0'}];
assert.deepEqual(normalizeTmTotals(valuedTm),valuedTm);
assert.equal(normalizeTmTotals(undefined),null);
assert.deepEqual(normalizeTmTotals([]),[]);
for(const bad of [[valuedTm[0],valuedTm[0]],[{...valuedTm[0],count:0}],[{...valuedTm[0],amount:'-1'}],
  [{...valuedTm[0],amount:'1.12345'}],[{...valuedTm[0],amount:0}]])
  assert.throws(()=>normalizeTmTotals(bad),invalid);
const normalizeSettlement=milestoneSettlement=>normalizeReadiness({...readiness,evidence:{...readiness.evidence,milestoneSettlement}}).evidence.milestoneSettlement;
const settledMilestone={milestoneId:'synthetic-milestone',engagementId:'synthetic-engagement',engagementCode:'ENG-SYN',code:'MS-SYN',
  reconciled:true,evidence:{currency:'USD',charge:'125.1501',registeredCredits:'-125.1501',confirmedNet:'0',
    missingRegistration:0,pendingConfirmation:0,pendingCorrections:0,correctionsAwaitingRegistration:0}};
const redactedMilestone={...settledMilestone,milestoneId:'synthetic-other-milestone',reconciled:false,evidence:null};
const settlement={acceptedCount:2,reconciledCount:1,unverifiedCount:1,truncated:false,milestones:[redactedMilestone,settledMilestone]};
assert.equal(normalizeSettlement(undefined),null);
assert.deepEqual(normalizeSettlement(settlement),settlement);
const parentRegistration=parentRegistrationModel=>normalizeReadiness({
  ...readiness,evidence:{...readiness.evidence,parentRegistrationModel},
}).evidence.parentRegistrationModel;
assert.equal(parentRegistration(undefined),null);
for(const model of ['fixed_fee','retainer','managed_service']) assert.equal(parentRegistration(model),model);
assert.throws(()=>parentRegistration('time_and_materials'),invalid);
for(const bad of [{acceptedCount:1},{reconciledCount:2},{truncated:true},{milestones:[settledMilestone,settledMilestone]},
  {milestones:[redactedMilestone,{...settledMilestone,evidence:{...settledMilestone.evidence,pendingConfirmation:1}}]},
  {milestones:[redactedMilestone,{...settledMilestone,evidence:{...settledMilestone.evidence,confirmedNet:0}}]}])
  assert.throws(()=>normalizeSettlement({...settlement,...bad}),invalid);
for(const malformed of [[],{RETAINER_PERIOD:'0'},{MANAGED_SERVICE_PERIOD:-1}])
  assert.throws(()=>normalizeReadiness({...readiness,evidence:{...readiness.evidence,unconfirmedContractItems:malformed}}),invalid);
for (const delta of [{asOf: '2026-02-30'}, {closure: {...closure, available: true}}, {limits: {...workspace.limits, pageSize: 201}}, {contracts: [contract,contract]}, {projects: Array(201).fill(project)}, {engagements: [{...engagement, lifecycle: {...event, effectiveOn: '2027-01-01'}}]}, {projects: [{...project, lifecycle: null}]}, {choices: {...workspace.choices, owners: [{id: '', name: 'Synthetic'}]}}])
  assert.throws(() => normalizeWorkspace({...workspace, ...delta}), invalid);
for (const key of ['contracts','engagements','projects','legacyProjects','owners']) {const value = clone(workspace);delete value.limits.truncated[key];assert.throws(() => normalizeWorkspace(value), invalid);}
const empty = {...workspace, contracts: [], engagements: [], projects: [], choices: {legacyProjects: [], owners: []}};assert.deepEqual(normalizeWorkspace(empty), empty);
reset();payload = workspace;setScope(otherScope);storage.set('workos_api_token', 'example-lifecycle-session-b');
assert.deepEqual(await api.requestWithContext('GET', operations[0].path, undefined, {scope: {...scope}, token}), workspace);assertRequest(operations[0]);assert.deepEqual(getOrganizationScope(), otherScope);assert.equal(getToken(), 'example-lifecycle-session-b');
assert.deepEqual(localAccesses, [], 'no success, failure, stale read or write path touches browser-local fallback');
console.log('Commercial lifecycle production service passed: exact fields/decimals and allowlists, all reads/transitions/project creation/promotion, independent opt-in lifecycle authority, scope/token/identity/permission/generation races, stale success and 401 session isolation, malformed DTOs and no local fallback.');
