import assert from 'node:assert/strict';

export async function verifyCurrentAccess({context, baseUrl, request, user}) {
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  const account = page.getByRole('button',{name:/^Account menu for /});
  const refresh = page.getByRole('button',{name:/^Refresh my access/});
  const profiles = page.getByRole('navigation',{name:'Primary'}).getByRole('link',{name:'Client profiles',exact:true});
  const me = '**/api/auth/me';
  const open = async () => {
    await account.click();
    await refresh.press('Enter');
  };
  const verifyRefresh = async (action, granted) => {
    // The old account button can still be visible while React starts navigation.
    const [response] = await Promise.all([page.waitForResponse(me), action()]);
    assert.equal(response.status(),200);
    assert.equal((await response.json()).permissions.includes('commercial.clients.view'),granted);
    await account.waitFor();
    const saved = await page.evaluate(() =>
      JSON.parse(sessionStorage.getItem('workos_session')).permissions.includes('commercial.clients.view'));
    assert.equal(saved,granted);
  };
  const snapshot = () => page.evaluate(() => {
    const {permissions, ...actor} = JSON.parse(sessionStorage.getItem('workos_session'));
    return JSON.stringify([actor,sessionStorage.getItem('workos_api_token'),sessionStorage.getItem('workos_organization_scope')]);
  });
  const calls = [];
  page.on('request',req=>{
    const path = new URL(req.url()).pathname;
    if (path === '/api/auth/me' || (path.startsWith('/api/') && req.method() !== 'GET')) calls.push(req.method()+' '+path);
  });
  try {
    await page.goto(baseUrl+'/admin');
    const trigger = page.getByLabel('Over-allocation Trigger (%)',{exact:true});
    const baseline = await trigger.inputValue();
    const original = await snapshot();
    assert.equal(await profiles.count(),0);
    await trigger.fill('119');
    await open();
    await page.getByRole('dialog',{name:'Leave business rules?'}).getByRole('button',{name:'Keep editing'}).click();
    assert.equal(await trigger.inputValue(),'119');
    assert.deepEqual(calls,[]);
    await trigger.fill(baseline);
    const grant = await request('/api/permissions/user-grants',{method:'POST',body:{userId:user.id,permissionKey:'commercial.clients.view'}});
    assert.equal(grant.status,200);
    await page.setViewportSize({width:320,height:800});
    await account.click();
    assert.ok(await refresh.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
    await verifyRefresh(() => refresh.press('Enter'),true);
    await page.setViewportSize({width:1280,height:860});
    await profiles.waitFor();
    assert.ok(await snapshot()===original);
    assert.ok(!(await context.cookies(baseUrl)).some(cookie=>cookie.name==='workos_session'));
    assert.equal((await request('/api/permissions/user-grants/'+grant.body.id,{method:'DELETE'})).status,200);
    await verifyRefresh(open,false);
    assert.equal(await profiles.count(),0);
    assert.ok(await snapshot()===original);
    assert.deepEqual(calls,['GET /api/auth/me','GET /api/auth/me']);

    await page.route(me,route=>route.fulfill({json:{...user,permissions:['commercial.clients.view','commercial.clients.view']}}),{times:1});
    await open();
    await page.getByText(/Your access could not be verified/).waitFor();
    assert.equal(await profiles.count(),0);
    await verifyRefresh(() => page.getByRole('button',{name:'Try again'}).click(),false);
    assert.equal(await profiles.count(),0);
    assert.ok(await snapshot()===original);
    for (const fault of ['account','role','scope','replacement','expired']) {
      await page.goto(baseUrl+'/admin');
      await account.waitFor();
      await page.route(me,async route=>{
        if (fault==='scope') await page.evaluate(()=>sessionStorage.removeItem('workos_organization_scope'));
        if (fault==='replacement') await page.evaluate(()=>sessionStorage.setItem('workos_api_token',crypto.randomUUID()));
        if (fault==='expired' || fault==='replacement') return route.fulfill({status:401,json:{}});
        return route.fulfill({json:{...user,id:fault==='account'?crypto.randomUUID():user.id,
          activeRole:fault==='role'?'Employee':user.activeRole,permissions:['commercial.clients.view']}});
      },{times:1});
      await open();
      if (fault==='expired') {
        await page.waitForURL(baseUrl+'/login');
        assert.ok(await page.evaluate(()=>['workos_api_token','workos_session','workos_organization_scope'].every(k=>sessionStorage.getItem(k)===null)));
      } else {
        await page.getByText(/Your session or role changed/).waitFor();
        assert.ok(await page.evaluate(()=>!!sessionStorage.getItem('workos_api_token') &&
          !JSON.parse(sessionStorage.getItem('workos_session')).permissions.includes('commercial.clients.view')));
      }
    }
    assert.deepEqual(calls,Array(9).fill('GET /api/auth/me'));
    console.log('Current access grant, revoke, mobile, unsaved edits, invalid response, retry, stale role, scope, replacement and expiry passed.');
  } finally {
    await page.close();
  }
}
