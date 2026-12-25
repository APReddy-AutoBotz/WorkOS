import assert from 'node:assert/strict';

// Exercise the real service and shared transport with production fallback disabled.
process.env.APP_MODE = process.env.VITE_APP_MODE = 'production';
process.env.ALLOW_TEST_FALLBACK = process.env.VITE_ALLOW_TEST_FALLBACK = 'false';
const storage = new Map();
const localAccesses = [];
globalThis.sessionStorage = {getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key)};
const forbidden = (...args) => {localAccesses.push(args);throw new Error('Commercial drafting must not use browser-local records.');};
globalThis.localStorage = {getItem: forbidden, setItem: forbidden, removeItem: forbidden, clear: forbidden};
const events = [];
globalThis.window = {localStorage, location: {pathname: '/commercial-drafting', href: '/commercial-drafting'}, dispatchEvent: event => {events.push(event.type);return true;}};
const {commercialDraftingService: service, captureCommercialDraftingContext: capture, isCommercialDraftingContextCurrent: current,
  normalizeCommercialWorkspace, normalizeCommercialContract, COMMERCIAL_CONTRACT_MODELS, ENGAGEMENT_MODELS} = await import('../src/services/commercialDrafting.ts');
const {api, ApiClientError, getOrganizationScope, getToken, isDemoFallbackAllowed} = await import('../src/services/apiClient.ts');
const {getDefaultPermissionsForRole} = await import('../src/services/permissions.ts');
assert.equal(isDemoFallbackAllowed(), false);
assert.deepEqual(COMMERCIAL_CONTRACT_MODELS, ['time_and_materials','fixed_fee','milestone','retainer','managed_service']);
assert.deepEqual(ENGAGEMENT_MODELS, [...COMMERCIAL_CONTRACT_MODELS, 'internal', 'pre_sales']);
const scope = {organizationId: 'synthetic-org-a', legalEntityId: 'synthetic-legal-a'};
const otherScope = {organizationId: 'synthetic-org-b', legalEntityId: 'synthetic-legal-b'};
const token = 'example-commercial-session-a';
const user = {id: 'synthetic-commercial-operator', employeeId: 'SYN-COMMERCIAL', name: 'Synthetic Commercial Operator', role: 'ProjectManager', permissionRole: 'ProjectManager',
  permissions: ['commercial.contracts.view', 'commercial.contracts.manage']};
const terms = {id: 'term-a-1', version: 1, name: 'Synthetic terms <script>inert</script>', model: 'fixed_fee', startsOn: '2026-01-01', endsOn: '2030-12-31',
  effectiveFrom: '2026-01-01', currency: 'GBP', value: '99999999999999.9999', billingTerms: 'Synthetic quarterly terms', documents: [{name: 'Synthetic SOW', url: 'https://example.test/synthetic-sow.pdf'}]};
const detail = {id: 'contract-a', number: 'SYN-CONTRACT-A', clientId: 'client-a', latestVersion: 1, versions: [terms]};
const summary = {id: detail.id, number: detail.number, clientId: detail.clientId, latestVersion: 1, terms, currentTerms: terms};
const engagement = {id: 'engagement-a', code: 'SYN-ENG-A', name: 'Synthetic delivery', model: 'fixed_fee', ownerId: 'owner-a', startsOn: '2026-01-01', endsOn: '2029-12-31', currency: 'GBP', budget: '25000.0001',
  contractId: 'contract-a', contractVersionId: 'term-a-1', clientId: 'client-a', attributionId: null, status: 'Draft', billable: true, origin: 'manual'};
const po = {id: 'po-a', contractId: 'contract-a', contractVersionId: 'term-a-1', number: 'SYN-PO-A', value: '12345.6700', currency: 'GBP', startsOn: '2026-01-01', endsOn: '2029-12-31', warningThresholdPercent: '75.25', status: 'Draft'};
const milestone = {id: 'milestone-a', engagementId: 'engagement-a', code: 'SYN-MILESTONE-A', name: 'Synthetic draft delivery', dueOn: '2027-06-01', amount: '200.0001', currency: 'GBP', status: 'Draft', billingEligible: false};
const workspace = {asOf: '2026-10-20', contracts: [summary], engagements: [engagement], purchaseOrders: [po], milestones: [milestone],
  choices: {clients: [{id: 'client-a', name: 'Synthetic Client'}], owners: [{id: 'owner-a', name: 'Synthetic Owner'}], attributions: [{id: 'attribution-a', name: 'Synthetic Practice', code: 'SYN-PRACTICE', catalogType: 'business_unit'}]},
  limits: {pageSize: 200, truncated: Object.fromEntries(['contracts','engagements','purchaseOrders','milestones','clients','owners','attributions'].map(key => [key, false]))}, legacyMappings: {totalProjects: 7, mappedProjects: 7}};
