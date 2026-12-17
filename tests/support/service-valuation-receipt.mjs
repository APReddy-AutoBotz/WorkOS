import assert from 'node:assert/strict';

export async function verifyValue(desk,tab,path,action,kind,writes,prefix) {
  const button=name=>desk.getByRole('button',{name,exact:true});
  const attempts=()=>writes.filter(w=>w.path===prefix+path && w.method==='POST').length;
  const before=attempts();
  // Keep the real commit. Damage the returned review for units or the following read for periods.
  const damage=async route=>{
    const response=await route.fetch();
    const json=await response.json();
    if (route.request().method()==='POST') {
      assert.equal(response.status(),201);
      if (kind==='unit') return route.fulfill({response,json:{...json,reviewId:crypto.randomUUID()}});
      return route.fulfill({response});
    }
    assert.equal(response.status(),200);
    return route.fulfill({response,json:{...json,valuation:{...json.valuation,amount:'9000.00'}}});
  };
  await tab.route('**'+path,damage,{times:kind==='unit'?1:2});
  await button(action).press('Enter');
  await desk.getByText(/Value could not be verified/).waitFor();
  const check=button('Check retained value');
  assert.equal(await button(action).count(),0);
  assert.equal(await desk.getByText(/Operational management value/).count(),0);
  await tab.route('**'+path,route=>route.abort('failed'),{times:1});
  await check.click();
  await check.waitFor();
  await check.click();
  await desk.getByText(kind==='unit'?/A matching value is on file/:/Retained value verified/).waitFor();
  assert.equal(attempts(),before+1,'recovery must use reads only');
  assert.equal(await button(action).count(),0);
  const card=button(kind==='unit'?'Inspect operational valuation':'Inspect period valuation').locator('..');
  const previous=tab.viewportSize();
  for (const width of [375,768,1280]) {
    await tab.setViewportSize({width,height:850});
    assert.ok(await card.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'valuation card fits '+width);
    if (process.env.WORKOS_BROWSER_SCREENSHOT) await card.screenshot({
      path:process.env.WORKOS_BROWSER_SCREENSHOT.replace(/\.png$/,'-'+kind+'-'+width+'.png')});
  }
  await tab.setViewportSize(previous);
  await card.getByText('Operational management value',{exact:true}).waitFor();
  await card.getByText(kind==='unit'?'GBP 150.02':'GBP 100.03',{exact:true}).waitFor();
  await card.getByText(kind==='unit'?'1.25 units at 120.0123':'Approved charge · GBP 100.025',{exact:true}).waitFor();

  // Rechecking a disallowed record clears the previous result and requires a new inspection.
  const inspect=button(kind==='unit'?'Inspect operational valuation':'Inspect period valuation');
  await tab.route('**'+path,route=>route.fulfill({status:403,json:{error:{message:'Synthetic access change'}}}),{times:1});
  await inspect.click();
  await desk.getByText(/Valuation access could not be verified/).waitFor();
  assert.equal(await card.locator('dl').count(),0);
  assert.equal(await button(action).count(),0);
  await inspect.click();
  await card.getByText(kind==='unit'?'GBP 150.02':'GBP 100.03',{exact:true}).waitFor();
  assert.equal(attempts(),before+1);
}
