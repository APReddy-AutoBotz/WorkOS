import assert from 'node:assert/strict';
import {chromium} from 'playwright';

export async function verifyLoginRecovery(origin) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({viewport:{width:320,height:640}});
    const callback = origin + '/api/auth/entra/callback?code=probe-code&state=probe-state';
    const requested = [];
    page.on('request', request => requested.push(request.url()));
    const response = await page.goto(callback);
    assert.equal(response.status(),429);
    const headers = await response.allHeaders();
    assert.equal(headers['cache-control'],'no-store');
    assert.equal(headers['referrer-policy'],'no-referrer');
    assert.equal(headers['set-cookie'],undefined);
    assert.match(headers['content-security-policy'],/default-src 'none'/);
    assert.match(headers['content-security-policy'],/frame-ancestors 'none'/);
    const wait = Number(headers['retry-after']);
    assert.ok(wait > 0 && wait <= 900);
    assert.doesNotMatch(await response.text(),/probe-code|probe-state/);
    assert.equal(await page.title(),'Sign-in paused');
    assert.equal(await page.getByRole('heading',{name:'Sign-in paused'}).count(),1);
    assert.equal(await page.locator('script, form, input, meta[http-equiv]').count(),0);
    const duration = await page.locator('p strong').innerText();
    const minutes = Number(duration.match(/(\d+) minute/)?.[1] ?? 0);
    const seconds = Number(duration.match(/(\d+) second/)?.[1] ?? 0);
    assert.equal(60 * minutes + seconds,wait);
    const link = page.getByRole('link',{name:'Back to sign-in'});
    assert.equal(await link.getAttribute('href'),'/login');
    await page.keyboard.press('Tab');
    assert.ok(await link.evaluate(el => el === document.activeElement && getComputedStyle(el).outlineWidth === '3px'));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    assert.deepEqual(requested,[callback]);
    const url = origin + '/login';
    await page.route(url, route => route.fulfill({contentType:'text/html',body:'<title>Login</title>'}));
    const [back] = await Promise.all([page.waitForRequest(url),page.keyboard.press('Enter')]);
    assert.equal(back.headers().referer,undefined);
  } finally { await browser.close(); }
}
