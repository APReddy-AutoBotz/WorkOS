import {randomUUID} from 'node:crypto';
import {generateKeyPair,exportJWK,SignJWT} from 'jose';

const issuer = 'https://api.botframework.com';
const prefix = 'https://login.botframework.com/v1/.well-known/';
const {privateKey,publicKey} = await generateKeyPair('RS256');
export const key = {...await exportJWK(publicKey),kid:randomUUID(),endorsements:['msteams']};
export const tenant = randomUUID(), app = randomUUID(), oid = randomUUID();
export const settings = {app,tenant,origin:'https://sample.example.invalid',hour:0,low:50,secret:randomUUID()};
export const serviceUrl = 'https://smba.trafficmanager.net/amer/';
export const activity = (text,values={}) => ({
  type:'message',channelId:'msteams',serviceUrl,id:randomUUID(),timestamp:new Date().toISOString(),
  channelData:{tenant:{id:tenant}},conversation:{id:'a:synthetic',conversationType:'personal',tenantId:tenant},
  from:{id:'29:synthetic',aadObjectId:oid},recipient:{id:'28:'+app},text,...values,
});
export async function authorization(overrides={}) {
  const now = Math.floor(Date.now()/1000);
  return 'Bearer '+await new SignJWT({iss:issuer,aud:app,nbf:now-10,exp:now+300,serviceurl:serviceUrl,...overrides})
    .setProtectedHeader({alg:'RS256',kid:key.kid}).sign(privateKey);
}

export const discovery = {issuer,jwks_uri:prefix+'keys',id_token_signing_alg_values_supported:['RS256']};
export const fakeMicrosoft = async (url,options) => {
  if (String(url) === prefix+'openidconfiguration') return Response.json(discovery);
  if (String(url) === prefix+'keys') return Response.json({keys:[JSON.parse(process.env.FIXTURE_BOT_JWK)]});
  if (String(url) === 'https://login.microsoftonline.com/'+process.env.TEAMS_TENANT_ID+'/oauth2/v2.0/token')
    return Response.json({access_token:randomUUID(),expires_in:3600});
  if (String(url).startsWith(serviceUrl+'v3/conversations/a%3Asynthetic/activities/')) {
    const body = JSON.parse(options.body);
    if (!body.replyToId || !body.text || body.recipient.id !== '29:synthetic') throw Error('Invalid private reply');
    return Response.json({id:randomUUID()});
  }
  throw Error('External requests are disabled in this test');
};
if (process.env.FIXTURE_BOT_JWK) globalThis.fetch = fakeMicrosoft;
