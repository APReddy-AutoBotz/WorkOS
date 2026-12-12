import {useEffect, useState} from 'react';
import {PageHeader} from '../components/ui/PageHeader';
import {ReportDownloads} from '../components/reports/ReportDownloads';
import {consumeExportScopeSwitchNotice, listenForExportScopeSwitch} from '../lib/exportScopeNotice';

export const ReportsCenter = () => {
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const retained = consumeExportScopeSwitchNotice();
    if (retained) setNotice(retained);
    return listenForExportScopeSwitch();
  }, []);

  return (
    <div className="min-w-0 space-y-5 pb-12">
      <PageHeader title="Reports Center"
        subtitle="Download a CSV for the selected organization and legal entity. Each export is recorded in the original scope."
        breadcrumb={['Reports', 'Downloads']} />
      {notice && <p role="status" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">{notice}</p>}
      <ReportDownloads onStart={() => setNotice('')} />
    </div>
  );
};
