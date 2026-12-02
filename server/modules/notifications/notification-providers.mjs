import {readBoundedBody} from '../../bounded-response.mjs';
import {safeNotificationProvider} from './delivery-diagnostics.mjs';

const requestTimeoutMs = 10_000;
const maxTokenResponseBytes = 64 * 1024;
const externalMode = value => ['mock', 'graph'].includes(value) ? value : 'unknown';
const mockDelivery = async () => ({});
export const graphTransportFailureCode = 'GRAPH_TRANSPORT_UNAVAILABLE';
const graphFailure = message => Object.assign(Error(message), {code:graphTransportFailureCode});

export function createNotificationProviders({env = process.env, fetchImpl = globalThis.fetch} = {}) {
  const tenantId = env.GRAPH_TENANT_ID || env.ENTRA_TENANT_ID || env.TEAMS_TENANT_ID;
  const clientId = env.GRAPH_CLIENT_ID || env.ENTRA_CLIENT_ID;
  const clientSecret = env.GRAPH_CLIENT_SECRET || env.ENTRA_CLIENT_SECRET;
  const sender = env.GRAPH_SENDER_UPN || env.SMTP_FROM;
  const teamsAppId = env.TEAMS_APP_ID;
  const teamsActivityType = env.TEAMS_ACTIVITY_TYPE || 'systemDefault';
  const emailProvider = externalMode(env.EMAIL_PROVIDER || 'mock');
  const teamsProvider = externalMode(env.TEAMS_PROVIDER || 'mock');
  const graphCredentialReady = Boolean(tenantId && clientId && clientSecret);
  const tokenCache = new Map();

  async function postGraph(url, headers, body) {
    try {
      return await fetchImpl(url, {
        method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(requestTimeoutMs),
      });
    } catch {
      throw graphFailure('Graph request could not be confirmed');
    }
  }

  async function getAccessToken(channel) {
    if (!graphCredentialReady) throw new Error('Graph credentials are not configured');
    const cached = tokenCache.get(channel);
    if (cached && cached.expiresAt > Date.now() + 5 * 60 * 1000) return cached.token;

    const response = await postGraph(
      `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
      {'Content-Type': 'application/x-www-form-urlencoded'},
      new URLSearchParams({
        client_id: clientId, client_secret: clientSecret,
        scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials',
      }),
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw graphFailure('Graph token request was refused');
    }
    let payload;
    try {
      const bytes = await readBoundedBody(response, 'Graph token', maxTokenResponseBytes);
      payload = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw graphFailure('Graph token response was invalid');
    }
    const token = payload?.access_token;
    if (typeof token !== 'string' || !token.trim()) throw graphFailure('Graph token response was invalid');
    const expiresIn = Number(payload.expires_in);
    if (Number.isFinite(expiresIn) && expiresIn > 60) {
      tokenCache.set(channel, {token, expiresAt: Date.now() + (expiresIn - 60) * 1000});
    }
    return token;
  }

  async function deliverGraph(channel, path, payload) {
    const token = await getAccessToken(channel);
    const response = await postGraph(`https://graph.microsoft.com/v1.0/${path}`, {
      Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
    }, JSON.stringify(payload));
    await response.body?.cancel().catch(() => {});
    if (!response.ok) throw graphFailure('Graph delivery was refused');
    return {statusCode: response.status};
  }

  const emailAdapters = {
    mock: mockDelivery,
    async graph({recipient, subject, body}) {
      if (!sender) throw new Error('Graph mail sender is not configured');
      if (!recipient?.email) throw new Error('Recipient email is not available');
      return deliverGraph('Email', `users/${encodeURIComponent(sender)}/sendMail`, {
        message: {
          subject,
          body: {contentType: 'Text', content: body},
          toRecipients: [{emailAddress: {address: recipient.email}}],
        },
        saveToSentItems: false,
      });
    },
  };
  const teamsAdapters = {
    mock: mockDelivery,
    async graph({teamsUser, subject, body, actionUrl}) {
      if (!teamsAppId) throw new Error('Graph Teams app is not configured');
      const webUrl = actionUrl || env.APP_URL || '';
      return deliverGraph('Teams', `users/${encodeURIComponent(teamsUser)}/teamwork/sendActivityNotification`, {
        topic: {
          source: 'text', value: subject,
          webUrl: String(webUrl).startsWith('https://teams.microsoft.com/l/')
            ? webUrl : `https://teams.microsoft.com/l/app/${teamsAppId}`,
        },
        activityType: teamsActivityType,
        previewText: {content: body},
        templateParameters: [{name: 'actor', value: 'Configured product'}, {name: 'reason', value: subject}],
        teamsAppId,
      });
    },
  };

  async function send(adapters, provider, message) {
    if (!['mock', 'graph'].includes(provider)) throw new Error('Notification provider is not supported');
    return adapters[provider](message);
  }

  return {
    teamsTenantId: tenantId,
    modeFor(channel, override) {
      if (channel === 'Email') return override ? externalMode(override) : emailProvider;
      if (channel === 'Teams') return override ? externalMode(override) : teamsProvider;
      return safeNotificationProvider(override || 'internal');
    },
    sendEmail: (provider, message) => send(emailAdapters, provider, message),
    sendTeams: (provider, message) => send(teamsAdapters, provider, message),
    health: {
      emailProvider, teamsProvider, teamsActivityType, graphCredentialReady,
      emailCredentialReady: emailProvider === 'mock' || (emailProvider === 'graph' && graphCredentialReady && Boolean(sender)),
      teamsCredentialReady: teamsProvider === 'mock' || (teamsProvider === 'graph' && graphCredentialReady && Boolean(teamsAppId)),
    },
    configured: {
      tenant: Boolean(tenantId), client: Boolean(clientId), secret: Boolean(clientSecret),
      sender: Boolean(sender), teamsApp: Boolean(teamsAppId), teamsActivity: Boolean(env.TEAMS_ACTIVITY_TYPE),
    },
  };
}
