import {useState} from 'react';
import {ListPlus} from 'lucide-react';
import {suggestWork, type EntrySuggestion} from '../services/weeklyAssistant';

type Props = Parameters<typeof suggestWork>[1] & {
  onApply: (items: EntrySuggestion[]) => void;
};

export function WeeklyQuickEntry({onApply, ...options}: Props) {
  const [text, setText] = useState('');
  const [added, setAdded] = useState(false);
  const preview = text.trim() ? suggestWork(text, options) : null;
  const exampleDay = ['Sat','Sun','Mon','Tue','Wed','Thu','Fri'][options.visibleDays[0]];
  const codes = [...new Set(options.projects.map(p => p.code).filter(Boolean))];
  return (
    <details className="rounded-2xl border border-border-light bg-white px-4 py-3">
      <summary className="cursor-pointer font-semibold text-primary">
        <ListPlus className="mr-2 inline" size={17} aria-hidden="true"/>Quick entry
      </summary>
      <div className="mt-3 space-y-3">
        <label className="block">
          <span className="font-medium text-heading">Add hours to visible days</span>
          <span className="block text-xs leading-5">One line per entry. Use an assignment name or code after “on”, or use “internal”. A #reference is optional.</span>
          <textarea aria-label="Quick entry lines" autoComplete="off" spellCheck={false} rows={3}
            className="mt-2 block w-full rounded-lg border border-border-light p-3 text-sm"
            placeholder={exampleDay + ' 4h on ' + (codes[0] || 'Atlas') + ' #AT-42\n' + exampleDay + ' 2h internal'}
            value={text} onChange={event => {setText(event.target.value); setAdded(false);}} />
        </label>
        <div aria-live="polite">
          {added && <p>Added to the editor. Review the rows and save your changes.</p>}
          {preview && ('error' in preview ? <p>{preview.error}</p> : <>
            <ul className="divide-y divide-border-light">{preview.items.map(item => (
              <li key={item.date + ':' + item.project?.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span>{item.date} · {item.project ? item.project.name + ' (' + item.project.code + ')' : 'Internal'}
                  {item.reference && ' · #' + item.reference}</span>
                <strong>{item.hours}h</strong>
              </li>
            ))}</ul>
            <p className="text-xs">Preview only. Check categories and required evidence before saving.</p>
          </>)}
        </div>
        <div className="flex flex-wrap gap-2">
          {preview && 'items' in preview && <button type="button" className="btn-primary" onClick={() => {
            onApply(preview.items);
            setText('');
            setAdded(true);
          }}>Add {preview.hours}h to editor</button>}
          {text && <button type="button" className="btn-secondary" onClick={() => setText('')}>Clear preview</button>}
        </div>
      </div>
    </details>
  );
}
