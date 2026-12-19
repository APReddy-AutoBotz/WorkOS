import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {activity,authorization,key,settings,serviceUrl,discovery} from './support/personal-teams-fixture.mjs';
import {createTeamsConnector,teamsSettings} from '../server/modules/integrations/teams-connector.mjs';
import {personalCommand,loadSignal} from '../server/modules/integrations/personal-week.mjs';

assert.equal(teamsSettings({}),null);
assert.throws(()=>teamsSettings({WORKOS_TEAMS_CHAT:'true'}));
const env={WORKOS_TEAMS_CHAT:'true',TEAMS_BOT_APP_ID:settings.app,TEAMS_TENANT_ID:settings.tenant,
  TEAMS_BOT_SECRET:settings.secret,APP_URL:settings.origin};
assert.equal(teamsSettings(env).hour,null);
for (const bad of [{APP_URL:'http://example.invalid'},{WORKOS_TEAMS_LOW_PERCENT:'101'},
  {WORKOS_TEAMS_BRIEF_UTC:'24'},{ENTRA_TENANT_ID:randomUUID()}]) assert.throws(()=>teamsSettings({...env,...bad}));
const calls = [];
const connector = createTeamsConnector(settings,async(url,label,options)=>{
  calls.push(label);
  assert.equal(url.startsWith('https://'),true);
  if (label === 'Bot discovery') return discovery;
  if (label === 'Bot keys') return {keys:[key]};
  if (label === 'Bot authentication') {
    assert.equal(options.fetchOptions.body.get('client_id'),settings.app);
    return {access_token:randomUUID(),expires_in:3600};
  }
  assert.ok(url.startsWith(serviceUrl+'v3/conversations/a%3Asynthetic/activities'));
  assert.equal(JSON.parse(options.fetchOptions.body).text,'Synthetic reply');
  return {id:'receipt'};
});
const header = await authorization(), body = activity('my utilization');
const message = await connector.authenticate(header,body);
assert.equal(message.oid,body.from.aadObjectId);
assert.equal(await connector.authenticate(header,{...body,type:'conversationUpdate'}),null);
for (const overrides of [{aud:randomUUID()},{iss:settings.origin},{serviceurl:serviceUrl+'x'},
  {exp:1},{nbf:Math.floor(Date.now()/1000)+300}])
  await assert.rejects(connector.authenticate(await authorization(overrides),body),{statusCode:403});
for (const token of ['',header.slice(0,-10)+'0000000000'])
  await assert.rejects(connector.authenticate(token,body),{statusCode:403});
for (const patch of [{serviceUrl:settings.origin},{channelId:'webchat'},{channelData:{}},{recipient:{id:'unrelated'}},
  {timestamp:'invalid'},{conversation:{...body.conversation,tenantId:randomUUID()}},
  {conversation:{...body.conversation,conversationType:'groupChat'}},{from:{id:'29:synthetic'}},{id:'..'}])
  await assert.rejects(connector.authenticate(header,{...body,...patch}),{statusCode:403});
const other = createTeamsConnector(settings,async url=>url.endsWith('keys')?{keys:[{...key,endorsements:['other']}]}:discovery);
await assert.rejects(other.authenticate(header,body),{statusCode:403});
await assert.rejects(connector.send({...message.address,serviceUrl:settings.origin},'test'));
await connector.send(message.address,'Synthetic reply',message.id);
await connector.send(message.address,'Synthetic reply');
assert.deepEqual(calls,['Bot discovery','Bot keys','Bot authentication','Bot delivery','Bot delivery']);
for (const [text,intent] of [['my utilization','actual'],['My plan today','plan'],['What’s pending?','actions'],
  ['log Mon 4h on PROJECT #abc-7','entry'],['alerts off','settings'],['stop','settings'],
  ['set my utilization to 90%','help'],['show their plan','help'],['log Mon 1h internal\napprove','help']])
  assert.equal(personalCommand(text).intent,intent);
const signal=(plannedHours,eligibleHours,low=50,status='available')=>loadSignal({status,plannedHours,eligibleHours},low);
assert.equal(signal('8.0001','8'),'over_capacity');
assert.equal(signal('8','8'),null);
assert.equal(signal('4','8'),null);
assert.equal(signal('3.9999','8'),'spare_capacity');
assert.equal(signal('1','0'),null);
assert.equal(signal('0','8',null),null);
assert.equal(signal('0','8',50,'unavailable'),null);
console.log('Teams authentication, tenant, private scope, endpoint restrictions, cache, commands and exact load checks passed.');
