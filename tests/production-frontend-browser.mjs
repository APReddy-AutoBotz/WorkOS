import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {once} from 'node:events';
import {get} from 'node:http';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright';
import express from 'express';

const brand = 'Synthetic & Co';
const deploymentIcon = '/workos-mark.svg?deployment';
execFileSync(process.execPath, ['scripts/build-frontend.mjs'], {
  env: {...process.env, APP_MODE:'production', VITE_PRODUCT_NAME: brand, VITE_PRODUCT_LOGO_URL: deploymentIcon, VITE_APP_MODE: 'production'},
  stdio: 'inherit',
});

const api = express();
api.use(express.text());
api.post('/api/preview-check', (req, res) => res.status(201).json({body: req.body, query: req.query}));
const server = api.listen(0, 'localhost');
await once(server, 'listening');
const preview = spawn(process.execPath, ['scripts/preview-frontend.mjs', '--host', '127.0.0.1', '--port', '0', '--strictPort'], {
  env: {...process.env, API_PORT: String(server.address().port)}, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({input: preview.stdout});
let browser;
try {
  const [line] = await once(lines, 'line', {signal: AbortSignal.timeout(10_000)});
  assert.ok(line.startsWith('Preview listening at '));
  const address = new URL(line.slice('Preview listening at '.length));
  assert.equal(address.protocol, 'http:');
  assert.equal(address.hostname, '127.0.0.1');
  assert.ok(Number(address.port) > 0);
  const origin = address.origin;
  const response = await fetch(origin + '/api/preview-check?q=one', {method: 'POST', body: 'preview body'});
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {body: 'preview body', query: {q: 'one'}});
  assert.equal((await fetch(origin + '/assets/missing.js')).status, 404);
  const hostCheck = get(origin, {headers: {Host: 'untrusted.example.test'}});
  const [denied] = await once(hostCheck, 'response');
  denied.resume();
  assert.equal(denied.statusCode, 403);
  browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (new URL(response.url()).pathname.startsWith('/assets/') && !response.ok()) errors.push(response.url());
  });
  await page.goto(origin + '/login');
  const signIn = page.getByText('Sign in', {exact: true}).first();
  await signIn.waitFor();
  assert.equal(await page.title(), brand);
  assert.equal(await page.locator('#workos-favicon').getAttribute('href'), deploymentIcon);
  // Exercise the deployed SVG at browser-tab, compact navigation and sign-in sizes.
  const mark = page.locator('img[src="'+deploymentIcon+'"]');
  await mark.waitFor();
  assert.equal(await mark.getAttribute('alt'),'');
  const samples = await mark.evaluate(async image => {
    await image.decode();
    return [16,28,44].map(size => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image,0,0,size,size);
      const pixels = ctx.getImageData(0,0,size,size).data;
      let ink = 0;
      for (let i=0; i<pixels.length; i+=4) {
        if (pixels[i+3]>127 && pixels[i+1]<180) ink++;
      }
      return {size, ink, corner:pixels[3]};
    });
  });
  for (const {size,ink,corner} of samples) {
    assert.ok(ink > size*size*0.2, 'mark must remain visible at '+size+'px');
    assert.equal(corner,0, 'mark must have a transparent margin');
  }
  assert.equal(await signIn.evaluate(el => getComputedStyle(el).textTransform), 'uppercase');
  await page.route('**/api/organization-setup/login-brand',route=>route.fulfill({json:{
    productName:'Synthetic Buyer Portal',logoUrl:'/workos-mark.svg?buyer',faviconUrl:'/workos-mark.svg?buyer-icon'}}));
  await page.reload();
  await page.waitForFunction(()=>document.title==='Synthetic Buyer Portal');
  assert.equal(await page.locator('#workos-favicon').getAttribute('href'),'/workos-mark.svg?buyer-icon');
  await page.locator('img[src="/workos-mark.svg?buyer"]').first().waitFor();
  assert.equal(await mark.count(),0);
  const retry = page.getByRole('button',{name:'Try again'});
  const enter = page.getByRole('link',{name:'Continue with Microsoft Entra'});
  const local = page.locator('form, input, [autocomplete="current-password"]');
  await retry.waitFor();
  assert.equal(await local.count(),0);
  let healthy = false;
  let provider = {enabled:true,provider:'entra',startUrl:'/api/auth/entra/start',redirectUri:origin+'/api/auth/entra/callback'};
  await page.route('**/api/health/ready',route=>route.fulfill({json:{
    status:'ready',database:'connected',migrations:'current',identityProvider:healthy?'available':'unavailable',
  }}));
  await page.route('**/api/auth/entra/config',route=>route.fulfill({json:provider}));
  const fail = async () => {
    await retry.click();
    await retry.waitFor();
    assert.equal(await enter.count(),0);
    assert.equal(await local.count(),0);
  };
  await fail();
  healthy=true;
  const valid = provider;
  for (const change of [{enabled:'true'},{startUrl:'https://foreign.example.test/'},
    {provider:'local'},{redirectUri:'https://other.example.test/api/auth/entra/callback'}]) {
    provider={...valid,...change};
    await fail();
  }
  provider=valid;
  await retry.click();
  await enter.waitFor();
  assert.equal(await enter.getAttribute('href'),'/api/auth/entra/start?returnTo=%2F');
  assert.equal(await local.count(),0);
  assert.equal(await page.getByText('Test account shortcuts').count(),0);
  for (const width of [1440,375]) {
    await page.setViewportSize({width,height:860});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await enter.focus();
    assert.ok(await enter.evaluate(el=>el===document.activeElement));
    if (process.env.WORKOS_LOGIN_CAPTURE) await page.screenshot({path:process.env.WORKOS_LOGIN_CAPTURE+'-'+width+'.png',fullPage:true});
  }
  await page.goto(origin+'/login?error=entra_callback_failed&logout=unconfirmed&returnTo=bad');
  await page.getByText(/Sign-in failed/).waitFor();
  await page.getByText(/Server sign-out could not be confirmed/).waitFor();
  assert.equal(await enter.getAttribute('href'),'/api/auth/entra/start?returnTo=%2F');
  healthy=false;
  await page.goto(origin+'/login?error=entra_session_failed');
  await retry.waitFor();
  assert.match(await page.getByRole('alert').innerText(),/Single sign-on is unavailable/);
  assert.equal(await enter.count(),0);
  healthy=true;
  await retry.click();
  await enter.waitFor();
  assert.match(await page.getByRole('alert').innerText(),/couldn’t confirm your session\./);
  for (const error of ['entra_session_failed&error=private-value','entra_session_timeout&workspace=private-value','private-value']) {
    await page.goto(origin+'/login?error='+error);
    await enter.waitFor();
    const alert = await page.getByRole('alert').innerText();
    assert.match(alert, /Sign-in failed/);
    assert.doesNotMatch(alert, /private-value|confirm your session/);
    assert.equal(await enter.getAttribute('href'),'/api/auth/entra/start?returnTo=%2F');
  }
  await page.goto(origin+'/login');
  await enter.waitFor();
  assert.equal(await enter.getAttribute('aria-describedby'),null);
  assert.equal(await page.getByRole('alert').count(),0);
  assert.deepEqual(errors, []);
  await verifyRefusedPair(browser,origin,valid);
  await verifyStartupRecovery(browser,origin,valid);
  await verifySessionRecovery(browser,origin,valid);
  await verifyWorkspaceReturn(browser,origin,valid);
  await verifyUnavailablePage(browser,origin);
  await new Promise(resolve => server.close(resolve));
  // Use a fresh client connection to check the proxy after the upstream has closed.
  const [unavailable] = await once(get(origin + '/api/preview-check', {
    agent: false, signal: AbortSignal.timeout(5000),
  }), 'response');
  unavailable.resume();
  assert.equal(unavailable.statusCode, 502);
} finally {
  await browser?.close();
  lines.close();
  if (preview.exitCode === null && preview.signalCode === null) {
    const closed = once(preview, 'close');
    preview.kill();
    await closed;
  }
  if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
console.log('Compiled login route, configured title, generated styles and application chunks passed.');

async function verifyUnavailablePage(browser, origin) {
  const page = await browser.newPage({viewport:{width:320,height:760}});
  const destination = origin + '/login?logout=unconfirmed';
  const documents = [], unsafe = [];
  let missing = true;
  page.on('request', request => {
    const url = new URL(request.url());
    if (request.isNavigationRequest()) documents.push(url.href);
    if (request.method() !== 'GET' || url.origin !== origin ||
        ['/api/auth/entra/start','/api/auth/entra/callback'].includes(url.pathname)) unsafe.push(url.pathname);
  });
  const loginModule = url => url.origin === origin && url.pathname.startsWith('/assets/Login-') && url.pathname.endsWith('.js');
  await page.route(loginModule, route => missing
    ? route.fulfill({status:404, body:'Synthetic unavailable module'})
    : route.continue());
  await page.goto(destination);
  const reload = page.getByRole('button',{name:'Reload page'});
  await reload.waitFor({timeout:5000});
  assert.ok(await reload.evaluate(el => el === document.activeElement));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await page.getByRole('link',{name:'Return to the dashboard'}).getAttribute('href'),'/');
  assert.doesNotMatch(await page.locator('body').innerText(), /\.js|Synthetic unavailable module|logout=|TypeError/);
  assert.deepEqual(documents,[destination]);

  // A persistent outage must wait for another explicit choice.
  await Promise.all([page.waitForEvent('domcontentloaded'), reload.press('Enter')]);
  await reload.waitFor({timeout:5000});
  assert.deepEqual(documents,[destination,destination]);
  missing = false;
  await reload.press('Enter');
  await page.getByText(/Server sign-out could not be confirmed/).waitFor();
  assert.equal(await reload.count(),0);
  assert.deepEqual(documents,[destination,destination,destination]);
  assert.deepEqual(unsafe,[]);
  await page.close();
}