const extra = {organizationId: 'forged-org', legalEntityId: 'forged-legal', actorId: 'forged-actor', role: 'Admin', status: 'Active', billable: true, billingEligible: true, createdBy: 'forged-creator', unexpected: 'not-allowed'};
const termsInput = Object.fromEntries(Object.entries(terms).filter(([key]) => !['id','version'].includes(key)));
const contractInput = {...termsInput, number: detail.number, clientId: detail.clientId, reason: 'Synthetic create reason'};
const revisionInput = {...termsInput, effectiveFrom: '2027-01-01', expectedVersion: 1, reason: 'Synthetic future revision'};
const engagementInput = Object.fromEntries(Object.entries({...engagement, reason: 'Synthetic engagement reason'}).filter(([key]) => !['id','status','billable','origin'].includes(key)));
const poInput = Object.fromEntries(Object.entries({...po, reason: 'Synthetic purchase-order reason'}).filter(([key]) => !['id','status'].includes(key)));
const milestoneInput = Object.fromEntries(Object.entries({...milestone, reason: 'Synthetic milestone reason'}).filter(([key]) => !['id','status','billingEligible'].includes(key)));
const prefix = '/api/v1/commercial-drafting';
const operations = [
  {name: 'workspace', method: 'GET', path: `${prefix}/workspace`, result: workspace, run: context => service.getWorkspace(context)},
  {name: 'contract detail', method: 'GET', path: `${prefix}/contracts/contract%2Fa%20%3F`, result: {...detail, id: 'contract/a ?'}, run: context => service.getContract('contract/a ?', context)},
  {name: 'create contract', method: 'POST', path: `${prefix}/contracts`, body: contractInput, result: detail, run: context => service.createContract({...contractInput, ...extra, documents: termsInput.documents.map(item => ({...item, actorId: 'forged-doc-actor'}))}, context)},
  {name: 'append version', method: 'POST', path: `${prefix}/contracts/contract%2Fa%20%3F/versions`, body: revisionInput, result: {...detail, id: 'contract/a ?', latestVersion: 2, versions: [{...terms, id: 'term-a-2', version: 2, effectiveFrom: revisionInput.effectiveFrom}, terms]}, run: context => service.appendContractVersion('contract/a ?', {...revisionInput, ...extra}, context)},
  {name: 'create engagement', method: 'POST', path: `${prefix}/engagements`, body: engagementInput, result: engagement, run: context => service.createEngagement({...engagementInput, ...extra}, context)},
  {name: 'create purchase order', method: 'POST', path: `${prefix}/purchase-orders`, body: poInput, result: po, run: context => service.createPurchaseOrder({...poInput, ...extra}, context)},
  {name: 'create milestone', method: 'POST', path: `${prefix}/milestones`, body: milestoneInput, result: milestone, run: context => service.createMilestone({...milestoneInput, ...extra}, context)},
];
const calls = [];
let payload, status, networkError, malformedJson, gate;
const errorPayload = {error: {code: 'SYNTHETIC_COMMERCIAL_FAILURE', message: 'Synthetic commercial rejection', correlationId: 'synthetic-correlation', operationId: 'synthetic-operation'}};
const setUser = value => storage.set('workos_session', JSON.stringify(value));
const setScope = value => storage.set('workos_organization_scope', JSON.stringify(value));
const snapshot = () => ({values: [...storage], href: window.location.href, events: [...events]});
const reset = () => {storage.clear();setUser(structuredClone(user));setScope(scope);storage.set('workos_api_token', token);calls.length = events.length = 0;
  window.location.href = window.location.pathname;payload = undefined;status = 200;networkError = null;malformedJson = false;gate = null;};
const deferred = () => {let resolve;const promise = new Promise(release => {resolve = release;});return {promise, resolve};};
const denied = error => error instanceof ApiClientError && error.status === 403;
const invalid = error => error instanceof ApiClientError && error.status === 502;
globalThis.fetch = async (url, init = {}) => {
  const call = {url, init: {...init, headers: {...init.headers}}};calls.push(call);
  assert(url.startsWith(prefix), 'commercial service uses direct production API only, never health, demo or legacy fallback');
  const capturedPayload = payload;const capturedStatus = status;const capturedError = networkError;const capturedMalformed = malformedJson;
  if (gate) await gate.promise;
  if (capturedError) throw capturedError;
  return new Response(capturedMalformed ? '{invalid synthetic json' : JSON.stringify(capturedStatus === 200 ? capturedPayload : errorPayload), {status: capturedStatus, headers: {'Content-Type': 'application/json'}});
};
const assertRequest = (operation, expectedScope = scope, expectedToken = token) => {
  assert.equal(calls.length, 1, `${operation.name} has exactly one business request`);
  assert.deepEqual(calls[0], {url: operation.path, init: {method: operation.method, credentials: 'include', headers: {'Content-Type': 'application/json',
    ...(expectedToken ? {Authorization: `Bearer ${expectedToken}`} : {}), 'X-Organization-Id': expectedScope.organizationId, 'X-Legal-Entity-Id': expectedScope.legalEntityId},
    ...(operation.body ? {body: JSON.stringify(operation.body)} : {})}}, `${operation.name} pinned HTTP/body allowlist`);
};

