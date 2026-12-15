import assert from 'node:assert/strict';

export async function verifyExportPresentation(page,workspace,stage,record) {
  const previous=page.viewportSize();
  const writes=[];
  const track=request=>{
    if(request.method()==='POST' && new URL(request.url()).pathname.startsWith('/api/v1/invoice-csv/')) writes.push(request.url());
  };
  const target=workspace.getByRole('region',{name:stage==='approval'?'Inspected invoice export source':'Verified invoice CSV'});
  await target.waitFor();
  page.on('request',track);
  try {
    for (const width of [1280,375]) {
      await page.setViewportSize({width,height:900});
      if (process.env.WORKOS_BROWSER_SCREENSHOT) await workspace.screenshot({
        animations:'disabled',
        path:process.env.WORKOS_BROWSER_SCREENSHOT.replace(/\.png$/,'-'+stage+'-'+width+'.png')
      });
      const issues=await workspace.evaluate(el=>{
        const bounds=el.getBoundingClientRect();
        const errors=[];
        if(el.scrollWidth>el.clientWidth+1 || bounds.width>window.innerWidth+1) errors.push('workspace overflow');
        for(const control of el.querySelectorAll('select,input:not([type=checkbox]),button,summary')){
          const box=control.getBoundingClientRect();
          if(!box.width || !box.height) continue;
          if(box.height<44 || box.left<bounds.left-1 || box.right>bounds.right+1)
            errors.push([control.getAttribute('aria-label') || control.textContent,box.width,box.height]);
        }
        return errors;
      });
      assert.deepEqual(issues,[],stage+' controls at '+width+'px');
      const text=await target.innerText();
      for(const value of [record.id,record.currency,record.control?.total ?? record.total]) assert.ok(text.includes(value),value);
      if(stage==='approval') {
        assert.ok(text.includes(record.periodStart) && text.includes(record.periodEnd));
        const evidence=target.getByText('Approval and lineage',{exact:true});
        await evidence.focus();
        await page.keyboard.press('Enter');
        for(const value of [record.approvalId,record.finalTransitionId,record.lineageHash])
          assert.ok((await target.innerText()).includes(value),'Missing approval evidence');
        assert.equal(await target.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
        await page.keyboard.press('Enter');
        assert.equal(await evidence.evaluate(el=>el.parentElement.open),false);
        assert.deepEqual(writes,[],'Opening approval evidence must not start an export');
      } else {
        assert.ok(text.includes(record.sha256) && text.includes(record.schemaVersion));
      }
    }
  } finally {
    page.off('request',track);
    await page.setViewportSize(previous);
  }
}
