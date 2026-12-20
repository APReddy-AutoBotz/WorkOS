import {useEffect, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {authService} from '../../services/authService';

export function RefreshAccess({onSignOut}: {onSignOut: () => void}) {
  const navigate = useNavigate();
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<'changed' | 'unavailable'>();
  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      await Promise.resolve();
      if (controller.signal.aborted) return;
      const result = await authService.refreshAccess(controller.signal);
      if (controller.signal.aborted) return;
      if (result === 'updated' || result === 'expired') {
        void navigate(result === 'updated' ? '/' : '/login', {replace: true});
      } else {
        setFailure(result);
      }
    };
    refresh().catch(() => {
      if (!controller.signal.aborted) setFailure('unavailable');
    });
    return () => controller.abort();
  }, [attempt, navigate]);

  return <main className="mx-auto max-w-lg space-y-4 px-5 py-12">
    <h1 className="text-xl font-semibold text-heading">Refresh my access</h1>
    {!failure ? <p role="status">Checking permissions for your active role…</p> : <>
      <p role="alert">{failure === 'changed'
        ? 'Your session or role changed. Sign out and sign back in to check access.'
        : 'Your access could not be verified. Check your connection and try again.'}</p>
      <div className="flex flex-wrap gap-3">
        {failure === 'unavailable' && <button className="btn-primary min-h-11" onClick={() => {
          setFailure(undefined);
          setAttempt(value => value + 1);
        }}>Try again</button>}
        <button className="btn-secondary min-h-11" onClick={onSignOut}>Sign out</button>
      </div>
    </>}
  </main>;
}