for (const operation of operations) {
  reset();payload = {...operation.result, ignoredServerField: 'stripped'};
  const before = snapshot();const inputBefore = structuredClone(operation.body);
  assert.deepEqual(await operation.run(capture()), operation.result, `${operation.name} exact DTO mapping`);
  assertRequest(operation);assert.deepEqual(operation.body, inputBefore);assert.deepEqual(snapshot(), before, 'reads and saves do not rewrite session, scope or navigation');
  for (const failureStatus of [400,401,403,404,409,422,500,502,503,504]) {
    reset();status = failureStatus;const beforeFailure = snapshot();
    await assert.rejects(operation.run(capture()), error => {assert(error instanceof ApiClientError);assert.equal(error.status, failureStatus);
      assert.equal(error.code, errorPayload.error.code);assert.equal(error.message, errorPayload.error.message);assert.equal(error.correlationId, errorPayload.error.correlationId);assert.equal(error.operationId, errorPayload.error.operationId);return true;});
    assertRequest(operation);assert.deepEqual(snapshot(), beforeFailure, 'scoped HTTP errors including 401 do not clear any current session');
  }
  for (const bad of [null, [], {}, {unexpected: true}]) {reset();payload = bad;await assert.rejects(operation.run(capture()), invalid);assertRequest(operation);}
  reset();malformedJson = true;await assert.rejects(operation.run(capture()), invalid);assertRequest(operation);
  reset();networkError = new TypeError('Synthetic network unavailable');const failure = networkError;
  await assert.rejects(operation.run(capture()), error => error === failure);assertRequest(operation);
  networkError = null;payload = operation.result;assert.deepEqual(await operation.run(capture()), operation.result, 'explicit retry recovers without local fallback');
  for (const invalidate of [() => setScope(null), () => setScope({}), () => setScope({organizationId: scope.organizationId}), () => setScope({organizationId: 42, legalEntityId: scope.legalEntityId}),
    () => setScope({organizationId: ' ', legalEntityId: scope.legalEntityId}), () => setScope({organizationId: scope.organizationId, legalEntityId: []}), () => storage.set('workos_organization_scope', '{invalid'),
    () => setUser(null), () => storage.delete('workos_session'), () => storage.set('workos_session', '{invalid'), () => setUser({...user, permissions: []}), () => setUser({...user, permissions: ['commercial.contracts.manage']})]) {
    reset();invalidate();assert.equal(capture(), null);await assert.rejects(operation.run(null), denied);assert.equal(calls.length, 0, 'missing scope/identity/view permission fails before dispatch');
  }
  reset();await assert.rejects(operation.run(null), denied);assert.equal(calls.length, 0);
  reset();const expired = capture(() => false);await assert.rejects(operation.run(expired), denied);assert.equal(calls.length, 0, 'expired UI lease cannot dispatch');
  reset();setUser({...user, permissions: ['commercial.contracts.view']});payload = operation.result;
  const readOnly = capture();assert(readOnly);assert.equal(readOnly.canManage, false);
  if (operation.method === 'POST') {await assert.rejects(operation.run(readOnly), denied);assert.equal(calls.length, 0, 'explicit view permission never authorizes mutation');}
  else {assert.deepEqual(await operation.run(readOnly), operation.result);assertRequest(operation);}
}

const changes = [
  ['actor', () => setUser({...user, id: 'synthetic-other-actor'})], ['employee identity', () => setUser({...user, employeeId: 'SYN-OTHER'})],
  ['active role', () => setUser({...user, role: 'Admin'})], ['permission role', () => setUser({...user, permissionRole: 'HR'})],
  ['permissions', () => setUser({...user, permissions: [...user.permissions, 'projects.view']})], ['management revoked', () => setUser({...user, permissions: ['commercial.contracts.view']})],
  ['view revoked', () => setUser({...user, permissions: ['commercial.contracts.manage']})], ['token', () => storage.set('workos_api_token', 'example-commercial-session-b')],
  ['token removed', () => storage.delete('workos_api_token')], ['organization', () => setScope({...scope, organizationId: otherScope.organizationId})],
  ['legal entity', () => setScope({...scope, legalEntityId: otherScope.legalEntityId})], ['missing actor', () => setUser(null)], ['missing scope', () => setScope(null)],
];
for (const operation of operations) for (const [reason, change] of changes) {
  reset();const context = capture();assert(context);change();assert.equal(current(context), false, `${reason} invalidates context`);
  await assert.rejects(operation.run(context), denied);assert.equal(calls.length, 0, `${operation.name}: stale ${reason} fails before request`);
  for (const resultStatus of [200,401,409]) {
    reset();payload = operation.result;status = resultStatus;gate = deferred();let owned = true;const captured = capture(() => owned);
    const pending = operation.run(captured);const completion = assert.rejects(pending, resultStatus === 200 ? denied : error => error instanceof ApiClientError && error.status === resultStatus);
    assertRequest(operation);change();owned = false;const replacement = snapshot();gate.resolve();await completion;
    assertRequest(operation);assert.deepEqual(snapshot(), replacement, `${operation.name} late ${resultStatus} cannot publish stale data, redirect, or clear replacement ${reason}`);
  }
}
for (const operation of operations) {
  reset();payload = operation.result;gate = deferred();let owned = true;const context = capture(() => owned);const completion = assert.rejects(operation.run(context), denied);
  owned = false;gate.resolve();await completion;assertRequest(operation);
}
reset();const equivalent = capture();setUser({...user, name: 'Synthetic display changed', permissions: [...user.permissions].reverse()});
setScope({...scope, organizationName: 'Synthetic renamed display'});assert.equal(current(equivalent), true, 'permission order and display-only metadata do not invalidate identity');
reset();storage.delete('workos_api_token');payload = workspace;assert.deepEqual(await service.getWorkspace(capture()), workspace);assertRequest(operations[0], scope, null);

