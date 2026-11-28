// Only preloaded in the disposable API child. No request leaves the process.
globalThis.fetch = async (url, options) => {
  const target = new URL(url);
  if (options.method === 'POST' && target.origin === 'https://login.microsoftonline.com' &&
      target.pathname === '/tenant-fixture/oauth2/v2.0/token')
    return Response.json({access_token:crypto.randomUUID(),expires_in:3600});
  if (options.method === 'POST' && target.origin === 'https://graph.microsoft.com' &&
      target.pathname.endsWith('/teamwork/sendActivityNotification'))
    return new Response(null,{status:204});
  throw new Error('Unexpected fixture request');
};
