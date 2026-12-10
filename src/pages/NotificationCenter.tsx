import {CanonicalApprovalInbox} from '../components/GovernedWorkApprovals';
import {LEGACY_RECEIPT_EVENTS, OPERATIONAL_ALERT_EVENTS, operationalAlertPreferenceMessage, requiresInAppReceipt} from '../../shared/notification-preferences.mjs';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, MailCheck, Send, Settings2, ShieldAlert } from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { Card } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { allocationService, employeeService, notificationService, projectService,
  type ProtectedApprovalChannelAttempt, type ProtectedApprovalChannelPolicy, type ProtectedApprovalChannelSettings,
  type NotificationTestOutcome, type RetainedChannelEvent } from '../services/api';
import { authService } from '../services/authService';
import { ApiClientError, resetBackendCheck } from '../services/apiClient';
import { canManageNotifications } from '../services/accessControl';
import { hasPermission } from '../services/permissions';
import { filterEmployeesByOrgVisibility } from '../services/orgChart';
import type { Allocation, Employee, NotificationDeliveryAttempt, NotificationEvent, NotificationFrequency, NotificationPreference, NotificationTemplate, Project } from '../types';

const severityVariant = (severity: string) => {
  if (severity === 'Critical') return 'danger';
  if (severity === 'Warning') return 'warning';
  return 'info';
};

const protectedCorrectionEvent = 'approval.rejected_or_correction_required';
const protectedDeliveryReasons: Record<string, string> = {
  PROVIDER_REJECTED: 'Provider refused the request',
  PROVIDER_UNCONFIRMED: 'Provider response could not confirm acceptance',
  RECIPIENT_NOT_AUTHORIZED: 'Recipient no longer has current access',
  DESTINATION_CHANGED: 'Delivery destination is missing or changed',
  CHANNEL_DISABLED: 'Channel policy or provider changed',
  PREFERENCE_WITHDRAWN: 'Recipient withdrew the channel preference',
  ATTEMPT_EXPIRED: 'Acceptance requires provider reconciliation',
};

const retainedChannelEventLabels = {
  [protectedCorrectionEvent]: 'Approval corrections',
  'work_period.submission_due': 'Work-period submission due',
  'work_period.submission_overdue': 'Work-period submission overdue',
  'approval.action_required': 'Current-stage approval requested',
  'approval.overdue_or_escalated': 'Approval overdue or escalated',
  'approval.completed': 'Approval completed',
  'assignment.created_or_materially_changed': 'Assignment or approved change takes effect',
  'commercial.approval_required': 'Commercial draft requires approval submission',
  'commercial.risk_threshold_breached': 'Commercial threshold breached',
  'invoice_batch.action_required': 'Invoice draft needs remediation',
  'invoice_batch.exported_or_billed_confirmed': 'Invoice exported or billing confirmed',
};

const optionalRetainedChannelEvents = new Set<string>(['approval.completed', 'invoice_batch.exported_or_billed_confirmed']);