// A search must use the same captured scope and manage authority as its editor.
const ownerPage = {kind: 'owners', items: [{id:'a', name:'Same name', code:null}], next:null};
const search = context => service.findChoices('owners', 'A & B', 'after/one', context);
reset(); payload = ownerPage;
assert.deepEqual(await search(capture()), ownerPage);
assertRequest({name:'choices', method:'GET', path:prefix+'/draft-choices?kind=owners&q=A+%26+B&after=after%2Fone'});
reset(); setUser({...user, permissions:['commercial.contracts.view']});
await assert.rejects(search(capture()), denied); assert.equal(calls.length, 0);
for (const change of [{kind:'clients'}, {next:'a'}, {items:[...ownerPage.items,...ownerPage.items]},
  {items:[{...ownerPage.items[0],email:'private'}]}, {items:[{...ownerPage.items[0],id:'after/one'}]}]) {
  reset(); payload = {...ownerPage,...change};
  await assert.rejects(search(capture()));
}
reset(); payload = ownerPage; gate = deferred();
let editorActive = true;
const pendingChoice = assert.rejects(search(capture(() => editorActive)), denied);
editorActive = false; gate.resolve(); await pendingChoice;
for (const role of ['Admin','HR','CountryDirector','ProjectManager','TeamLead','Employee']) {
  assert(!getDefaultPermissionsForRole(role).includes('commercial.contracts.view'));assert(!getDefaultPermissionsForRole(role).includes('commercial.contracts.manage'));
  reset();setUser({id: 'synthetic-no-explicit-grant', employeeId: 'SYN-NO-GRANT', role});assert.equal(capture(), null, `${role} defaults never grant commercial access`);
}

// Requested-ID and optimistic-concurrency response checks cannot accept another record.
for (const operation of operations.filter(item => ['contract detail','append version'].includes(item.name))) {
  reset();payload = {...operation.result, id: 'contract-foreign'};await assert.rejects(operation.run(capture()), invalid);assertRequest(operation);
}
reset();payload = {...detail, id: 'contract/a ?'};await assert.rejects(operations.find(item => item.name === 'append version').run(capture()), invalid);

// Full DTOs preserve decimal strings and explicit false/null values, stripping metadata rather than inventing defaults.
reset();assert.deepEqual(normalizeCommercialWorkspace({...workspace, ignored: true}), workspace);assert.deepEqual(normalizeCommercialContract({...detail, status: 'Draft', ignored: true}), detail);
const clone = value => structuredClone(value);
const credentialedDocument = new URL('https://example.test/file');credentialedDocument.username = 'example-user';credentialedDocument.password = 'example-password';
const badWorkspace = [null, [], {}, {...workspace, asOf: '2026-02-30'}, {...workspace, asOf: '2026-10-20T00:00:00.000Z'},
  ...['contracts','engagements','purchaseOrders','milestones'].flatMap(key => [null, {}, [null], [[]]].map(value => ({...workspace, [key]: value}))),
  ...['clients','owners','attributions'].flatMap(key => [null, {}, [{id: '', name: 'Synthetic'}]].map(value => ({...workspace, choices: {...workspace.choices, [key]: value}}))),
  {...workspace, limits: {...workspace.limits, pageSize: 199}}, {...workspace, limits: {...workspace.limits, pageSize: 0}}, {...workspace, limits: {...workspace.limits, pageSize: '200'}},
  {...workspace, limits: {...workspace.limits, truncated: {...workspace.limits.truncated, contracts: 'false'}}},
  {...workspace, legacyMappings: {totalProjects: 0, mappedProjects: 1}}, {...workspace, legacyMappings: {totalProjects: -1, mappedProjects: 0}}, {...workspace, legacyMappings: {totalProjects: 7.5, mappedProjects: 7}}];
