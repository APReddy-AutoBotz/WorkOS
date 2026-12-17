import {createHash} from 'node:crypto';
import {readBoundedBody} from '../../bounded-response.mjs';

export function createOperationalAlertRoute({endpoint, token, fetchImpl = globalThis.fetch}) {
  if (!endpoint && !token) return null;
  if (!URL.canParse(endpoint) || !token?.trim() || /[\r\n]/.test(token)) {
    throw new Error('Invalid operational alert route configuration');
  }
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid operational alert route configuration');
  }
  return {
    destinationHash: createHash('sha256').update(url.href).digest('hex'),
    async deliver(message) {
      try {
        const response = await fetchImpl(url, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
          headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json',
            'idempotency-key': message.operationId},
          body: JSON.stringify(message),
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          return false;
        }
        const bytes = await readBoundedBody(response, 'Operational alert receipt', 16 * 1024);
        const receipt = JSON.parse(new TextDecoder().decode(bytes));
        return receipt?.status === 'accepted' && receipt.operationId === message.operationId;
      } catch {
        return false;
      }
    },
  };
}
