import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {commercialFixture as f,withCommercialDatabase,migrateCommercialDatabase,withCommercialApi} from './support/commercial-drafting-test.mjs';
import {seedCategory,categoryDefinition} from './support/work-category-test.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
await withCommercialDatabase(async({pool,databaseUrl})=>{
  await migrateCommercialDatabase(pool);
  const {identities,today}=await seedCategory(pool);
  await withCommercialApi({databaseUrl,identities},async({baseUrl:apiUrl,request,tokenFor})=>{
    const setup=async(path,body)=>{
      const r=await request(path,{method:'POST',body});
      assert.ok([200,201].includes(r.status),JSON.stringify(r.body));
    };
    await setup('/api/allocations',{employee_id:f.ownerId,project_id:f.projectId,percentage:20,start_date:today,end_date:today,billable:true,status:'Active'});
    await setup('/api/v1/work-capture-modes/settings',{expectedLatestId:null,enabledModes:['daily','weekly']});
    await setup('/api/v1/work-categories/catalogs',{expectedLatestId:null,effectiveFrom:today,reason:'Synthetic employee activity choices',
      definition:{enabled:true,categories:[
        categoryDefinition('SERVICE','buyer_defined',['project'],{billability:'project_bound',label:'Priority support'}),
        categoryDefinition('PRODUCT','internal_delivery',['none','project'],{label:'Internal tooling'}),
        categoryDefinition('OPS','buyer_defined',['none'],{label:'Lab maintenance'}),
      ]}});
    const server=await startFixtureServer({root,fixtures:['work-category'],apiUrl,publicEnv:{VITE_APP_MODE:'production',VITE_ALLOW_TEST_FALLBACK:'false'}});
    let browser;
    try {
      browser=await chromium.launch();
      const context=await browser.newContext({viewport:{width:1280,height:900}});
      const page=await context.newPage();
      page.setDefaultTimeout(12000);
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await context.addInitScript(({session,scope,token})=>{
        sessionStorage.setItem('workos_session',JSON.stringify(session));
        sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
        sessionStorage.setItem('workos_api_token',token);
      },{session:{id:f.ownerId,employeeId:identities.reader.employeeId,name:'Synthetic worker',role:'Employee',permissionRole:'Employee',
        permissions:['timesheets.submit','projects.view','employees.view']},scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},token:tokenFor(identities.reader)});
      const button=name=>page.getByRole('button',{name,exact:true});
      const dialog=page.getByRole('dialog',{name:'Add time'});
      const savedMessage='Draft timesheet saved.';
      const confirmation=page.getByText(savedMessage,{exact:true});
      const save=async()=>{
        let release;
        const held=new Promise(resolve=>{release=resolve;});
        const path='**/api/timesheets';
        const delayed=async route=>{
          if(route.request().method()==='POST')await held;
          await route.continue();
        };
        await page.route(path,delayed);
        const sent=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/timesheets'&&r.method()==='POST');
        try {
          await button('Save Draft').click();
          await sent;
          assert.equal(await confirmation.count(),0);
        } finally {
          release();
        }
        const result=await (await sent).response();
        await page.unroute(path,delayed);
        assert.ok(result);
        assert.equal(result.status(),200,await result.text());
        await confirmation.waitFor();
        const status=page.getByRole('status').filter({hasText:savedMessage});
        assert.equal(await status.count(),1);
        const message=await confirmation.boundingBox();
        const action=await button('Save Draft').boundingBox();
        const viewport=page.viewportSize();
        assert.ok(message && action && viewport);
        assert.ok(message.y>=0 && message.y+message.height<=viewport.height,'Save confirmation must be visible without scrolling');
        assert.ok(Math.abs(message.y-action.y)<64,'Confirmation must be next to Save Draft');
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      };
      const start=async()=>{
        await button('Add time').click();
        await button('Show assignments').click();
        const options=dialog.getByRole('listbox');
        assert.doesNotMatch(await options.innerText(),/Training|Non-billable client work|Priority support/);
      };
      const finish=async(note)=>{
        await dialog.getByLabel('Note (optional)').fill(note);
        await dialog.getByRole('button',{name:'Add time',exact:true}).click();
        await dialog.waitFor({state:'hidden'});
      };
      await page.goto(server.url+'/tests/fixtures/work-category.html');
      await button('Day').waitFor();
      // Keep the first response outstanding through a successful explicit retry.
      let recoveryWrites = 0;
      const countWrites = request => {
        if (request.method() !== 'GET' && new URL(request.url()).pathname === '/api/timesheets') recoveryWrites++;
      };
      page.on('request', countWrites);
      for (const path of ['/api/timesheets', '/api/v1/work-categories/options']) {
        const matches = url => url.pathname === path;
        let reads = 0;
        let release;
        const hold = new Promise(resolve => { release = resolve; });
        await page.route(matches, async route => {
          if (++reads !== 1) return route.continue();
          const response = await route.fetch();
          await hold;
          await route.fulfill({response});
        });
        try {
          await button('Reload work').click();
          const message = page.getByText('Loading this week took too long. Choose Reload work to try again.', {exact:true});
          await message.waitFor({timeout: 15_000});
          assert.ok(await page.getByRole('alert').filter({has:message}).isVisible());
          assert.equal(reads, 1);
          assert.equal(await button('Add time').count(), 0);
          assert.equal(await button('Save Draft').count(), 0);
          await button('Reload work').press('Enter');
          await button('Day').waitFor();
          await message.waitFor({state:'hidden'});
          assert.equal(reads, 2);
        } finally {
          release();
          await page.unrouteAll({behavior:'wait'});
        }
        await button('Add time').waitFor();
      }
      page.off('request', countWrites);
      assert.equal(recoveryWrites, 0);
      await button('Day').click();
      await start();
      await dialog.getByRole('option',{name:'Work without a client or assignment'}).click();
      const category=dialog.getByLabel('Activity category');
      assert.equal(await category.locator('option[value=SERVICE]').count(),0);
      await category.selectOption('PRODUCT');
      await dialog.getByLabel(/^Add hours for/).fill('1.25');
      await finish('Improved the internal reporting tool');
      await start();
      const search=dialog.getByRole('combobox',{name:/or work type/});
      await search.fill('legacy delivery');
      await search.press('Enter');
      await dialog.getByLabel(/^Add hours for/).fill('2');
      await category.selectOption('SERVICE');
      await dialog.getByRole('checkbox').check();
      await finish('Covered the contracted support window');
      await page.setViewportSize({width:375,height:812});
      await save();
      const hours=page.getByRole('textbox',{name:/ hours for /}).first();
      const previous=await hours.inputValue();
      await hours.fill('25');
      assert.equal(await confirmation.count(),0);
      await page.getByText(/Unsaved changes/).waitFor();
      await hours.fill(previous);
      await page.setViewportSize({width:1280,height:900});
      // Leave a phone on the same saved week while the first tab records more work.
      const phone=await context.newPage();
      phone.setDefaultTimeout(12000);
      phone.on('pageerror',e=>errors.push(e.message));
      await phone.setViewportSize({width:320,height:812});
      await phone.goto(page.url());
      const tap=name=>phone.getByRole('button',{name,exact:true}).click();
      await tap('Day');
      await phone.getByText('Week total · 3.25h',{exact:true}).waitFor();
      const days=phone.getByRole('region',{name:'Time entries'}).locator('button[aria-pressed]');
      await days.first().waitFor();
      assert.equal(await days.count(),7);
      for (const width of [320,360,375,390,412,768]) {
        await phone.setViewportSize({width,height:812});
        const layout=await days.evaluateAll(buttons=>buttons.map(button=>{
          const hours=button.querySelector('strong');
          const date=button.querySelector('span');
          return {
            top:hours.getBoundingClientRect().top,
            lines:Math.round(date.getBoundingClientRect().height/parseFloat(getComputedStyle(date).lineHeight)),
            overflow:button.scrollWidth-button.clientWidth,
            hours:hours.textContent,
          };
        }));
        assert.ok(layout.every(d=>Math.abs(d.top-layout[0].top)<1 && d.overflow===0),'Daily totals at '+width);
        assert.ok(layout.some(d=>d.hours==='3.25h'));
        if (width<=375 || width>=768) assert.ok(layout.every(d=>d.lines===(width<=375?2:1)));
      }
      await phone.setViewportSize({width:320,height:812});
      const editPhone=async()=>{
        await tap('Add time');
        const add=phone.getByRole('dialog',{name:'Add time'});
        await tap('Show assignments');
        await add.getByRole('option',{name:/legacy delivery/}).click();
        await add.locator('input[inputmode=decimal]:enabled').fill('1.5');
        await add.getByLabel('Activity category').selectOption('SERVICE');
        await add.getByLabel('Note (optional)').fill('Follow-up call');
        await add.getByLabel('Reference (optional)').fill('SYN-FOLLOW');
        await add.getByRole('button',{name:'Add time',exact:true}).click();
        await add.waitFor({state:'hidden'});
      };
      await editPhone();
      await button('Week').click();
      await start();
      await dialog.getByRole('option',{name:/legacy delivery/}).click();
      await dialog.locator('input[inputmode=decimal]:enabled').fill('0.75');
      await category.selectOption('SERVICE');
      assert.equal(await dialog.getByRole('checkbox').isChecked(),false);
      await finish('Courtesy follow-up');
      await save();
      await button('Dismiss notice').press('Enter');
      assert.equal(await confirmation.count(),0);
      const conflict=phone.waitForResponse(r=>new URL(r.url()).pathname==='/api/timesheets'&&r.request().method()==='POST');
      await tap('Save Draft');
      assert.equal((await conflict).status(),409);
      assert.equal(await phone.getByText(savedMessage,{exact:true}).count(),0);
      const local=phone.getByRole('region',{name:'Local week'});
      await local.getByText('4.75h',{exact:true}).waitFor();
      for (const text of ['1.5h','Follow-up call','SYN-FOLLOW','Billing requested','No billing requested'])
        await local.getByText(text,{exact:true}).waitFor();
      assert.equal(await local.locator('input,button,a,textarea,select').count(),0);
      assert.equal(await phone.getByRole('button',{name:/Save Draft|Add time|Review week|Submit for Approval/}).count(),0);
      assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth),320);
      await tap('Reload work');
      const discard=phone.getByRole('dialog',{name:'Discard unsaved work?'});
      await discard.getByText(/Your changes were not saved/).waitFor();
      await tap('Stay on this week');
      await local.getByText('SYN-FOLLOW').waitFor();
      await tap('Reload work');
      await tap('Discard and reload');
      await phone.getByText('Week total · 4h',{exact:true}).waitFor();
      assert.equal(await local.count(),0);
      // A different failure must never reveal the previous draft preview.
      await tap('Week');
      await editPhone();
      await phone.route('**/api/timesheets',route=>route.request().method()==='POST'
        ? route.fulfill({status:403,json:{code:'WORK_SCOPE_DENIED',error:'Work access denied.'}}) : route.continue());
      await tap('Save Draft');
      await phone.getByText(/Work access denied/).waitFor();
      assert.equal(await phone.getByText(savedMessage,{exact:true}).count(),0);
      assert.equal(await local.count(),0);
      assert.equal(await phone.getByText('SYN-FOLLOW').count(),0);
      await phone.unroute('**/api/timesheets');
      await phone.reload();
      await tap('Week');
      await editPhone();
      await phone.route('**/api/timesheets',route=>route.request().method()==='POST'
        ? route.fulfill({status:409,json:{code:'WORK_CAPTURE_WRITE_CONFLICT',error:'Version conflict'}}) : route.continue());
      await tap('Save Draft');
      await local.getByText('SYN-FOLLOW').waitFor();
      await phone.evaluate(()=>window.dispatchEvent(new Event('workos:organization-scope-changed')));
      await phone.getByText(/Access or scope changed/).waitFor();
      assert.equal(await local.count(),0);
      assert.equal(await phone.getByText('SYN-FOLLOW').count(),0);
      await phone.close();
      const stored=(await pool.query('select e.category,e.billable,e.hours from timesheet_entries e join timesheets t on e.timesheet_id=t.id where t.employee_id=$1 and e.work_date=$2 order by e.hours',[f.ownerId,today])).rows;
      assert.deepEqual(stored.map(r=>[r.category,r.billable,Number(r.hours)]),[
        ['Priority support',false,0.75],['Internal tooling',false,1.25],['Priority support',true,2],
      ]);
      await page.reload();
      await button('Day').click();
      await page.getByText('Internal tooling',{exact:true}).first().waitFor();
      assert.equal(await page.getByText('Priority support',{exact:true}).count(),2);
      await page.getByText('Billing requested',{exact:true}).waitFor();
      await page.getByText('No billing requested',{exact:true}).waitFor();
      await page.getByText('Week total · 4h',{exact:true}).waitFor();
      const verifyEntryNames = async (container, daily, editable = true) => {
        for (const state of ['Billing requested', 'No billing requested']) {
          const label = 'Priority support, '+state;
          const input = container.getByRole('textbox', {name:new RegExp(label+' hours for ')});
          assert.equal(await input.count(), 1);
          assert.equal(Number(await input.inputValue()), state === 'Billing requested' ? 2 : 0.75);
          assert.equal(await container.getByRole('button', {name:new RegExp('^Details for .+'+label+' on ')}).count(), editable ? 1 : 0);
          if (daily) assert.equal(await container.getByRole('button', {name:new RegExp('^Remove .+'+label+'$')}).count(), 1);
        }
      };
      const timeEntries = page.getByRole('region',{name:'Time entries'});
      await verifyEntryNames(timeEntries, true);
      const checkEntryActions = async (container, daily, width) => {
        const actions = container.getByRole('button', {name:/^(Details for |Remove )/});
        assert.equal(await actions.count(), daily ? 6 : 3);
        for (const action of await actions.all()) {
          await action.scrollIntoViewIfNeeded();
          const bounds = await action.evaluate(el => {
            const r = el.getBoundingClientRect();
            const prev = el.previousElementSibling.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + 2, r.top + r.height / 2);
            return {width:r.width, height:r.height, gap:r.left-prev.right,
              aligned:Math.abs(r.top-prev.top)<1, inside:r.left>=0 && r.right<=innerWidth, hit:el.contains(hit)};
          });
          const min = daily || width < 1024 ? 44 : 32;
          assert.ok(bounds.width >= min && bounds.height >= 44 && bounds.gap >= (daily ? 8 : 4)
            && bounds.aligned && bounds.inside && bounds.hit, 'Entry action at '+width+' '+JSON.stringify(bounds));
        }
      };
      for (const width of [320,375,768,1280]) {
        await page.setViewportSize({width,height:812});
        await checkEntryActions(timeEntries, true, width);
      }
      if (process.env.WORKOS_ENTRY_SHOTS) await page.screenshot({path:process.env.WORKOS_ENTRY_SHOTS+'/day.png',fullPage:true});
      await button('Week').click();
      await page.getByRole('table').getByText('4h',{exact:true}).first().waitFor();
      const week=page.getByRole('region',{name:'Time entries'}).getByRole('table');
      const fitsWeek=async (width, editable = true)=>{
        await page.setViewportSize({width,height:812});
        assert.ok(await week.evaluate(table=>table.parentElement.scrollWidth<=table.parentElement.clientWidth),
          'Weekly entries must fit without sideways scrolling at '+width);
        assert.equal(await week.getByRole('textbox').count(),3);
        await verifyEntryNames(week, false, editable);
        if (editable) await checkEntryActions(week, false, width);
        const labels=week.locator('tfoot td span:visible');
        assert.equal(await labels.count(),width<1024?7:0);
        for (const input of await week.getByRole('textbox').all()) {
          if (width<1024) {
            const day=await input.locator('xpath=ancestor::td').locator('span:visible').first().innerText();
            assert.ok(day && (await input.getAttribute('aria-label')).endsWith(day));
          }
          assert.ok(await input.evaluate(el=>{
            const box=el.getBoundingClientRect();
            return box.width>0 && box.left>=0 && box.right<=innerWidth;
          }));
        }
      };
      for (const width of [320,375,768,1280]) await fitsWeek(width);
      if (process.env.WORKOS_ENTRY_SHOTS) await page.screenshot({path:process.env.WORKOS_ENTRY_SHOTS+'/week.png',fullPage:true});
      await page.setViewportSize({width:375,height:812});
      await start();
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
      await page.keyboard.press('Escape');
      await button('Cancel').click();
      await button('Day').click();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      // Repeat a category without exposing notes or references in the controls.
      await start();
      await dialog.getByRole('option',{name:'Work without a client or assignment'}).click();
      await category.selectOption('PRODUCT');
      await dialog.getByLabel(/^Add hours for/).fill('0.5');
      await finish('Second visit');
      const region = page.getByRole('region',{name:'Time entries'});
      const repeated = async (container, daily) => {
        const amounts = [];
        for (const i of [1,2]) {
          const suffix = 'Entry '+i+' of 2';
          const name = 'Internal tooling, '+suffix;
          await container.getByText(suffix,{exact:true}).waitFor();
          const field = container.getByRole('textbox',{name:new RegExp('^'+name+' hours for ')});
          amounts.push(Number(await field.inputValue()));
          assert.equal(await container.getByRole('button',{name:new RegExp('^Details for '+name+' on ')}).count(),1);
          if (daily) assert.equal(await container.getByRole('button',{name:'Remove '+name,exact:true}).count(),1);
        }
        assert.deepEqual([...amounts].sort(),[0.5,1.25]);
        return amounts.indexOf(0.5)+1;
      };
      const secondVisit = await repeated(region,true);
      await button('Week').click();
      assert.equal(await repeated(week,false),secondVisit);
      await button('Day').click();
      const visit = 'Internal tooling, Entry '+secondVisit+' of 2';
      await region.getByRole('button',{name:'Remove '+visit,exact:true}).click();
      await region.getByRole('button',{name:'Confirm removal of '+visit,exact:true}).click();
      assert.equal(await region.getByText(/^Entry [12] of 2$/).count(),0);
      assert.equal(Number(await region.getByRole('textbox',{name:/^Internal tooling hours for /}).inputValue()),1.25);
      const entries=page.getByRole('region',{name:'Time entries'});
      const writes=[];
      page.on('request',request=>{
        if (new URL(request.url()).pathname==='/api/timesheets' && request.method()!=='GET') writes.push(request.method());
      });
      const checkReview=async enabled=>{
        // Project the two read-only statuses without mutating submission history.
        for (const [status,reason] of [['Submitted','under review'],['Approved','approved']]) {
          const projectStatus=async route=>{
            const response=await route.fetch();
            const weeks=await response.json();
            await route.fulfill({response,json:weeks.map(week=>({...week,status}))});
          };
          await page.route('**/api/timesheets',projectStatus);
          await page.reload();
          await page.getByText('Week total · 4h',{exact:true}).waitFor();
          const verifyLocked=async()=>{
            assert.equal(await page.getByText(/No capture modes enabled/).count(),0);
            assert.equal(await page.getByText('This week is '+reason+'. Hours are read-only.',{exact:true}).count(),1);
            for (const label of ['Add time','Save Draft','Review week','Submit for Approval','Detailed editor','Compact editor']) assert.equal(await button(label).count(),0);
          };
          await verifyLocked();
          const details=page.locator('details').filter({has:page.getByText('Week details',{exact:true})});
          const toggle=details.locator(':scope > summary');
          if (enabled) {
            await button('Day').click();
            // Collapsed week details retain a second copy of each note and amount.
            for (const value of ['Courtesy follow-up','1.25h','2h','0.75h']) {
              await entries.getByText(value,{exact:true}).filter({visible:true}).waitFor();
            }
            assert.equal(await entries.locator('input,select,textarea').count(),0);
            await button('Week').click();
          }
          await week.getByText('4h',{exact:true}).first().waitFor();
          assert.equal(await entries.locator('input,select,textarea,button').count(),0);
          await toggle.press('Enter');
          const daily=details.getByRole('region',{name:'Daily hours',exact:true});
          const recorded=daily.getByRole('region',{name:today,exact:true});
          const note=recorded.getByText('Improved the internal reporting tool',{exact:true});
          await note.waitFor();
          const dates=await daily.locator('time').evaluateAll(items=>items.map(el=>el.dateTime));
          assert.equal(dates.length,7);
          assert.equal(new Set(dates).size,7);
          assert.equal(dates[0],today);
          assert.deepEqual(await daily.locator('time').evaluateAll(items=>items.map(el=>
            el.closest('div').querySelector('strong').textContent)),['4h',...Array(6).fill('0h')]);
          assert.equal(await recorded.getByRole('article').count(),3);
          const category=recorded.getByRole('article').filter({hasText:'Improved the internal reporting tool'}).locator('summary');
          const snapshot=recorded.getByText(/Category: Internal tooling \(PRODUCT\).*catalog/);
          assert.equal(await snapshot.count(),1);
          assert.equal(await snapshot.isVisible(),false);
          await category.press('Enter');
          await snapshot.waitFor();
          assert.equal(await recorded.locator('details[open]').count(),1);
          await category.press('Space');
          await snapshot.waitFor({state:'hidden'});
          assert.ok(await note.isVisible());
          assert.equal(await details.getByRole('article').count(),3);
          assert.equal(await details.locator('input,select,textarea,button').count(),0);
          for (const [note,request,hours] of [
            ['Covered the contracted support window','Billing requested','2h'],
            ['Courtesy follow-up','No billing requested','0.75h'],
          ]) {
            const item=details.getByRole('article').filter({hasText:note});
            for (const value of ['Priority support',request,hours]) await item.getByText(value,{exact:true}).waitFor();
          }
          for (const width of [320,375,768,1280]) {
            await page.setViewportSize({width,height:812});
            assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
            assert.ok(await week.evaluate(el=>el.scrollWidth<=el.clientWidth));
            assert.ok(await details.evaluate(el=>el.scrollWidth<=el.clientWidth));
            assert.ok(await details.evaluate(el=>{
              const first=el.querySelector('article').getBoundingClientRect();
              const top=el.querySelector('summary').getBoundingClientRect().bottom;
              return first.top-top<80 && first.bottom<=el.querySelector('dl').getBoundingClientRect().top;
            }),'show the first entry immediately below its dated heading');
            assert.ok(await category.evaluate(el=>el.offsetHeight>=44));
            if (width===375 && process.env.WORKOS_ENTRY_SHOTS) {
              await details.screenshot({path:process.env.WORKOS_ENTRY_SHOTS+'/'+status+'-'+enabled+'-mobile.png'});
            }
          }
          if (process.env.WORKOS_ENTRY_SHOTS) await page.screenshot({path:process.env.WORKOS_ENTRY_SHOTS+'/'+status+'-'+enabled+'.png',fullPage:true});
          await toggle.press('Space');
          await details.getByRole('article').first().waitFor({state:'hidden'});
          await verifyLocked();
          await page.unroute('**/api/timesheets',projectStatus);
        }
      };
      await checkReview(true);
      // Keep the real saved week, but project an entity without a capture policy.
      await page.route('**/api/v1/work-capture-modes',async route=>{
        const response=await route.fetch();
        await route.fulfill({response,json:{...await response.json(),latestId:null,enabledModes:[]}});
      });
      await page.reload();
      await page.getByText(/No capture modes enabled/).waitFor();
      await entries.getByText('Internal tooling',{exact:true}).first().waitFor();
      await fitsWeek(375, false);
      assert.equal(await entries.getByText('Priority support',{exact:true}).count(),2);
      assert.equal(await entries.getByRole('textbox').count(),3);
      for (const input of await entries.getByRole('textbox').all()) assert.equal(await input.isEditable(),false);
      for (const label of ['Day','Week','Add time','Save Draft','Review week']) assert.equal(await button(label).count(),0);
      await button('Detailed editor').click();
      await button('Compact editor').click();
      await entries.getByText('4h',{exact:true}).first().waitFor();
      await checkReview(false);
      assert.deepEqual(writes,[]);
      assert.deepEqual(errors,[]);
    } finally {
      await browser?.close();
      await server.close();
    }
  });
});
console.log('Buyer-defined activities, both billing requests, reload and narrow layouts passed.');