for (const key of ['contracts','engagements','purchaseOrders','milestones']) badWorkspace.push({...workspace, [key]: Array.from({length: 201}, () => workspace[key][0])});
for (const key of ['clients','owners','attributions']) badWorkspace.push({...workspace, choices: {...workspace.choices, [key]: Array.from({length: 201}, () => workspace.choices[key][0])}});
badWorkspace.push({...workspace, contracts: [{...summary, latestVersion: 2}]}, {...workspace, choices: {...workspace.choices, attributions: [{...workspace.choices.attributions[0], catalogType: 'department'}]}});
for (const value of badWorkspace) assert.throws(() => normalizeCommercialWorkspace(value), invalid);
for (const [key, badValues] of Object.entries({id: [null, '', 1], version: [0, 1.5, '1'], name: ['', null], model: ['internal', 'unknown'], startsOn: ['2026-02-30', '2026-01-01T00:00:00.000Z'], endsOn: ['bad-date'], effectiveFrom: [undefined],
  currency: ['gbp', 'GB', 100], value: [0, 100.2, '-1', '1.00001', '1e3', '100000000000000.00'], billingTerms: [null, 42], documents: [null, {}, [{name: 'Synthetic', url: 'http://example.test/file'}], Array.from({length:11}, () => ({name: 'Synthetic', url: 'https://example.test/file'})), [{name: 'Synthetic', url: 'javascript:alert(1)'}], [{name: 'Synthetic', url: credentialedDocument.href}], [{name: '', url: 'https://example.test/file'}]]})) {
  for (const bad of badValues) {const value = {...detail, versions: [{...terms, [key]: bad}]};assert.throws(() => normalizeCommercialContract(value), invalid, `invalid terms ${key}`);}
}
for (const value of [null, {}, [], {...detail, versions: []}, {...detail, latestVersion: 2}, {...detail, versions: [terms, terms]}, {...detail, latestVersion: '1'}, {...detail, clientId: ''}]) assert.throws(() => normalizeCommercialContract(value), invalid);
for (const [collection, delta] of [
  ['engagements', {status: 'Active'}], ['engagements', {billable: 'true'}], ['engagements', {budget: 0}], ['engagements', {contractId: undefined}], ['engagements', {model: 'unknown'}], ['engagements', {origin: 'legacy'}], ['engagements', {model: 'internal', billable: true}],
  ['purchaseOrders', {status: 'Approved'}], ['purchaseOrders', {warningThresholdPercent: '100.01'}], ['purchaseOrders', {warningThresholdPercent: 90}], ['purchaseOrders', {value: 'NaN'}],
  ['milestones', {status: 'Accepted'}], ['milestones', {billingEligible: true}], ['milestones', {amount: 200}], ['milestones', {dueOn: '2027-02-30'}],
]) {const value = clone(workspace);value[collection][0] = {...value[collection][0], ...delta};assert.throws(() => normalizeCommercialWorkspace(value), invalid, `${collection} malformed response cannot invent approved/billable state`);}
for (const model of ENGAGEMENT_MODELS) {const value = clone(workspace);value.engagements[0].model = model;if (['internal','pre_sales'].includes(model)) Object.assign(value.engagements[0], {billable: false, contractId: null, contractVersionId: null, clientId: null, attributionId: 'attribution-a'});assert.equal(normalizeCommercialWorkspace(value).engagements[0].model, model);}
const empty = {...workspace, contracts: [], engagements: [], purchaseOrders: [], milestones: [], choices: {clients: [], owners: [], attributions: []}, legacyMappings: {totalProjects: 0, mappedProjects: 0}};
assert.deepEqual(normalizeCommercialWorkspace(empty), empty);
const future = {...workspace, contracts: [{...summary, currentTerms: null}]};assert.equal(normalizeCommercialWorkspace(future).contracts[0].currentTerms, null, 'future-only terms do not become current implicitly');

