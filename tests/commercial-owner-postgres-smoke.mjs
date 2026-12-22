import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  commercialFixture as f,
  withCommercialDatabase,
  migrateCommercialDatabase,
  withCommercialApi,
} from './support/commercial-drafting-test.mjs';
import { seedCapacity } from './support/worker-capacity-test.mjs';
import { shiftCapacityDate as shift } from '../shared/worker-capacity.mjs';
const base = '/api/v1/rate-candidates',
  ok = (r, status = 200) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    return r.body;
  };
await withCommercialDatabase(async ({ pool, databaseUrl }) => {
  await migrateCommercialDatabase(pool);
  const fx = await seedCapacity(pool),
    keys = [
      'commercial.rate_candidates.view',
      'commercial.rate_candidates.manage',
      'commercial.cost_candidates.view',
      'commercial.cost_candidates.manage',
    ];
  for (const k of keys)
    await pool.query(
      "insert into role_permissions(role_name,permission_key,enabled)values('Admin',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
      [k],
    );
  await withCommercialApi(
    { databaseUrl, identities: fx.identities, onServerError: (s) => process.stderr.write(s) },
    async ({ request }) => {
      const contract = ok(
        await request('/contracts', {
          method: 'POST',
          body: {
            number: 'SYN-OWNER',
            clientId: f.clientId,
            name: 'Synthetic contract',
            model: 'time_and_materials',
            startsOn: fx.today,
            endsOn: shift(fx.today, 90),
            effectiveFrom: fx.today,
            currency: 'USD',
            value: '1000.0000',
            billingTerms: 'Synthetic terms',
            documents: [],
            reason: 'Synthetic fixture',
          },
        }),
        201,
      );
      const make = (kind, bindingType, bindingId) => ({
        requestId: randomUUID(),
        streamId: randomUUID(),
        expectedLatestId: null,
        kind,
        bindingType,
        bindingId,
        effectiveFrom: fx.today,
        effectiveTo: fx.today,
        currency: 'USD',
        unit: 'HOUR',
        amount: '77.1234',
        priority: 3,
        reason: 'Synthetic rate',
      });
      const billing = ok(
          await request(base + '/candidates', {
            method: 'POST',
            body: make('billing', 'contract', contract.id),
          }),
          201,
        ).candidate,
        cost = ok(
          await request(base + '/candidates', { method: 'POST', body: make('cost', 'worker', f.ownerId) }),
          201,
        ).candidate;
      assert.equal(ok(await request(base + '/owners/' + billing.id)).current, null);
      const lookup = base + '/owners/' + billing.id + '/choices';
      const self = { id: fx.identities.manager.id, name: null, code: null, roles: ['Admin'] };
      const first = await request(lookup);
      assert.deepEqual(ok(first).users, [self]);
      assert.equal(first.response.headers.get('cache-control'), 'no-store');
      assert.equal(first.body.nextUser, null);
      assert.deepEqual(ok(await request(lookup + '?afterUser=' + self.id)).users, []);
      assert.equal((await request(lookup + '?ownerRole=Admin')).status, 400);
      assert.equal((await request(lookup + '?afterUser=invalid')).status, 400);
      assert.equal((await request(lookup, { authenticated: false })).status, 401);
      assert.equal((await request(lookup, { identity: fx.identities.reader })).status, 403);
      assert.equal((await request(lookup, { scope: { ...f, legalEntityId: 'unassigned' } })).status, 403);
      assert.equal((await request(base + '/owners/' + randomUUID() + '/choices')).status, 404);
      for (const key of ['employees.view', 'commercial.contracts.manage', 'commercial.rate_candidates.manage']) {
        await pool.query("update role_permissions set enabled=false where role_name='Admin' and permission_key=$1", [key]);
        assert.equal((await request(lookup)).status, 403);
        await pool.query("update role_permissions set enabled=true where role_name='Admin' and permission_key=$1", [key]);
      }
      const reader = fx.identities.reader;
      const grants = ['commercial.rate_candidates.view', 'notifications.view'];
      const prior = (await pool.query(
        "select permission_key,enabled from role_permissions where role_name='Employee' and permission_key=any($1)",
        [grants],
      )).rows;
      await pool.query(`insert into role_permissions(role_name,permission_key,enabled)
        select 'Employee',k,true from unnest($1::text[]) k
        on conflict(role_name,permission_key) do update set enabled=true`, [grants]);
      const pair = ok(await request(lookup)).users.find(u => u.id === reader.id);
      assert.deepEqual(pair, {
        id: reader.id, name: (await pool.query('select name from employees where id=$1', [f.ownerId])).rows[0].name,
        code: reader.employeeId, roles: ['Employee'],
      });
      assert.deepEqual(ok(await request(base + '/owners/' + cost.id + '/choices')).users, [self]);
      await pool.query('update user_organization_scopes set active=false where user_id=$1', [reader.id]);
      assert.deepEqual(ok(await request(lookup)).users, [self]);
      await pool.query('update user_organization_scopes set active=true where user_id=$1', [reader.id]);
      await pool.query("update users set status='Disabled' where id=$1", [reader.id]);
      assert.deepEqual(ok(await request(lookup)).users, [self]);
      await pool.query("update users set status='Active' where id=$1", [reader.id]);
      await pool.query("delete from role_permissions where role_name='Employee' and permission_key=any($1)", [grants]);
      for (const row of prior) await pool.query(
        "insert into role_permissions(role_name,permission_key,enabled) values('Employee',$1,$2)",
        [row.permission_key, row.enabled],
      );
      assert.deepEqual(ok(await request(lookup)).users, [self]);
      const cmd = {
        requestId: randomUUID(),
        candidateId: billing.id,
        expectedOwnerEventId: null,
        ownerUserId: fx.identities.manager.id,
        ownerRole: 'Admin',
        reason: 'Synthetic assignment',
      };
      const assigned = ok(await request(base + '/owners', { method: 'POST', body: cmd }), 201).owner;
      assert.equal(assigned.sequence, 1);
      assert.equal(ok(await request(base + '/owners', { method: 'POST', body: cmd })).owner.id, assigned.id);
      assert.equal(
        (await request(base + '/owners', { method: 'POST', body: { ...cmd, reason: 'Changed reason' } }))
          .status,
        409,
      );
      assert.equal(ok(await request(base + '/owner-receipts/' + cmd.requestId)).owner.id, assigned.id);
      assert.equal(ok(await request(base + '/owners/' + billing.id)).current.eligible, true);
      const invalidOwner = {
        ...cmd,
        requestId: randomUUID(),
        expectedOwnerEventId: assigned.id,
        ownerUserId: fx.identities.reader.id,
        ownerRole: 'Employee',
      };
      assert.equal((await request(base + '/owners', { method: 'POST', body: invalidOwner })).status, 409);
      assert.equal(
        (
          await request(base + '/owners', {
            method: 'POST',
            body: { ...invalidOwner, ownerUserId: randomUUID() },
          })
        ).status,
        409,
      );
      assert.equal(ok(await request(base + '/owners/' + billing.id)).current.id, assigned.id);
      await pool.query("update users set status='Disabled' where id=$1", [fx.identities.manager.id]);
      assert.equal(
        (
          await pool.query(
            'select valid_candidate_owner($1,$2,c,$3,$4) valid from commercial_rate_candidates c where c.id=$5',
            [f.organizationId, f.legalEntityId, fx.identities.manager.id, 'Admin', billing.id],
          )
        ).rows[0].valid,
        false,
      );
      await pool.query("update users set status='Active' where id=$1", [fx.identities.manager.id]);
      await assert.rejects(
        pool.query(
          `insert into commercial_candidate_owners(id,organization_id,legal_entity_id,candidate_id,sequence,owner_user_id,owner_role,request_id,actor_id,active_role,reason,operation_id)values($1,$2,$3,$4,1,$5,'Admin',$6,$5,'Admin','Synthetic bypass','test')`,
          [
            randomUUID(),
            f.organizationId,
            f.legalEntityId,
            billing.id,
            fx.identities.manager.id,
            randomUUID(),
          ],
        ),
        { code: 'RCO01' },
      );
      const adminLock = await pool.connect();
      try {
        await adminLock.query('begin');
        await adminLock.query(
          "update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.contracts.manage'",
        );
        const pending = request(base + '/owners', {
          method: 'POST',
          body: { ...cmd, requestId: randomUUID(), expectedOwnerEventId: assigned.id },
        });
        let waiting = false;
        for (let i = 0; i < 60; i++) {
          const state = await pool.query(
            "select 1 from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like '%commercial.contracts.manage%for share%' limit 1",
          );
          if (state.rowCount) {
            waiting = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 50));
        }
        assert.equal(waiting, true, 'owner assignment waits on current commercial administrator permission');
        await adminLock.query('commit');
        const denied = await pending;
        assert.equal(denied.status, 403, JSON.stringify(denied.body));
        assert.equal(
          (
            await pool.query(
              'select count(*)::int n from commercial_candidate_owners where candidate_id=$1',
              [billing.id],
            )
          ).rows[0].n,
          1,
        );
      } finally {
        await adminLock.query('rollback').catch(() => {});
        adminLock.release();
        await pool.query(
          "update role_permissions set enabled=true where role_name='Admin' and permission_key='commercial.contracts.manage'",
        );
      }
      const next = {
        ...cmd,
        requestId: randomUUID(),
        expectedOwnerEventId: assigned.id,
        reason: 'Synthetic reassignment',
      };
      const [a, b] = await Promise.all([
        request(base + '/owners', { method: 'POST', body: next }),
        request(base + '/owners', { method: 'POST', body: next }),
      ]);
      assert.deepEqual([a.status, b.status].sort(), [200, 201]);
      assert.equal(a.body.owner.id, b.body.owner.id);
      assert.equal(
        (await request(base + '/owners', { method: 'POST', body: { ...cmd, requestId: randomUUID() } }))
          .status,
        409,
      );
      const costCmd = { ...cmd, requestId: randomUUID(), candidateId: cost.id, expectedOwnerEventId: null };
      const c = ok(await request(base + '/owners', { method: 'POST', body: costCmd }), 201).owner;
      assert.equal(c.candidateId, cost.id);
      assert.equal(
        (await request(base + '/owners/' + cost.id, { identity: fx.identities.reader })).status,
        403,
      );
      await pool.query(
        "update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.cost_candidates.view'",
      );
      assert.equal(
        (
          await pool.query(
            'select valid_candidate_owner($1,$2,c,$3,$4) valid from commercial_rate_candidates c where c.id=$5',
            [f.organizationId, f.legalEntityId, fx.identities.manager.id, 'Admin', cost.id],
          )
        ).rows[0].valid,
        false,
      );
      await pool.query(
        "update role_permissions set enabled=true where role_name='Admin' and permission_key='commercial.cost_candidates.view'",
      );
      await assert.rejects(
        pool.query('update commercial_candidate_owners set reason=$2 where id=$1', [
          assigned.id,
          'overwrite',
        ]),
        { code: '55000' },
      );
      await assert.rejects(pool.query('delete from commercial_candidate_owners where id=$1', [assigned.id]), {
        code: '55000',
      });
      const audit = (
        await pool.query("select * from audit_logs where module='Commercial Owner'")
      ).rows;
      assert.equal(audit.length, 3);
      const created = [a, b].find(response => response.status === 201);
      const revised = audit.find(entry => entry.entity_id === created.body.owner.id);
      assert.deepEqual(
        [revised.organization_id, revised.legal_entity_id, revised.user_id, revised.active_role,
          revised.source, revised.entity_type, revised.operation_id, revised.correlation_id],
        [f.organizationId, f.legalEntityId, fx.identities.manager.id, 'Admin', 'Web', 'CommercialCandidateOwner',
          created.response.headers.get('x-operation-id'), created.response.headers.get('x-correlation-id')],
      );
      assert.deepEqual(revised.old_value, {
        ownerEventId: assigned.id, candidateId: billing.id, sequence: 1, previousId: null,
      });
      assert.deepEqual(revised.new_value, {
        ownerEventId: created.body.owner.id, candidateId: billing.id, sequence: 2, previousId: assigned.id,
        ownerUserChanged: false, ownerRoleChanged: false, reasonChanged: true,
      });
      const costAudit = audit.find(entry => entry.entity_id === c.id);
      assert.equal(costAudit.old_value, null);
      assert.deepEqual(costAudit.new_value, {
        ownerEventId: c.id, candidateId: cost.id, sequence: 1, previousId: null,
        ownerUserChanged: false, ownerRoleChanged: false, reasonChanged: false,
      });
      assert(!JSON.stringify(audit).includes('77.1234'));
      assert(!JSON.stringify(audit).includes('Synthetic assignment'));
      const values = JSON.stringify(audit.map(({ old_value, new_value }) => [old_value, new_value]));
      assert(!values.includes(fx.identities.manager.id));
      assert(!values.includes('Admin'));
      const third = { ...next, requestId: randomUUID(), expectedOwnerEventId: created.body.owner.id };
      await pool.query(`
        create function synthetic_owner_audit_mismatch() returns trigger language plpgsql as $$
        begin
          if new.module='Commercial Owner' then new.correlation_id:=gen_random_uuid()::text; end if;
          return new;
        end $$;
        create trigger synthetic_owner_audit_mismatch before insert on audit_logs
        for each row execute function synthetic_owner_audit_mismatch()
      `);
      try {
        const rejected = await request(base + '/owners', { method: 'POST', body: third });
        assert.equal(rejected.status, 409);
        assert.equal(rejected.body.error.code, 'RATE_CONFLICT');
        assert.equal((await request(base + '/owner-receipts/' + third.requestId)).status, 404);
        assert.equal(ok(await request(base + '/owners/' + billing.id)).current.id, created.body.owner.id);
        assert.equal((await pool.query("select count(*)::int n from audit_logs where module='Commercial Owner'")).rows[0].n, 3);
      } finally {
        await pool.query('drop trigger synthetic_owner_audit_mismatch on audit_logs; drop function synthetic_owner_audit_mismatch()');
      }
      assert.equal(ok(await request(base + '/owners', { method: 'POST', body: third }), 201).owner.sequence, 3);
      console.log(
        'Commercial candidate ownership PostgreSQL/API: scope, role, permissions, immutable owner versions, replay, stale/concurrency, confidential audit.',
      );
    },
  );
});
