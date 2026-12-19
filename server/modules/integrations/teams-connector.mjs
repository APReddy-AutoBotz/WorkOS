import {createLocalJWKSet, jwtVerify, decodeProtectedHeader} from 'jose';
import {fetchBoundedJson} from '../../identity-discovery.mjs';

const issuer = 'https://api.botframework.com';
const discovery = 'https://login.botframework.com/v1/.well-known/';
const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const connectorOrigin = 'https://smba.trafficmanager.net/';
const isService = value => typeof value === 'string' && value.startsWith(connectorOrigin)
  && /^[a-zA-Z0-9-]{1,64}(?:[/][a-zA-Z0-9-]{1,64})?[/]?$/.test(value.slice(connectorOrigin.length));
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_:@=.+~-]{1,512}$/.test(id) && !['.','..'].includes(id);
const denied = () => Object.assign(new Error('Invalid personal Teams activity'), {statusCode:403});

export function teamsSettings(env) {
  if (env.WORKOS_TEAMS_CHAT !== 'true') return null;
  const tenant = env.TEAMS_TENANT_ID;
  const app = env.TEAMS_BOT_APP_ID;
  const secret = env.TEAMS_BOT_SECRET;
  const hour = env.WORKOS_TEAMS_BRIEF_UTC;
  const low = env.WORKOS_TEAMS_LOW_PERCENT;
  if (!guid.test(tenant) || !guid.test(app) || !secret?.trim() ||
      (env.ENTRA_TENANT_ID || env.GRAPH_TENANT_ID || tenant).toLowerCase() !== tenant.toLowerCase() ||
      (hour && !/^(?:[01]?\d|2[0-3])$/.test(hour)) ||
      (low && !/^(?:[1-9]\d?|100)$/.test(low))) throw new Error('Invalid Teams chat configuration');
  const url = new URL(env.APP_URL);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new Error('Personal Teams requires an HTTPS application origin');
  return {tenant:tenant.toLowerCase(), app:app.toLowerCase(), secret, origin:url.origin,
    hour:hour ? Number(hour) : null, low:low ? Number(low) : null};
}

// One short-lived cache per buyer process. Only fixed Microsoft endpoints receive credentials.
function cached(load) {
  let pending, value;
  return async () => {
    if (!value || Date.now() >= value.until) {
      pending ??= load().then(result => { value = result; }).finally(() => { pending = null; });
      await pending;
    }
    return value.data;
  };
}

export function createTeamsConnector(settings, request = fetchBoundedJson) {
  const {tenant,app,secret} = settings;
  const getKeys = cached(async () => {
    const config = await request(discovery + 'openidconfiguration','Bot discovery',{timeoutMs:2000});
    if (config.issuer !== issuer || config.jwks_uri !== discovery + 'keys' ||
        !config.id_token_signing_alg_values_supported?.includes('RS256')) throw denied();
    const jwks = await request(config.jwks_uri,'Bot keys',{timeoutMs:2500,maxBytes:1048576});
    const keys = jwks.keys.filter(k => Array.isArray(k.endorsements) && k.endorsements.includes('msteams'));
    return {data:createLocalJWKSet({keys}), until:Date.now() + 3600000};
  });
  const getToken = cached(async () => {
    const body = new URLSearchParams({client_id:app, client_secret:secret, grant_type:'client_credentials',scope:issuer+'/.default'});
    const result = await request('https://login.microsoftonline.com/'+tenant+'/oauth2/v2.0/token',
      'Bot authentication',{timeoutMs:2300,fetchOptions:{method:'POST',body}});
    if (typeof result.access_token !== 'string' || !result.access_token || !(Number(result.expires_in)>60))
      throw new Error('Bot credentials unavailable');
    return {data:result.access_token,until:Date.now()+Math.min(3300,Number(result.expires_in)-60)*1000};
  });
  return {
    async authenticate(header, activity) {
      const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(header ?? '')?.[1];
      if (!token || token.length > 8192 || activity?.channelId !== 'msteams' || !isService(activity.serviceUrl)) throw denied();
      try {
        if (!decodeProtectedHeader(token).kid) throw denied();
        const {payload} = await jwtVerify(token,await getKeys(),{
          issuer,audience:app,algorithms:['RS256'],requiredClaims:['exp','nbf'],clockTolerance:60,
        });
        if (payload.aud !== app || (payload.serviceurl ?? payload.serviceUrl) !== activity.serviceUrl ||
            (payload.serviceUrl !== undefined && payload.serviceUrl !== activity.serviceUrl)) throw denied();
      } catch { throw denied(); }
      if (activity.type !== 'message') return null;
      const {conversation,from,recipient,serviceUrl,id,text,timestamp} = activity;
      const oid = from?.aadObjectId;
      if (activity.channelData?.tenant?.id?.toLowerCase?.() !== tenant ||
          (conversation?.tenantId !== undefined && conversation.tenantId?.toLowerCase?.() !== tenant) ||
          conversation?.conversationType !== 'personal' || conversation.isGroup === true ||
          typeof oid !== 'string' || !guid.test(oid) || recipient?.id?.toLowerCase?.() !== '28:'+app ||
          ![conversation.id,from.id,id].every(validId) || typeof text !== 'string' || text.length > 1700 ||
          typeof timestamp !== 'string' || !(Math.abs(Date.now()-Date.parse(timestamp)) < 300000)) throw denied();
      return {oid:oid.toLowerCase(),id,text:text.trim(),timestamp,
        address:{serviceUrl,conversationId:conversation.id,userId:from.id}};
    },
    async send({serviceUrl,conversationId,userId},text,replyId) {
      if (!isService(serviceUrl) || !validId(conversationId) || !validId(userId) || (replyId && !validId(replyId))) throw denied();
      const url = serviceUrl.replace(/\/?$/,'/')+'v3/conversations/'+encodeURIComponent(conversationId)
        +'/activities'+(replyId ? '/'+encodeURIComponent(replyId) : '');
      const body = JSON.stringify({type:'message',textFormat:'plain',text,from:{id:'28:'+app},recipient:{id:userId},
        conversation:{id:conversationId,tenantId:tenant,conversationType:'personal'},replyToId:replyId});
      const token = await getToken();
      const receipt = await request(url,'Bot delivery',{timeoutMs:3500,maxBytes:8192,fetchOptions:{
        method:'POST',body,headers:{authorization:'Bearer '+token,'content-type':'application/json'}}});
      if (typeof receipt.id !== 'string' || !receipt.id) throw new Error('Unconfirmed bot response');
    },
  };
}
