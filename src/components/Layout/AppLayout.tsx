import { ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { TerminologyRevision } from '../../config/RuntimeTerminology';
import { isEnterpriseFeatureEnabled } from '../../config/featureFlags';

interface AppLayoutProps {
  children: ReactNode;
  onSignOut: () => Promise<void>;
}

export const AppLayout = ({ children, onSignOut }: AppLayoutProps) => {
  const location = useLocation();
  const revision = useContext(TerminologyRevision);
  // These pages subscribe to label changes in place. Keep the remount boundary
  // for settings editors with request leases tied to a mount and other routes.
  // RuntimeTerminology still resets the entire subtree for a new owner.
  const liveLabels = [
    '/', '/dashboard', '/pm-workspace', '/admin', '/admin/work-capture-modes',
    '/timesheets', '/timesheets/approval', '/reports/utilization', '/reports/data-quality',
  ]
    .some(path => matchPath(path, location.pathname));
  // A label response must not discard a review in progress. Leave availability
  // changes both the decision controls and the records the inbox loads.
  const workspaceKey = matchPath('/approvals', location.pathname)
    ? `approvals-leave-${isEnterpriseFeatureEnabled('leave')}`
    : liveLabels ? 'live' : revision;
  const mainRef = useRef<HTMLElement | null>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 64rem)');
    const closeOnDesktop = () => {
      if (desktop.matches) drawer.current?.close();
    };
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);

  // Dismiss after the route commits, including a repeat visit to the same URL.
  // Closing from the link click can dismiss a newly reopened drawer on slow routes.
  useLayoutEffect(() => {
    drawer.current?.close();
  }, [location.key]);

  useLayoutEffect(() => {
    const main = mainRef.current;
    let targetHash = location.hash.slice(1);
    try { targetHash = decodeURIComponent(targetHash); } catch { /* Literal fragment. */ }

    const frame = requestAnimationFrame(() => {
      if (targetHash) {
        const target = document.getElementById(targetHash);
        if (target) {
          target.scrollIntoView({ block: 'start', behavior: 'auto' });
          return;
        }
      }

      main?.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      if (!drawer.current?.open) main?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [location.pathname, location.search, location.hash]);

  return (
    <div className="workspace-shell flex h-dvh min-w-0 overflow-hidden bg-white">
      <a href="#workspace-main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-white focus:p-3 focus:text-heading"
        onClick={event => { event.preventDefault(); mainRef.current?.focus(); }}>Skip to workspace</a>
      <Sidebar onSignOut={onSignOut} />
      <dialog ref={drawer} id="workspace-drawer" aria-label="Workspace navigation"
        className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(21rem,calc(100vw-2rem))] max-w-none bg-slate-dark p-0 shadow-2xl backdrop:bg-black/45"
        onClose={event => { if (!event.currentTarget.open) setOpen(false); }}
        onClick={event => { if (event.target === event.currentTarget) drawer.current?.close(); }}>
        {open && <Sidebar onSignOut={onSignOut} onDismiss={() => drawer.current?.close()} />}
      </dialog>
      <div className="flex min-w-0 flex-1 flex-col">
        <Header onSignOut={onSignOut} navigationOpen={open} onOpenNavigation={() => {
          setOpen(true);
          drawer.current?.showModal();
        }} />
        <main
          id="workspace-main"
          ref={mainRef}
          tabIndex={-1}
          aria-label="Workspace content"
          className="min-h-0 min-w-0 flex-1 overflow-auto bg-bg-secondary p-4 sm:p-5 lg:p-6 xl:p-8 focus:outline-none"
        >
          <div key={workspaceKey} className="max-w-[1440px] mx-auto">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
};
