import assert from 'node:assert/strict';
import {randomBytes, scryptSync} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {chromium} from 'playwright';
import {withCommercialDatabase,migrateCommercialDatabase,seedCommercialIdentities,withCommercialApi} from './support/commercial-drafting-test.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
await withCommercialDatabase(async ({pool,databaseUrl}) => {
  await migrateCommercialDatabase(pool);
  const identities = await seedCommercialIdentities(pool);
  const password = randomBytes(24).toString('base64url') + '-Synthetic!92', salt = randomBytes(16).toString('hex');
  await pool.query('update users set password_hash=$1,must_change_password=true where id=$2',
    [`scrypt$${salt}$${scryptSync(password,salt,64).toString('hex')}`, identities.manager.id]);
  await withCommercialApi({databaseUrl,identities}, async ({baseUrl:apiUrl,request}) => {
    // Local password changes are a non-production flow. Keep API authentication
    // mandatory and exercise the same durable database revocation on logout.
    const fixtureServer = await startFixtureServer({root, application:true, apiUrl, mode:'test',
      publicEnv:{VITE_ALLOW_TEST_FALLBACK:'false'}, modules:{authService:'src/services/authService.ts'}});
    let browser;
    try {
      browser = await chromium.launch({headless:true});
      const origin = fixtureServer.url;
      // Load the compiled login page separately from interaction
      // deadlines; this fixture is a workflow check, not a cold-start benchmark.
      const warmPage = await browser.newPage();
      try {
        await warmPage.goto(`${origin}/login`,{timeout:60000});
        await warmPage.getByRole('button',{name:'Open Workspace',exact:true}).waitFor({timeout:60000});
      } finally { await warmPage.close(); }
      console.log('Compiled login page ready; interaction deadlines unchanged.');
      const page = await browser.newPage();
      await page.bringToFront();
      page.setDefaultTimeout(15000);
      const signOut = page.getByRole('button',{name:'Sign out',exact:true});
      const login = async passwordToUse => {
        await page.goto(`${origin}/login`);
        await page.getByLabel('Username',{exact:true}).fill(identities.manager.username);
        await page.getByLabel('Password',{exact:true}).fill(passwordToUse);
        await page.getByRole('button',{name:'Open Workspace',exact:true}).click();
        await signOut.waitFor();
        return page.evaluate(() => sessionStorage.getItem('workos_api_token'));
      };
      const first = await login(password);
      assert.ok(first);
      const nextPassword = randomBytes(24).toString('base64url') + '-Synthetic!93';
      const passwordHeading = page.getByRole('heading',{name:'Change Password',exact:true});
      await passwordHeading.waitFor();
      const updatePassword = page.getByRole('button',{name:'Update Password',exact:true});
      await updatePassword.waitFor();
      // Model a password manager populating the live form without input events.
      // Collect only field names and validity so failures cannot expose credentials.
      const formReady = await updatePassword.evaluate((button, credentials) => {
        if (button.disabled) return false;
        const form = button.form;
        const fields = ['currentPassword', 'newPassword', 'confirmPassword'];
        const inputs = fields.map(name => form?.elements.namedItem(name));
        if (!inputs.every(input => input instanceof HTMLInputElement && input.type === 'password')) return false;
        const events = {submitted: false, invalidFields: []};
        window.passwordChangeTestEvents = events;
        form.addEventListener('invalid', event => events.invalidFields.push(event.target.name), true);
        form.addEventListener('submit', () => { events.submitted = true; }, {once:true});
        const values = [credentials.current, credentials.next, credentials.next];
        inputs.forEach((input, index) => { input.value = values[index]; });
        return inputs.every(input => input.validity.valid);
      }, {current:password,next:nextPassword});
      assert.ok(formReady, 'the enabled mandatory password form has three valid password fields');
      const isPasswordChange = request => request.url() === `${origin}/api/auth/change-password`
        && request.method() === 'POST';
      const network = {requested: false, failed: false, status: null};
      page.on('request', request => { if (isPasswordChange(request)) network.requested = true; });
      page.on('requestfailed', request => { if (isPasswordChange(request)) network.failed = true; });
      page.on('response', response => { if (isPasswordChange(response.request())) network.status = response.status(); });
      const changeResponse = page.waitForResponse(response => isPasswordChange(response.request()))
        .catch(error => ({error}));
      try {
        // Activate the native submit button without relying on the modal's pointer geometry.
        await updatePassword.press('Space');
        const response = await changeResponse;
        if ('error' in response) throw response.error;
        assert.equal(await page.evaluate(() => window.passwordChangeTestEvents?.submitted),true);
        assert.equal(response.status(),200);
        const body = await response.json();
        assert.ok(Object.keys(body).length === 2, 'password change response has only the expected fields');
        const {status,mustChangePassword} = body;
        assert.deepEqual({status,mustChangePassword},{status:'ok',mustChangePassword:false});
      } catch (error) {
        const formEvents = await page.evaluate(() => window.passwordChangeTestEvents ?? null).catch(() => null);
        console.error('Password change browser diagnostics', JSON.stringify({formEvents,network}));
        throw error;
      }
      await passwordHeading.waitFor({state:'hidden'});
      const {rows:changes}=await pool.query(`select old_value,new_value from audit_logs
        where user_id=$1 and entity_id=$1 and action='Change Password'`,[identities.manager.id]);
      assert.deepEqual(changes,[{old_value:{mustChangePassword:true},new_value:{mustChangePassword:false}}]);
      // Open from the signed-in tab so the browser copies its real session storage.
      const opened = page.waitForEvent('popup');
      await page.evaluate(() => { window.open('/', '_blank'); });
      const sibling = await opened;
      await sibling.getByTestId('organization-scope-selected').waitFor({state:'attached'});
      const tabState = () => sibling.evaluate(() =>
        ['workos_api_token','workos_organization_scope','workos_session'].map(key => !!sessionStorage.getItem(key)));
      assert.deepEqual(await tabState(), [true, true, true]);
      await sibling.getByRole('link',{name:'Governance Settings',exact:true}).click();
      await sibling.getByLabel('Over-allocation Trigger (%)',{exact:true}).fill('123');
      await sibling.getByText('Unsaved changes apply across the deployment when saved.',{exact:true}).waitFor();
      const siblingPosts = [];
      sibling.on('request', req => { if(req.method()==='POST') siblingPosts.push(new URL(req.url()).pathname); });
      await page.bringToFront();
      let releaseLogout, observeLogout;
      const logoutHeld = new Promise(resolve => {releaseLogout = resolve;});
      const logoutObserved = new Promise(resolve => {observeLogout = resolve;});
      await page.route('**/api/auth/logout', async route => {
        observeLogout();
        await logoutHeld;
        await route.continue();
      });
      // Clearing device authority can make a route guard navigate before the
      // server transaction finishes. Observe its acknowledgement before replay.
      const logoutResponse = page.waitForResponse(response => response.url() === `${origin}/api/auth/logout`
        && response.request().method() === 'POST');
      await signOut.click();
      await logoutObserved;
      await page.getByRole('status').filter({hasText:'Signing out…'}).waitFor();
      assert.equal(await signOut.count(),0,'the protected workspace must close while sign-out is pending');
      assert.equal(await page.evaluate(() => sessionStorage.getItem('workos_api_token')),null,
        'device credentials clear before server acknowledgement');
      assert.equal((await request('/api/auth/me',{headers:{Authorization:`Bearer ${first}`}})).status,200,
        'a withheld logout request has not revoked the server session');
      assert.deepEqual(await tabState(), [true, true, true], 'a pending logout is not a confirmed revocation');
      releaseLogout();
      const acknowledgedLogout = await logoutResponse;
      assert.equal(acknowledgedLogout.status(),200);
      assert.equal((await acknowledgedLogout.json()).status,'ok');
      await page.waitForURL(`${origin}/login`);
      assert.equal((await request('/api/auth/me',{headers:{Authorization:`Bearer ${first}`}})).status,401);
      assert.deepEqual(await page.evaluate(() => ['workos_api_token','workos_organization_scope','workos_session'].map(k=>sessionStorage.getItem(k))),[null,null,null]);
      await sibling.waitForURL(origin+'/login', {timeout:15000});
      assert.deepEqual(siblingPosts, [], 'the other tab does not save a draft or issue another logout');
      assert.equal(await sibling.getByLabel('Over-allocation Trigger (%)',{exact:true}).count(),0);
      await sibling.reload({waitUntil:'commit'});
      await sibling.getByRole('button',{name:'Open Workspace',exact:true}).waitFor();
      assert.deepEqual(await tabState(), [false, false, false]);
      assert.equal(await sibling.getByTestId('organization-scope-selected').count(), 0);
      assert.equal(await page.evaluate(() => localStorage.getItem('workos:check-session')),null);
      assert.equal((await pool.query("select count(*)::int n from audit_logs where action='Logout'")).rows[0].n,1);
      await page.unroute('**/api/auth/logout');

      const second = await login(nextPassword);
      await page.getByRole('link',{name:'Governance Settings',exact:true}).click();
      await page.getByLabel('Over-allocation Trigger (%)',{exact:true}).fill('122');
      await page.getByText('Unsaved changes apply across the deployment when saved.',{exact:true}).waitFor();
      // A hint arriving late after a new sign-in must leave the new form intact.
      const checked = page.waitForResponse(res => res.url()===origin+'/api/auth/organization-scopes'
        && res.request().method()==='GET');
      await sibling.evaluate(() => {
        localStorage.setItem('workos:check-session','signed-out');
        localStorage.removeItem('workos:check-session');
      });
      const fresh = await checked;
      assert.equal(fresh.status(),200);
      assert.ok(!(await fresh.request().headerValue('cookie')), 'the background check must omit cookies');
      assert.equal(await page.getByLabel('Over-allocation Trigger (%)',{exact:true}).inputValue(),'122');
      assert.ok(await page.evaluate(() => sessionStorage.getItem('workos_api_token')) === second, 'current sign-in survives');
      await sibling.evaluate(() => {
        window.unconfirmedHints=0;
        window.addEventListener('storage', event => {
          if (event.key==='workos:check-session' && event.newValue) window.unconfirmedHints++;
        });
      });
      let releaseRefresh, observedRefresh;
      const heldRefresh = new Promise(resolve => {releaseRefresh = resolve;});
      const refreshObserved = new Promise(resolve => {observedRefresh = resolve;});
      await page.route('**/api/auth/me', async route => {
        const response = await route.fetch();
        observedRefresh();
        await heldRefresh;
        await route.fulfill({response});
      });
      await page.evaluate(() => {window.syntheticPendingRefresh = import('/tests/fixtures/authService.js').then(({authService}) => authService.refreshSession());});
      await refreshObserved;
      await page.route('**/api/auth/logout',route=>route.abort('connectionfailed'));
      await signOut.click();
      await page.waitForURL(`${origin}/login?logout=unconfirmed`);
      assert.equal(await page.getByRole('dialog',{name:'Leave business rules?'}).count(),0,
        'signing out must retire the draft, including when delivery fails');
      await page.getByText('Signed out on this device',{exact:true}).waitFor();
      await page.getByText('Server sign-out could not be confirmed. Your server session may remain active until it expires.',{exact:true}).waitFor();
      releaseRefresh();
      assert.equal(await page.evaluate(() => window.syntheticPendingRefresh), null, 'late refresh must not restore a signed-out session');
      assert.deepEqual(await page.evaluate(() => ['workos_api_token','workos_organization_scope','workos_session'].map(k=>sessionStorage.getItem(k))),[null,null,null]);
      assert.equal((await request('/api/auth/me',{headers:{Authorization:`Bearer ${second}`}})).status,200,
        'failed delivery must not be misrepresented as server revocation');
      assert.equal(await sibling.evaluate(() => window.unconfirmedHints),0);
      await sibling.close();
      console.log('Other tab retired without reload after server acknowledgement. Independent login and unsaved form survived a late notice.');
      console.log('Actual login, password change and sidebar logout browser journey passed: audited password requirement change, sign-in with the new credential, persisted revocation, late refresh rejection and unconfirmed logout warning.');
    } finally {await browser?.close();await fixtureServer.close();}
  });
});
