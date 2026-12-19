import {useState} from 'react';
import {Link} from 'react-router-dom';
import {ArrowRight} from 'lucide-react';
import {termTitle} from '../config/terminology';
import type {describeEmployeeActual} from '../services/employeeActual';
import {savedWorkWeekPath, type useOwnWorkActions} from '../services/ownWorkActions';
import {weekQuestion, type WeekQuestion} from '../services/weeklyAssistant';

type Props = {
  actual: ReturnType<typeof describeEmployeeActual>;
  plan: {value: string; detail: string};
  actions: ReturnType<typeof useOwnWorkActions>['state'];
};

const choices = [
  ['actions', 'What’s pending?'],
  ['actual', 'My utilization'],
  ['plan', 'My plan today'],
] as const;

function NextAction({actions}: Pick<Props, 'actions'>) {
  if (actions.status !== 'ready') return <p>{actions.status === 'loading' ? 'Checking your week…' : 'Your work status is unavailable.'}</p>;
  const {current,weekEnding,correctionCount,corrections} = actions.page;
  const work = termTitle('worklog');
  return <>
    <p><strong>{work} ending {weekEnding}</strong> · {current ? current.status + ' · ' + current.totalHours + 'h recorded' : 'No entry yet'}</p>
    {current?.status === 'Submitted' && <p>Awaiting review. Submitted hours do not count toward approved utilization.</p>}
    {(!current || current.status === 'Draft') &&
      <Link className="text-primary underline" to={current ? savedWorkWeekPath(weekEnding) : '/timesheets'}>
        {current ? 'Continue draft' : 'Start recording work'}
      </Link>}
    {correctionCount > 0 && <p>{correctionCount} {correctionCount === 1 ? 'week needs' : 'weeks need'} correction.</p>}
    {corrections.map(item => <div key={item.weekEnding}>
      <Link className="text-primary underline" to={savedWorkWeekPath(item.weekEnding)}>Review week ending {item.weekEnding}</Link>
      {item.reason && <p>{item.reason}</p>}
    </div>)}
    {correctionCount > corrections.length && <p>See Personal Actions on the overview for all pages.</p>}
  </>;
}

export function MyWeekAnswers({actual,plan,actions}: Props) {
  const [text,setText] = useState('');
  const [selection,setSelection] = useState<WeekQuestion | 'unsupported' | null>(null);
  const choose = (value: WeekQuestion | null) => {
    setSelection(value ?? 'unsupported');
    setText('');
  };
  return (
    <section aria-label="Ask about my week" className="space-y-3 rounded-2xl border border-border-light bg-white p-4 text-sm text-body [overflow-wrap:anywhere]">
      <form className="flex flex-wrap items-center gap-3" onSubmit={event => {
        event.preventDefault();
        choose(weekQuestion(text));
      }}>
        <label htmlFor="personal-week-question" className="font-semibold text-heading">Ask about my week</label>
        <div className="flex min-w-[min(100%,15rem)] flex-1 gap-2">
          <input id="personal-week-question" className="min-w-0 flex-1 rounded-lg border border-border-light px-3 py-2"
            placeholder="What’s my utilization?" value={text} maxLength={140} autoComplete="off" spellCheck={false}
            onChange={event => {setText(event.target.value);setSelection(null);}}/>
          <button type="submit" disabled={!text.trim()} className="btn-primary inline-flex items-center gap-1">Ask <ArrowRight size={14} aria-hidden="true"/></button>
        </div>
      </form>
      <div className="flex flex-wrap gap-2">
        {choices.map(([key,label]) => <button key={key} type="button" aria-pressed={selection===key}
          className={selection===key ? 'btn-primary' : 'btn-secondary'}
          onClick={() => selection===key ? setSelection(null) : choose(key)}>{label}</button>)}
      </div>
      <div aria-live="polite" className="space-y-1">
        {selection === 'unsupported' && <p>Choose a question above. For other dates, use Capacity and work. This box cannot change records.</p>}
        {selection === 'actions' && <NextAction actions={actions}/>}
        {selection === 'plan' && <p><strong>Planned load · {plan.value}</strong> · {plan.detail}</p>}
        {selection === 'actual' && <>
          <p><strong>Latest approved week · {actual.value}</strong> · {actual.detail}</p>
          {actual.result && <p>Included approved work · {actual.result.includedHoursExact === null ? 'Unavailable' : actual.result.includedHoursExact + 'h'}
            {' · '}Eligible capacity · {actual.result.eligibleAvailableHoursExact === null ? 'Unavailable' : actual.result.eligibleAvailableHoursExact + 'h'}</p>}
          <p>Draft, submitted and returned entries are excluded.</p>
        </>}
      </div>
    </section>
  );
}
