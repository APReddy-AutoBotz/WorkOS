import { useEffect, useId, useRef, useState } from 'react';
import { ApiClientError } from '../services/apiClient';
import {
  captureRateContext,
  canAssignOwner,
  candidateOwnerService,
  hasRatePermission,
  type OwnerChoices,
  type OwnerCommand,
  type RateKind,
} from '../services/rateCandidates';
import { isRateContextCurrent, type RateContext } from '../services/rateCandidates';

type Current = Awaited<ReturnType<typeof candidateOwnerService.inspect>>['current'];
const refusalMessage = ({ status, code }: ApiClientError) => {
  if (status === 409 && code === 'OWNER_STALE')
    return 'The owner changed while you were editing. Reload to review the latest assignment before making another change.';
  if (status === 409 && code === 'OWNER_UNAVAILABLE')
    return 'The selected account and role are no longer eligible. Reload and choose another owner or role.';
  if (status === 403) return 'You no longer have access to change this owner. Check your active role and scope.';
  return 'The owner change was declined. Reload and check the account, role and reason before trying again.';
};

export const CandidateOwner = ({
  candidateId,
  kind,
  onClose,
}: {
  candidateId: string;
  kind: RateKind;
  onClose: () => void;
  key?: string;
}) => {
  const [current, setCurrent] = useState<Current | undefined>(),
    [choices, setChoices] = useState<OwnerChoices | null>(null),
    [query, setQuery] = useState(''),
    [manual, setManual] = useState(false),
    [ownerUserId, setOwnerUserId] = useState(''),
    [ownerRole, setOwnerRole] = useState(''),
    [reason, setReason] = useState(''),
    [pending, setPending] = useState<OwnerCommand | null>(null),
    [refusal, setRefusal] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  const refusalId = useId(),
    inspectButton = useRef<HTMLButtonElement>(null),
    generation = useRef(0),
    mounted = useRef(false),
    inFlight = useRef(false),
    owner = useRef<RateContext | null>(null);
  const clear = (message: string) => {
    ++generation.current;
    owner.current = null;
    inFlight.current = false;
    setCurrent(undefined);
    setChoices(null);
    setQuery('');
    setManual(false);
    setOwnerUserId('');
    setOwnerRole('');
    setReason('');
    setPending(null);
    setRefusal('');
    setBusy(false);
    setNotice(message);
  };
  useEffect(() => {
    if (refusal && !busy && document.activeElement === document.body) inspectButton.current?.focus();
  }, [refusal, busy]);
  useEffect(() => {
    mounted.current = true;
    const reset = () => clear('Account, role or scope changed. Reload the owner.');
    const check = () => {
      if (owner.current && !isRateContextCurrent(owner.current)) reset();
    };
    window.addEventListener('workos:organization-scope-switch-requested', reset);
    window.addEventListener('workos:organization-scope-changed', reset);
    window.addEventListener('focus', check);
    window.addEventListener('storage', check);
    return () => {
      mounted.current = false;
      ++generation.current;
      window.removeEventListener('workos:organization-scope-switch-requested', reset);
      window.removeEventListener('workos:organization-scope-changed', reset);
      window.removeEventListener('focus', check);
      window.removeEventListener('storage', check);
    };
  }, [candidateId, kind]);
  const run = async (fn: (c: RateContext) => Promise<void>) => {
    if (inFlight.current) return;
    if (owner.current && !isRateContextCurrent(owner.current)) {
      clear('Account, role or scope changed. Reload the owner.');
      return;
    }
    const n = ++generation.current,
      c = captureRateContext(() => mounted.current && generation.current === n);
    if (!c) {
      clear('An active session and selected scope are required.');
      return;
    }
    owner.current = c;
    inFlight.current = true;
    setBusy(true);
    setRefusal('');
    setNotice('');
    try {
      await fn(c);
    } catch {
      if (mounted.current && n === generation.current)
        setNotice(
          'Owner operation could not be confirmed. Read the original receipt if offered. Otherwise reload.',
        );
    } finally {
      if (mounted.current && n === generation.current) {
        if (!isRateContextCurrent(c)) clear('Account, role or scope changed. Reload the owner.');
        else {
          inFlight.current = false;
          setBusy(false);
        }
      }
    }
  };
  const editable = canAssignOwner(kind);
  const findOwners = async (c: RateContext, previous: OwnerChoices | null) => {
    try {
      const page = await candidateOwnerService.choices(candidateId, kind, c, previous?.nextUser);
      setChoices(previous ? { ...page, users: [...previous.users, ...page.users] } : page);
    } catch (error) {
      if (!isRateContextCurrent(c)) return;
      if (error instanceof ApiClientError && (error.status === 401 || error.status === 403)) {
        clear('Access changed. Check your role and reload the owner.');
        return;
      }
      setNotice('Owner search is unavailable. Reload the owner or enter a known account ID and role.');
    }
  };
  const inspect = () =>
    void run(async (c) => {
      setCurrent(undefined);
      setChoices(null);
      setQuery('');
      setManual(false);
      setOwnerUserId('');
      setOwnerRole('');
      setReason('');
      const value = await candidateOwnerService.inspect(candidateId, kind, c);
      setCurrent(value.current);
      if (editable && hasRatePermission('employees.view')) await findOwners(c, null);
      else setManual(true);
    });
  const save = () => {
    if (!editable || !ownerUserId || !ownerRole || current === undefined || pending || reason.trim().length < 3) return;
    const d: OwnerCommand = {
      requestId: crypto.randomUUID(),
      candidateId,
      expectedOwnerEventId: current?.id ?? null,
      ownerUserId,
      ownerRole,
      reason: reason.trim(),
    };
    void run(async (c) => {
      setPending(d);
      try {
        const x = await candidateOwnerService.assign(d, kind, c);
        setPending(null);
        setCurrent(undefined);
        setOwnerUserId('');
        setOwnerRole('');
        setReason('');
        setNotice('Owner version ' + x.sequence + ' recorded. Reload before another change.');
      } catch (e) {
        if (e instanceof ApiClientError && [400, 403, 409, 422].includes(e.status)) {
          if (!isRateContextCurrent(c)) return;
          setPending(null);
          setCurrent(undefined);
          setChoices(null);
          setQuery('');
          setOwnerUserId('');
          setOwnerRole('');
          setReason('');
          setRefusal(refusalMessage(e));
          return;
        }
        throw e;
      }
    });
  };
  const reconcile = () => {
    if (!pending) return;
    void run(async (c) => {
      const x = await candidateOwnerService.assign(pending, kind, c, true);
      setPending(null);
      setCurrent(undefined);
      setOwnerUserId('');
      setOwnerRole('');
      setNotice('Original owner version ' + x.sequence + ' confirmed by read-only receipt.');
    });
  };
  const label = (user: OwnerChoices['users'][number]) =>
    user.name && user.code ? user.name + ' · ' + user.code : 'My account';
  const matches =
    choices?.users
      .flatMap((user) =>
        user.roles.map((role) => ({
          id: user.id,
          role,
          text: label(user) + ' · ' + role,
        })),
      )
      .filter((item) => item.text.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const present = choices?.users.find((user) => user.id === current?.ownerUserId);
  const locked = busy || !!pending;
  return (
    <section
      aria-label="Candidate change owner"
      aria-busy={busy}
      className="min-w-0 space-y-3 rounded-xl border border-border-light bg-white p-3 sm:p-4 [&_button]:min-h-11"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-heading">Change owner</h3>
        <button type="button" onClick={onClose} disabled={locked}>
          Close owner editor
        </button>
      </div>
      <p>The owner receives follow-up requests. Ownership gives no approval or financial permissions.</p>
      {refusal && (
        <p id={refusalId} role="alert" className="rounded-lg bg-primary-soft p-3 text-primary-strong">
          {refusal}
        </p>
      )}
      <button ref={inspectButton} type="button" onClick={inspect} disabled={locked}
        aria-describedby={refusal ? refusalId : undefined}>
        {refusal ? 'Reload owner' : 'Inspect change owner'}
      </button>
      {busy && <p role="status">Checking ownership…</p>}
      {current !== undefined && (
        <>
          <p className="rounded-lg bg-primary-soft p-3 text-primary-strong">
            {current
              ? `Owner ${present ? label(present) : current.ownerUserId} · ${current.ownerRole} · Version ${current.sequence}. ${current.eligible ? 'Currently eligible.' : 'Currently unavailable. Choose an eligible replacement.'}`
              : 'No owner has been assigned.'}
          </p>
          {editable && (
            <fieldset disabled={locked} className="min-w-0 space-y-3">
              <legend className="font-semibold text-heading">New owner</legend>
              {!manual && choices && (
                <>
                  <label className="block">
                    Find an eligible owner
                    <input
                      type="search"
                      placeholder="Name, employee code or role"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setOwnerUserId('');
                        setOwnerRole('');
                      }}
                    />
                  </label>
                  <p role="status" className="text-sm text-body">
                    {matches.length
                      ? `${matches.length} eligible account and role ${matches.length === 1 ? 'pair' : 'pairs'}`
                      : 'No matching eligible owner'}
                    {choices.nextUser ? ' in loaded results. Load more to continue.' : '.'}
                  </p>
                  {matches.length > 0 && (
                    <div className="max-h-56 overflow-auto rounded-lg border border-border-light">
                      {matches.map((item) => {
                        const selected = item.id === ownerUserId && item.role === ownerRole;
                        return (
                          <label
                            key={item.id + ':' + item.role}
                            className={`flex min-h-11 cursor-pointer items-center gap-3 p-3 focus-within:ring-2 focus-within:ring-inset focus-within:ring-primary ${selected ? 'bg-primary-soft text-primary-strong' : 'text-heading'}`}
                          >
                            <input
                              type="radio"
                              className="size-4 shrink-0 accent-primary"
                              name={candidateId + '-owner'}
                              checked={selected}
                              onChange={() => {
                                setOwnerUserId(item.id);
                                setOwnerRole(item.role);
                              }}
                            />
                            <span>{item.text}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                  {choices.nextUser && (
                    <button type="button" onClick={() => void run((c) => findOwners(c, choices))}>
                      Load more owners
                    </button>
                  )}
                </>
              )}
              {choices && (
                <button
                  type="button"
                  className="text-primary-strong underline"
                  onClick={() => {
                    setManual(!manual);
                    setOwnerUserId('');
                    setOwnerRole('');
                    setQuery('');
                  }}
                >
                  {manual ? 'Search eligible owners' : 'Enter a known account ID and role'}
                </button>
              )}
              {(manual || (!choices && !busy)) && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label>
                    Existing owner account ID
                    <input
                      aria-label="Existing owner account ID"
                      value={ownerUserId}
                      disabled={busy || !!pending}
                      onChange={(e) => setOwnerUserId(e.target.value)}
                    />
                  </label>
                  <label>
                    Existing owner role
                    <input
                      aria-label="Existing owner role"
                      value={ownerRole}
                      disabled={busy || !!pending}
                      onChange={(e) => setOwnerRole(e.target.value)}
                    />
                  </label>
                </div>
              )}
              <label className="block">
                Owner change reason
                <input
                  aria-label="Owner change reason"
                  value={reason}
                  disabled={busy || !!pending}
                  maxLength={1000}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="btn-primary"
                onClick={save}
                disabled={busy || !!pending || !ownerUserId || !ownerRole || reason.trim().length < 3}
              >
                Record change owner
              </button>
            </fieldset>
          )}
        </>
      )}
      {pending && (
        <div>
          <p>
            Original owner request {pending.requestId} may still be in flight. It will not be retried
            automatically.
          </p>
          <button type="button" disabled={busy} onClick={reconcile}>
            Read original owner receipt
          </button>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
};