async function verifyWorkspaceReturn(browser,origin,provider) {
  const ready = {status:'ready',database:'connected',identityProvider:'available',migrations:'current'};
  const unexpected = [];
  const preview = crypto.randomUUID();
  const key = 'sign-in-workspace';
  for (const [entry,expected,alter] of [
    ['/commercial-drafting?client=private#invoice','/commercial-drafting'],
    ['/commercial-drafting?client=private#invoice','/commercial-drafting','retry'],
    ['/approvals','/approvals','timeout'],
    ['/timesheets','/','late-retry'],
    ['/timesheets?teamsPreview='+preview,'/','retry-teams'],
    ['/timesheets/approval?worker=private#row','/timesheets/approval','cancel'],
    ['/reports/center','/reports/center','provider-failure'],
    ['/approvals','/approvals','start-failure'],
    ['/timesheets','/','cancel-expired'],
    ['/timesheets?teamsPreview='+preview,'/','cancel-teams'],
    ['/reports/center','/','invalid-state'],
    ['/commercial-drafting','/','ambiguous-error'],
    ['/timesheets','/timesheets'], ['/timesheets/approval','/timesheets/approval'],
    ['/reports/center','/reports/center'], ['/reports/data-quality','/reports/data-quality'],
    ['/approvals','/approvals'],
    ['/timesheets?teamsPreview='+preview,'/timesheets?teamsPreview='+preview],
    ['/employees/private','/'], ['/login?returnTo=/commercial-drafting&workspace=reports','/'],
    ['/approvals','/','expired'], ['/commercial-drafting','/','invalid'],
  ]) {
    const page = await browser.newPage({viewport:{width:375,height:820}});
    let starts = 0;
    const redirectError = {
      cancel:'access_denied', 'cancel-expired':'access_denied', 'cancel-teams':'access_denied',
      'provider-failure':'entra_callback_failed', 'start-failure':'entra_start_failed',
      'invalid-state':'entra_invalid_state', 'ambiguous-error':'access_denied&workspace=inbox',
    }[alter];
    const retry = !!redirectError || ['retry', 'timeout', 'late-retry', 'retry-teams'].includes(alter);
    const release = Promise.withResolvers();
    if (alter === 'timeout') await page.clock.install();
    page.on('pageerror',error=>unexpected.push(error.name));
    await page.route('**/api/**',async route=>{
      const url = new URL(route.request().url());
      if (url.pathname === '/api/organization-setup/login-brand') return route.fulfill({json:{}});
      if (url.pathname === '/api/health' || url.pathname === '/api/health/ready') return route.fulfill({json:ready});
      if (url.pathname === '/api/auth/entra/config') return route.fulfill({json:provider});
      if (url.pathname === '/api/auth/entra/start') {
        starts++;
        assert.equal(url.href,origin+'/api/auth/entra/start?returnTo=%2F');
        if (starts === 1 && redirectError)
          return route.fulfill({status:302,headers:{Location:'/login?error='+redirectError}});
        return route.fulfill({status:302,headers:{Location:'/auth/entra/complete'}});
      }
      if (retry && starts === 1 && url.pathname === '/api/auth/me') {
        if (alter === 'timeout') {
          await release.promise;
        }
        return route.fulfill({status:503,json:{}});
      }
      if (starts && url.pathname === '/api/auth/me') return route.fulfill({json:{
        id:'synthetic',username:'synthetic',roles:['Employee'],activeRole:'Employee',permissions:[],token:crypto.randomUUID(),
      }});
      if (starts && url.pathname === '/api/auth/organization-scopes') return route.fulfill({json:[]});
      unexpected.push(url.pathname);
      return route.abort();
    });
    await page.goto(origin+entry);
    const enter = page.getByRole('link',{name:'Continue with Microsoft Entra'});
    await enter.waitFor();
    assert.equal(starts,0);
    assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),key),null);
    if (entry.startsWith('/commercial-drafting')) {
      assert.equal(page.url(),origin+'/login');
      await page.getByText(/continue to the requested workspace/).waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    // Inspect the real click handler before the simulated identity round trip.
    await enter.evaluate(link=>link.addEventListener('click',e=>e.preventDefault(),{once:true}));
    await enter.press('Enter');
    const hint = await page.evaluate(k=>sessionStorage.getItem(k),key);
    if (entry.startsWith('/commercial-drafting')) {
      assert.equal(JSON.parse(hint).workspace,'commercial');
      assert.doesNotMatch(hint,/private|invoice|client|commercial-drafting/);
    }
    if (alter && !retry) await page.evaluate(({key,alter})=>sessionStorage.setItem(key,JSON.stringify({
      expires: Date.now()+(alter==='expired'?-1:60000),workspace:alter==='expired'?'inbox':'//example.invalid',
    })),{key,alter});
    const target = origin+await enter.getAttribute('href');
    if (alter === 'timeout') {
      try {
        await Promise.all([page.waitForRequest(origin+'/api/auth/me'), page.goto(target)]);
        await page.clock.fastForward(13000);
      } finally {
        release.resolve();
      }
    } else {
      await page.goto(target);
    }
    if (retry) {
      await page.waitForURL(origin+'/login?error='+(redirectError ?? (alter === 'timeout' ? 'entra_session_timeout' : 'entra_session_failed')));
      await enter.waitFor();
      assert.equal(starts,1);
      if (redirectError) {
        const retained = expected !== '/' || alter === 'cancel-expired';
        assert.equal(await page.getByText(/continue to the requested workspace/).count(),retained ? 1 : 0);
        if (redirectError === 'access_denied') assert.match(await page.getByRole('alert').innerText(),/Sign-in was interrupted/);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      } else {
        const warning = page.getByRole('alert');
        assert.match(await warning.innerText(),alter === 'timeout'
          ? /couldn’t confirm your session in time/
          : /couldn’t confirm your session\./);
        assert.match(await warning.innerText(),/Sign in again/);
        assert.doesNotMatch(await warning.innerText(),/Check your work account|private|invoice|client/i);
        assert.equal(await enter.getAttribute('aria-describedby'),await warning.getAttribute('id'));
        assert.ok(await warning.getAttribute('id'));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      }
      assert.ok(await page.evaluate(k=>!sessionStorage.getItem(k) && !sessionStorage.getItem('personal-teams-review'),key));
      if (alter === 'late-retry' || alter === 'cancel-expired') await page.clock.setFixedTime(new Date(JSON.parse(hint).expires + 1));
      // Only an explicit second action starts sign-in. A retry cannot extend the deadline.
      if (alter === 'retry') {
        await enter.press('Enter');
      } else {
        await enter.evaluate(link=>link.addEventListener('click',event=>event.preventDefault(),{once:true}));
        await enter.press('Enter');
        const saved = await page.evaluate(k=>sessionStorage.getItem(k),key);
        assert.equal(saved,alter === 'timeout' || (redirectError && expected !== '/') ? hint : null);
        await page.goto(origin+await enter.getAttribute('href'));
      }
    }
    await page.getByTestId('organization-scope-empty').waitFor();
    assert.equal(starts,retry ? 2 : 1);
    assert.equal(page.url(),origin+expected);
    assert.ok(await page.evaluate(k=>!sessionStorage.getItem(k) && !localStorage.getItem(k) &&
      !sessionStorage.getItem('personal-teams-review'),key));
    await page.close();
  }
  assert.deepEqual(unexpected,[]);
}

