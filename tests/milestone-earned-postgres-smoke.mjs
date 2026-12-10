import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {runMigrations} from '../server/migration-runner.mjs';
import {withCommercialDatabase, migrateCommercialDatabase, withCommercialApi, withCommercialMigrationsThrough} from './support/commercial-drafting-test.mjs';
import {addUtcDays, createAmendmentHierarchy, grantAmendmentPermissions} from './support/commercial-amendments-test.mjs';
import {startFixtureServer} from './support/compiled-fixture-server.mjs';
import {seedWorkApproval} from './support/work-approval-test.mjs';
import {verifyMilestoneEarned, verifyMilestoneEarnedBrowser, verifyMilestoneEarnedFx, verifyPopulatedMilestoneCorrectionUpgrade} from './support/milestone-earned-test.mjs';

await withCommercialDatabase(async ({pool, databaseUrl}) => {
  await withCommercialMigrationsThrough(238,rootDir=>runMigrations({pool,rootDir,logger:{log(){}}}));
  const {today, identities} = await seedWorkApproval(pool);
  await grantAmendmentPermissions(pool);
  await pool.query("insert into role_permissions(role_name,permission_key,enabled) select 'Admin',p,true from unnest($1::text[]) p on conflict(role_name,permission_key) do update set enabled=true",
    [['commercial.milestone_earned.view','commercial.milestone_earned.decide']]);
  await withCommercialApi({databaseUrl, identities, onServerError: message => process.stderr.write(message)}, async ({request, baseUrl, tokenFor}) => {
    await verifyPopulatedMilestoneCorrectionUpgrade({pool,request,today,migrate:migrateCommercialDatabase});
    const endsOn = addUtcDays(today,30);
    const {engagement} = await createAmendmentHierarchy(request,'SYN-EARNED-MILESTONE', {
      contract:{model:'milestone',startsOn:today,endsOn,effectiveFrom:today,currency:'USD'},
      engagement:{startsOn:today,endsOn,currency:'USD'},
      project:{startsOn:today,endsOn},
    });
    const create = async (code, amount) => {
      const response = await request('/milestones',{method:'POST',body:{engagementId:engagement.id,code,
        name:code,dueOn:today,amount,currency:'USD',reason:'Synthetic milestone valuation fixture'}});
      assert.equal(response.status,201,JSON.stringify(response.body));
      return response.body;
    };
    const milestone = await create('SYN-EARNED-1','125.1500');
    const earned = await verifyMilestoneEarned({pool,request,identities,engagement,milestone});
    await verifyMilestoneEarnedFx({pool,request,earned});
    const browserMilestone = await create('SYN-EARNED-2','25.6500');
    const fixture = await startFixtureServer({root:fileURLToPath(new URL('../',import.meta.url)),fixtures:['commercial-drafting'],apiUrl:baseUrl});
    let browser;
    try {
      browser = await chromium.launch(process.env.WORKOS_CHROMIUM_PATH ? {executablePath:process.env.WORKOS_CHROMIUM_PATH} : {});
      await verifyMilestoneEarnedBrowser({browser,fixture,tokenFor,earned,engagement,milestone:browserMilestone});
    } finally {
      try {await browser?.close();} finally {await fixture.close();}
    }
  });
});
console.log('Milestone valuation and corrections passed populated upgrade, PostgreSQL, audit rollback, billing separation and Chromium journeys.');
