import {useState} from 'react';
import {ListPlus} from 'lucide-react';
import {suggestWork, type EntrySuggestion} from '../services/weeklyAssistant';
import type {CategoryDay} from '../services/workCategories';
import type {WorkCategoryDefinition} from '../types';

export type ReviewedEntry = EntrySuggestion & {category?: WorkCategoryDefinition};

type Props = Parameters<typeof suggestWork>[1] & {
  categoryDays: CategoryDay[];
  onApply: (items: ReviewedEntry[]) => void;
};

export function WeeklyQuickEntry({onApply, categoryDays, ...options}: Props) {
  const [text, setText] = useState('');
  const [codesByLine, setCodesByLine] = useState<Record<number,string>>({});
  const [added, setAdded] = useState(false);
  const preview = text.trim() ? suggestWork(text, options) : null;
  const lines = preview && 'items' in preview ? preview.items.map((item,index) => {
    const catalog = categoryDays[item.day];
    const required = !!catalog?.enabled || !item.project;
    const choices = catalog?.enabled && catalog.date === item.date ? catalog.categories.filter(c =>
      c.active && c.contexts.includes(item.project ? 'project' : 'none') &&
      (c.kind !== 'billable_client' || item.project?.billable)) : [];
    const category = choices.find(c => c.code === codesByLine[index]);
    const unavailable = catalog?.date !== item.date || (required && choices.length === 0);
    return {item,choices,category,required,unavailable};
  }) : [];
  const ready = lines.every(line => !line.unavailable && (!line.required || line.category));
  const changeText = (value: string) => {
    setText(value);
    setCodesByLine({});
    setAdded(false);
  };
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
            value={text} onChange={event => changeText(event.target.value)} />
        </label>
        <div aria-live="polite">
          {added && <p>Added to the editor. Review the rows and save your changes.</p>}
          {preview && ('error' in preview ? <p>{preview.error}</p> : <>
            <ul className="divide-y divide-border-light">{lines.map(({item,choices,category,required,unavailable},index) => (
              <li key={item.date + ':' + item.project?.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span>{item.date} · {item.project ? item.project.name + ' (' + item.project.code + ')' : 'Internal'}
                  {item.reference && ' · #' + item.reference}</span>
                <strong>{item.hours}h</strong>
                {unavailable ? <span className="w-full">No eligible category is available for this work on {item.date}. Check the date or ask your administrator.</span>
                  : required && <label className="w-full text-xs">Category for line {index+1}
                    <select className="entry-control mt-1" value={category?.code ?? ''}
                      onChange={event => setCodesByLine({...codesByLine,[index]:event.target.value})}>
                      <option value="">Choose category</option>
                      {choices.map(choice => <option key={choice.code} value={choice.code}>{choice.label} ({choice.code})</option>)}
                    </select>
                  </label>}
              </li>
            ))}</ul>
            <p className="text-xs">Preview only. Check categories and required evidence before saving.</p>
          </>)}
        </div>
        <div className="flex flex-wrap gap-2">
          {preview && 'items' in preview && ready && <button type="button" className="btn-primary" onClick={() => {
            onApply(lines.map(({item,category}) => ({...item,category})));
            changeText('');
            setAdded(true);
          }}>Add {preview.hours}h to editor</button>}
          {text && <button type="button" className="btn-secondary" onClick={() => changeText('')}>Clear preview</button>}
        </div>
      </div>
    </details>
  );
}
