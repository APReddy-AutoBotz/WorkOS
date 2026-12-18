import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function checkProtectedDeliveryHistory(page) {
  const refresh = page.getByRole('button',{name:'Refresh protected delivery status',exact:true});
  const status = text => page.getByText(text,{exact:true});
  const empty = status('No delivery attempts recorded for this event in the current scope.');
  const history = page.getByRole('region',{name:'Protected delivery history'});
  const policy = page.getByRole('form',{name:'Email protected delivery policy'});
  const path = '**/api/notifications/protected-approval-channels/attempts';
  const original = page.viewportSize();
  await refresh.waitFor();
  assert.equal(await status('Refresh to check the selected event in the current scope.').count(),1);
  assert.equal(await empty.count(),0);
  await refresh.click();
  await empty.waitFor();
  await policy.waitFor();

  for (const [code, message] of [
    [403, 'Access to protected delivery history could not be confirmed.'],
    [503, 'Protected delivery history is unavailable.'],
  ]) {
    await page.route(path,route=>route.fulfill({status:code,json:{error:'private-fixture-error'}}),{times:1});
    await refresh.click();
    await status(message).waitFor();
    assert.equal(await policy.count(),0);
    assert.equal(await empty.count(),0);
    assert.equal(await page.getByText('private-fixture-error').count(),0);
  }

  const retry = {deliveryId:randomUUID(),channel:'Email',provider:'graph',status:'Pending',
    outcome:'NotDelivered',code:'PROVIDER_REJECTED',statusCode:429,nextAttemptAt:'2026-01-20T10:05:00Z'};
  const held = randomUUID();
  const attempts = [
    {attempt:1,attemptId:held,attemptedAt:'2026-01-20T10:03:00Z',deliveryId:randomUUID(),channel:'Teams',
      provider:'graph',status:'Unconfirmed',outcome:'Unconfirmed',code:'ATTEMPT_EXPIRED',statusCode:null,nextAttemptAt:null},
    {...retry,attempt:2,attemptId:randomUUID(),attemptedAt:'2026-01-20T10:02:00Z'},
    {...retry,attempt:1,attemptId:randomUUID(),attemptedAt:'2026-01-20T10:01:00Z'},
    {attempt:1,attemptId:randomUUID(),deliveryId:randomUUID(),digestId:randomUUID(),channel:'Email',
      provider:'mock',status:'Accepted',outcome:'Accepted',attemptedAt:'2026-01-20T10:00:00Z',
      statusCode:200,code:null,nextAttemptAt:null},
  ];
  // A daily digest can have multiple scoped members for a single provider call.
  attempts.push({...attempts.at(-1),deliveryId:randomUUID()});
  attempts.push({...attempts[0],deliveryId:randomUUID(),attemptId:randomUUID(),
    status:'Accepted',outcome:'Accepted',code:null,statusCode:202,attemptedAt:'2026-01-20T09:59:00Z'});
  let release;
  const pending = new Promise(resolve=>{release=resolve;});
  await page.route(path,async route=>{
    await pending;
    await route.fulfill({json:{attempts}});
  },{times:1});
  try {
    await refresh.click();
    await status('Checking protected delivery history…').waitFor();
    assert.ok(await refresh.isDisabled());
    assert.equal(await empty.count(),0);
  } finally {release();}
  await history.waitFor();
  assert.equal(await history.getByText('Simulated',{exact:true}).count(),2);
  assert.equal(await history.getByText('Accepted by provider',{exact:true}).count(),1);
  assert.equal(await history.getByText('Daily digest',{exact:true}).count(),2);
  assert.equal(await history.getByText(/Next retry/).count(),1);
  assert.equal(await history.locator('summary').count(),5);
  const summary = history.locator('summary').first();
  await summary.focus();
  await page.keyboard.press('Enter');
  await history.getByText(held,{exact:true}).waitFor();
  await history.getByText('Acceptance requires provider reconciliation',{exact:true}).waitFor();
  await history.locator('summary').nth(1).click();
  assert.equal(await history.getByText('Provider refused the request',{exact:true}).count(),2);
  try {
    for (const width of [360,768,1280]) {
      await page.setViewportSize({width,height:800});
      assert.ok(await history.evaluate(element=>element.scrollWidth<=element.clientWidth &&
        element.getBoundingClientRect().right<=window.innerWidth),'Protected history fits '+width);
    }
  } finally {if (original) await page.setViewportSize(original);}
  await refresh.click();
  await empty.waitFor();
  assert.equal(await history.count(),0);
  await policy.waitFor();
}