async function verifySessionRecovery(browser,origin,provider) {
  const page = await browser.newPage({viewport:{width:320,height:740}});
  await page.clock.install();
  const enter = page.getByRole('link',{name:'Continue with Microsoft Entra'});
  const errors = [], unexpected = [];
  page.on('pageerror',error=>errors.push(error.message));
  const ready = {status:'ready',database:'connected',identityProvider:'available',migrations:'current'};
  let reads = 0;
  let hold;
  let holdHealth;
  await page.route('**/api/**',async route=>{
    const req = route.request(), path = new URL(req.url()).pathname;
    if (req.method() !== 'GET' || await req.headerValue('authorization')) unexpected.push(path);
    if (path === '/api/health' && holdHealth) {
      holdHealth(route);
      return;
    }
    if (path === '/api/health' || path === '/api/health/ready') return route.fulfill({json:ready});
    if (path === '/api/auth/entra/config') return route.fulfill({json:provider});
    if (path === '/api/organization-setup/login-brand') return route.fulfill({json:{}});
    if (path === '/api/auth/me') {
      reads++;
      if (hold) {
        hold(route);
        hold=undefined;
        return;
      }
      return route.fulfill({status:401,json:{}});
    }
    unexpected.push(path);
    return route.abort();
  });
  for (const leave of [false,true]) {
    const pending = new Promise(resolve=>{ hold=resolve; });
    const aborted = page.waitForEvent('requestfailed',{
      predicate:r=>r.url()===origin+'/api/auth/me',timeout:8000,
    });
    await page.goto(origin+'/auth/entra/complete');
    await page.getByRole('status').filter({hasText:'Validating'}).waitFor();
    const held = await pending;
    if (leave) {
      // An in-app navigation must retire the request even when the tab remains open.
      await page.evaluate(()=>{
        history.pushState(null,'','/login');
        dispatchEvent(new PopStateEvent('popstate'));
      });
    } else {
      await page.clock.fastForward(12_000);
      await page.getByRole('alert').filter({hasText:'confirm your session in time'}).waitFor();
    }
    await aborted;
    await enter.waitFor();
    await held.fulfill({json:{id:'late',roles:['Employee'],activeRole:'Employee'}});
    await page.clock.fastForward(20_000);
    assert.equal(page.url(),origin+'/login'+(leave?'':'?error=entra_session_timeout'));
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('workos_session')===null &&
      sessionStorage.getItem('workos_api_token')===null && document.documentElement.scrollWidth<=innerWidth),true);
    assert.equal(await page.locator('form,input').count(),0);
    assert.equal(await enter.getAttribute('href'),'/api/auth/entra/start?returnTo=%2F');
  }
  await page.goto(origin+'/auth/entra/complete');
  await enter.waitFor();
  assert.match(await page.getByRole('alert').innerText(),/couldn’t confirm your session\./);
  await page.clock.fastForward(20_000);
  assert.equal(page.url(),origin+'/login?error=entra_session_failed');
  assert.equal(reads,3);

  // A callback owns both requests. Navigation and the overall deadline must
  // cancel even the first request, before the session endpoint can be read.
  for (const leave of [true,false]) {
    const pending = new Promise(resolve=>{ holdHealth=resolve; });
    const aborted = page.waitForEvent('requestfailed',{
      predicate:r=>r.url()===origin+'/api/health',timeout:5000,
    });
    await page.goto(origin+'/auth/entra/complete');
    const health = await pending;
    if (leave) {
      await page.evaluate(()=>{
        history.pushState(null,'','/login');
        dispatchEvent(new PopStateEvent('popstate'));
      });
    } else {
      await page.clock.fastForward(12_000);
      await page.getByRole('alert').filter({hasText:'confirm your session in time'}).waitFor();
    }
    await aborted;
    await enter.waitFor();
    await health.fulfill({json:ready});
    await page.clock.fastForward(15_000);
    assert.equal(reads,3);
    assert.equal(page.url(),origin+'/login'+(leave?'':'?error=entra_session_timeout'));
  }

  // Time on health counts towards the same twelve seconds as the session read.
  const pendingHealth = new Promise(resolve=>{ holdHealth=resolve; });
  const pendingSession = new Promise(resolve=>{ hold=resolve; });
  await page.goto(origin+'/auth/entra/complete');
  const health = await pendingHealth;
  await page.clock.fastForward(8_000);
  await health.fulfill({json:ready});
  const session = await pendingSession;
  const cancelled = page.waitForEvent('requestfailed',{
    predicate:r=>r.url()===origin+'/api/auth/me',timeout:5000,
  });
  await page.clock.fastForward(4_000);
  await cancelled;
  await page.getByRole('alert').filter({hasText:'confirm your session in time'}).waitFor();
  await session.fulfill({json:{id:'late',roles:['Employee'],activeRole:'Employee'}});
  await enter.waitFor();
  assert.equal(reads,4);
  assert.equal(page.url(),origin+'/login?error=entra_session_timeout');
  assert.ok(await page.evaluate(()=>!sessionStorage.getItem('workos_session') && !sessionStorage.getItem('workos_api_token')));
  assert.equal(await page.locator('form,input').count(),0);
  assert.deepEqual(unexpected,[]);
  assert.deepEqual(errors,[]);
  await page.close();
}

