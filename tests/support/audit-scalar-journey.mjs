import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {recordAuditEvent} from '../../server/modules/audit/audit-record.mjs';

export async function seedScalarChanges(pool, producerId, f) {
  const changes = [];
  for (const [oldValue, newValue] of [[false, 0], [0, '']]) {
    const entityId = randomUUID();
    await recordAuditEvent(pool, {
      user:{sub:producerId,username:'synthetic-review',activeRole:'Admin'},
      organizationScope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId},
      operationId:randomUUID(),correlationId:randomUUID(),
    }, {
      module:'Platform',entityType:'SyntheticSetting',entityId,action:'Change setting',
      oldValue,newValue,details:'Check recorded setting values',
    });
    const {rows:[row]} = await pool.query('select id,old_value,new_value from audit_logs where entity_id=$1',[entityId]);
    assert.deepEqual([row.old_value,row.new_value],[oldValue,newValue]);
    changes.push({id:row.id,entityId,previous:JSON.stringify(oldValue),current:JSON.stringify(newValue)});
  }
  return changes;
}

export async function verifyScalarChanges(page, changes) {
  const original = page.viewportSize();
  const region = page.getByRole('region',{name:'Change details'});
  for (const {id,previous,current} of changes) {
    await page.getByRole('button',{name:'View audit entry '+id,exact:true}).press('Enter');
    await region.waitFor();
    assert.deepEqual(await region.locator('dt').allTextContents(),['Previous value','New value']);
    assert.deepEqual(await region.locator('dd').allTextContents(),[previous,current]);
    await page.setViewportSize({width:390,height:844});
    await region.scrollIntoViewIfNeeded();
    assert(await region.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().width <= innerWidth));
    await page.getByRole('button',{name:'Close audit entry'}).press('Enter');
    await region.waitFor({state:'detached'});
    await page.setViewportSize(original);
  }
}

export function assertScalarCsv(csv, changes) {
  const cell = value => '"' + value.replaceAll('"','""') + '"';
  for (const {entityId,previous,current} of changes) {
    const rows = csv.split('\n').filter(row=>row.includes(cell(entityId)));
    assert.equal(rows.length,1);
    assert(rows[0].includes([entityId,previous,current].map(cell).join(',')));
  }
}
