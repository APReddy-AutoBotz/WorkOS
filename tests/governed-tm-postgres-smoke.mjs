import {verifyTmBasePeriod} from './support/tm-base-period-test.mjs';
import {verifyTmBaseCurrency} from './support/tm-base-currency-test.mjs';
import {expectedMigrationsFrom} from './support/expected-migrations.mjs';
import {runMigrations} from '../server/migration-runner.mjs';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {parseCsv} from './support/csv-output-test.mjs';
import {
  commercialFixture as f,
  withCommercialDatabase,
  withCommercialMigrationsThrough,
  migrateCommercialDatabase,
  withCommercialApi,
} from './support/commercial-drafting-test.mjs';
import {
  seedWorkApproval,
  adoptStagedPolicy,
  submitStagedWork,
  readApprovalOwner,
  WORK_APPROVAL_BASE as work,
} from './support/work-approval-test.mjs';
import { actualCatalog } from './support/actual-work-test.mjs';
import {
  grantAmendmentPermissions,
  createAmendmentHierarchy,
} from './support/commercial-amendments-test.mjs';
import { shiftCapacityDate as shift } from '../shared/worker-capacity.mjs';
import { assertCommercialSourceLineageAudit, withMissingCommercialSourceLineage } from './support/commercial-source-lineage-audit-test.mjs';
const checkRateReportBrowser = process.argv.includes('--rate-report-browser');
const base = '/api/v1/governed-tm-valuations',
  candidates = '/api/v1/rate-candidates',
  approvals = '/api/v1/commercial-candidate-approvals',
  adoptions = '/api/v1/approved-rate-sources',
  ok = (v, n = 200) => {
    assert.equal(v.status, n, JSON.stringify(v.body));
    return v.body;
  };