async function verifyRefusedPair(browser,origin,provider) {
  const ready = {status:'ready',database:'connected',identityProvider:'available',migrations:'current'};
  const health = '/api/health/ready', config = '/api/auth/entra/config';
  for (const slow of [health,config]) {
    const page = await browser.newPage({viewport:{width:320,height:740}});
    await page.clock.install();
    const held = Promise.withResolvers(), release = Promise.withResolvers();
    let refused = true;
    const checks = [];
    await page.route('**/api/**',async route=>{
      const path = new URL(route.request().url()).pathname;
      if (path==='/api/organization-setup/login-brand') return route.fulfill({json:{}});
      checks.push(path);
      if (refused && path===slow) {
        held.resolve();
        await release.promise;
      } else if (refused) {
        await held.promise;
        return route.fulfill({json:path===health ? {...ready,migrations:'pending'} : {...provider,enabled:false}});
      }
      return route.fulfill({json:path===health ? ready : provider});
    });
    try {
      // The refused check must cancel its peer before the eight-second deadline.
      await Promise.all([
        page.waitForEvent('requestfailed',{predicate:r=>r.url()===origin+slow,timeout:5000}),
        page.goto(origin+'/login'),
      ]);
      const retry = page.getByRole('button',{name:'Try again'});
      const enter = page.getByRole('link',{name:'Continue with Microsoft Entra'});
      await retry.waitFor({timeout:5000});
      assert.equal(await enter.count(),0);
      assert.equal(await page.locator('form,input').count(),0);
      await page.clock.fastForward(60000);
      assert.deepEqual(checks.slice().sort(),[config,health]);
      refused=false;
      await retry.press('Enter');
      await enter.waitFor({timeout:5000});
      release.resolve();
      await page.clock.fastForward(60000);
      assert.ok(await enter.evaluate(el=>el===document.activeElement));
      assert.deepEqual(checks.slice(2).sort(),[config,health]);
    } finally {
      release.resolve();
      await page.close();
    }
  }
}

