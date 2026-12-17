# Approval completion queue recovery

WOS-INT-002/003/004/005 and WOS-NFR-REL-004 require notification delivery failures to remain visible and retryable. Approval completion already records optional projection failures without undoing a final decision. A failed projection must be recoverable on its original canonical receipt.

Migration 172 relies on the original, scoped failure row and appends each recovery result. The existing worker claims due failures concurrently across deployments and retries the exact projection up to eight times. The projection uses an original final receipt, operation, recipient, locale and effective policy time. It respects existing channel preferences and digest cadence, and provider dispatch still rechecks current access and destination. Outcome **Recovered** means the missing projection was resolved. The delivery attempt retains the provider result separately.

Verify the populated upgrade and runtime with `node tests/approval-completion-channel-postgres-smoke.mjs`. The fixture injects an optional queue failure, retains the valid approval and in-app notice, applies migration 172, verifies the first failed retry and its backoff, and lets the real worker recover and dispatch once. A separate legal entity with the same operation ID cannot project those receipts and stops at eight attempts. `npm run test:notification-diagnostics-browser` verifies that recovery counts respect the selected entity.

Retain failure and recovery history when rolling back the application. Use a compatible image and disable the optional channels during an operational pause. Existing in-app authority and accepted external receipts are preserved by the same canonical delivery keys.
