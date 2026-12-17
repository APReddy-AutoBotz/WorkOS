import {useEffect,useRef,useState} from 'react';
import {downloadCsvText} from '../lib/csv';
import {operationalRegisterFilename,operationalRegisters} from '../../shared/operational-registers.mjs';
import {adminService,exportOperationalRegister,type OperationalRegister,type OperationalRegisterFilters} from './api';
import {ApiClientError,checkBackend,isDemoFallbackAllowed} from './apiClient';
import {captureRateContext,hasRatePermission,isRateContextCurrent,type RateContext} from './rateCandidates';

export function useOperationalRegisterExport(register:OperationalRegister,date:string,filters:OperationalRegisterFilters,rowIds:string[]) {
  const [read,setRead] = useState<{context:RateContext|null;isCurrent:()=>boolean}|null>(null);
  const generation = useRef(0);
  const mounted = useRef(false);
  const activeExport = useRef(false);
  const [exporting,setExporting] = useState(false);
  const [exportNotice,setExportNotice] = useState('');
  const key = JSON.stringify([date,filters,rowIds]);
  const currentKey = useRef(key);
  currentKey.current = key;

  const beginRead = () => {
    const revision = ++generation.current;
    setRead(null);
    setExportNotice('');
    const isCurrent = () => mounted.current && revision === generation.current;
    const context = captureRateContext(isCurrent);
    return () => {
      if (isCurrent() && (!context || isRateContextCurrent(context))) setRead({context,isCurrent});
    };
  };

  useEffect(() => {
    mounted.current = true;
    const invalidate = () => {
      generation.current += 1;
      setRead(null);
      setExportNotice('');
    };
    window.addEventListener('workos:organization-scope-switch-requested',invalidate);
    return () => {
      mounted.current = false;
      generation.current += 1;
      window.removeEventListener('workos:organization-scope-switch-requested',invalidate);
    };
  },[]);

  const allowed = Boolean(read && (isDemoFallbackAllowed()
    || read.context && isRateContextCurrent(read.context) && hasRatePermission('reports.export')));

  const runExport = async (makeCsv:()=>string) => {
    if (!read || !allowed || activeExport.current || key !== currentKey.current || !read.isCurrent()) return;
    const current = () => read.isCurrent() && key === currentKey.current;
    const context = read.context && {...read.context,isCurrent:current};
    activeExport.current = true;
    setExporting(true);
    setExportNotice('');
    try {
      if (isDemoFallbackAllowed() && !(await checkBackend())) {
        if (!current()) return;
        downloadCsvText(operationalRegisterFilename(register),makeCsv());
        adminService.logAction('Export',operationalRegisters[register],'Exported ' + rowIds.length + ' rows from current filter scope');
        return;
      }
      if (!context || !isRateContextCurrent(context) || !hasRatePermission('reports.export')) return;
      const file = await exportOperationalRegister(register,date,filters,rowIds,makeCsv(),context);
      if (file && isRateContextCurrent(context) && hasRatePermission('reports.export')) downloadCsvText(file.fileName,file.csv);
    } catch (error) {
      if (current() && (!context || isRateContextCurrent(context))) {
        setExportNotice(error instanceof ApiClientError && error.status === 409
          ? 'The register changed. Refresh the page before exporting.'
          : 'The export could not be confirmed. Check export history before retrying.');
      }
    } finally {
      activeExport.current = false;
      if (mounted.current) setExporting(false);
    }
  };

  return {beginRead,runExport,canExport:allowed && !exporting,exportNotice};
}