// Each recipient policy save must acknowledge the new version and every public setting.
const manager = {userId:crypto.randomUUID(), role:'Manager'};
const finance = {userId:crypto.randomUUID(), role:'Finance'};
const notice = {manager, finance, effectiveFrom:'2026-11-05', locale:'en-GB', title:'Budget warning', body:'Check this threshold.'};
const change = {...notice, expectedVersion:2, reason:'Synthetic recipient revision'};
const latestNotice = {...notice, id:crypto.randomUUID(), version:3};
for (const [grant, source, run] of [
  ['commercial.fixed_fee_risk.configure', 'engagementId', (ctx, cmd) => service.riskNoticePolicy('target',ctx,cmd)],
  ['commercial.service_margin_risk.configure', 'engagementId', (ctx, cmd) => service.riskNoticePolicy('target',ctx,cmd,'managed_service')],
  ['commercial.po_risk.configure', 'orderId', (ctx, cmd) => service.poRiskNoticePolicy('target',ctx,cmd)],
  ['commercial.retainer_risk.configure', 'versionId', (ctx, cmd) => service.retainerNoticePolicy('target',ctx,cmd)],
]) {
  reset();
  assert.throws(() => run(capture(),change));
  assert.equal(calls.length,0);
  setUser({...user,permissions:[...user.permissions,grant]});
  payload = {[source]:'target',latest:null};
  assert.equal((await run(capture())).latest,null);
  for (const patch of [null, {version:2}, {version:4}, {manager:finance}, {finance:manager},
    {manager:{...manager,role:'Changed'}}, {finance:{...finance,role:'Changed'}}, {effectiveFrom:'2026-11-06'},
    {locale:'fr'}, {body:'Other text'}, {title:'Other title'}, {title:' Budget warning '},
    {finance:{...finance,role:'Finance '}}, {actor:'unrequested'}]) {
    payload = {[source]:'target',latest:patch && {...latestNotice,...patch}};
    const before = calls.length;
    await assert.rejects(run(capture(),change), invalid, grant + ' mismatched policy');
    assert.equal(calls.length,before+1,'no automatic retry');
  }
  payload = {[source]:'other',latest:latestNotice};
  await assert.rejects(run(capture(),change), invalid);
  payload = {[source]:'target',latest:latestNotice};
  const normalized = {...change,manager:{userId:manager.userId.toUpperCase(),role:' Manager '},title:' Budget warning '};
  assert.deepEqual((await run(capture(),normalized)).latest,latestNotice);
  const before = calls.length;
  await assert.rejects(async () => run(capture(),{...change,actorId:'unexpected'}));
  assert.equal(calls.length,before);
  gate=deferred();
  const completion=assert.rejects(run(capture(),change),denied);
  setScope(otherScope);
  gate.resolve();
  await completion;
}

// The delivery summary and its retained attempt evidence must describe the same outcome.
const deliveredAt = '2026-11-05T09:45:00.000Z';
const failure = 'RECIPIENTS_UNAVAILABLE';
const delivered = {attempts:2, deliveredAt, failure:null, nextAttempt:null, history:[
  {attempt:2, at:deliveredAt, failure:null}, {attempt:1, at:'2026-11-05T09:44:00.000Z', failure},
]};
const budgetEvent = {metric:'effort', through:'2026-11-05', sourceAmendmentId:'approved-terms'};
const scan = {scanDate:budgetEvent.through, scanFailure:null};
for (const [grant, run, envelope, source] of [
  ['commercial.fixed_fee_risk.configure', ctx=>service.riskDeliveryStatus('target',ctx),
    {engagementId:'target',scan}, budgetEvent],
  ['commercial.service_margin_risk.configure', ctx=>service.riskDeliveryStatus('target',ctx,'managed_service'),
    {engagementId:'target',scan:null}, {...budgetEvent,metric:'margin',marginVersionId:crypto.randomUUID(),through:'2026-11-30'}],
  ['commercial.po_risk.configure', ctx=>service.purchaseOrderDeliveryStatus('target',ctx),
    {orderId:'target'}, {id:crypto.randomUUID(),kind:'expiry',basis:'expiry_date',riskDate:budgetEvent.through}],
  ['commercial.retainer_risk.configure', ctx=>service.retainerDeliveryStatus('target',ctx),
    {versionId:'target',scanFailure:null}, {id:crypto.randomUUID(),kind:'expiry',startsOn:'2026-11-01',endsOn:'2026-11-30'}],
]) {
  reset();
  assert.throws(() => run(capture()));
  assert.equal(calls.length,0);
  setUser({...user,permissions:[...user.permissions,grant]});
  const event = {...source,...delivered};
  const pending = {...source,attempts:0,deliveredAt:null,nextAttempt:deliveredAt,failure:null,history:[]};
  const failed = {...pending,attempts:1,failure,history:[delivered.history[1]]};
  const retried = {...failed,attempts:7,history:[7,6,5,4,3].map(attempt=>({...failed.history[0],attempt}))};
  for (const row of [event,pending,failed,retried]) {
    payload = {...envelope,events:[row]};
    assert.deepEqual(await run(capture()),payload);
  }
  for (const row of [{...retried,history:retried.history.concat({...failed.history[0],attempt:2})},
    {...retried,history:retried.history.filter(item=>item.attempt!==5)},
    {...event,failure}, {...event,nextAttempt:deliveredAt}, {...event,attempts:0},
    {...event,history:[{...delivered.history[0],failure}]}, {...event,history:delivered.history.slice(1)},
    {...event,history:[...delivered.history,delivered.history[1]]},
    {...event,history:[delivered.history[0],{...delivered.history[1],failure:null}]},
    {...failed,failure:null}, {...failed,nextAttempt:null}, {...pending,failure},
    {...pending,nextAttempt:null}]) {
    payload = {...envelope,events:[row]};
    await assert.rejects(run(capture()),invalid,grant+' inconsistent attempt evidence');
  }
  payload = {...envelope,events:[event,event]};
  await assert.rejects(run(capture()),invalid,grant+' duplicate alert');
  payload = {...envelope,events:Array.from({length:21},()=>({...event,id:crypto.randomUUID()}))};
  await assert.rejects(run(capture()),invalid,grant+' oversized delivery history');
  if (source.metric === 'effort') {
    // Migration 109 enabled recording without inventing history for older fixed-fee sends.
    payload = {...envelope,events:[{...event,history:[]},{...event,metric:'laborCost',history:delivered.history.slice(0,1)}]};
    assert.deepEqual(await run(capture()),payload);
  } else {
    payload = {...envelope,events:[{...event,history:[]}]};
    await assert.rejects(run(capture()),invalid,grant+' missing history');
  }
  if (source.metric === 'margin') {
    payload = {...envelope,scan,events:[]};
    await assert.rejects(run(capture()),invalid);
  }
  if (envelope.orderId) {
    payload = {...envelope,events:[{...event,basis:'commitment'}]};
    await assert.rejects(run(capture()),invalid);
  }
  if (envelope.versionId) {
    payload = {...envelope,events:[{...event,endsOn:'2026-10-31'}]};
    await assert.rejects(run(capture()),invalid);
  }
  assert.ok(calls.every(call => call.init.method === 'GET'));
}

