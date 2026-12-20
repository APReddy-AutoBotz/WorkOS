import assert from 'node:assert/strict';
// Hosted browser CI owns execution. Do not launch locally or bypass restrictions.
const {chromium} = await import(process.env.WORKOS_PLAYWRIGHT_MODULE || 'playwright');
const baseUrl = process.env.WORKOS_BROWSER_BASE_URL || 'http://127.0.0.1:4177';
const browser = await chromium.launch({headless: true, ...(process.env.WORKOS_CHROMIUM_PATH ? {executablePath: process.env.WORKOS_CHROMIUM_PATH} : {})});
// Keep the context alive while Chromium decides whether a tab can close.
const context = await browser.newContext({viewport: {width: 1100, height: 900}});
const page = await context.newPage();
page.setDefaultTimeout(10000);
// Vite document/module loading is harness setup. Keep business interactions on
// the 10-second deadline while allowing the same cold-navigation budget as the
// accepted real import journey on slower local and CI machines.
page.setDefaultNavigationTimeout(60000);
const errors = [], unexpectedApi = [], unexpectedRemote = [], allCalls = [], allUnexpected = [];let downloads = 0;
page.on('pageerror', error => errors.push(error.message));page.on('download', () => downloads++);
page.on('request', request => {if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== new URL(baseUrl).origin) unexpectedRemote.push(request.url());});
await page.route('**/api/**', route => {unexpectedApi.push({url: route.request().url(), method: route.request().method()});return route.abort();});
const today = new Date().toISOString().slice(0, 10);
const future = new Date(Date.now() + 86400000 * 30).toISOString().slice(0, 10);
const hostile = '<script>window.syntheticCommercialExecuted=true</script><img src=x onerror=alert(1)>';
const terms = {id: 'term-a-1', version: 1, name: `Synthetic contract ${hostile}`, model: 'fixed_fee', startsOn: '2020-01-01', endsOn: '2099-12-31', effectiveFrom: '2020-01-01', currency: 'GBP', value: '10000.2500', billingTerms: `Synthetic invoice terms ${hostile}`, documents: [{name: `Synthetic SOW ${hostile}`, url: 'https://example.test/synthetic-sow.pdf'}]};
const detail = {id: 'contract-a', number: 'SYN-CONTRACT-A', clientId: 'client-a', latestVersion: 1, versions: [terms]};
const summary = {id: detail.id, number: detail.number, clientId: detail.clientId, latestVersion: 1, terms, currentTerms: terms};
const engagement = {id: 'engagement-a', code: 'SYN-ENG-A', name: `Synthetic engagement ${hostile}`, model: 'fixed_fee', ownerId: 'owner-a', startsOn: '2020-01-01', endsOn: '2099-12-31', currency: 'GBP', budget: '5000.0001', contractId: 'contract-a', contractVersionId: 'term-a-1', clientId: 'client-a', attributionId: null, status: 'Draft', billable: true, origin: 'manual'};
const workspace = (overrides = {}) => ({asOf: today, contracts: [summary], engagements: [engagement], purchaseOrders: [], milestones: [], choices: {clients: [{id: 'client-a', name: 'Synthetic Client'}], owners: [{id: 'owner-a', name: 'Synthetic Owner'}], attributions: [{id: 'attribution-a', name: 'Synthetic Practice', code: 'SYN-PRACTICE', catalogType: 'business_unit'}]}, limits: {pageSize: 200, truncated: Object.fromEntries(['contracts','engagements','purchaseOrders','milestones','clients','owners','attributions'].map(key => [key, false]))}, legacyMappings: {totalProjects: 1, mappedProjects: 1}, ...overrides});
const empty = () => workspace({contracts: [], engagements: []});
const button = name => page.getByRole('button', {name, exact: true});
const form = name => page.getByRole('form', {name, exact: true});
const history = () => page.getByRole('region', {name: 'Contract version history', exact: true});
const calls = () => page.evaluate(() => window.commercialHarness.calls);
const flush = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const lastId = async () => Math.max(0, ...(await calls()).map(call => call.id));
const pending = async (kind, after = 0) => {await page.waitForFunction(({kind, after}) => window.commercialHarness.pending.some(call => call.kind === kind && call.id > after), {kind, after});return page.evaluate(({kind, after}) => {const {id, url, method, headers, credentials, body} = window.commercialHarness.pending.find(call => call.kind === kind && call.id > after);return {id, url, method, headers, credentials, body};}, {kind, after});};
const settle = (request, result, status) => page.evaluate(({id, result, status}) => window.commercialHarness.settle(id, result, status), {id: request.id, result, status});
const assertOwned = (request, scope = {organizationId: 'org-a', legalEntityId: 'legal-a'}, token = 'example-commercial-token-a') => {assert.equal(request.credentials, 'include');assert.deepEqual(request.headers, {'authorization': `Bearer ${token}`, 'content-type': 'application/json', 'x-organization-id': scope.organizationId, 'x-legal-entity-id': scope.legalEntityId});};
const collect = async () => {const prior = await page.evaluate(() => window.commercialHarness ? {calls: window.commercialHarness.calls, unexpected: window.commercialHarness.unexpectedFetches} : null);if (prior) {allCalls.push(...prior.calls);allUnexpected.push(...prior.unexpected);}};
const open = async (params = '') => {await collect();await page.goto(`${baseUrl}/tests/fixtures/commercial-drafting.html${params}`);await page.getByRole('heading', {name: 'Commercial drafting', exact: true}).waitFor();};
const ready = async () => page.getByRole('region', {name: 'Contracts and SOWs', exact: true}).waitFor();
const boot = async (data = workspace(), params = '') => {await open(params);const request = await pending('workspace');assertOwned(request);assert.equal(request.method, 'GET');assert.equal(request.body, null);await settle(request, data);await ready();return request;};
const capture = (label, name) => page.evaluate(({label, name}) => window.commercialHarness.capture(label, name), {label, name});
const invoke = labels => page.evaluate(labels => window.commercialHarness.invoke(labels), labels);
const noDispatch = async (before, reason) => {await flush();assert.deepEqual(await calls(), before, reason);};
const blocked = async () => {await page.getByRole('alert').getByText('Scope or access changed.', {exact: false}).waitFor();assert.equal(await page.getByRole('region', {name: 'Contracts and SOWs', exact: true}).count(), 0);assert.equal(await page.locator('form').count(), 0);};
const noPrivate = async () => {const text = await page.locator('body').innerText();assert(!text.includes('synthetic-private'));assert(!text.includes('/internal/provider'));};
const fill = async (target, fields) => {for (const [label, value] of Object.entries(fields)) await target.getByLabel(label, {exact: true}).fill(value);};
const startContract = async () => {await button('New contract / SOW').click();const target = form('New contract / SOW');await fill(target, {'Contract / SOW number': 'SYN-NEW-CONTRACT', 'Contract name': `Synthetic new ${hostile}`, 'Starts on': '2020-01-01', 'Ends on': '2099-12-31', 'Terms effective from': '2020-01-01', 'Currency (ISO code)': 'GBP', 'Contract value (decimal)': '99999999999999.9999', 'Billing terms': `Synthetic safe text ${hostile}`, 'Reason for creation / revision': 'Synthetic creation reason'});await target.getByLabel('Client', {exact: true}).selectOption('client-a');await target.getByLabel('Commercial model', {exact: true}).selectOption('fixed_fee');return target;};
const chooseContract = async target => {const after = await lastId();await target.getByLabel('Contract / SOW', {exact: true}).selectOption('contract-a');const request = await pending('contract', after);assertOwned(request);await settle(request, detail);await history().getByRole('heading', {name: detail.number, exact: true}).waitFor();assert.equal(await target.getByLabel('Pinned contract version', {exact: true}).inputValue(), 'term-a-1');};
const create = async (kind, result, updated) => {const after = await lastId();await button('Save draft').click();const request = await pending(kind, after);assertOwned(request);assert.equal(request.method, 'POST');await settle(request, result);const refresh = await pending('workspace', request.id);assert.equal(refresh.method, 'GET');await settle(refresh, updated);await ready();await page.getByRole('status').getByText('Draft saved. Server records refreshed.', {exact: true}).waitFor();return request;};
const review = page.getByRole('dialog', {name: 'Discard commercial draft?'});
const warnsOnExit = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', {cancelable:true})));
const confirmDiscard = async () => {
  await button('Discard draft').click();
  await review.getByRole('button', {name:'Discard changes', exact:true}).click();
};
const departure = page.getByRole('dialog', {name:'Leave commercial drafting?'});
const leaveEditor = page.getByRole('link', {name:'Leave editor'});
const stayHere = departure.getByRole('button', {name:'Keep editing'});
const leaveNow = departure.getByRole('button', {name:'Discard edits and leave'});
const previousPage = () => page.evaluate(() => window.history.back());
const nextPage = () => page.evaluate(() => window.history.forward());
try {
  await boot();
  const editorUrl = page.url();
  const directory=page.getByRole('navigation',{name:'Commercial workspace sections'});
  const firstDraft=button('New contract / SOW');
  const draftTop=await firstDraft.evaluate(el=>el.getBoundingClientRect().top);
  if(process.env.WORKOS_BROWSER_SCREENSHOT) await page.screenshot({path:process.env.WORKOS_BROWSER_SCREENSHOT});
  assert.ok(draftTop>=0 && draftTop+44<=900,'Draft controls below first viewport at '+draftTop);
  await directory.waitFor();
  const jump=async (name,label)=>{
    const before=await calls();
    const url=page.url();
    const navButton=directory.getByRole('button',{name,exact:true});
    await navButton.press('Enter');
    const target=page.getByRole('region',{name:label,exact:true});
    assert.equal(await target.evaluate(el=>el===document.activeElement),true,label);
    assert.equal(await navButton.getAttribute('aria-controls'),await target.getAttribute('id'));
    assert.equal(page.url(),url);
    assert.deepEqual(await calls(),before);
  };
  await jump('Go to contracts','Contracts and SOWs');
  await jump('Go to engagements','Engagements drafts');
  await jump('Go to purchase orders','Purchase order drafts');
  await jump('Go to milestones','Draft milestones');
  await jump('Go to contract history','Contract version history');
  assert.equal(await directory.getByRole('button',{name:/invoice|reconciliation/i}).count(),0);
  await firstDraft.click();
  const newEditor=page.getByRole('region',{name:'Commercial draft editor',exact:true});
  await newEditor.waitFor();
  assert.ok(await newEditor.evaluate(el=>el===document.activeElement && el.getBoundingClientRect().top<innerHeight));
  const contractName = form('New contract / SOW').getByLabel('Contract name', {exact:true});
  await contractName.fill('Synthetic local agreement');
  assert.ok(await contractName.evaluate(el=>el===document.activeElement));
  const cleanReads = await calls();
  await jump('Go to contracts','Contracts and SOWs');
  await jump('Return to draft','Commercial draft editor');
  assert.equal(await contractName.inputValue(),'Synthetic local agreement');
  assert.equal(await departure.count(),0);
  assert.equal(await warnsOnExit(),true);
  await leaveEditor.press('Enter');
  await flush();
  assert.equal(await departure.count(), 1, 'following a link must preserve unsaved commercial terms for review');
  await stayHere.waitFor();
  assert.equal(await stayHere.evaluate(el => document.activeElement === el), true);
  await capture('retired-leave', 'Discard edits and leave');
  await page.keyboard.press('Escape');
  await departure.waitFor({state:'detached'});
  assert.equal(await leaveEditor.evaluate(el => document.activeElement === el), true);
  assert.equal(await contractName.inputValue(), 'Synthetic local agreement');
  await page.getByRole('link', {name:'Jump to history'}).click();
  await page.waitForURL(editorUrl + '#history');
  assert.equal(await departure.count(), 0);
  await leaveEditor.click();
  await stayHere.waitFor();
  await invoke(['retired-leave']);
  await stayHere.click();
  assert.equal(await contractName.inputValue(), 'Synthetic local agreement');
  await noDispatch(cleanReads, 'navigation cannot submit an unfinished contract');
  await leaveEditor.click();
  await leaveNow.click();
  await page.waitForURL(baseUrl + '/draft-preview');
  await previousPage();
  await page.waitForURL(editorUrl + '#history');
  const returnRead = await pending('workspace', cleanReads.at(-1).id);
  await settle(returnRead, workspace());
  await ready();
  assert.equal(await page.locator('form').count(), 0, 'immediate Back must not restore discarded drafts');
  await button('New purchase order').click();
  const orderNumber = form('New purchase order').getByLabel('Purchase order number');
  await orderNumber.fill('LOCAL-PO');
  await nextPage();
  await stayHere.click();
  await page.waitForURL(editorUrl + '#history');
  assert.equal(await orderNumber.inputValue(), 'LOCAL-PO');
  await orderNumber.fill('');
  await nextPage();
  await page.waitForURL(baseUrl + '/draft-preview');
  const previousRead = await lastId();
  await page.getByRole('link', {name:'Return to drafts'}).click();
  await settle(await pending('workspace', previousRead), workspace());
  await ready();
  await button('New purchase order').click();
  await orderNumber.fill('SECOND-PO');
  await previousPage();
  await stayHere.click();
  await page.waitForURL(editorUrl);
  assert.equal(await orderNumber.inputValue(), 'SECOND-PO');
  await button('Discard draft').click();
  await review.waitFor();
  const rollback = page.waitForURL(baseUrl + '/draft-preview');
  await previousPage();
  await rollback;
  await page.waitForURL(editorUrl);
  await flush();
  assert.equal(await page.locator('dialog[open]').count(), 1, 'browser history cannot stack a second review');
  await review.getByRole('button', {name:'Keep editing'}).click();
  assert.equal(await orderNumber.inputValue(), 'SECOND-PO');
  await previousPage();
  await leaveNow.click();
  await page.waitForURL(baseUrl + '/draft-preview');
  assert((await calls()).every(call => call.method === 'GET'));

  await boot();
  await button('New contract / SOW').click();
  const nameField = form('New contract / SOW').getByLabel('Contract name', {exact:true});
  await nameField.fill('Synthetic local terms');
  const originCalls = await calls();
  await capture('early-submit', 'submit');
  await capture('early-reload', 'Reload workspace');
  await button('New purchase order').focus();
  await page.keyboard.press('Enter');
  assert.equal(await review.count(), 1, 'switching drafts must review unsaved terms before replacing the editor');
  assert.equal(await review.getByRole('button', {name:'Keep editing'}).evaluate(el => el === document.activeElement), true);
  assert.equal((await review.innerText()).includes('Synthetic local terms'), false);
  await capture('old-confirm', 'Discard and switch');
  await invoke(['early-submit', 'early-reload']);
  await noDispatch(originCalls, 'background callbacks cannot save or reload during review');
  await page.keyboard.press('Escape');
  assert.equal(await button('New purchase order').evaluate(el => el === document.activeElement), true);
  assert.equal(await warnsOnExit(), true);
  const leave = page.waitForEvent('dialog').then(async dialog => {
    await dialog.dismiss();
    assert.equal(dialog.type(), 'beforeunload');
  });
  await Promise.all([leave, page.evaluate(() => location.reload())]);
  assert.equal(await nameField.inputValue(), 'Synthetic local terms');
  await nameField.click();
  const closing = page.waitForEvent('dialog').then(async dialog => {
    await dialog.dismiss();
    assert.equal(dialog.type(), 'beforeunload');
  });
  await Promise.all([closing, page.close({runBeforeUnload:true})]);
  assert.equal(await nameField.inputValue(), 'Synthetic local terms');
  assert.equal(await warnsOnExit(), true);
  await button('Reload workspace').click();
  await invoke(['old-confirm']);
  await review.getByRole('button', {name:'Discard and reload'}).waitFor();
  await button('Keep editing').click();
  await noDispatch(originCalls, 'cancel and old review actions are inert');
  await button('New purchase order').click();
  await button('Discard and switch').click();
  await form('New purchase order').waitFor();
  await invoke(['early-reload', 'old-confirm', 'early-submit']);
  await noDispatch(originCalls, 'replacement draft owns its own actions');
  assert.equal(await warnsOnExit(), false);
  await button('New contract / SOW').click();
  await nameField.fill('Restored');
  await nameField.fill('');
  const commercialModel = form('New contract / SOW').getByLabel('Commercial model', {exact:true});
  await commercialModel.selectOption('retainer');
  const rounding = page.getByLabel('Period price rounding');
  await rounding.selectOption({index:1});
  await rounding.selectOption({index:0});
  await commercialModel.selectOption('time_and_materials');
  assert.equal(await warnsOnExit(), false, 'restored values are clean');
  await button('New engagement').click();
  await form('New engagement').waitFor();
  await button('New contract / SOW').click();
  await button('Add document link').click();
  assert.equal(await warnsOnExit(), true, 'nested document edits count');
  await button('Reload workspace').click();
  await page.evaluate(() => window.commercialHarness.clickTwice('Discard and reload'));
  const reread = await pending('workspace', originCalls.at(-1).id);
  assert.equal(reread.method, 'GET');
  assert.equal((await calls()).length, originCalls.length + 1);
  // A synthetic double click can dispatch the read before React commits the loading state.
  await page.locator('form').waitFor({state:'detached'});
  await settle(reread, workspace());
  await ready();
  assert.equal(await page.locator('form').count(), 0);
  assert.equal(await warnsOnExit(), false);

  await button('New draft milestone').click();
  await form('New draft milestone').getByLabel('Milestone code').fill('SYN-MILESTONE');
  await button(`Inspect ${detail.number}`).click();
  const version = await pending('contract', reread.id);
  await settle(version, detail);
  await button('Append effective revision').click();
  assert((await review.innerText()).includes(`Append revision to ${detail.number}`));
  await button('Keep editing').click();
  assert.equal(await form('New draft milestone').getByLabel('Milestone code').inputValue(), 'SYN-MILESTONE');
  await button('Append effective revision').click();
  await button('Discard and switch').click();
  assert.equal(await form(`Append revision to ${detail.number}`).getByLabel('Contract name', {exact:true}).inputValue(), terms.name);
  assert.equal(await warnsOnExit(), false);
  assert((await calls()).every(call => call.method === 'GET'));

  await boot(empty(), '?access=retainer');
  const register = page.getByRole('group', {name:'Retainer capacity risks'});
  const assignments = register.getByRole('checkbox', {name:'Show missing retainer assignments or owners'});
  const capacity = register.getByRole('button', {name:'Check governed retainer versions'});
  const routingCheck = register.getByRole('button', {name:'Check retainer alert assignments'});
  const readRegister = async (control, query = '') => {
    const previous = await lastId();
    await control.click();
    const read = await pending('retainer-risks', previous);
    assertOwned(read);
    assert.equal(read.method, 'GET');
    assert.equal(read.url, '/api/v1/commercial-drafting/retainer-capacity-risks' + query);
    assert(await assignments.isDisabled());
    return read;
  };
  const cleanScan = {asOf:today, scannedVersions:1, findings:[], nextAfter:null};
  await assignments.check();
  await settle(await readRegister(routingCheck, '?view=routing'), cleanScan);
  await flush();
  assert.equal(await register.getByText('No retainer capacity findings on this page.').count(), 0,
    'an assignment review must never make a claim about capacity');
  const scanStatus = register.getByRole('status');
  const nextScan = register.getByRole('button', {name:'Check next retainer versions'});
  const previousScan = register.getByRole('button', {name:'Previous retainer versions'});
  const sourceVersion = {contractId:'retainer-a', number:'SYN-RET-01', versionId:'v-010', version:2};
  const ownerGap = {...sourceVersion, kind:'owner_unavailable', count:2};
  const expiry = {...sourceVersion, kind:'expiry', startsOn:'2020-01-01', endsOn:'2020-01-31', hours:'12.2500'};
  const firstScan = {...cleanScan, scannedVersions:10, nextAfter:'v-010'};
  await scanStatus.filter({hasText:'No missing assignments or unavailable owners on this page.'}).waitFor();
  await settle(await readRegister(routingCheck, '?view=routing'), {...cleanScan, scannedVersions:0});
  await scanStatus.filter({hasText:'No saved retainer versions to check.'}).waitFor();
  await settle(await readRegister(routingCheck, '?view=routing'), firstScan);
  await scanStatus.filter({hasText:'More versions available'}).waitFor();
  const ownerPage = await readRegister(nextScan, '?after=v-010&view=routing');
  await settle(ownerPage, {...cleanScan, findings:[{...ownerGap, versionId:'v-013'}]});
  await register.getByText('Assigned engagements needing an eligible owner: 2').waitFor();
  assert(await scanStatus.evaluate(el => document.activeElement === el));
  assert.equal(await nextScan.count(),0);
  await settle(await readRegister(previousScan, '?view=routing'), {...firstScan, findings:[{...sourceVersion,kind:'missing_assignments'}]});
  await register.getByText('No engagements assigned for alerts').waitFor();
  assert.equal(await register.getByText(/eligible owner/).count(),0);
  await settle(await readRegister(routingCheck, '?view=routing'), {...cleanScan, findings:[expiry]});
  await register.getByRole('alert').waitFor();
  assert.equal(await register.getByRole('listitem').count(),0);
  await assignments.uncheck();
  await settle(await readRegister(capacity), {...cleanScan,scannedVersions:0});
  await scanStatus.filter({hasText:'No governed retainer versions to check.'}).waitFor();
  await settle(await readRegister(capacity), firstScan);
  await scanStatus.filter({hasText:'No retainer capacity findings on this page.'}).waitFor();
  await settle(await readRegister(nextScan, '?after=v-010'), {...cleanScan, asOf:future});
  await register.getByRole('alert').filter({hasText:'UTC date changed'}).waitFor();
  assert.equal(await previousScan.count(),0);
  for (const invalid of [
    {...cleanScan, findings:[ownerGap]}, {...cleanScan, nextAfter:'v-010'},
    {...cleanScan, findings:[expiry, expiry]}, {...cleanScan, findings:[{...expiry,hours:'0.00'}]},
    {...cleanScan, findings:[{...expiry,endsOn:today}]}, {...cleanScan, scannedVersions:0, findings:[expiry]},
    {...firstScan, findings:[{...expiry,versionId:'v-020'}]},
  ]) {
    await settle(await readRegister(capacity), invalid);
    await register.getByRole('alert').waitFor();
    assert.equal(await register.getByRole('listitem').count(),0,'inconsistent findings must not render');
  }
  await settle(await readRegister(capacity), firstScan);
  await settle(await readRegister(nextScan, '?after=v-010'), firstScan);
  await register.getByRole('alert').waitFor();
  assert.equal(await nextScan.count(),0,'a repeated page must not loop');
  await settle(await readRegister(capacity), {...firstScan,findings:[expiry,
    {...sourceVersion,kind:'overconsumption',startsOn:'2020-02-01',endsOn:'2020-02-29',hours:'0.125'},
    {...sourceVersion,kind:'review_terms',startsOn:'2020-03-01',endsOn:'2020-03-31'}
  ]});
  await register.getByText('12.2500 unused hours expired').waitFor();
  await register.getByText('0.125 hours over capacity').waitFor();
  await register.getByText('Review capacity coverage').waitFor();
  assert.equal(await register.getByRole('listitem').count(),3);
  await page.setViewportSize({width:390, height:844});
  await flush();
  assert(await register.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
  await page.setViewportSize({width:1100,height:900});
  const deniedPage = await readRegister(nextScan, '?after=v-010');
  assert.equal(await register.getByRole('listitem').count(),0);
  await settle(deniedPage, undefined, 403);
  await register.getByRole('alert').filter({hasText:'Reload the workspace'}).waitFor();
  assert(await capacity.isDisabled());
  await noPrivate();
  await boot(empty(), '?access=retainer');
  const abandoned = await readRegister(capacity);
  await page.evaluate(() => window.commercialHarness.scope({organizationId:'org-b',legalEntityId:'legal-b'}));
  await blocked();
  await settle(abandoned, {...cleanScan, findings:[expiry]});
  await flush();
  assert.equal(await register.count(),0);
  assert.equal(await page.getByText('12.2500 unused hours expired').count(),0);

  // Released orders can span pages. Never keep partial balances after an interrupted inspection.
  await boot(empty(), '?access=release');
  const risks = page.getByRole('group', {name: 'Released purchase-order risks'});
  const horizon = risks.getByLabel('Include orders expiring through');
  const checkRisks = risks.getByRole('button', {name:'Check purchase-order risks'});
  const moreRisks = risks.getByRole('button', {name:'Load more at-risk orders'});
  const inspectRisks = async (control, query) => {
    const previous = await lastId();
    await control.click();
    const read = await pending('po-risks', previous);
    assertOwned(read);
    assert.equal(read.url, '/api/v1/commercial-drafting/purchase-order-risks?expiresBy=' + query);
    assert(await checkRisks.isDisabled());
    return read;
  };
  const orders = Array.from({length:50}, (_, index) => ({
    id:'po-' + (100 + index), number:'SYN-PO-' + (100 + index), currency:'GBP', endsOn:future, contractVersionId:terms.id,
    committed:'7000.0000', consumed:'6500.0000', remaining:'500.4500', warning:true, expired:false, exhausted:false, expiresInWindow:true
  }));
  const firstRisks = {asOf:today, expiresBy:future, orders, nextAfter:'po-149'};
  const following = async () => {
    await settle(await inspectRisks(checkRisks, future), firstRisks);
    await risks.getByText('SYN-PO-100', {exact:true}).waitFor();
    return inspectRisks(moreRisks, future + '&after=po-149');
  };
  await horizon.fill(future);
  await settle(await following(), undefined, 403);
  await risks.getByRole('alert').waitFor();
  assert.equal(await risks.getByText('SYN-PO-100', {exact:true}).count(), 0, 'denied continuation must clear previously loaded balances');
  assert.equal(await moreRisks.count(), 0);
  await noPrivate();
  assert(await checkRisks.isDisabled(), 'a denied inspection must wait for workspace reload');
  await risks.getByRole('alert').filter({hasText:'Reload the workspace'}).waitFor();
  await boot(empty(), '?access=release');
  await horizon.fill(future);
  const lastOrder = {...orders[0], id:'po-150', number:'SYN-PO-150'};
  const finalPage = {...firstRisks, orders:[lastOrder], nextAfter:null};
  for (const [payload, failure] of [[undefined, 'network'], [firstRisks], [{...finalPage, asOf:future}],
    [{...finalPage, orders:[orders[0]]}], [{...finalPage, orders:[lastOrder, lastOrder]}]]) {
    await settle(await following(), payload, failure);
    await risks.getByRole('alert').waitFor();
    assert.equal(await risks.getByRole('listitem').count(), 0, 'an interrupted or inconsistent register is unavailable');
    assert.equal(await horizon.inputValue(), future);
    assert(await checkRisks.isEnabled());
    await noPrivate();
  }
  await settle(await following(), finalPage);
  await risks.getByRole('status').filter({hasText:'51 orders loaded'}).waitFor();
  assert.equal(await risks.getByRole('listitem').count(), 51);
  assert.equal(await moreRisks.count(), 0);
  assert(await risks.getByRole('listitem').last().evaluate(item => document.activeElement === item));
  const routing = risks.getByRole('checkbox');
  await routing.check();
  assert.equal(await risks.getByRole('listitem').count(), 0);
  assert.equal(await horizon.count(), 0);
  await settle(await inspectRisks(checkRisks, today + '&view=routing'), {...finalPage, expiresBy:today});
  await risks.getByRole('alert').waitFor();
  assert.equal(await risks.getByRole('listitem').count(), 0, 'routing requires assignment evidence');
  await settle(await inspectRisks(checkRisks, today + '&view=routing'), {
    ...finalPage, expiresBy:today, orders:[{...lastOrder, expiresInWindow:false, assignedCount:2, unavailableOwners:1}]
  });
  await risks.getByText('Assigned engagements with an unavailable owner: 1', {exact:true}).waitFor();
  await risks.getByText('GBP 500.4500', {exact:true}).waitFor();
  await page.setViewportSize({width:390, height:844});
  await flush();
  assert(await risks.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
  await page.setViewportSize({width:1100, height:900});
  await routing.uncheck();
  const lateOrders = await following();
  await page.evaluate(() => window.commercialHarness.scope({organizationId:'org-b',legalEntityId:'legal-b'}));
  await blocked();
  await settle(lateOrders, finalPage);
  await flush();
  assert.equal(await risks.count(), 0);
  assert.equal(await page.getByText(lastOrder.number, {exact:true}).count(), 0);

  const contractsPanel = page.getByRole('region', {name:'Contracts and SOWs'});
  const contractSearch = contractsPanel.getByRole('searchbox', {name:'Search loaded contracts'});
  const upcoming = {...summary, id:'future-only', number:'SYN-FUTURE', currentTerms:null,
    terms:{...terms, name:'Support renewal', effectiveFrom:future}};
  await boot(workspace({contracts:[upcoming, summary]}));
  await button('New draft milestone').click();
  const pendingCode = form('New draft milestone').getByLabel('Milestone code');
  await pendingCode.fill('SYN-UNSAVED');
  const beforeSearch = await calls();
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({width, height:900});
    assert(await contractsPanel.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
  }
  await contractSearch.fill(' RENEWAL ');
  assert.equal(await contractsPanel.getByRole('button', {name:'Inspect SYN-FUTURE'}).count(), 1);
  assert.equal(await button(`Inspect ${detail.number}`).count(), 0);
  assert((await contractsPanel.innerText()).includes('No effective terms returned'));
  await contractSearch.fill('no such contract');
  assert.equal(await contractsPanel.getByText('No loaded contracts match.').count(), 1);
  await button('Clear contract search').click();
  assert(await contractSearch.evaluate(el => el === document.activeElement));
  await contractSearch.fill('contract-a');
  await noDispatch(beforeSearch, 'Filtering loaded contracts never reads details or changes a draft');
  assert.equal(await pendingCode.inputValue(), 'SYN-UNSAVED');
  await confirmDiscard();
  await page.setViewportSize({width:390,height:844});
  await button(`Inspect ${detail.number}`).focus();
  await page.keyboard.press('Enter');
  const inspection = await pending('contract');
  assert(await history().evaluate(el => el === document.activeElement));
  await settle(inspection, detail);
  await history().getByRole('heading', {name:detail.number, exact:true}).waitFor();
  await button('Back to contracts').click();
  assert(await button(`Inspect ${detail.number}`).evaluate(el => el === document.activeElement && el.getAttribute('aria-current') === 'true'));
  await contractSearch.fill('renewal');
  await button('Back to contracts').click();
  assert(await contractSearch.evaluate(el => el === document.activeElement));
  await page.setViewportSize({width:1100,height:900});

  await boot();await page.getByText('Legacy projects mapped: 1 of 1.', {exact: false}).waitFor();
  let after = await lastId();await button(`Inspect ${detail.number}`).focus();await page.keyboard.press('Enter');let request = await pending('contract', after);await settle(request, detail);
  await history().getByText(`Billing terms: ${terms.billingTerms}`, {exact: true}).waitFor();
  assert((await history().innerText()).includes(terms.billingTerms));assert.equal(await history().locator('script,img').count(), 0, 'terms and document labels render as inert text');
  const link = history().getByRole('link', {name: terms.documents[0].name, exact: true});assert.equal(await link.getAttribute('href'), terms.documents[0].url);assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
  assert.equal(await page.evaluate(() => window.syntheticCommercialExecuted), undefined);
  await button('Append effective revision').click();const revision = form(`Append revision to ${detail.number}`);
  assert.equal(await revision.getByLabel('Commercial model', {exact: true}).isDisabled(), true);assert.equal(await revision.getByLabel('Currency (ISO code)', {exact: true}).isDisabled(), true);
  assert.equal(await warnsOnExit(), false, 'prefilled revision is clean');
  await fill(revision, {'Document 1 name': 'Temporary rename'});
  assert.equal(await warnsOnExit(), true);
  await fill(revision, {'Document 1 name': terms.documents[0].name});
  assert.equal(await warnsOnExit(), false, 'restoring nested revision metadata clears the warning');
  await fill(revision, {'Terms effective from': future, 'Contract name': 'Synthetic revised terms', 'Contract value (decimal)': '11000.2500', 'Reason for creation / revision': 'Synthetic future-effective revision'});
  after = await lastId();await button('Append contract revision').click();request = await pending('append-version', after);assertOwned(request);assert.equal(request.url, '/api/v1/commercial-drafting/contracts/contract-a/versions');assert.equal(request.body.expectedVersion, 1);assert.equal(request.body.effectiveFrom, future);
  assert.deepEqual(Object.keys(request.body).sort(), ['name','model','startsOn','endsOn','effectiveFrom','currency','value','billingTerms','documents','expectedVersion','reason'].sort());
  const revisedTerms = {...terms, id: 'term-a-2', version: 2, effectiveFrom: future, name: 'Synthetic revised terms', value: '11000.2500'};
  const revised = {...detail, latestVersion: 2, versions: [revisedTerms, terms]};await settle(request, revised);let refresh = await pending('workspace', request.id);await settle(refresh, workspace({contracts: [{...summary, latestVersion: 2, terms: revisedTerms}]}));await ready();
  assert.equal(await warnsOnExit(), false, 'confirmed save clears the warning');
  await history().getByRole('heading', {name: /^Version 2 · Synthetic revised terms$/}).waitFor();
  assert((await history().innerText()).includes('Version 2'));assert((await history().innerText()).includes('Version 1'));assert((await history().innerText()).includes(terms.billingTerms));
  assert.equal(await contractSearch.inputValue(), '');
  const comparison = contractsPanel.getByRole('listitem').filter({has:button(`Inspect ${detail.number}`)});
  await comparison.getByText('Latest saved version 2.', {exact:true}).waitFor();
  assert.equal(await comparison.locator('dd strong').nth(0).innerText(), 'GBP 11000.2500');
  await comparison.getByText('Currently effective version 1.', {exact:true}).waitFor();
  assert.equal(await comparison.locator('dd strong').nth(1).innerText(), 'GBP 10000.2500');
  assert((await comparison.innerText()).includes(future));
  assert((await comparison.innerText()).includes(terms.effectiveFrom));
  await contractSearch.fill('Synthetic contract');
  assert.equal(await comparison.count(), 1, 'The effective name is searchable after a future revision');

  await boot(empty());const contractForm = await startContract();await button('Add document link').click();await fill(contractForm, {'Document 1 name': `Synthetic doc ${hostile}`, 'Document 1 URL': 'https://example.test/new-sow.pdf'});
  assert.equal(await contractForm.getByLabel('Contract name', {exact: true}).inputValue(), `Synthetic new ${hostile}`);assert.equal(await contractForm.locator('script,img').count(), 0);
  const createdTerms = {...terms, name: `Synthetic new ${hostile}`, value: '99999999999999.9999', billingTerms: `Synthetic safe text ${hostile}`, documents: [{name: `Synthetic doc ${hostile}`, url: 'https://example.test/new-sow.pdf'}]};
  const createdDetail = {...detail, number: 'SYN-NEW-CONTRACT', versions: [createdTerms]};const createdSummary = {...summary, number: createdDetail.number, terms: createdTerms, currentTerms: createdTerms};
  request = await create('create-contract', createdDetail, workspace({contracts: [createdSummary], engagements: []}));assert.equal(request.body.value, '99999999999999.9999');assert.equal(request.body.name, `Synthetic new ${hostile}`);assert.equal(request.body.documents[0].name, `Synthetic doc ${hostile}`);
  assert(!('organizationId' in request.body || 'actorId' in request.body || 'status' in request.body));

  await boot();await button('New engagement').click();let target = form('New engagement');
  assert.deepEqual(await target.getByLabel('Commercial model', {exact: true}).locator('option').evaluateAll(options => options.map(option => option.value)), ['time_and_materials','fixed_fee','milestone','retainer','managed_service','internal','pre_sales']);
  await target.getByLabel('Commercial model', {exact: true}).selectOption('fixed_fee');await chooseContract(target);await target.getByLabel('Engagement owner', {exact: true}).selectOption('owner-a');
  await fill(target, {'Engagement code': 'SYN-ENG-NEW', 'Engagement name': 'Synthetic created engagement', 'Budget (decimal)': '5000.0001', 'Reason for creation / revision': 'Synthetic engagement reason'});
  const createdEngagement = {...engagement, id: 'engagement-new', code: 'SYN-ENG-NEW', name: 'Synthetic created engagement'};
  request = await create('create-engagement', createdEngagement, workspace({engagements: [createdEngagement]}));assert.equal(request.body.contractVersionId, 'term-a-1');assert.equal(request.body.clientId, 'client-a');assert.equal(request.body.attributionId, null);assert(!('billable' in request.body));
  for (const model of ['internal','pre_sales']) {
    await button('New engagement').click();target = form('New engagement');await target.getByLabel('Commercial model', {exact: true}).selectOption(model);assert.equal(await target.getByLabel('Contract / SOW', {exact: true}).count(), 0);
    await target.getByLabel('Engagement owner', {exact: true}).selectOption('owner-a');await target.getByLabel('Business-unit / cost-centre attribution', {exact: true}).selectOption('attribution-a');
    await fill(target, {'Engagement code': `SYN-${model.toUpperCase()}`, 'Engagement name': 'Synthetic non-billable work', 'Starts on': '2020-01-01', 'Ends on': '2099-12-31', 'Currency (ISO code)': 'GBP', 'Budget (decimal)': '0.0000', 'Reason for creation / revision': 'Synthetic non-billable reason'});
    const internal = {...engagement, id: `engagement-${model}`, model, code: `SYN-${model.toUpperCase()}`, name: 'Synthetic non-billable work', budget: '0.0000', contractId: null, contractVersionId: null, clientId: null, attributionId: 'attribution-a', billable: false};
    request = await create('create-engagement', internal, workspace({engagements: [internal]}));assert.equal(request.body.contractId, null);assert.equal(request.body.contractVersionId, null);assert.equal(request.body.clientId, null);assert.equal(request.body.attributionId, 'attribution-a');await page.getByText(`${model === 'internal' ? 'Internal initiative' : 'Pre-sales / non-billable'} · Draft · Non-billable.`, {exact: true}).waitFor();
  }
  await boot();await button('New purchase order').click();target = form('New purchase order');await chooseContract(target);await fill(target, {'Purchase order number': 'SYN-PO-A', 'Purchase order value (decimal)': '7500.4500', 'Warning threshold percent (0–100)': '75.25', 'Reason for creation / revision': 'Synthetic PO reason'});
  const po = {id: 'po-a', contractId: 'contract-a', contractVersionId: 'term-a-1', number: 'SYN-PO-A', value: '7500.4500', currency: 'GBP', startsOn: '2020-01-01', endsOn: '2099-12-31', warningThresholdPercent: '75.25', status: 'Draft'};
  request = await create('create-po', po, workspace({purchaseOrders: [po]}));assert.equal(request.body.value, po.value);assert.equal(request.body.warningThresholdPercent, '75.25');await page.getByText('Inspect release for the current order status.', {exact: false}).waitFor();
  await button('New draft milestone').click();target = form('New draft milestone');await target.getByLabel('Engagement', {exact: true}).selectOption('engagement-a');await fill(target, {'Milestone code': 'SYN-MILESTONE-A', 'Milestone name': `Synthetic milestone ${hostile}`, 'Due on': future, 'Milestone amount (decimal)': '100.0001', 'Reason for creation / revision': 'Synthetic milestone reason'});
  const milestone = {id: 'milestone-a', engagementId: 'engagement-a', code: 'SYN-MILESTONE-A', name: `Synthetic milestone ${hostile}`, dueOn: future, amount: '100.0001', currency: 'GBP', status: 'Draft', billingEligible: false};
  request = await create('create-milestone', milestone, workspace({milestones: [milestone]}));assert.equal(request.body.amount, '100.0001');assert(!('billingEligible' in request.body || 'status' in request.body));await page.getByText('Draft, not accepted, not billing eligible.', {exact: false}).waitFor();assert.equal(await page.getByRole('region', {name: 'Draft milestones'}).locator('script,img').count(), 0);

  await boot(empty());await page.getByText('No contracts returned for this scope.', {exact: true}).waitFor();
  const capped = workspace();capped.limits.truncated.contracts = true;await boot(capped);await page.getByText('Some records or choices were truncated at 200.', {exact: false}).waitFor();
  await directory.getByText('shown · partial list',{exact:true}).waitFor();
  for(const [profile,steps] of [['missing-notices',0],['drafts',1],['export',3],['confirm',4]]){
    await boot(workspace(),'?access=invoice-'+profile);
    const sections=[
      ['Invoice drafts','Invoice-ready draft batches'],
      ['Invoice export','Invoice CSV export'],
      ['Reconciliation','Billing reconciliation'],
      ['Billing confirmation','Invoice billing confirmation'],
    ];
    for(const [position,[name,label]] of sections.entries()){
      if(position<steps) await jump(name,label);
      else assert.equal(await directory.getByRole('button',{name,exact:true}).count(),0,profile+' must not offer '+name);
    }
  }
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>window.scrollTo(0,0));
  assert.ok(await directory.evaluate(el=>el.scrollWidth<=el.clientWidth && el.offsetWidth<=innerWidth));
  assert.ok(await directory.getByRole('button').evaluateAll(items=>items.every(el=>el.offsetHeight>=44)));
  if(process.env.WORKOS_BROWSER_SCREENSHOT) await page.screenshot({path:process.env.WORKOS_BROWSER_SCREENSHOT.replace(/\.png$/,'-mobile.png')});
  await page.setViewportSize({width:1100,height:900});
  await boot(workspace(), '?access=read');await page.getByText('Read-only commercial access.', {exact: false}).waitFor();assert.equal(await page.getByRole('button', {name: /^New /}).count(), 0);
  after = await lastId();await button(`Inspect ${detail.number}`).click();request = await pending('contract', after);await settle(request, detail);await history().getByText(terms.billingTerms, {exact: false}).waitFor();assert.equal(await button('Append effective revision').count(), 0);assert((await calls()).every(call => call.method === 'GET'), 'read-only permission never mutates');
  await open('?access=none');await blocked();assert.deepEqual(await calls(), []);
  assert.equal(await directory.count(),0);

  for (const failure of [400,401,403,404,500,503,'network','malformed-json']) {
    await open();request = await pending('workspace');await settle(request, undefined, failure);await button('Retry workspace').waitFor();await noPrivate();assert.equal(await page.getByText('No contracts returned for this scope.', {exact: true}).count(), 0, 'failed load is not empty success');
    after = await lastId();await button('Retry workspace').click();request = await pending('workspace', after);await settle(request, workspace());await ready();assert.equal(await page.evaluate(() => sessionStorage.getItem('workos_api_token')), 'example-commercial-token-a');
    if ([401,403].includes(failure)) {await startContract();await capture('denied-detail-submit', 'submit');}
    after = await lastId();await button(`Inspect ${detail.number}`).click();request = await pending('contract', after);await settle(request, undefined, failure);
    if ([401,403].includes(failure)) {
      await blocked();await noPrivate();assert.equal(await button('Retry contract versions').count(), 0, 'authoritative access denial is not a retryable detail error');assert.equal(await page.getByRole('heading', {name: /^SYN-CONTRACT-A/}).count(), 0, 'private summaries are cleared on denied detail read');
      const beforeDeniedCallback = await calls();await invoke(['denied-detail-submit']);await noDispatch(beforeDeniedCallback, 'retained draft submit cannot mutate after server access denial');assert((await calls()).every(call => call.method === 'GET'));assert.equal(await button('Reload workspace').isEnabled(), true);assert.equal(await page.evaluate(() => sessionStorage.getItem('workos_api_token')), 'example-commercial-token-a');
      after = await lastId();await button('Reload workspace').click();request = await pending('workspace', after);await settle(request, workspace());await ready();assert.equal(await page.locator('form').count(), 0, 'explicit reload never restores a denied draft');
    } else {
      await button('Retry contract versions').waitFor();await noPrivate();assert.equal(await history().getByRole('heading', {name: /^Version /}).count(), 0);
      after = await lastId();await button('Retry contract versions').click();request = await pending('contract', after);await settle(request, detail);await history().getByRole('heading', {name: /^Version 1/}).waitFor();
    }
  }
  for (const malformed of [{}, workspace({contracts: [{...summary, terms: {...terms, value: 100}}]}), workspace({milestones: [{...milestone, billingEligible: true}]})]) {await open();request = await pending('workspace');await settle(request, malformed);await button('Retry workspace').waitFor();assert.equal(await page.getByRole('region', {name: 'Contracts and SOWs'}).count(), 0);}

  // Save lock protects native double submit, retained callbacks and uncertain outcomes.
  await boot();await startContract();await capture('old-submit', 'submit');after = await lastId();await page.evaluate(() => window.commercialHarness.submitTwice());request = await pending('create-contract', after);assert.equal((await calls()).filter(call => call.method === 'POST').length, 1);const beforeDuplicate = await calls();await invoke(['old-submit']);await noDispatch(beforeDuplicate, 'in-flight duplicate submit stays locked');
  assert.equal(await warnsOnExit(), true, 'in-flight saves are protected');
  assert.equal(await button('Reload workspace').isDisabled(), true);
  assert.equal(await button('Discard draft').isDisabled(), true);
  await settle(request, undefined, 400);await button('Save draft').waitFor();assert.equal(await button('Save draft').isDisabled(), false);await noPrivate();after = await lastId();await button('Save draft').click();request = await pending('create-contract', after);await settle(request, undefined, 409);await page.getByRole('alert').getByText('Draft not saved because the latest server version', {exact: false}).waitFor();assert.equal(await button('Save draft').isDisabled(), true);const conflictCalls = await calls();await invoke(['old-submit']);await noDispatch(conflictCalls, 'conflict disables implicit retries');
  await confirmDiscard();assert.equal(await page.locator('form').count(), 0);assert.equal(await button('New contract / SOW').isDisabled(), true);after = await lastId();await button('Reload workspace').click();request = await pending('workspace', after);await settle(request, workspace());await ready();await startContract();await capture('discarded-submit', 'submit');await confirmDiscard();await button('New draft milestone').click();const beforeOldForm = await calls();await invoke(['discarded-submit']);await noDispatch(beforeOldForm, 'discarded form lease cannot submit a replacement draft');
  for (const failure of [503,'network','malformed-json']) {await boot();await startContract();after = await lastId();await button('Save draft').click();request = await pending('create-contract', after);await settle(request, undefined, failure);await page.getByRole('alert').getByText('Save outcome could not be confirmed.', {exact: false}).waitFor();assert.equal(await button('Save draft').isDisabled(), true);await noPrivate();
    await capture('uncertain-discard', 'Discard draft');
    await button('Reload workspace').click();
    await review.getByText('Discarding this copy won’t cancel', {exact:false}).waitFor();
    await button('Keep draft').click();
    assert.equal(await button('Save draft').isDisabled(), true);
    assert.equal(await warnsOnExit(), true);
    await confirmDiscard();
    assert.equal(await warnsOnExit(), false);
    await page.getByText('Draft discarded. Reload server records before creating another draft;', {exact: false}).waitFor();
    assert.equal(await page.locator('form').count(), 0);
    for (const name of ['New contract / SOW','New engagement','New purchase order','New draft milestone']) assert.equal(await button(name).isDisabled(), true);
    const lockedCalls = await calls();await invoke(['uncertain-discard']);await noDispatch(lockedCalls, 'discard cannot release an uncertain operation lock');
    const writesBeforeReload = (await calls()).filter(call => call.method === 'POST').length;
    after = await lastId();
    await button('Reload workspace').click();
    request = await pending('workspace', after);
    assert.equal(request.method, 'GET');
    await settle(request, undefined, 503);
    await button('Retry workspace').waitFor();
    assert.equal(await button('New contract / SOW').count(), 0);
    assert.equal(await page.locator('form').count(), 0);
    const afterFailure = await calls();
    await invoke(['uncertain-discard']);
    await noDispatch(afterFailure, 'an old discard callback cannot bypass a failed reconciliation read');

    after = await lastId();
    await button('Retry workspace').click();
    request = await pending('workspace', after);
    assert.equal(request.method, 'GET');
    await settle(request, workspace());
    await ready();
    assert.equal(await button('New contract / SOW').isEnabled(), true);
    assert.equal((await calls()).filter(call => call.method === 'POST').length, writesBeforeReload);
  }

  // While the user reviews a departure, the original operation still owns its result.
  await boot();
  await startContract();
  await button('Save draft').click();
  const pendingWrite = await pending('create-contract');
  await leaveEditor.click();
  await departure.getByText('A save is in progress.', {exact:false}).waitFor();
  await settle(pendingWrite, undefined, 'network');
  await departure.getByText('The last save needs review.', {exact:false}).waitFor();
  await departure.getByRole('button', {name:'Stay here'}).click();
  assert.equal(await button('Save draft').isDisabled(), true);
  assert.equal(await button('New engagement').isDisabled(), true);
  assert.equal((await calls()).filter(call => call.method === 'POST').length, 1);
  await leaveEditor.click();
  await leaveNow.click();
  await page.waitForURL(baseUrl + '/draft-preview');
  await previousPage();
  const postReviewRead = await pending('workspace', pendingWrite.id);
  await settle(postReviewRead, workspace());
  await ready();
  assert.equal(await page.locator('form').count(), 0);
  assert.equal((await calls()).filter(call => call.method === 'POST').length, 1);

  await startContract();
  await button('Save draft').click();
  const savingDraft = await pending('create-contract', postReviewRead.id);
  await leaveEditor.click();
  await departure.getByText('A save is in progress.', {exact:false}).waitFor();
  await capture('before-receipt', 'Discard edits and leave');
  await settle(savingDraft, createdDetail);
  const confirmedRead = await pending('workspace', savingDraft.id);
  await settle(confirmedRead, workspace());
  await ready();
  await departure.waitFor({state:'detached'});
  await invoke(['before-receipt']);
  await flush();
  assert.equal(page.url(), editorUrl, 'superseded confirmation cannot navigate after a receipt');
  assert.equal(await warnsOnExit(), false);
  await leaveEditor.click();
  await page.waitForURL(baseUrl + '/draft-preview');

  await boot();
  await startContract();
  await leaveEditor.click();
  await stayHere.waitFor();
  await capture('before-identity-change', 'Discard edits and leave');
  await page.evaluate(() => window.commercialHarness.identity('replacement'));
  await blocked();
  await departure.waitFor({state:'detached'});
  await invoke(['before-identity-change']);
  await flush();
  assert.equal(page.url(), editorUrl);
  assert.equal(await warnsOnExit(), false);

  await boot();
  await startContract();
  await leaveEditor.click();
  await stayHere.waitFor();
  await page.evaluate(() => window.commercialHarness.token('replacement-token', null));
  await leaveNow.click();
  await flush();
  assert.equal(page.url(), editorUrl, 'silent token replacement invalidates a departure confirmation');
  assert.equal(await page.locator('form').count(), 0, 'private terms cannot remain visible after a stale confirmation');

  await boot();
  await startContract();
  await button('Save draft').click();
  const lateWrite = await pending('create-contract');
  await leaveEditor.click();
  await departure.getByText('A save is in progress.', {exact:false}).waitFor();
  await leaveNow.click();
  await page.waitForURL(baseUrl + '/draft-preview');
  await previousPage();
  const readBack = await pending('workspace', lateWrite.id);
  await settle(readBack, workspace());
  await ready();
  await button('New purchase order').click();
  await orderNumber.fill('REPLACEMENT-PO');
  const callsAfterReturn = await calls();
  await settle(lateWrite, createdDetail);
  await noDispatch(callsAfterReturn, 'late save cannot refresh or overwrite a new visit');
  assert.equal(await orderNumber.inputValue(), 'REPLACEMENT-PO');
  await confirmDiscard();

  // No completed read or save may restore content after a scope/access switch.
  const changes = [() => page.evaluate(() => window.commercialHarness.scope({organizationId: 'org-b', legalEntityId: 'legal-b'})),
    () => page.evaluate(() => window.commercialHarness.scope({organizationId: 'org-a', legalEntityId: 'legal-b'}, 'storage')),
    () => page.evaluate(() => window.commercialHarness.identity('synthetic-replacement')),
    () => page.evaluate(() => window.commercialHarness.identity('synthetic-commercial-admin', 'Admin')),
    () => page.evaluate(() => window.commercialHarness.identity('synthetic-commercial-admin', 'ProjectManager', 'read')),
    () => page.evaluate(() => window.commercialHarness.token('example-commercial-token-b')),
    () => page.evaluate(() => window.commercialHarness.event('workos:organization-scope-switch-requested'))];
  for (const change of changes) {
    await open();request = await pending('workspace');await change();await blocked();const before = await calls();await settle(request, workspace());await noDispatch(before, 'late workspace cannot reveal old-scope values');
    await boot();await startContract();await capture('scope-submit', 'submit');await capture('scope-reload', 'Reload workspace');after = await lastId();await button('Save draft').click();request = await pending('create-contract', after);await change();await blocked();const beforeLate = await calls();await invoke(['scope-submit','scope-reload']);await settle(request, createdDetail);await noDispatch(beforeLate, 'stale handlers and save response cannot refresh or replace the current scope');
  }
  await boot();await startContract();await capture('silent-submit', 'submit');await page.evaluate(() => window.commercialHarness.token('example-commercial-token-b', null));const silent = await calls();await invoke(['silent-submit']);await blocked();await noDispatch(silent, 'pre-dispatch ownership checks do not depend solely on events');
  await boot();await startContract();after = await lastId();await button('Save draft').click();request = await pending('create-contract', after);await page.evaluate(() => window.commercialHarness.identity('synthetic-new-login', 'ProjectManager', 'manage'));
  const replacement = await page.evaluate(() => ({token: sessionStorage.getItem('workos_api_token'), session: sessionStorage.getItem('workos_session'), scope: sessionStorage.getItem('workos_organization_scope')}));await settle(request, undefined, 401);await blocked();assert.deepEqual(await page.evaluate(() => ({token: sessionStorage.getItem('workos_api_token'), session: sessionStorage.getItem('workos_session'), scope: sessionStorage.getItem('workos_organization_scope')})), replacement);

  // Explicit reload, detail selection and unmount own distinct generations.
  await open();const oldWorkspace = await pending('workspace');await capture('old-reload', 'Reload workspace');await page.evaluate(() => window.commercialHarness.scope({organizationId: 'org-b', legalEntityId: 'legal-b'}));await blocked();after = await lastId();await button('Reload workspace').click();const newWorkspace = await pending('workspace', after);assertOwned(newWorkspace, {organizationId: 'org-b', legalEntityId: 'legal-b'});await settle(newWorkspace, empty());await ready();const generationCalls = await calls();await invoke(['old-reload']);await settle(oldWorkspace, workspace());await noDispatch(generationCalls, 'obsolete generation cannot reload or publish old-scope records');await page.getByText('No contracts returned for this scope.', {exact: true}).waitFor();
  await boot(workspace({contracts: [summary, {...summary, id: 'contract-b', number: 'SYN-CONTRACT-B'}]}));after = await lastId();await page.evaluate(() => window.commercialHarness.clickTwice('Inspect SYN-CONTRACT-A'));const oldDetail = await pending('contract', after);assert.equal((await calls()).filter(call => call.url.endsWith('/contracts/contract-a')).length, 1);
  after = await lastId();await button('Inspect SYN-CONTRACT-B').click();const newDetail = await pending('contract', after);await settle(newDetail, {...detail, id: 'contract-b', number: 'SYN-CONTRACT-B'});await settle(oldDetail, detail);await flush();await history().getByRole('heading', {name: 'SYN-CONTRACT-B', exact: true}).waitFor();
  await open();request = await pending('workspace');await capture('unmounted-reload', 'Reload workspace');await page.evaluate(() => window.commercialHarness.hide());const unmounted = await calls();await settle(request, workspace());await invoke(['unmounted-reload']);await noDispatch(unmounted, 'unmounted callbacks/completion are inert');
  await open('?strict=1');await page.waitForFunction(() => window.commercialHarness.pending.filter(call => call.kind === 'workspace').length >= 2);const strictRequests = await page.evaluate(() => window.commercialHarness.pending.map(({id}) => ({id})));await settle(strictRequests.at(-1), workspace());await ready();for (const stale of strictRequests.slice(0, -1)) await settle(stale, empty());await flush();await button(`Inspect ${detail.number}`).waitFor();
  await boot();await page.setViewportSize({width: 390, height: 844});await startContract();await flush();assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '390px forms have no horizontal overflow');assert.equal(await page.evaluate(() => window.syntheticCommercialExecuted), undefined);

  await leaveEditor.click();
  await departure.waitFor();
  assert(await departure.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
  await stayHere.click();
  await button('Discard draft').click();
  assert(await review.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
  await capture('stale-confirm', 'Discard changes');
  await page.evaluate(() => window.commercialHarness.scope({organizationId:'org-b', legalEntityId:'legal-b'}));
  await blocked();
  assert.equal(await review.count(), 0);
  assert.equal(await warnsOnExit(), false);
  const staleReviewCalls = await calls();
  await invoke(['stale-confirm']);
  await noDispatch(staleReviewCalls, 'scope loss invalidates confirmation');

  // Exercise the paired production panels. Only a new lifecycle read may expose activation.
  const lifecycle = {
    asOf: today, contracts: [], engagements: [], projects: [], choices: {legacyProjects: [], owners: []},
    limits: {pageSize: 200, truncated: {contracts:false, engagements:false, projects:false, owners:false, legacyProjects:false}},
    closure: {available:false, unavailableEvidence:['Pending review'], message:'Review dependencies first.'},
  };
  const refreshed = {...lifecycle, contracts:[{
    id: createdDetail.id, number: createdDetail.number, clientId: createdDetail.clientId,
    contractVersionId: createdTerms.id, name: createdTerms.name, startsOn: terms.startsOn, endsOn: terms.endsOn, lifecycle:null,
  }]};
  await boot(empty(), '?access=lifecycle');
  const slowSnapshot = await pending('lifecycle');
  await startContract();
  const saved = await create('create-contract', createdDetail, workspace({contracts:[createdSummary]}));
  await settle(slowSnapshot, lifecycle);
  const newSnapshot = await pending('lifecycle', saved.id);
  assertOwned(newSnapshot);
  assert.equal(newSnapshot.method, 'GET');
  const activate = button('Activate SYN-NEW-CONTRACT');
  assert.equal(await activate.count(), 0);
  await settle(newSnapshot, refreshed);
  await activate.waitFor();
  assert.equal((await calls()).filter(x => x.method === 'POST').length, 1);

  await boot(empty(), '?access=lifecycle');
  await settle(await pending('lifecycle'), lifecycle);
  await button('New governed project').click();
  const projectCode = page.getByLabel('Code', {exact:true});
  await projectCode.fill('SYN-IN-PROGRESS');
  await startContract();
  const deferred = await create('create-contract', createdDetail, workspace({contracts:[createdSummary]}));
  await page.getByRole('status').filter({hasText:'Commercial records changed.'}).waitFor();
  assert.equal(await projectCode.inputValue(), 'SYN-IN-PROGRESS');
  assert.equal((await calls()).filter(x => x.kind === 'lifecycle').length, 1);
  await button('Cancel lifecycle editor').click();
  await settle(await pending('lifecycle', deferred.id), null, 503);
  await page.getByText('Commercial lifecycle could not be loaded.', {exact:false}).waitFor();
  assert.equal(await activate.count(), 0);
  after = await lastId();
  await button('Reload lifecycle workspace').click();
  await settle(await pending('lifecycle', after), refreshed);
  await activate.waitFor();
  assert.equal((await calls()).filter(x => x.method === 'POST').length, 1, 'refresh recovery must never resubmit the contract');

  await boot(empty(), '?access=lifecycle');
  await settle(await pending('lifecycle'), lifecycle);
  await startContract();
  await button('Save draft').click();
  await settle(await pending('create-contract'), null, 503);
  await page.getByRole('button', {name:'Save draft', exact:true, disabled:true}).waitFor();
  await flush();
  assert.equal((await calls()).filter(x => x.kind === 'lifecycle').length, 1, 'an uncertain write cannot signal success');

  await collect();assert.deepEqual(errors, []);assert.deepEqual(unexpectedApi, []);assert.deepEqual(unexpectedRemote, []);assert.deepEqual(allUnexpected, []);assert.equal(downloads, 0);
  assert(allCalls.every(call => ['GET','POST'].includes(call.method) && call.url.startsWith('/api/v1/commercial-drafting/')), 'no legacy writes, acceptance or billing mutation exists');
  console.log('Commercial drafting actual React/service mocked browser journey passed: create contract, commercial/internal/pre-sales engagement, PO, milestone and immutable future revision; commercial draft review, native exit, link and browser history navigation, exact pinned decimal commands, read-only/no-access states, escaped content, failed-load/retry, uncertain-save lock, double-submit/scope/token/generation/selection/unmount/StrictMode races, keyboard and 390px layout.');
} finally {await browser.close();}
