import {takeRetryWorkspace, takeSignInDestination} from '../services/teamsReturn';
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { authService } from '../services/authService';

import { productConfig } from '../config/productConfig';
export const EntraLoginComplete = () => {
  const navigate = useNavigate();

  useEffect(() => {
    const controller = new AbortController();
    const retry = (error: 'entra_session_failed' | 'entra_session_timeout') => {
      navigate('/login?error=' + error, { replace: true, state: takeRetryWorkspace() });
    };
    const timer = window.setTimeout(() => {
      controller.abort();
      retry('entra_session_timeout');
    }, 12_000);
    authService.completeEntraLogin(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      window.clearTimeout(timer);
      if (result === 'storage-unavailable') {
        navigate('/login?storage=unavailable', { replace: true, state: takeRetryWorkspace() });
      } else if (result === 'signed-in') {
        navigate(takeSignInDestination(), { replace: true });
      } else {
        retry('entra_session_failed');
      }
    });
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [navigate]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg-secondary px-6">
      <div className="rounded-3xl border border-border-light bg-white p-8 text-center shadow-xl">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-soft text-primary-strong">
          <ShieldCheck size={24} />
        </div>
        <h1 className="mt-5 text-xl font-black text-heading">Completing Microsoft Entra sign-in</h1>
        <p role="status" className="mt-2 text-sm font-medium text-body/60">{`Validating your ${productConfig.productName} session.`}</p>
      </div>
    </div>
  );
};
