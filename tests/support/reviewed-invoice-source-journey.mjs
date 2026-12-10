import assert from 'node:assert/strict';

export async function queueInvoiceSource(page, {
  engagementId, instance, evidence, decision = 'Approved', reason = 'Reviewed retained invoice source and stage',
}) {
  const desk = page.getByRole('region', {name:'Reviewed invoice bulk decisions',exact:true});
  await desk.getByLabel('Invoice bulk engagement',{exact:true}).selectOption(engagementId);
  await desk.getByLabel('Invoice bulk review reference',{exact:true}).fill(instance);
  await desk.getByRole('button',{name:'Inspect invoice bulk source',exact:true}).click();
  const inspected=desk.getByRole('article',{name:'Invoice bulk retained source',exact:true});
  await inspected.getByText(evidence).first().waitFor();
  await inspected.getByLabel('Invoice bulk decision',{exact:true}).selectOption(decision);
  await inspected.getByLabel('Invoice bulk reason',{exact:true}).fill(reason);
  await inspected.getByRole('checkbox',{name:'I inspected this retained source and stage'}).check();
  await inspected.getByRole('button',{name:'Add reviewed invoice',exact:true}).click();
  const row=desk.getByRole('article',{name:'Reviewed invoice '+instance,exact:true});
  await row.waitFor();
  return {desk,row,instance};
}

export async function executeReviewedInvoiceSource(page, selection, {status=201,outcome='Confirmed'}={}) {
  const {desk,row,instance}=selection;
  const response=page.waitForResponse(result=>
    new URL(result.url()).pathname==='/api/v1/invoice-batch-approvals/instances/'+instance+'/decisions' &&
    result.request().method()==='POST');
  await desk.getByRole('button',{name:'Execute reviewed invoice decisions',exact:true}).click();
  const accepted=await response;
  assert.equal(accepted.status(),status,await accepted.text());
  await row.getByText(new RegExp(outcome)).waitFor();
  return accepted.json();
}