// A service policy is engagement-specific, effective-dated and independent of billing.
reset();
setUser({...user,permissions:[...user.permissions,'commercial.service_units.policy']});
const serviceChange = {previousId:crypto.randomUUID(),profile:'approved_period',effectiveFrom:'2026-11-30',
  precision:0,reason:'Synthetic whole amount decision'};
const serviceSaved = {engagementId:'target',id:crypto.randomUUID(),profile:serviceChange.profile,
  effectiveFrom:serviceChange.effectiveFrom,precision:0,reason:serviceChange.reason,ownerId:crypto.randomUUID()};
const schedule = (command=serviceChange)=>service.setServicePolicy('target', command, capture());
const readPolicy = ()=>service.servicePolicy('target',capture());
for (const patch of [{profile:'accepted_unit'}, {profile:'disabled',precision:null}, {engagementId:'other'},
  {precision:1}, {effectiveFrom:'2026-12-01'}, {id:serviceChange.previousId}, {reason:'Different decision'},
  {reason:' '+serviceChange.reason}, {precision:null}, {ownerId:''}, {unexpected:true}]) {
  payload = {...serviceSaved,...patch};
  const before=calls.length;
  await assert.rejects(schedule(),invalid,'mismatched service policy');
  assert.equal(calls.length,before+1,'policy changes cannot retry automatically');
}
payload=serviceSaved;
assert.deepEqual(await schedule({...serviceChange,reason:' '+serviceChange.reason+' '}),serviceSaved);
assert.deepEqual(JSON.parse(calls.at(-1).init.body),serviceChange);
for (const patch of [{profile:'disabled'}, {precision:null}, {precision:5}, {precision:0.5},
  {reason:'   '}, {effectiveFrom:'2026-02-30'}, {actor:serviceSaved.ownerId}]) {
  const before=calls.length;
  await assert.rejects(async()=>schedule({...serviceChange,...patch}));
  assert.equal(calls.length,before,'refuse an invalid service policy locally');
}
const planned = {...serviceSaved,id:crypto.randomUUID(),effectiveFrom:'2027-01-01',profile:'disabled',precision:null};
const currentSchedule={engagementId:'target',asOf:serviceSaved.effectiveFrom,latest:serviceSaved,effective:serviceSaved};
for (const patch of [{},{effective:null,latest:null},{latest:planned},{latest:planned,effective:null}]) {
  payload={...currentSchedule,...patch};
  assert.deepEqual(await readPolicy(),payload);
}
for (const patch of [{engagementId:'wrong'},{latest:null},{latest:planned,effective:planned},
  {effective:null},{latest:{...serviceSaved,precision:3}},{latest:{...planned,engagementId:'other'}},
  {latest:{...planned,id:serviceSaved.id}},{asOf:'2026-11-29'},{asOf:'invalid'}]) {
  payload={...currentSchedule,...patch};
  await assert.rejects(readPolicy(),invalid,'inconsistent service policy schedule');
}
gate=deferred();
payload=serviceSaved;
const staleSchedule=assert.rejects(schedule(),denied);
setScope(otherScope);
gate.resolve();
await staleSchedule;
reset();
assert.throws(readPolicy);
assert.throws(()=>schedule());
assert.equal(calls.length,0,'no service policy access without its own grant');

const source = {engagementId:'target',versionId:terms.id,reviewId:crypto.randomUUID(),currency:'GBP',
  evidenceId:crypto.randomUUID(),serviceDate:'2026-12-01',quantity:'1.25',unitPrice:'120.0123'};
