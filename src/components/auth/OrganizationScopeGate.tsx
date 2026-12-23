import { useEffect, useRef, useState, type ReactNode } from 'react';
import { readOrganizationScopes, checkBackend, clearOrganizationScope, getOrganizationScope, resetBackendCheck, selectOrganizationScope, type OrganizationScope } from '../../services/apiClient';
import { authService } from '../../services/authService';

type GateStatus = 'checking' | 'choosing' | 'ready' | 'empty' | 'error';

const sameScope = (left: OrganizationScope | null, right: OrganizationScope) =>
  Boolean(left && left.organizationId === right.organizationId && left.legalEntityId === right.legalEntityId);

export const OrganizationScopeGate = ({
  children,
  allowAuditWithoutScope = false,
}: {
  children: ReactNode;
  allowAuditWithoutScope?: boolean;
}) => {
  const [status, setStatus] = useState<GateStatus>('checking');
  const [scopes, setScopes] = useState<OrganizationScope[]>([]);
  const [selectedScope, setSelectedScope] = useState<OrganizationScope | null>(getOrganizationScope());
  const [selectingKey, setSelectingKey] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const request = useRef(0);

  useEffect(() => {
    let active = true;
    ++request.current;
    const resolveScope = async () => {
      setStatus('checking');
      setError('');
      try {
        const backendConnected = await checkBackend();
        if (!active) return;
        if (!backendConnected) {
          if (allowAuditWithoutScope) {
            clearOrganizationScope();
            if (active) {
              setSelectedScope(null);
              setStatus('empty');
            }
          } else if (active) {
            setStatus('ready');
          }
          return;
        }

        const available = await readOrganizationScopes(() => active);
        if (!active) return;
        if (!available) {
          setError('Your session changed. Check access again.');
          setStatus('error');
          return;
        }
        setScopes(available);
        const current = getOrganizationScope();
        const authorizedCurrent = current && available.find(item => sameScope(current, item));
        if (authorizedCurrent) {
          setSelectedScope(authorizedCurrent);
          setStatus('ready');
          return;
        }

        clearOrganizationScope();
        setSelectedScope(null);
        if (available.length === 0) {
          setStatus('empty');
        } else if (available.length === 1) {
          const verified = await selectOrganizationScope(available[0], () => active);
          if (!active) return;
          if (!verified) {
            setError('Your session changed. Check access again.');
            setStatus('error');
            return;
          }
          setSelectedScope(verified);
          setStatus('ready');
        } else {
          setStatus('choosing');
        }
      } catch {
        if (!active) return;
        if (allowAuditWithoutScope) {
          clearOrganizationScope();
          setSelectedScope(null);
        }
        setError('Could not confirm organization access. Check your connection and try again.');
        setStatus('error');
      }
    };
    void resolveScope();
    return () => { active = false; ++request.current; };
  }, [retry, allowAuditWithoutScope]);

  const chooseScope = async (scope: OrganizationScope) => {
    const key = `${scope.organizationId}:${scope.legalEntityId}`;
    const version = ++request.current;
    const current = () => version === request.current;
    setSelectingKey(key);
    setError('');
    try {
      const verified = await selectOrganizationScope(scope, current);
      if (!current()) return;
      if (!verified) {
        setError('Your session changed. Check access again.');
        setStatus('error');
        return;
      }
      setSelectedScope(verified);
      setStatus('ready');
    } catch {
      if (!current()) return;
      setError('Could not confirm this workspace. Check access again to refresh your choices.');
      setStatus('error');
    } finally {
      if (current()) setSelectingKey('');
    }
  };

  if (status === 'ready') {
    return (
      <div
        className="contents"
        data-testid="organization-scope-selected"
        data-organization-id={selectedScope?.organizationId || ''}
        data-legal-entity-id={selectedScope?.legalEntityId || ''}
      >
        {children}
      </div>
    );
  }

  if (allowAuditWithoutScope && status !== 'checking' && !getOrganizationScope()) {
    return (
      <div className="contents" data-testid="audit-without-organization-scope">
        {children}
      </div>
    );
  }

  if (status === 'empty') {
    return (
      <main className="min-h-screen bg-bg-secondary px-4 py-8 sm:py-16" data-testid="organization-scope-empty">
        <section className="mx-auto max-w-xl rounded-2xl border border-border-light bg-white p-5 shadow-sm [overflow-wrap:anywhere] sm:p-8">
          <h1 className="text-2xl font-black text-heading">No active organization access</h1>
          <p className="mt-3 text-sm text-body">Your account does not have an active organization and legal-entity scope. Contact your administrator to request access.</p>
          <button type="button" className="btn-primary mt-6 min-h-11 px-5 py-2.5" onClick={() => { void authService.logout().then(result => { window.location.href = result.serverRevoked ? '/login' : '/login?logout=unconfirmed'; }); }}>
            Sign out
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-bg-secondary px-4 py-8 sm:py-16" data-testid="organization-scope-gate">
      <section className="mx-auto max-w-xl rounded-2xl border border-border-light bg-white p-5 shadow-sm [overflow-wrap:anywhere] sm:p-8" aria-labelledby="organization-scope-title">
        <p className="text-xs font-bold uppercase tracking-widest text-primary">Secure workspace access</p>
        <h1 id="organization-scope-title" className="mt-2 text-2xl font-black text-heading">
          {status === 'checking' ? 'Checking workspace access' :
            status === 'error' ? 'Workspace unavailable' : 'Select organization and legal entity'}
        </h1>
        {status === 'checking' && <p className="mt-3 text-sm text-body" role="status">Checking which workspaces you can open…</p>}
        {status === 'choosing' && <p className="mt-3 text-sm text-body">Choose a workspace to continue.</p>}

        {status === 'choosing' && (
          <div className="mt-6 grid gap-3" role="group" aria-label="Available organization scopes">
            {scopes.map(scope => {
              const key = `${scope.organizationId}:${scope.legalEntityId}`;
              const testKey = `${scope.organizationId}-${scope.legalEntityId}`.replace(/[^A-Za-z0-9_-]/g, '-');
              return (
                <button
                  key={key}
                  type="button"
                  data-testid={`organization-scope-option-${testKey}`}
                  className="rounded-xl border border-border-light bg-white px-4 py-4 text-left transition hover:border-primary hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-heading"
                  disabled={Boolean(selectingKey)}
                  onClick={() => void chooseScope(scope)}
                >
                  <span className="block font-bold text-heading">{scope.organizationName || scope.organizationId}</span>
                  <span className="mt-1 block text-sm text-body">{scope.legalEntityName || scope.legalEntityId}</span>
                  {selectingKey === key && <span className="mt-2 block text-sm text-body" role="status">Checking access…</span>}
                </button>
              );
            })}
          </div>
        )}

        {status === 'error' && (
          <div className="mt-6" role="alert">
            <p className="text-sm text-red-800">{error || 'Unable to load your organization access.'}</p>
            <button type="button" className="btn-primary mt-4 min-h-11 px-5 py-2.5" onClick={() => {
              resetBackendCheck();
              setRetry(value => value + 1);
            }}>Try again</button>
          </div>
        )}
      </section>
    </main>
  );
};