const ProtectedApprovalChannels = ({canConfigure}: {canConfigure: boolean}) => {
  const [eventKey, setEventKey] = useState<keyof typeof retainedChannelEventLabels>(protectedCorrectionEvent);
  const [scopeVersion, setScopeVersion] = useState(0);
  useEffect(() => {
    const refreshScope = () => setScopeVersion(version => version + 1);
    window.addEventListener('workos:organization-scope-switch-requested', refreshScope);
    window.addEventListener('workos:organization-scope-changed', refreshScope);
    return () => {
      window.removeEventListener('workos:organization-scope-switch-requested', refreshScope);
      window.removeEventListener('workos:organization-scope-changed', refreshScope);
    };
  }, []);
  return (
    <>
      <label className="mb-3 block text-sm">
        External delivery event
        <select className="input-field" value={eventKey}
          onChange={event => setEventKey(event.target.value as keyof typeof retainedChannelEventLabels)}>
          {Object.entries(retainedChannelEventLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <div key={`${scopeVersion}/${eventKey}`}>
        <RetainedChannelSettings canConfigure={canConfigure}
          deliveryEvent={eventKey === protectedCorrectionEvent ? undefined : eventKey} />
      </div>
    </>
  );
};

const RetainedChannelSettings = ({canConfigure, deliveryEvent}: {
  canConfigure: boolean;
  deliveryEvent?: RetainedChannelEvent;
}) => {
  const [settings, setSettings] = useState<ProtectedApprovalChannelSettings>();
  const [deliveries, setDeliveries] = useState<ProtectedApprovalChannelAttempt[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setBusy(true);
    try {
      const [attempts, policySettings] = await Promise.all([
        notificationService.getProtectedApprovalAttempts(deliveryEvent),
        canConfigure ? notificationService.getProtectedApprovalChannels(deliveryEvent) : undefined,
      ]);
      setDeliveries(attempts.attempts);
      setSettings(policySettings);
      setStatus('Delivery status refreshed.');
    } catch {
      setSettings(undefined);
      setDeliveries([]);
      setStatus('External delivery settings are unavailable in this scope.');
    } finally {
      setBusy(false);
    }
  };

  const save = async (event: FormEvent<HTMLFormElement>, channel: 'Email' | 'Teams', current?: ProtectedApprovalChannelPolicy) => {
    event.preventDefault();
    if (!settings) return;
    const form = new FormData(event.currentTarget);
    const mode = form.get('mode');
    if (mode !== 'Disabled' && mode !== 'Optional' && mode !== 'Required') return;
    setBusy(true);
    try {
      const policy = await notificationService.saveProtectedApprovalChannel(channel, {
        expectedOrganizationId: settings.organizationId,
        expectedLegalEntityId: settings.legalEntityId,
        expectedRevision: current?.revision ?? 0,
        mode,
        locale: String(form.get('locale') ?? ''),
        subject: String(form.get('subject') ?? ''),
        body: String(form.get('body') ?? ''),
        reason: String(form.get('reason') ?? ''),
      }, deliveryEvent);
      setSettings({...settings, policies: [...settings.policies.filter(row => row.channel !== channel), policy]});
      const notices = !deliveryEvent ? 'approval corrections' :
        deliveryEvent.startsWith('work_period.') ? 'work-period notices' :
        deliveryEvent.startsWith('assignment.') ? 'assignment notices' :
        deliveryEvent === 'commercial.approval_required' ? 'commercial pre-submission prompts' :
        deliveryEvent === 'commercial.risk_threshold_breached' ? 'commercial risk notices' :
        deliveryEvent === 'invoice_batch.action_required' ? 'invoice remediation notices' :
        deliveryEvent === 'approval.completed' ? 'approval completion notices' :
        deliveryEvent === 'invoice_batch.exported_or_billed_confirmed' ? 'invoice completion notices' : 'approval stage notices';
      setStatus(`${channel} policy saved for new ${notices}.`);
    } catch {
      setStatus('Save failed. Refresh and verify the selected scope and policy.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={deliveryEvent ? retainedChannelEventLabels[deliveryEvent] : 'External delivery for approval corrections'}>
      <button type="button" className="btn-secondary mb-3 px-3 py-2 text-sm" onClick={load} disabled={busy}>
        Refresh protected delivery status
      </button>
      <p role="status" className="mb-3 text-sm text-body">{status}</p>
      {Boolean(settings?.enqueueFailures) && (
        <p className="mb-3 text-sm text-body">Completion deliveries that could not be queued in this scope: {settings?.enqueueFailures}</p>
      )}
      {settings?.enqueueRecovery && Boolean(settings.enqueueFailures) && (
        <p className="mb-3 text-sm text-body">
          Queue recovery · {settings.enqueueRecovery.pending} pending · {settings.enqueueRecovery.recovered} recovered · {settings.enqueueRecovery.exhausted} exhausted
        </p>
      )}
      {settings && (
        <div className="mb-4 grid gap-4 lg:grid-cols-2">
          {(['Email', 'Teams'] as const).map(channel => {
            const policy = settings.policies.find(row => row.channel === channel);
            const provider = settings.providers[channel];
            return (
              <form key={policy?.id ?? channel} aria-label={`${channel} protected delivery policy`}
                className="space-y-2 rounded-lg border border-slate-200 p-4" onSubmit={event => save(event, channel, policy)}>
                <h3 className="font-semibold text-heading">{channel}</h3>
                <p className="text-sm text-body">{provider.mode} · {provider.ready ? 'Configured' : 'Setup required'}</p>
                <label className="block text-sm">Delivery mode
                  <select className="input-field" name="mode" defaultValue={policy?.mode ?? 'Disabled'}>
                    <option>Disabled</option><option>Optional</option>
                    {(!deliveryEvent || !optionalRetainedChannelEvents.has(deliveryEvent)) && <option>Required</option>}
                  </select>
                </label>
                <label className="block text-sm">Locale<input className="input-field" name="locale" maxLength={35} defaultValue={policy?.locale} required /></label>
                <label className="block text-sm">External subject<input className="input-field" name="subject" maxLength={160} defaultValue={policy?.subject} required /></label>
                <label className="block text-sm">External message<textarea className="input-field" name="body" maxLength={2000} defaultValue={policy?.body} required /></label>
                <label className="block text-sm">Reason for change<input className="input-field" name="reason" maxLength={1000} required /></label>
                <button type="submit" className="btn-primary px-3 py-2 text-sm" disabled={busy}>Save {channel} policy</button>
              </form>
            );
          })}
          {settings.unroutableAttempts > 0 && (
            <p className="text-sm text-body">Delivery attempts without a current employee link: {settings.unroutableAttempts}</p>
          )}
        </div>
      )}
      {deliveries.length > 0 && (
        <ul className="divide-y divide-slate-100 text-sm">
          {deliveries.map(attempt => (
            <li key={`${attempt.attemptId}/${attempt.deliveryId}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
              <span>{attempt.channel} · {attempt.provider}</span>
              {attempt.digestId && <span>Daily digest</span>}
              <span>Attempt {attempt.attempt} · {attempt.outcome ?? 'Sending'}</span>
              {attempt.code && <span>{protectedDeliveryReasons[attempt.code] ?? 'Delivery unavailable'}</span>}
              {attempt.statusCode && <span>HTTP {attempt.statusCode}</span>}
              {attempt.outcome === 'Unconfirmed' && <code>{attempt.attemptId}</code>}
              {attempt.nextAttemptAt && <span>Next retry {new Date(attempt.nextAttemptAt).toLocaleString()}</span>}
              <time dateTime={attempt.attemptedAt}>{new Date(attempt.attemptedAt).toLocaleString()}</time>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
};

const Metric = ({ label, value, sub, icon: Icon }: { label: string; value: string | number; sub: string; icon: typeof MailCheck }) => (
  <Card className="p-0">
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">{label}</p>
        <p className="mt-2 text-2xl font-black text-heading">{value}</p>
        <p className="mt-1 text-xs font-bold text-body/60">{sub}</p>
      </div>
      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-orange-50 text-primary">
        <Icon size={21} />
      </div>
    </div>
  </Card>
);

const readProblem = (error: unknown, subject: string) => {
  if (error instanceof ApiClientError && [401, 403].includes(error.status)) return `Access to ${subject} could not be confirmed.`;
  if (error instanceof ApiClientError && error.status === 500) return `Could not load ${subject}.`;
  return `${subject[0].toUpperCase()}${subject.slice(1)} is unavailable.`;
};

const readPanel = async <T,>(request: Promise<T[]>, subject: string) => {
  try {
    return {rows: await request, problem: ''};
  } catch (error) {
    return {rows: [], problem: readProblem(error, subject)};
  }
};

const ReadFailure = ({message, retry}: {message: string; retry: () => void}) => (
  <div role="alert" className="space-y-2 py-3">
    <p>{message}</p>
    <button type="button" className="btn-secondary px-3 py-2" onClick={retry}>Retry notification reads</button>
  </div>
);

function describeTestOutcome({channel, provider, status}: NotificationTestOutcome) {
  const label = channel === 'InApp' ? 'In-app' : channel;
  if (status === 'Failed') return `${label} attempt failed.`;
  if (status === 'Pending') return `${label} pending.`;
  if (status !== 'Delivered') return `${label} outcome unconfirmed.`;
  if (provider === 'mock') return `${label} delivery simulated.`;
  return channel === 'InApp' ? 'In-app notice delivered.' : `${label} accepted by provider.`;
}

export const NotificationCenter = () => {
  const [scopeVersion, setScopeVersion] = useState(0);
  useEffect(() => {
    const changeScope = () => setScopeVersion(version => version + 1);
    window.addEventListener('workos:organization-scope-changed', changeScope);
    return () => window.removeEventListener('workos:organization-scope-changed', changeScope);
  }, []);
  return <ScopedNotificationCenter key={scopeVersion}/>;
};

const ScopedNotificationCenter = () => {
  const user = authService.getCurrentUser();
  const canManageNotificationOperations = canManageNotifications(user);
  const [events, setEvents] = useState<NotificationEvent[]>([]);
  const [templates, setTemplates] = useState<NotificationTemplate[]>([]);
  const [preferences, setPreferences] = useState<NotificationPreference[]>([]);
  const [attempts, setAttempts] = useState<NotificationDeliveryAttempt[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState('');
  const [panelErrors, setPanelErrors] = useState({templates: '', preferences: '', attempts: ''});
  const loadVersion = useRef(0);
  const mounted = useRef(false);
  const [notice, setNotice] = useState('');
  const [testEmployeeId, setTestEmployeeId] = useState('');
  const [sendingTest, setSendingTest] = useState(false);
  const [preferenceEmployeeId, setPreferenceEmployeeId] = useState('');
  const [savingPreference, setSavingPreference] = useState(false);
  const [testChannels, setTestChannels] = useState<Array<'InApp' | 'Email' | 'Teams'>>(['InApp']);

  const refresh = async () => {
    if (!mounted.current) return;
    const version = ++loadVersion.current;
    setLoading(true);
    setReadError('');
    try {
      const [eventRows, templateRead, preferenceRead, attemptRead, employeeRows, allocationRows, projectRows] = await Promise.all([
        notificationService.getAll(),
        readPanel(canManageNotificationOperations ? notificationService.getTemplates() : Promise.resolve([]), 'the template list'),
        readPanel(notificationService.getPreferences(), 'delivery preference history'),
        readPanel(canManageNotificationOperations ? notificationService.getDeliveryAttempts() : Promise.resolve([]), 'delivery history'),
        hasPermission(user, 'employees.view') ? employeeService.getDirectory() : [],
        hasPermission(user, 'allocations.view') && hasPermission(user, 'projects.view') ? allocationService.getAll() : [],
        hasPermission(user, 'projects.view') ? projectService.getAll() : [],
      ]);
      if (version !== loadVersion.current) return;
      setEvents(eventRows);
      setTemplates(templateRead.rows);
      setPreferences(preferenceRead.rows);
      setAttempts(attemptRead.rows);
      setPanelErrors({templates: templateRead.problem, preferences: preferenceRead.problem, attempts: attemptRead.problem});
      setEmployees(employeeRows);
      setAllocations(allocationRows);
      setProjects(projectRows);
      setTestEmployeeId(current => employeeRows.some(row => row.id === current) ? current : employeeRows[0]?.id || '');
      setPreferenceEmployeeId(current => current === user?.id || employeeRows.some(row => row.id === current)
        ? current : user?.id || employeeRows[0]?.id || '');
    } catch (error) {
      if (version === loadVersion.current) setReadError(readProblem(error, 'the notification center'));
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  };

  const retryReads = () => {
    resetBackendCheck();
    void refresh();
  };

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      ++loadVersion.current;
      mounted.current = false;
    };
  }, []);

  const scopedEmployeeIds = useMemo(() => new Set(filterEmployeesByOrgVisibility({
    user,
    employees,
    allocations,
    projects,
  }).map(employee => employee.id)), [user, employees, allocations, projects]);

  const visibleEvents = useMemo(() => {
    if (!user) return [];
    if (canManageNotificationOperations) return events;
    return events.filter(event =>
      event.recipientEmployeeId === user.id ||
      Boolean(event.recipientEmployeeId && scopedEmployeeIds.has(event.recipientEmployeeId))
    );
  }, [canManageNotificationOperations, events, scopedEmployeeIds, user]);

  const visiblePreferences = useMemo(() => {
    if (!user) return [];
    if (canManageNotificationOperations) return preferences;
    return preferences.filter(preference => preference.employeeId === user.id);
  }, [canManageNotificationOperations, preferences, user]);

  const eventTypes = useMemo(() => {
    const fromTemplates = templates.map(template => template.eventType);
    return Array.from(new Set([...fromTemplates, ...LEGACY_RECEIPT_EVENTS, 'TestDelivery',
      ...Object.keys(retainedChannelEventLabels), ...OPERATIONAL_ALERT_EVENTS])).sort();
  }, [templates]);

  const preferenceEmployees = useMemo(() => {
    if (!user) return [];
    if (canManageNotificationOperations) return employees.filter(employee => employee.status === 'Active');
    return employees.filter(employee => employee.id === user.id);
  }, [canManageNotificationOperations, employees, user]);

  const preferenceRows = useMemo(() => eventTypes.map(eventType => {
    const existing = preferences.find(preference =>
      preference.employeeId === preferenceEmployeeId &&
      preference.eventType === eventType
    );
    const employee = employees.find(row => row.id === preferenceEmployeeId);
    return existing || {
      id: `notification-preference-${preferenceEmployeeId}-${eventType.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      employeeId: preferenceEmployeeId,
      employeeName: employee?.name,
      eventType,
      inApp: true,
      email: false,
      teams: false,
    };
  }).filter(preference => Boolean(preference.employeeId)), [employees, eventTypes, preferenceEmployeeId, preferences]);

  const unread = useMemo(() => visibleEvents.filter(event => !event.readAt), [visibleEvents]);
  const failedAttempts = useMemo(() => attempts.filter(attempt => attempt.status === 'Failed'), [attempts]);

  const markRead = async (event: NotificationEvent) => {
    await notificationService.markRead(event.id);
    setNotice(`Marked "${event.title}" as read.`);
    await refresh();
  };

  const toggleTemplate = async (template: NotificationTemplate) => {
    await notificationService.saveTemplate({ ...template, active: !template.active });
    setNotice(`${template.eventType} template ${template.active ? 'disabled' : 'enabled'}.`);
    await refresh();
  };

  const toggleTestChannel = (channel: 'InApp' | 'Email' | 'Teams') => {
    setTestChannels(current => current.includes(channel)
      ? current.filter(item => item !== channel)
      : [...current, channel]);
  };

  const savePreference = async (preference: NotificationPreference, label: string,
    frequency?: Pick<NotificationPreference, 'emailFrequency' | 'teamsFrequency'>) => {
    setSavingPreference(true);
    try {
      await notificationService.savePreference(preference, frequency);
      setNotice(`${preference.eventType} ${label} preference updated.`);
      await refresh();
    } catch {
      setNotice('Unable to update delivery preferences.');
    } finally {
      setSavingPreference(false);
    }
  };

  const sendTestDelivery = async () => {
    if (sendingTest || !testEmployeeId || testChannels.length === 0) return;
    setSendingTest(true);
    setNotice('');
    try {
      const outcomes = await notificationService.sendTestDelivery(testEmployeeId, testChannels);
      setNotice(outcomes.length ? outcomes.map(describeTestOutcome).join(' ') : 'Test recorded. Check delivery history for channel outcomes.');
    } catch (error) {
      setNotice(error instanceof ApiClientError && [401, 403].includes(error.status)
        ? 'Test request refused. Check access to the recipient and selected channels.'
        : 'Test outcome unconfirmed. Check delivery history before sending again.');
    } finally {
      await refresh();
      setSendingTest(false);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      <CanonicalApprovalInbox/>
      <PageHeader
        title="Notifications"
        subtitle="In-app notification inbox, preferences, templates, and delivery monitoring."
        breadcrumb={['Workforce OS', 'Notifications']}
      />
      {notice && <div role="status" className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-bold text-blue-700">{notice}</div>}
      {loading ? <Card><p role="status">Loading notification center...</p></Card>
        : readError ? <Card><ReadFailure message={readError} retry={retryReads}/></Card> : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
            <Metric label="Unread" value={unread.length} sub="Open in-app events" icon={MailCheck} />
            {canManageNotificationOperations && <Metric label="Templates" value={panelErrors.templates ? 'Unavailable' : templates.length} sub="Configured event templates" icon={Settings2} />}
            {canManageNotificationOperations && <Metric label="Delivery Risk" value={panelErrors.attempts ? 'Unavailable' : failedAttempts.length} sub="Failed delivery attempts" icon={ShieldAlert} />}
            <Metric label="Preferences" value={panelErrors.preferences ? 'Unavailable' : visiblePreferences.length || 'Default'} sub="User preference rows" icon={CheckCircle2} />
          </div>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.2fr_0.8fr]">
            <Card title="Notification Inbox">
              <div className="space-y-3">
                {visibleEvents.map(event => (
                  <div key={event.id} className="rounded-lg border border-slate-100 bg-white p-4">
                    <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-black text-heading">{event.title}</p>
                          <Badge variant={severityVariant(event.severity)}>{event.severity}</Badge>
                          {!event.readAt && <Badge variant="warning">Unread</Badge>}
                        </div>
                        <p className="mt-2 text-sm font-medium leading-relaxed text-body/70">{event.body}</p>
                        <p className="mt-2 text-[10px] font-bold uppercase tracking-widest text-slate-400">{event.eventType} | {new Date(event.createdAt).toLocaleString()}</p>
                      </div>
                      {!event.readAt && <button type="button" onClick={() => markRead(event)} className="btn-secondary whitespace-nowrap px-3 py-2 text-xs">Mark read</button>}
                    </div>
                  </div>
                ))}
                {visibleEvents.length === 0 && <p className="py-8 text-center text-sm font-bold text-slate-400">No notifications in this scope.</p>}
              </div>
            </Card>
            <div className="space-y-6">
              <Card title="Notification Preferences">
                {panelErrors.preferences ? <ReadFailure message={panelErrors.preferences} retry={retryReads}/> : <div className="space-y-3">
                  {canManageNotificationOperations && preferenceEmployees.length > 0 && (
                    <select className="input-field" aria-label="Preference employee" value={preferenceEmployeeId}
                      onChange={event => setPreferenceEmployeeId(event.target.value)}>
                      {preferenceEmployees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                    </select>
                  )}
                  {preferenceRows.map(preference => OPERATIONAL_ALERT_EVENTS.includes(preference.eventType) ? (
                    <div key={preference.id} role="group" aria-label={preference.eventType} className="rounded-lg border border-slate-100 bg-slate-50 p-4">
                      <p className="text-sm font-black text-heading">{preference.eventType}</p>
                      <p className="mt-1 text-xs text-body">{operationalAlertPreferenceMessage}</p>
                    </div>
                  ) : (
                    <div key={preference.id} className="rounded-lg border border-slate-100 bg-slate-50 p-4">
                      <p className="text-sm font-black text-heading">{preference.eventType}</p>
                      <p className="mt-1 text-xs font-bold text-body/60">{preference.employeeName || 'Current user'} delivery choices</p>
                      <div className="mt-3 grid grid-cols-3 gap-2">
                        {([
                          ['inApp', 'In-app'],
                          ['email', 'Email'],
                          ['teams', 'Teams'],
                        ] as const).map(([key, label]) => {
                          const required = key === 'inApp' && requiresInAppReceipt(preference.eventType);
                          return (
                            <button
                              key={key}
                              type="button"
                              disabled={required || savingPreference}
                              aria-pressed={preference[key] || required}
                              onClick={() => savePreference({ ...preference, [key]: !preference[key] }, key === 'inApp' ? 'in-app' : key)}
                              className={`rounded-lg border px-3 py-2 text-[10px] font-black uppercase tracking-widest transition ${
                                preference[key] || required
                                  ? 'border-green-200 bg-green-50 text-green-700' : 'border-slate-200 bg-white text-slate-500'
                              }`}
                            >
                              {required ? 'In-app required' : label}
                            </button>
                          );
                        })}
                      </div>
                      {optionalRetainedChannelEvents.has(preference.eventType) && preference.employeeId === user?.id
                        && (preference.email || preference.teams) && (
                        <div className="mt-3 grid gap-2 sm:grid-cols-2">
                          {(['email', 'teams'] as const).filter(channel => preference[channel]).map(channel => (
                            <label key={channel} className="text-xs font-semibold text-body">
                              {channel === 'email' ? 'Email' : 'Teams'} delivery frequency
                              <select className="input-field mt-1 w-full" disabled={savingPreference}
                                value={preference[`${channel}Frequency`] ?? 'Immediate'}
                                onChange={event => savePreference(preference, `${channel} delivery frequency`, {
                                  [`${channel}Frequency`]: event.target.value as NotificationFrequency,
                                })}>
                                <option value="Immediate">Immediately</option>
                                <option value="Daily">Daily digest (UTC)</option>
                              </select>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                  {preferenceRows.length === 0 && <p className="py-8 text-center text-sm font-bold text-slate-400">No preference events are configured.</p>}
                </div>}
              </Card>
              {canManageNotificationOperations && (
                <Card title="Admin Notification Templates">
                  {panelErrors.templates && <ReadFailure message={panelErrors.templates} retry={retryReads}/>}
                  <div className="space-y-3">
                    {templates.map(template => (
                      <div key={template.id} className="rounded-lg border border-slate-100 bg-slate-50 p-4">
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-sm font-black text-heading">{template.eventType}</p>
                          <button type="button" onClick={() => toggleTemplate(template)} className="btn-secondary px-3 py-2 text-xs">{template.active ? 'Disable' : 'Enable'}</button>
                        </div>
                        <p className="mt-1 text-xs font-bold text-body/60">{template.channel} | {template.subject}</p>
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </div>
          </div>
          {canManageNotificationOperations && (
            <ProtectedApprovalChannels canConfigure={hasPermission(user, 'settings.manage')} />
          )}
          {canManageNotificationOperations && (
            <Card title="Delivery Monitoring">
              <div className="mb-5 rounded-xl border border-slate-100 bg-slate-50 p-4">
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_auto_auto] lg:items-center">
                  <select aria-label="Test notification recipient" className="input-field" value={testEmployeeId} onChange={event => setTestEmployeeId(event.target.value)}>
                    {employees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                  </select>
                  <div className="flex flex-wrap gap-2">
                    {(['InApp', 'Email', 'Teams'] as const).map(channel => (
                      <button
                        key={channel}
                        type="button"
                        onClick={() => toggleTestChannel(channel)}
                        aria-pressed={testChannels.includes(channel)}
                        className={`rounded-lg border px-3 py-2 text-xs font-black uppercase tracking-widest ${testChannels.includes(channel) ? 'border-orange-300 bg-orange-50 text-primary' : 'border-slate-200 bg-white text-slate-500'}`}
                      >
                        {channel}
                      </button>
                    ))}
                  </div>
                  <button type="button" onClick={sendTestDelivery} disabled={sendingTest || !testEmployeeId || testChannels.length === 0} className="btn-primary flex items-center justify-center gap-2 px-4 py-2 text-sm disabled:opacity-50">
                    <Send size={16} /> {sendingTest ? 'Sending…' : 'Test Send'}
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-[10px] font-black uppercase tracking-widest text-slate-400">
                      <th className="py-3 pr-4">Channel</th>
                      <th className="py-3 pr-4">Provider</th>
                      <th className="py-3 pr-4">Status</th>
                      <th className="py-3 pr-4">Attempted</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attempts.map(attempt => (
                      <tr key={attempt.id} className="border-b border-slate-50">
                        <td className="py-3 pr-4 font-bold text-heading">{attempt.channel}</td>
                        <td className="py-3 pr-4">{attempt.provider}</td>
                        <td className="py-3 pr-4">
                          <Badge variant={attempt.status === 'Delivered' ? 'success' : attempt.status === 'Failed' ? 'danger' : 'warning'}>
                            {attempt.reconciliationAttemptId ? 'Held for reconciliation' : attempt.status}
                          </Badge>
                          {attempt.reconciliationAttemptId && <p className="mt-1 text-xs">
                            Provider request ID <code>{attempt.reconciliationAttemptId}</code>
                          </p>}
                          {attempt.nextAttemptAt && <p className="mt-1 text-xs">
                            Automatic retry scheduled for <time dateTime={attempt.nextAttemptAt}>{new Date(attempt.nextAttemptAt).toLocaleString()}</time>
                          </p>}
                        </td>
                        <td className="py-3 pr-4">{new Date(attempt.attemptedAt).toLocaleString()}</td>
                      </tr>
                    ))}
                    {panelErrors.attempts ? <tr><td colSpan={4}><ReadFailure message={panelErrors.attempts} retry={retryReads}/></td></tr>
                      : attempts.length === 0 && <tr><td colSpan={4} className="py-8 text-center text-sm font-bold text-slate-400">No delivery attempts recorded.</td></tr>}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
};
