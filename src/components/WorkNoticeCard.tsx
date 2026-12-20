import type { WorkApprovalNotification } from '../services/workApprovals';

const timeFormat = new Intl.DateTimeFormat(undefined, {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC',
});

function eventLabel(n: WorkApprovalNotification) {
    if (n.reminder) return 'Review reminder';
    switch (n.eventKey) {
        case 'approval.action_required': return 'Review requested';
        case 'approval.rejected_or_correction_required': return 'Correction requested';
        case 'approval.completed': return 'Review completed';
        case 'approval.overdue_or_escalated': return 'Overdue or escalated';
        default: return 'Work approval';
    }
}

function NoticeTime({value}: {value: string}) {
    return <time dateTime={value}>{timeFormat.format(new Date(value))} UTC</time>;
}

export function WorkNoticeCard({notice: n, disabled, acknowledge}: {
    key?: string;
    notice: WorkApprovalNotification;
    disabled: boolean;
    acknowledge: () => void;
}) {
    const label = eventLabel(n);
    // Keep the full rendered template and exact source available for support.
    const subject = n.title.replaceAll('timesheet/' + n.timesheetId, 'timesheet');
    return (
        <article aria-label={label + ' · ' + subject} data-notice-id={n.id}
            className="min-w-0 space-y-3 rounded-xl border border-border-light bg-white p-3 sm:p-4 [overflow-wrap:anywhere]">
            <header className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
                <span className="rounded-md bg-primary-soft px-2 py-1 font-semibold text-primary-strong">{label}</span>
                {!n.readAt && <span className="font-semibold text-heading">Unread</span>}
                <span className="text-slate-600 sm:ml-auto"><NoticeTime value={n.createdAt} /></span>
            </header>
            <div className="space-y-1">
                <h3 className="text-base font-semibold text-heading">{n.reminder ? 'Reminder - ' : ''}{subject}</h3>
                <p className="whitespace-pre-wrap leading-relaxed text-slate-700">{n.body}</p>
            </div>
            <div className="flex flex-wrap items-start justify-between gap-2 border-t border-border-light pt-2">
                <details className="min-w-0 text-xs text-slate-600 open:w-full">
                    <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-heading">Notice details</summary>
                    <div className="space-y-1 pb-2">
                        {subject !== n.title && <p>{n.title}</p>}
                        <p>{n.eventKey} · {n.policyClass} · {n.locale} · {n.createdAt}</p>
                        <p>Recipient reasons: {n.reasons.join(', ')} · In-app {n.channelDecision} · {n.readAt ? 'Read ' + n.readAt : 'Unread'}</p>
                        <p>Approval instance {n.instanceId}</p>
                        <p>Notification {n.id}</p>
                    </div>
                </details>
                {n.readAt
                    ? <p className="py-3 text-xs text-slate-600">Read <NoticeTime value={n.readAt} /></p>
                    : <button type="button" disabled={disabled} className="btn-secondary min-h-11 px-3 text-sm" onClick={acknowledge}>Mark as read</button>}
            </div>
        </article>
    );
}