const selectedPolicy = {...serviceSaved,profile:'accepted_unit',precision:2};
const unitReceipt = {...source,id:crypto.randomUUID(),policyId:selectedPolicy.id,amount:'150.02'};
const periodSource={engagementId:source.engagementId,reviewId:crypto.randomUUID(),versionId:terms.id,currency:'GBP',
  endsOn:'2026-12-01',sourceAmount:'100.0250'};
const periodPolicy={...serviceSaved,precision:2};
const periodReceipt={...periodSource,id:crypto.randomUUID(),sourceAmount:'100.025',policyId:periodPolicy.id,amount:'100.03'};
for (const [item,policy,receipt,grant,wrongGrant,changes] of [
  [source,selectedPolicy,unitReceipt,'commercial.service_units.value','commercial.service_periods.value',
    [{evidenceId:crypto.randomUUID()},{quantity:'1.24'},{unitPrice:'120.0124'},{serviceDate:'2026-12-02'},{amount:'150.00'}]],
  [periodSource,periodPolicy,periodReceipt,'commercial.service_periods.value','commercial.service_units.value',
    [{endsOn:'2026-12-02'},{sourceAmount:'100.024'},{amount:'100.02'}]],
]) {
  reset();
  const inspect=()=>service.inspectServiceValue(item,capture());
  const record=(choice=policy)=>service.recordServiceValue(item,choice,capture());
  setUser({...user,permissions:['commercial.contracts.view',wrongGrant]});
  assert.throws(inspect,denied);
  assert.throws(()=>record(),denied);
  assert.equal(calls.length,0);
  setUser({...user,permissions:['commercial.contracts.view',grant]});
  for (const patch of [{reviewId:crypto.randomUUID()},{versionId:'another'},{currency:'USD'},{engagementId:'another'},
    {id:'bad'},{policyId:crypto.randomUUID()},{amount:'0'},{amount:'-1.00'},{amount:receipt.amount+'0'},...changes]) {
    payload={policy,valuation:{...receipt,...patch}};
    await assert.rejects(inspect(),invalid,'mismatched valuation on read');
    payload=payload.valuation;
    const before=calls.length;
    await assert.rejects(record(),invalid,'mismatched record acknowledgement');
    assert.equal(calls.length,before+1);
  }
  for (const patch of [{profile:'disabled',precision:null},{effectiveFrom:'2026-12-02'},{engagementId:'another'},
    {profile:policy.profile==='accepted_unit'?'approved_period':'accepted_unit'}]) {
    payload={policy:{...policy,...patch},valuation:receipt};
    await assert.rejects(inspect(),invalid);
    const before=calls.length;
    assert.throws(()=>record(payload.policy),invalid);
    assert.equal(calls.length,before);
  }
  payload={policy:null,valuation:receipt};
  await assert.rejects(inspect(),invalid);
  payload={policy:{...policy,effectiveFrom:'2026-12-02'},valuation:null};
  await assert.rejects(inspect(),invalid);
  payload={policy:null,valuation:null};
  assert.deepEqual(await inspect(),payload);
  payload={policy,valuation:receipt};
  assert.deepEqual(await inspect(),payload);
  payload=receipt;
  assert.deepEqual(await record(),receipt);
  assert.deepEqual(JSON.parse(calls.at(-1).init.body),'evidenceId' in item?
    {policyId:policy.id,reviewId:item.reviewId}:{policyId:policy.id});
  gate=deferred();
  const staleReceipt=assert.rejects(record(),denied);
  setScope(otherScope);
  gate.resolve();
  await staleReceipt;
}
reset();
setUser({...user,permissions:['commercial.contracts.view','commercial.service_periods.value']});
for (const [sourceAmount,amount] of [['0.0004','0'],['0.5000','1'],['99999999999999.9999','100000000000000']]) {
  payload={...periodReceipt,sourceAmount,amount};
  assert.deepEqual(await service.recordServiceValue({...periodSource,sourceAmount},serviceSaved,capture()),payload);
}

// The shared explicit-context transport remains pinned even if global state is already different.
reset();payload = workspace;setScope(otherScope);storage.set('workos_api_token', 'example-commercial-session-b');
assert.deepEqual(await api.requestWithContext('GET', operations[0].path, undefined, {scope: {...scope}, token}), workspace);assertRequest(operations[0]);
assert.deepEqual(getOrganizationScope(), otherScope);assert.equal(getToken(), 'example-commercial-session-b');
assert.deepEqual(localAccesses, [], 'no successful/error/read/write path accesses browser-local fallback records');
console.log('Commercial drafting production service passed: exact DTO/decimal mapping and strict command allowlists; seven drafting operations, four notice policies and delivery histories, effective-dated service valuation schedules and verified unit and period receipts; fail-closed permission/identity/scope/token/generation races; stale-read/save rejection; current/replacement 401 session isolation; opt-in grants; malformed responses and no local fallback.');