async function verifyStartupRecovery(browser,origin,provider) {
  const page = await browser.newPage({viewport:{width:320,height:740},reducedMotion:'reduce'});
  const clock = page.clock;
  await clock.install({time:new Date('2026-01-01T12:00:00Z')});
  const enter = page.getByRole('link',{name:'Continue with Microsoft Entra'});
  const retry = page.getByRole('button',{name:'Try again'});
  const ready = {status:'ready',database:'connected',identityProvider:'available',migrations:'current'};
  let gateway = 504, config = provider, reads = 0, configs = 0, release;
  let brands = 0;
  await page.route('**/api/organization-setup/login-brand',route=>{
    brands++;
    return brands===1 ? route.fulfill({status:504}) : route.fulfill({json:{productName:'Recovered Portal'}});
  });
  const starts = [];
  page.on('request',request=>{
    if (request.url().includes('/api/auth/entra/start') || request.method()!=='GET') starts.push(request.method());
  });
  await page.route('**/api/auth/entra/config',route=>{
    configs++;
    return route.fulfill({json:config});
  });
  await page.route('**/api/health/ready',async route=>{
    reads++;
    if (gateway==='slow') {
      await new Promise(resolve=>{release=resolve;});
      return route.fulfill({json:ready});
    }
    if (gateway===200) return route.fulfill({json:ready});
    return route.fulfill({status:gateway,body:'unavailable'});
  });
  const checkNow = page.getByRole('button',{name:'Check now',exact:true});
  const waiting = async n=>{
    await page.getByText('Retry '+n,{exact:true}).waitFor({timeout:8000});
    assert.equal(await enter.count(),0);
    assert.equal(await retry.count(),0);
    assert.equal(await checkNow.count(),n===4?1:0);
    assert.equal(await page.locator('form,input').count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  };
  await page.goto(origin+'/login');
  await waiting(1);
  if (process.env.WORKOS_LOGIN_CAPTURE) await page.screenshot({path:process.env.WORKOS_LOGIN_CAPTURE+'-waiting.png',fullPage:true});
  gateway=502;
  await clock.fastForward(3000);
  await waiting(2);
  await clock.fastForward(8000);
  await waiting(3);
  await clock.fastForward(16000);
  await waiting(4);
  await clock.fastForward(23000);
  assert.deepEqual([reads,configs],[4,4]);
  await clock.fastForward(10000);
  await retry.waitFor({timeout:5000});
  await clock.fastForward(60000);
  assert.deepEqual([reads,configs],[5,5]);

  // An invalid callback paired with a gateway failure must suppress automatic retries.
  config={...provider,redirectUri:origin+'/unexpected'};
  await retry.press('Enter');
  await retry.waitFor({timeout:5000});
  await clock.fastForward(60000);
  assert.deepEqual([reads,configs],[6,6]);
  assert.equal(brands,1);
  assert.equal(await enter.count(),0);

  config=provider;
  gateway='slow';
  const request = page.waitForRequest(origin+'/api/health/ready');
  await retry.press('Enter');
  await request;
  await clock.fastForward(8000);
  await waiting(1);
  gateway=200;
  await clock.fastForward(3000);
  await enter.waitFor({timeout:5000});
  release();
  await page.getByText('Recovered Portal',{exact:true}).waitFor({timeout:5000});
  assert.equal(await page.title(),'Recovered Portal');
  await clock.fastForward(60000);
  assert.deepEqual([reads,configs],[8,8]);
  assert.equal(brands,2);
  assert.equal(await enter.getAttribute('href'),'/api/auth/entra/start?returnTo=%2F');

  // Even when the brand response arrives last, never block entry or retry indefinitely.
  await page.unroute('**/api/organization-setup/login-brand');
  await page.context().addCookies([{name:'display_preference',value:'compact',url:origin}]);
  for (const [status,expected] of [[502,2],[403,1],[200,1]]) {
    const responses=[];
    let releaseBrand;
    const hold=new Promise(resolve=>{releaseBrand=resolve;});
    await page.route('**/api/organization-setup/login-brand',async route=>{
      const req=route.request();
      responses.push([req.method(),await req.headerValue('cookie'),await req.headerValue('authorization')]);
      await hold;
      return route.fulfill({status,json:{}});
    });
    await page.reload();
    await enter.waitFor({timeout:5000});
    await enter.focus();
    assert.equal(await page.title(),brand);
    const finished=page.waitForResponse(r=>r.url().endsWith('/login-brand') && responses.length===expected,{timeout:5000});
    releaseBrand();
    await finished;
    await clock.fastForward(60000);
    assert.deepEqual(responses,Array(expected).fill(['GET',null,null]));
    assert.equal(await page.title(),brand);
    assert.ok(await enter.evaluate(el=>el===document.activeElement));
    await page.unroute('**/api/organization-setup/login-brand');
  }
  assert.deepEqual([reads,configs],[11,11]);

  // Reproduce three gateway refusals followed by a stalled pair on a sleeping host.
  await page.route('**/api/organization-setup/login-brand',route=>route.fulfill({json:{}}));
  const lateWindow=async ()=>{
    gateway=502;
    config=provider;
    await page.reload();
    await waiting(1);
    await clock.fastForward(3000);
    await waiting(2);
    await clock.fastForward(8000);
    await waiting(3);
    gateway='slow';
    const stalled=page.waitForRequest(origin+'/api/health/ready');
    await clock.fastForward(16000);
    await stalled;
    await clock.fastForward(8000);
    await waiting(4);
    gateway=200;
    release();
  };
  await lateWindow();
  await clock.fastForward(18000);
  assert.deepEqual([reads,configs],[15,15]);
  assert.equal(await enter.count(),0);
  await clock.fastForward(7000);
  await enter.waitFor({timeout:5000});
  await clock.fastForward(60000);
  assert.deepEqual([reads,configs],[16,16]);

  // The keyboard shortcut consumes the last probe. Never run a second timer behind it.
  await lateWindow();
  await checkNow.press('Enter');
  await enter.waitFor({timeout:5000});
  assert.ok(await enter.evaluate(el=>el===document.activeElement));
  await clock.fastForward(60000);
  assert.deepEqual([reads,configs],[21,21]);

  await lateWindow();
  config={...provider,enabled:false};
  await checkNow.press('Enter');
  await retry.waitFor({timeout:5000});
  assert.ok(await retry.evaluate(el=>el===document.activeElement));
  await clock.fastForward(60000);
  assert.equal(await enter.count(),0);
  assert.deepEqual([reads,configs],[26,26]);
  await lateWindow();
  await page.goto('about:blank');
  await clock.fastForward(60000);
  assert.deepEqual([reads,configs],[30,30]);

  const stall = async delay=>{
    gateway='slow';
    const pending=page.waitForResponse(origin+'/api/auth/entra/config');
    if (delay) await clock.fastForward(delay);
    else await page.reload();
    await pending;
    await clock.fastForward(8000);
  };
  // A gateway refusal followed by two deadlines already consumed 27 seconds.
  gateway=502;
  await page.goto(origin+'/login');
  await waiting(1);
  await stall(3000);
  await waiting(2);
  release();
  await stall(8000);
  await waiting(3);
  release();
  gateway=200;
  await clock.fastForward(5000);
  assert.deepEqual([reads,configs],[33,33]);
  await clock.fastForward(5000);
  await enter.waitFor({timeout:5000});
  await clock.fastForward(60000);
  assert.deepEqual([reads,configs],[34,34]);

  // Three deadlines leave only a second to the target. Preserve the minimum gap.
  await stall(0);
  await waiting(1);
  release();
  await stall(3000);
  await waiting(2);
  release();
  await stall(8000);
  await waiting(3);
  release();
  gateway=200;
  config={...provider,enabled:false};
  await clock.fastForward(1000);
  assert.deepEqual([reads,configs],[37,37]);
  await clock.fastForward(2500);
  await retry.waitFor({timeout:5000});
  await clock.fastForward(60000);
  assert.equal(await enter.count(),0);
  assert.deepEqual([reads,configs],[38,38]);

  // A sleeping gateway may reject both routes immediately for over half a minute.
  let gatewayConfig = 504;
  await page.route('**/api/auth/entra/config',route=>{
    configs++;
    return gatewayConfig===200 ? route.fulfill({json:config}) : route.fulfill({status:gatewayConfig});
  });
  const dualGateway=async ()=>{
    const before=[reads,configs];
    gateway=502;
    gatewayConfig=504;
    config=provider;
    await page.reload();
    for (const [index,delay] of [3000,8000,16000].entries()) {
      await page.getByRole('status').filter({hasText:'Retry '+(index+1)}).waitFor({timeout:5000});
      await clock.fastForward(delay);
    }
    await checkNow.waitFor({timeout:5000});
    assert.deepEqual([reads,configs],before.map(n=>n+4));
    assert.equal(await enter.count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  };

  await dualGateway();
  await checkNow.focus();
  gateway=gatewayConfig=200;
  await clock.fastForward(9500);
  assert.deepEqual([reads,configs],[42,42]);
  await clock.fastForward(5000);
  await enter.waitFor({timeout:5000});
  assert.ok(await enter.evaluate(el=>el===document.activeElement));
  await clock.fastForward(60000);
  assert.deepEqual([reads,configs],[43,43]);

  // Still sleeping at the intermediate check. Keep the minute deadline and then stop.
  await dualGateway();
  await clock.fastForward(14500);
  await page.getByText('Retry 5',{exact:true}).waitFor({timeout:5000});
  await clock.fastForward(13000);
  assert.deepEqual([reads,configs],[48,48]);
  await checkNow.focus();
  await clock.fastForward(6000);
  await retry.waitFor({timeout:5000});
  assert.ok(await retry.evaluate(el=>el===document.activeElement));
  await clock.fastForward(60000);
  assert.deepEqual([reads,configs],[49,49]);

  // Manual activation uses the same pending check as the timer.
  await dualGateway();
  await checkNow.press('Enter');
  await page.getByText('Retry 5',{exact:true}).waitFor({timeout:5000});
  assert.ok(await checkNow.evaluate(el=>el===document.activeElement));
  await clock.fastForward(18000);
  assert.deepEqual([reads,configs],[54,54]);
  gateway=gatewayConfig=200;
  await checkNow.press('Enter');
  await enter.waitFor({timeout:5000});
  await clock.fastForward(60000);
  assert.deepEqual([reads,configs],[55,55]);

  // A refusal at the intermediate check cancels the remaining wait.
  await dualGateway();
  gatewayConfig=200;
  config={...provider,redirectUri:origin+'/wrong'};
  await checkNow.press('Enter');
  await retry.waitFor({timeout:5000});
  await clock.fastForward(60000);
  assert.deepEqual([reads,configs],[60,60]);
  assert.equal(await enter.count(),0);

  await dualGateway();
  await page.goto('about:blank');
  await clock.fastForward(60000);
  assert.deepEqual([reads,configs],[64,64]);
  assert.deepEqual(starts,[]);
  await page.close();
}
