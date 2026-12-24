import {takeSignInDestination} from '../services/teamsReturn';
import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { authService } from '../services/authService';

import { productConfig } from '../config/productConfig';
export const EntraLoginComplete = () => {
  const navigate = useNavigate();
  const [failure, setFailure] = useState<'entra_session_failed' | 'entra_session_timeout' | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      controller.abort();
      setFailure('entra_session_timeout');
    }, 12_000);
    authService.completeEntraLogin(controller.signal).then(session => {
      if (controller.signal.aborted) return;
      window.clearTimeout(timer);
      if (session) {
        navigate(takeSignInDestination(), { replace: true });
      } else {
        setFailure('entra_session_failed');
      }
    });
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [navigate]);

  if (failure) return <Navigate to={'/login?error=' + failure} replace />;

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