await withCommercialDatabase(async ({ pool, databaseUrl }) => {
  await withCommercialMigrationsThrough(72,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  const fx = await seedWorkApproval(pool),
    ids = fx.identities;
  await grantAmendmentPermissions(pool);
  for (const k of [
    'commercial.rate_candidates.view',
    'commercial.rate_candidates.manage',
    'commercial.cost_candidates.view',
    'commercial.cost_candidates.manage',
    'commercial.rate_approvals.decide',
    'commercial.cost_approvals.decide',
    'commercial.tm_valuation.view',
    'commercial.tm_valuation.create',
  ])
    await pool.query(
      "insert into role_permissions(role_name,permission_key,enabled)values('Admin',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
      [k],
    );
  await withCommercialApi(
    { databaseUrl, identities: ids, serveStatic: checkRateReportBrowser, onServerError: (s) => process.stderr.write(s) },
    async ({ request, baseUrl, tokenFor }) => {
      const end = shift(fx.today, 30),
        roots = await createAmendmentHierarchy(request, 'SYN-TM-VAL', {
          contract: {
            model: 'time_and_materials',
            startsOn: fx.today,
            endsOn: end,
            effectiveFrom: fx.today,
            currency: 'USD',
          },
          engagement: { startsOn: fx.today, endsOn: end, currency: 'USD' },
          project: { startsOn: fx.today, endsOn: end },
        });
      ok(
        await request('/api/v1/work-categories/catalogs', {
          method: 'POST',
          body: {
            expectedLatestId: null,
            effectiveFrom: fx.today,
            definition: actualCatalog,
            reason: 'Synthetic category',
          },
        }),
        201,
      );
      await adoptStagedPolicy(request, ids, fx.today);
      ok(
        await request('/api/allocations', {
          method: 'POST',
          body: {
            employee_id: f.ownerId,
            project_id: roots.project.id,
            percentage: 20,
            start_date: fx.today,
            end_date: fx.today,
            billable: true,
            status: 'Active',
          },
        }),
      );
      const keys = [
          'approval.action_required',
          'approval.rejected_or_correction_required',
          'approval.completed',
        ],
        makeRate = async (kind, amount, priority = 1, adoptNow = true, currency = 'USD',
          {rateRoots=roots,rateWorker=f.ownerId,billingBinding='contract'} = {}) => {
          const bindingType = kind === 'billing' ? billingBinding : 'worker',
            bindingId = kind === 'billing' ? rateRoots[billingBinding].id : rateWorker,
            candidate = ok(
              await request(candidates + '/candidates', {
                method: 'POST',
                body: {
                  requestId: randomUUID(),
                  streamId: randomUUID(),
                  expectedLatestId: null,
                  kind,
                  bindingType,
                  bindingId,
                  effectiveFrom: fx.today,
                  effectiveTo: end,
                  currency,
                  unit: 'HOUR',
                  amount,
                  priority,
                  reason: 'Synthetic governed source',
                },
              }),
              201,
            ).candidate,
            owner = ok(
              await request(candidates + '/owners', {
                method: 'POST',
                body: {
                  requestId: randomUUID(),
                  candidateId: candidate.id,
                  expectedOwnerEventId: null,
                  ownerUserId: ids.manager.id,
                  ownerRole: 'Admin',
                  reason: 'Synthetic rate owner',
                },
              }),
              201,
            ),
            definition = {
              entityType: 'CommercialCandidate',
              kind,
              candidateId: candidate.id,
              stages: [{ userId: ids.second.id, role: 'Admin' }],
              locale: 'en-US',
              templates: keys.map((key) => ({
                key,
                subject: 'Review {{stageNumber}}',
                body: 'Source {{sourceRef}}',
              })),
              completionInApp: false,
            },
            policy = ok(
              await request(approvals + '/policies', {
                method: 'POST',
                body: {
                  expectedOwnerKey: owner.ownerKey,
                  requestId: randomUUID(),
                  expectedLatestId: null,
                  effectiveFrom: fx.today,
                  definition,
                  reason: 'Synthetic rate policy',
                },
              }),
              201,
            ).policy,
            approval = ok(
              await request(approvals + '/requests', {
                method: 'POST',
                body: {
                  expectedOwnerKey: owner.ownerKey,
                  requestId: randomUUID(),
                  candidateId: candidate.id,
                  expectedOwnerEventId: owner.owner.id,
                  expectedPolicyId: policy.id,
                  reason: 'Synthetic review',
                },
              }),
              201,
            ).approval,
            actor = ok(await request(approvals + '/instances/' + approval.id, { identity: ids.second }));
          ok(
            await request(approvals + '/instances/' + approval.id + '/decisions', {
              method: 'POST',
              identity: ids.second,
              body: {
                expectedOwnerKey: actor.ownerKey,
                requestId: randomUUID(),
                expectedCandidateId: candidate.id,
                expectedOwnerEventId: owner.owner.id,
                expectedPolicyId: policy.id,
                expectedSequence: 0,
                decision: 'Approved',
                reason: 'Synthetic source review',
              },
            }),
            201,
          );
          const inspected = ok(await request(adoptions + '/candidates/' + candidate.id)),
            r = inspected.reviews[0];
          const adoptionCommand = {
            expectedOwnerKey: inspected.ownerKey,
            requestId: randomUUID(),
            candidateId: candidate.id,
            expectedOwnerEventId: r.ownerEventId,
            approvalId: r.approvalId,
            expectedPolicyId: r.policyId,
            expectedFinalTransitionId: r.finalTransitionId,
            reason: 'Synthetic source adoption',
          };
          return adoptNow
            ? ok(await request(adoptions + '/adoptions', { method: 'POST', body: adoptionCommand }), 201)
                .adoption
            : adoptionCommand;
        };
      const billing = await makeRate('billing', '100.1234'),
        cost = await makeRate('cost', '40.0020'),
        policies = ok(await request(base + '/policies?engagementId=' + roots.engagement.id)),
        definition = {
          version: 'governed-tm/1',
          currency: 'USD',
          precision: 2,
          rounding: 'HALF_UP',
          aggregation: 'PER_ENTRY',
          capTreatment: 'NONE',
          exclusions: 'NONE',
          unit: 'HOUR',
          approvalTreatment: 'NONE',
        },
        policyCmd = {
          expectedOwnerKey: policies.ownerKey,
          requestId: randomUUID(),
          engagementId: roots.engagement.id,
          expectedLatestId: null,
          effectiveFrom: fx.today,
          definition,
          reason: 'Synthetic selected T&M policy',
        },
        policy = ok(await request(base + '/policies', { method: 'POST', body: policyCmd }), 201).policy;
      assert.equal(ok(await request(base + '/policies', { method: 'POST', body: policyCmd })).replayed, true);
      assert.equal(
        (
          await request(base + '/policies', {
            method: 'POST',
            body: { ...policyCmd, reason: 'Synthetic changed reason' },
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await request(base + '/policies', {
            method: 'POST',
            body: { ...policyCmd, requestId: randomUUID() },
          })
        ).status,
        409,
      );
      const invalidPolicy = { ...definition };
      delete invalidPolicy.approvalTreatment;
      assert.equal(
        (
          await request(base + '/policies', {
            method: 'POST',
            body: {
              ...policyCmd,
              requestId: randomUUID(),
              expectedLatestId: policy.id,
              definition: invalidPolicy,
            },
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await request(base + '/policies', {
            method: 'POST',
            body: {
              ...policyCmd,
              requestId: randomUUID(),
              expectedLatestId: policy.id,
              definition: { ...definition, approvalTreatment: 'REQUIRED' },
            },
          })
        ).status,
        400,
      );
      const submitted = await submitStagedWork(request, ids.reader, fx.today, {
          entries: [
            {
              project_id: roots.project.id,
              work_type: 'Project Work',
              category_code: 'BILL',
              work_date: fx.today,
              hours: '1.25',
              billable: true,
              remark: 'Synthetic approved work',
            },
            {
              project_id: roots.project.id,
              work_type: 'Project Work',
              category_code: 'BILL',
              work_date: fx.today,
              hours: '2.5',
              billable: true,
              remark: 'Synthetic second approved work',
            },
            {
              project_id: roots.project.id,
              work_type: 'Project Work',
              category_code: 'BILL',
              work_date: fx.today,
              hours: '3.75',
              billable: true,
              remark: 'Synthetic third approved work',
            },
            {
              project_id: roots.project.id,
              work_type: 'Project Work',
              category_code: 'BILL',
              work_date: fx.today,
              hours: '1.5',
              billable: true,
              remark: 'Synthetic fourth approved work',
            },
            {
              project_id: roots.project.id,
              work_type: 'Project Work',
              category_code: 'BILL',
              work_date: fx.today,
              hours: '1.75',
              billable: true,
              remark: 'Synthetic fifth approved work',
            },
          ],
        }),
        evidence = (
          await pool.query('select * from work_submission_evidence where id=$1', [
            submitted.instance.submissionId,
          ])
        ).rows[0],
        entry = evidence.entries.find((x) => x.hours === '1.25'),
        second = evidence.entries.find((x) => x.hours === '2.5'),
        third = evidence.entries.find((x) => x.hours === '3.75'),
        fourth = evidence.entries.find((x) => x.hours === '1.5'),
        fifth = evidence.entries.find((x) => x.hours === '1.75'),
        cmd = {
          expectedOwnerKey: policies.ownerKey,
          requestId: randomUUID(),
          engagementId: roots.engagement.id,
          policyId: policy.id,
          submissionId: evidence.id,
          entryId: entry.entryId,
          billingAdoptionId: billing.id,
          costAdoptionId: cost.id,
          reason: 'Synthetic governed calculation',
        };
      assert.equal((await request(base + '/valuations', { method: 'POST', body: cmd })).status, 409);
      const decide = async (identity, instanceId = submitted.instance.id) => {
        const v = ok(await request(work + '/instances/' + instanceId)).instance;
        return ok(
          await request(work + '/instances/' + instanceId + '/decisions', {
            method: 'POST',
            identity,
            body: {
              expectedOwnerKey: await readApprovalOwner(request, identity),
              expectedSourceToken: v.sourceToken,
              expectedSequence: v.state.sequence,
              requestId: randomUUID(),
              decision: 'Approved',
              reason: 'Synthetic approved work stage',
            },
          }),
          201,
        ).receipt;
      };
      assert.equal((await decide(ids.manager)).outcome.status, 'Pending');
      assert.equal((await request(base + '/valuations', { method: 'POST', body: cmd })).status, 409);
      assert.equal((await decide(ids.second)).outcome.status, 'Approved');
      assert.equal(
        (
          await request(base + '/valuations', {
            method: 'POST',
            body: { ...cmd, requestId: randomUUID(), billingAdoptionId: cost.id, costAdoptionId: billing.id },
          })
        ).status,
        409,
      );
      const euro = await makeRate('billing', '100.1234', 1, true, 'EUR');
      assert.equal(
        (
          await request(base + '/valuations', {
            method: 'POST',
            body: { ...cmd, requestId: randomUUID(), billingAdoptionId: euro.id },
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await pool.query('select count(*)::int n from commercial_tm_valuations where entry_id=$1', [
            entry.entryId,
          ])
        ).rows[0].n,
        0,
      );
      const sources = ok(await request(base + '/sources?engagementId=' + roots.engagement.id));
      assert(sources.sources.some((x) => x.entryId === entry.entryId));
      const [sameA, sameB] = await Promise.all([
        request(base + '/valuations', { method: 'POST', body: cmd }),
        request(base + '/valuations', { method: 'POST', body: cmd }),
      ]);
      assert.deepEqual([sameA.status, sameB.status].sort(), [200, 201]);
      assert.equal(sameA.body.valuation.id, sameB.body.valuation.id);
      const created = sameA.body.valuation;
      const beforeCapUpgrade=(await pool.query('select to_jsonb(v) value from commercial_tm_valuations v where id=$1',[created.id])).rows[0].value;
      assert.deepEqual((await migrateCommercialDatabase(pool)).applied,expectedMigrationsFrom('073_wos06_tm_entry_value_cap'));
      const correctionPath=work+'/instances/'+submitted.instance.id+'/correction-evidence';
      const readCorrection=async()=>ok(await request(correctionPath)).correctionEvidence;
      await pool.query(`insert into role_permissions(role_name,permission_key,enabled) values('Admin','settings.manage',true)
        on conflict(role_name,permission_key) do update set enabled=true`);
      const verifyClosedConversion=await verifyTmBaseCurrency({
        pool,request,base,source:created,expectedOwnerKey:cmd.expectedOwnerKey,reader:ids.reader,
      });
      const protectedWorkState=async()=> (await pool.query(`
        select (select to_jsonb(t) from timesheets t where id=$1) timesheet,
          (select jsonb_agg(to_jsonb(d) order by d.id) from work_submission_decisions d where d.submission_id=$2) decisions,
          (select count(*) from audit_logs) audit_count`,[submitted.instance.timesheetId,evidence.id])).rows[0];
      const priorInspection=await protectedWorkState();
      const correction={
        instanceId:submitted.instance.id,sourceToken:submitted.instance.sourceToken,periods:'open',
        retainedReferences:['tmValuation'],overlappingAggregates:[],policyAuthority:'unconfigured',
      };
      assert.deepEqual(await readCorrection(),correction);
      assert.equal((await request(correctionPath,{identity:ids.reader})).status,403);
      assert.equal((await request(correctionPath,{scope:{organizationId:f.organizationId,legalEntityId:'synthetic-foreign'}})).status,403);
      assert.equal((await request(correctionPath+'?submissionId='+evidence.id)).status,400);
      assert.deepEqual(await protectedWorkState(),priorInspection);
      assert.deepEqual((await pool.query('select to_jsonb(v) value from commercial_tm_valuations v where id=$1',[created.id])).rows[0].value,beforeCapUpgrade);
      assert.equal(ok(await request(base+'/valuations/'+created.id)).valuation.result.version,'governed-tm/1');
      const outsideDay=shift(fx.today,-1);
      const outsideEntry=randomUUID();
      const {rows:[outsideSheet]}=await pool.query(`insert into timesheets(employee_id,week_ending,status,total_hours,
        billable_hours,organization_id,legal_entity_id) values($1,$2,'Approved',2,2,$3,$4) returning id`,
      [f.ownerId,outsideDay,f.organizationId,f.legalEntityId]);
      await pool.query(`insert into timesheet_entries(id,timesheet_id,project_id,work_type,work_date,hours)
        values($1,$2,$3,'Project Work',$4,2)`,[outsideEntry,outsideSheet.id,roots.project.id,outsideDay]);
      const quality=ok(await request('/api/reports/data-quality'));
      assert.deepEqual(quality.issues.filter(row=>row.entity_id===outsideEntry).map(row=>row.issue_type),[
        'Work date outside assignment coverage','Work date outside project or commercial terms',
      ]);
      assert.equal(quality.issues.some(row=>row.entity_id===entry.entryId),false);
      assert.doesNotMatch(JSON.stringify(quality.issues.filter(row=>row.entity_id===outsideEntry)),
        new RegExp(roots.contract.id+'|'+roots.engagement.id));

      const qualityRoots = await createAmendmentHierarchy(request, 'SYN-TM-RATE-QUALITY', {
        contract: {model: 'time_and_materials', startsOn: fx.today, endsOn: end, effectiveFrom: fx.today, currency: 'USD'},
        engagement: {startsOn: fx.today, endsOn: end, currency: 'USD'},
        project: {startsOn: fx.today, endsOn: end},
      });
      const worker = ids.optional;
      ok(await request('/api/allocations', {
        method:'POST',body:{employee_id:worker.employeeRecordId,project_id:qualityRoots.project.id,percentage:20,
          start_date:fx.today,end_date:fx.today,billable:true,status:'Active'},
      }));
      const workToPrice = await submitStagedWork(request, worker, fx.today, {entries:[{
        project_id:qualityRoots.project.id,work_type:'Project Work',category_code:'BILL',work_date:fx.today,
        hours:'2.25',billable:true,remark:'Synthetic work for the rate exception report',
      }]});
      const {rows:[submittedForPricing]} = await pool.query('select entries from work_submission_evidence where id=$1',
        [workToPrice.instance.submissionId]);
      const rateLine = submittedForPricing.entries[0];
      const reportPath = '/api/reports/data-quality';
      const rateReport = async (options) => {
        const result = ok(await request(reportPath, options));
        return result.issues.filter(issue=>issue.entity_id===rateLine.entryId && issue.evidence?.rateKind);
      };
      assert.deepEqual(await rateReport(), []);
      await decide(ids.manager, workToPrice.instance.id);
      assert.deepEqual(await rateReport(), []);
      await decide(ids.second, workToPrice.instance.id);
      const {rows:[approval]} = await pool.query("select id from work_submission_decisions where submission_id=$1 and status='Approved'",
        [workToPrice.instance.submissionId]);

      const source = {rateRoots:qualityRoots,rateWorker:worker.employeeRecordId};
      const billingReview = await makeRate('billing','72.9876',1,false,'USD',source);
      const costReview = await makeRate('cost','37.9876',1,false,'USD',source);
      const resolver = async kind=>ok(await request(adoptions+'/resolve?'+new URLSearchParams({
        kind,sourceId:kind==='billing'?qualityRoots.engagement.id:worker.employeeRecordId,
        asOf:fx.today,currency:'USD',unit:'HOUR',
      }))).result;
      const missing = await rateReport();
      assert.deepEqual(missing.map(row=>row.issue_type), ['Missing billing rate','Missing cost rate']);
      assert.equal(await resolver('billing'), 'missing');
      assert.equal(await resolver('cost'), 'missing');
      for (const [index, rateKind] of ['billing','cost'].entries()) {
        assert.deepEqual(missing[index].evidence, {
          severity:'High',workDate:fx.today,rateKind,submissionId:workToPrice.instance.submissionId,
          decisionId:approval.id,projectBindingId:rateLine.bindingId,engagementId:qualityRoots.engagement.id,
        });
        assert.ok(missing[index].owner);
        assert.match(missing[index].suggested_action,/adopt/);
      }
      assert.doesNotMatch(JSON.stringify(missing), /72\.9876|37\.9876|candidateId|adoptionId|priority/);
      await pool.query("insert into user_permission_grants(user_id,permission_key) values($1,'reports.export') on conflict do nothing",[ids.manager.id]);
      const exportResponse = await request(reportPath+'/export',{method:'POST',body:{}});
      const exported = ok(exportResponse);
      const [head,...rows] = parseCsv(exported.csv);
      const priced = rows.filter(row=>row[head.indexOf('entityId')]===rateLine.entryId && row[head.indexOf('rateKind')]);
      assert.deepEqual(priced.map(row=>row[head.indexOf('issueType')]),missing.map(row=>row.issue_type));
      assert.ok(priced.every(row=>row[head.indexOf('workDate')]===fx.today && row[head.indexOf('decisionId')]===approval.id));
      assert.doesNotMatch(exported.csv,/72\.9876|37\.9876/);
      const {rows:[exportAudit]} = await pool.query(
        "select new_value from audit_logs where operation_id=$1 and action='Export Data Quality'",
        [exportResponse.response.headers.get('x-operation-id')]);
      assert.equal(exportAudit.new_value.sha256,createHash('sha256').update(exported.csv).digest('hex'));
      if (checkRateReportBrowser) {
        const {chromium} = await import('playwright');
        const browser = await chromium.launch();
        try {
          const page = await browser.newPage();
          const identity = ok(await request('/api/auth/me'));
          const session = {id:identity.employeeRecordId || identity.employeeId || identity.id,
            employeeId:identity.employeeId,userName:identity.username,name:identity.name || identity.username,
            email:identity.email,role:identity.activeRole,availableRoles:identity.roles,
            permissions:identity.permissions,permissionRole:identity.permissionRole};
          await page.addInitScript(({token,session,scope})=>{
            sessionStorage.setItem('workos_api_token',token);
            sessionStorage.setItem('workos_session',JSON.stringify(session));
            sessionStorage.setItem('workos_organization_scope',JSON.stringify(scope));
          },{token:tokenFor(ids.manager),session,scope:{organizationId:f.organizationId,legalEntityId:f.legalEntityId}});
          const reportResponse = page.waitForResponse(response=>new URL(response.url()).pathname===reportPath,{timeout:12000});
          await page.goto(baseUrl+reportPath.replace('/api',''));
          assert.equal((await reportResponse).status(),200);
          const row = page.getByRole('row').filter({has:page.getByText('Missing billing rate',{exact:true})});
          await row.getByText(missing[0].owner,{exact:true}).waitFor();
          await row.getByText('Approved work evidence',{exact:true}).click();
          await row.getByText('Decision '+approval.id,{exact:true}).waitFor();
          await row.getByText('High severity · Work date '+fx.today,{exact:true}).waitFor();
        } finally {
          await browser.close();
        }
      }

      const limitedKeys = ['reports.data_quality','commercial.contracts.view','commercial.rate_candidates.view','employees.view'];
      await pool.query('insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[]) on conflict do nothing',
        [worker.id,limitedKeys]);
      assert.deepEqual((await rateReport({identity:worker})).map(row=>row.issue_type), ['Missing billing rate']);
      await pool.query("delete from user_permission_grants where user_id=$1 and permission_key='commercial.rate_candidates.view'",[worker.id]);
      assert.deepEqual(await rateReport({identity:worker}), []);
      await pool.query('insert into user_permission_grants(user_id,permission_key) select $1,unnest($2::text[]) on conflict do nothing',
        [ids.first.id,[...limitedKeys,'commercial.cost_candidates.view']]);
      assert.deepEqual(await rateReport({identity:ids.first}), []);
      assert.equal((await request(reportPath,{scope:{organizationId:f.organizationId,legalEntityId:f.otherLegalEntityId}})).status,403);

      const adoptRate = async command => ok(await request(adoptions+'/adoptions',{method:'POST',body:command}),201).adoption;
      await adoptRate(billingReview);
      assert.deepEqual((await rateReport()).map(row=>row.issue_type), ['Missing cost rate']);
      await adoptRate(costReview);
      assert.deepEqual(await rateReport(), []);

      await makeRate('billing','74.9876',1,true,'USD',{...source,billingBinding:'engagement'});
      await makeRate('cost','39.9876',1,true,'USD',source);
      const conflicts = await rateReport();
      assert.deepEqual(conflicts.map(row=>row.issue_type), ['Conflicting billing rates','Conflicting cost rates']);
      assert.equal(await resolver('billing'), 'conflict');
      assert.equal(await resolver('cost'), 'conflict');
      assert.doesNotMatch(JSON.stringify(conflicts), /72\.9876|74\.9876|37\.9876|39\.9876|candidateId|adoptionId|priority":/);
      await makeRate('billing','76.9876',2,true,'USD',source);
      await makeRate('cost','41.9876',2,true,'USD',source);
      assert.deepEqual(await rateReport(), []);
      assert.equal(await resolver('billing'), 'source');
      assert.equal(await resolver('cost'), 'source');
      console.log('Data Quality rate exceptions matched adopted source resolution and the audited CSV under current rate, worker and project scope.');


      assert.deepEqual(
        {
          billableValue: created.result.billableValue,
          costValue: created.result.costValue,
          marginValue: created.result.marginValue,
        },
        { billableValue: '125.15', costValue: '50.00', marginValue: '75.15' },
      );
      assert.equal(created.sourceEvidence.bindingId, entry.bindingId);
      assert.equal(created.billingAdoptionId, billing.id);
      assert.equal(created.costAdoptionId, cost.id);
      assert.equal(ok(await request(base + '/valuations', { method: 'POST', body: cmd })).replayed, true);
      await assertCommercialSourceLineageAudit(pool, {
        entityType: 'TMValuation', entityId: created.id, actor: ids.manager,
        expected: { valuationId: created.id, submissionId: cmd.submissionId, entryId: cmd.entryId },
      });
      assert.equal(
        (await request(base + '/valuations', { method: 'POST', body: { ...cmd, requestId: randomUUID() } }))
          .status,
        409,
      );
      assert.equal(ok(await request(base + '/receipts/valuation/' + cmd.requestId)).valuation.id, created.id);
      for (const k of [
        'commercial.contracts.view',
        'commercial.rate_candidates.view',
        'employees.view',
        'commercial.tm_valuation.view',
      ])
        await pool.query(
          "insert into role_permissions(role_name,permission_key,enabled)values('Employee',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
          [k],
        );
      assert.equal(
        (await request(base + '/sources?engagementId=' + roots.engagement.id, { identity: ids.reader }))
          .status,
        403,
      );
      assert.equal((await request(base + '/valuations/' + created.id, { identity: ids.reader })).status, 403);
      for (const k of [
        'commercial.contracts.view',
        'commercial.rate_candidates.view',
        'commercial.cost_candidates.view',
        'employees.view',
        'commercial.tm_valuation.view',
      ])
        await pool.query(
          "insert into role_permissions(role_name,permission_key,enabled)values('TeamLead',$1,true)on conflict(role_name,permission_key)do update set enabled=true",
          [k],
        );
      assert.deepEqual(
        ok(await request(base + '/sources?engagementId=' + roots.engagement.id, { identity: ids.denied }))
          .sources,
        [],
      );
      assert.equal((await request(base + '/valuations/' + created.id, { identity: ids.denied })).status, 404);
      const savedSource = ok(await request(base + '/valuations/' + created.id));
      assert.equal(savedSource.policy.id, policy.id);
      assert.equal(savedSource.valuation.result.billableValue, '125.15');
      const audits = (await pool.query("select * from audit_logs where module='T&M Valuation'")).rows;
      assert(!JSON.stringify(audits).includes('100.1234'));
      assert(!JSON.stringify(audits).includes('75.15'));
      assert.equal(
        (
          await pool.query('select count(*)::int n from commercial_tm_valuations where entry_id=$1', [
            entry.entryId,
          ])
        ).rows[0].n,
        1,
      );
      const secondCmd = { ...cmd, requestId: randomUUID(), entryId: second.entryId };
      const calculateSecond = () => request(base + '/valuations', { method: 'POST', body: secondCmd });
      for (const status of ['Planned', 'Financially Locked', 'Closed']) {
        await pool.query("update reporting_periods set status=$1 where id='synthetic-category-current'", [
          status,
        ]);
        const denied = await calculateSecond();
        assert.equal(denied.status, 409);
        assert.equal(denied.body.error.code, 'TM_FINANCIAL_PERIOD_CLOSED');
        assert.equal(
          ok(await request(base + '/valuations', { method: 'POST', body: cmd })).valuation.id,
          created.id,
        );
        assert.equal(
          ok(await request(base + '/receipts/valuation/' + cmd.requestId)).valuation.id,
          created.id,
        );
      }
      await pool.query(
        "update reporting_periods set status='Approval Closed' where id='synthetic-category-current'",
      );
      await assert.rejects(
        pool.query('select assert_tm_financial_period($1,$2,$3::date)', [
          f.organizationId,
          f.legalEntityId,
          '1990-01-01',
        ]),
        (e) => e.code === 'CTM04',
      );
      const closing = await pool.connect();
      try {
        await closing.query('begin');
        await closing.query('select pg_advisory_xact_lock(hashtext($1))', [
          'reporting-period:' + f.organizationId + ':' + f.legalEntityId + ':Monthly',
        ]);
        await closing.query(
          "insert into reporting_periods(id,organization_id,legal_entity_id,code,name,starts_on,ends_on,status,frequency) values('synthetic-financial-lock',$1,$2,'FIN-LOCK','Synthetic close',$3,$3,'Financially Locked','Monthly')",
          [f.organizationId, f.legalEntityId, fx.today],
        );
        const waiting = calculateSecond();
        let blocked = false;
        for (let i = 0; i < 100; i++) {
          blocked =
            (
              await pool.query(
                "select 1 from pg_stat_activity where datname=current_database() and wait_event='advisory' and query like 'insert into commercial_tm_valuations%'",
              )
            ).rowCount > 0;
          if (blocked) break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        await closing.query('commit');
        const denied = await waiting;
        assert.ok(blocked, 'A new valuation waits for in-flight period setup');
        assert.equal(denied.status, 409);
        assert.equal(denied.body.error.code, 'TM_FINANCIAL_PERIOD_CLOSED');
      } finally {
        await closing.query('rollback');
        closing.release();
      }
      assert.equal(
        (
          await pool.query('select count(*)::int n from commercial_tm_valuations where entry_id=$1', [
            second.entryId,
          ])
        ).rows[0].n,
        0,
      );
      const periodApi = '/api/v1/organization-setup/financial-periods';
      const observed = ok(await request(periodApi + '?date=' + fx.today));
      const monthly = observed.periods.find((p) => p.id === 'synthetic-financial-lock');
      assert.equal(
        (
          await request(periodApi + '?date=' + fx.today, {
            scope: { organizationId: f.organizationId, legalEntityId: 'synthetic-foreign' },
          })
        ).status,
        403,
      );
      const genericReopen = await request('/api/v1/organization-setup/reporting-periods', {
        method: 'POST',
        body: {
          code: monthly.code,
          name: monthly.name,
          frequency: monthly.frequency,
          startsOn: monthly.startsOn,
          endsOn: monthly.endsOn,
          status: 'Open',
        },
      });
      assert.equal(genericReopen.status, 409);
      const transition = (revision, action = 'reopen', overrides = {}) =>
        request(periodApi + '/' + monthly.id + '/transitions', {
          method: 'POST',
          body: {
            expectedOwnerKey: observed.ownerKey,
            expectedRevision: revision,
            action,
            reason: 'Synthetic finance review',
            ...overrides,
          },
        });
      assert.equal((await transition(monthly.revision)).status, 403);
      await assert.rejects(
        pool.query("update reporting_periods set status='Approval Closed' where id=$1", [monthly.id]),
        (e) => e.code === 'RPF01',
      );
      await pool.query(
        "insert into role_permissions(role_name,permission_key,enabled) values('Admin','periods.financial_reopen',true) on conflict(role_name,permission_key) do update set enabled=true",
      );
      assert.equal((await transition(monthly.revision, 'reopen', { reason: ' ' })).status, 400);
      assert.equal(
        (await transition(monthly.revision, 'reopen', { expectedOwnerKey: '0'.repeat(64) })).status,
        409,
      );
      await pool.query(
        "create function synthetic_financial_reopen_failure() returns trigger language plpgsql as $$begin if new.action='Reopen Financial Period' then raise exception 'Synthetic audit failure'; end if;return new;end$$;create trigger synthetic_financial_reopen_failure before insert on audit_logs for each row execute function synthetic_financial_reopen_failure()",
      );
      assert.equal((await transition(monthly.revision)).status, 503);
      assert.equal(
        (await pool.query('select status from reporting_periods where id=$1', [monthly.id])).rows[0].status,
        'Financially Locked',
      );
      await pool.query('drop trigger synthetic_financial_reopen_failure on audit_logs');
      const attempts = await Promise.all([transition(monthly.revision), transition(monthly.revision)]);
      assert.deepEqual(attempts.map((x) => x.status).sort(), [200, 409], JSON.stringify(attempts));
      const reopened = attempts.find((x) => x.status === 200).body.period;
      assert.equal(reopened.status, 'Approval Closed');
      assert.deepEqual(await readCorrection(),{...correction,periods:'closed'});
      const setup = (status, code = monthly.code) => request('/api/v1/organization-setup/reporting-periods', {
        method: 'POST',
        body: { code, name: monthly.name, frequency: monthly.frequency, startsOn: monthly.startsOn, endsOn: monthly.endsOn, status },
      });
      for (const status of ['Closed', 'Financially Locked']) {
        for (const code of [monthly.code, 'synthetic-new-period']) {
          const rejected = await setup(status, code);
          assert.equal(rejected.status, 409);
          assert.equal(rejected.body.error.code, 'REPORTING_PERIOD_REVIEW_REQUIRED', JSON.stringify(rejected.body));
        }
      }
      const relocked = ok(await transition(reopened.revision, 'lock')).period;
      assert.equal((await transition(monthly.revision)).status, 409);
      const finalOpen = ok(await transition(relocked.revision)).period;
      assert.equal(
        (
          await pool.query(
            "select count(*)::int n from audit_logs where entity_id=$1 and action='Reopen Financial Period' and reason='Synthetic finance review'",
            [monthly.id],
          )
        ).rows[0].n,
        2,
      );

      const [differentA, differentB] = await Promise.all([
        request(base + '/valuations', { method: 'POST', body: secondCmd }),
        request(base + '/valuations', { method: 'POST', body: { ...secondCmd, requestId: randomUUID() } }),
      ]);
      assert.deepEqual([differentA.status, differentB.status].sort(), [201, 409]);
      assert.equal(
        (
          await pool.query('select count(*)::int n from commercial_tm_valuations where entry_id=$1', [
            second.entryId,
          ])
        ).rows[0].n,
        1,
      );
      const tied = await makeRate('billing', '90.0000');
      const tiedCmd = { ...cmd, requestId: randomUUID(), entryId: third.entryId };
      assert.equal((await request(base + '/valuations', { method: 'POST', body: tiedCmd })).status, 409);
      const higher = await makeRate('billing', '90.0000', 2),
        thirdCmd = { ...tiedCmd, requestId: randomUUID(), billingAdoptionId: higher.id };
      await withMissingCommercialSourceLineage(pool, () => request(base + '/valuations', { method: 'POST', body: thirdCmd }));
      assert.equal((await pool.query('select count(*)::int n from commercial_tm_valuations where entry_id=$1',
        [third.entryId])).rows[0].n, 0);
      await pool.query(
        "create function synthetic_tm_audit_failure() returns trigger language plpgsql as $$begin if new.module='T&M Valuation' then raise exception 'Synthetic audit unavailable';end if;return new;end$$;create trigger synthetic_tm_audit_failure before insert on audit_logs for each row execute function synthetic_tm_audit_failure()",
      );
      try {
        assert.equal((await request(base + '/valuations', { method: 'POST', body: thirdCmd })).status, 503);
        assert.equal(
          (
            await pool.query('select count(*)::int n from commercial_tm_valuations where entry_id=$1', [
              third.entryId,
            ])
          ).rows[0].n,
          0,
        );
      } finally {
        await pool.query(
          'drop trigger synthetic_tm_audit_failure on audit_logs;drop function synthetic_tm_audit_failure()',
        );
      }
      const recovered = ok(await request(base + '/valuations', { method: 'POST', body: thirdCmd }), 201).valuation;
      assert.equal(ok(await request(base + '/valuations', { method: 'POST', body: thirdCmd })).replayed, true);
      await assertCommercialSourceLineageAudit(pool, {
        entityType: 'TMValuation', entityId: recovered.id, actor: ids.manager,
        expected: {
          valuationId: recovered.id, submissionId: thirdCmd.submissionId, entryId: thirdCmd.entryId,
          decisionId: recovered.decisionId, engagementId: thirdCmd.engagementId,
          policyId: policy.id, policyVersion: policy.sequence, policyEffectiveFrom: policy.effectiveFrom,
          workDate: fx.today, billingAdoptionId: higher.id, hasCostSource: true,
        },
      });
      assert.equal(
        ok(await request(base + '/valuations/' + created.id)).valuation.result.billableValue,
        '125.15',
      );
      const held = await pool.connect();
      try {
        await held.query('begin');
        await held.query(
          "update role_permissions set enabled=false where role_name='Admin' and permission_key='commercial.cost_candidates.view'",
        );
        const waiting = request(base + '/valuations', {
          method: 'POST',
          body: { ...cmd, requestId: randomUUID(), entryId: fourth.entryId, billingAdoptionId: higher.id },
        });
        let blocked = false;
        for (let i = 0; i < 100; i++) {
          if (
            (
              await pool.query(
                "select 1 from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like '%permission_key from role_permissions%'",
              )
            ).rowCount
          ) {
            blocked = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 50));
        }
        assert(blocked, 'calculation waits for protected permission changes');
        await held.query('commit');
        const denied = await waiting;
        assert([403, 409].includes(denied.status), JSON.stringify(denied.body));
        assert.equal(
          (
            await pool.query('select count(*)::int n from commercial_tm_valuations where entry_id=$1', [
              fourth.entryId,
            ])
          ).rows[0].n,
          0,
        );
      } finally {
        await held.query('rollback').catch(() => {});
        held.release();
        await pool.query(
          "update role_permissions set enabled=true where role_name='Admin' and permission_key='commercial.cost_candidates.view'",
        );
      }
      const nextAdoption = await makeRate('billing', '80.0000', 3, false),
        gate = await pool.connect();
      try {
        await gate.query('begin');
        await gate.query('select pg_advisory_xact_lock(hashtext($1))', [
          `commercial-tm-rate:${f.organizationId}:${f.legalEntityId}:billing:contract:${roots.contract.id}`,
        ]);
        const adopting = request(adoptions + '/adoptions', { method: 'POST', body: nextAdoption }),
          valuing = request(base + '/valuations', {
            method: 'POST',
            body: { ...cmd, requestId: randomUUID(), entryId: fifth.entryId, billingAdoptionId: higher.id },
          });
        let waiters = 0;
        for (let i = 0; i < 100; i++) {
          waiters = (
            await pool.query(
              "select count(*)::int n from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and (query like '%insert into commercial_rate_adoptions%' or query like '%insert into commercial_tm_valuations%')",
            )
          ).rows[0].n;
          if (waiters >= 2) break;
          await new Promise((r) => setTimeout(r, 50));
        }
        assert.equal(waiters, 2, 'new adoption and valuation serialize on their shared source binding');
        await gate.query('commit');
        const [adopted, race] = await Promise.all([adopting, valuing]);
        assert.equal(adopted.status, 201, JSON.stringify(adopted.body));
        assert([201, 409].includes(race.status), JSON.stringify(race.body));
        if (race.status === 201) {
          const ordered = (
            await pool.query(
              'select v.created_at<a.created_at prior from commercial_tm_valuations v join commercial_rate_adoptions a on a.id=$2 where v.id=$1',
              [race.body.valuation.id, adopted.body.adoption.id],
            )
          ).rows[0].prior;
          assert.equal(
            ordered,
            true,
            'an older source is retained only when valuation serialized before the new adoption',
          );
        } else
          assert.equal(
            (
              await pool.query('select count(*)::int n from commercial_tm_valuations where entry_id=$1', [
                fifth.entryId,
              ])
            ).rows[0].n,
            0,
          );
      } finally {
        await gate.query('rollback').catch(() => {});
        gate.release();
      }
      await assert.rejects(
        pool.query(
          'insert into commercial_tm_valuations(id,organization_id,legal_entity_id,engagement_id,policy_id,submission_id,decision_id,entry_id,billing_adoption_id,cost_adoption_id,source_evidence,result,actor_id,active_role,request_id,reason,operation_id)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14,$15,$16,$17)',
          [
            randomUUID(),
            f.organizationId,
            f.legalEntityId,
            roots.engagement.id,
            policy.id,
            evidence.id,
            created.decisionId,
            entry.entryId,
            billing.id,
            cost.id,
            JSON.stringify(created.sourceEvidence),
            JSON.stringify(created.result),
            ids.manager.id,
            'Admin',
            randomUUID(),
            'Synthetic direct bypass',
            'synthetic-bypass',
          ],
        ),
        (e) => e.code === 'CTM01',
      );
      await verifyTmBasePeriod({pool,request,valuation:created,expectedOwnerKey:cmd.expectedOwnerKey});
      assert.equal((await transition(monthly.revision, 'close')).status, 409);
      assert.equal(ok(await transition(finalOpen.revision, 'close')).period.status, 'Closed');
      await verifyClosedConversion();
      assert.equal((await transition(finalOpen.revision + 1)).status, 409);
      assert.equal((await pool.query("select count(*)::int n from audit_logs where entity_id=$1 and action='Close Financial Period' and reason='Synthetic finance review'", [monthly.id])).rows[0].n, 1);
      assert(tied.id);
      console.log(
        'Real governed work approval to adopted billing/cost sources and exact T&M snapshot passed.',
      );
    },
  );
});
