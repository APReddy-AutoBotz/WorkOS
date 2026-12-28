import type { ReactNode } from 'react';

type PeriodRow = { id: string; heading: string; values: ReactNode[] };

export function TmPeriodTable({ title, heading, columns, rows }: {
  title: string;
  heading: string;
  columns: string[];
  rows: PeriodRow[];
}) {
  return (
    <div className="tm-period-table">
      <table role="table" className="w-full text-left text-sm tabular-nums">
        <caption>{title}</caption>
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">{heading}</th>
            {columns.map(label => <th role="columnheader" key={label} scope="col">{label}</th>)}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map(row => (
            <tr role="row" key={row.id}>
              <th role="rowheader" scope="row">{row.heading}</th>
              {columns.map((label, i) => (
                <td role="cell" key={label}>
                  <span aria-hidden="true" data-label={label} />
                  <span>{row.values[i]}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
