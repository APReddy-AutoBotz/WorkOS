import {WorklogEntries} from '../components/WorklogEntries';
import type {TimeAddition} from '../components/AddWorkTime';
import {categoryContext} from '../../shared/work-category.mjs';
import {WorkspaceDepartureReview} from '../components/ui/WorkspaceDepartureReview';
import { UnsavedWorkReview } from '../components/UnsavedWorkReview';
import {WorkCategory} from '../components/WorkCategory';
import {WeeklyQuickEntry, type ReviewedEntry} from '../components/WeeklyQuickEntry';
import type {AssignedWork} from '../services/weeklyAssistant';
import {captureCategoryContext,workCategoryService,type CategoryDay} from '../services/workCategories';
import {WorkSourceIdentity} from '../components/WorkSourceIdentity';
import {normalizeWorkSourceIdentity,workSourceIdentityIsValid} from '../../shared/work-source-identity.mjs';
import {SubmissionDeadlinePreview} from '../components/SubmissionTiming';
import {WorkCaptureWarnings} from '../components/WorkCaptureWarnings';
import {WorkSubmissionHistory} from '../components/WorkSubmissionHistory';
import {MyTimesheetApprovalRecovery} from '../components/GovernedWorkApprovals';
import {workReferenceIsValid,normalizeWorkReference} from '../../shared/work-reference.mjs';
import {evidenceUrlIsValid,normalizeEvidenceUrl} from '../../shared/work-evidence.mjs';
import {canonicalHours,sumHours,compareHours} from '../../shared/work-hours.mjs';
import {hydrateWorkCaptureGrid,parseCaptureHourInput,canonicalCaptureHourInput,captureUtcDate,captureHeaderMonday,captureCellText,captureCellHours,captureCellPresent,setCaptureRowHours,patchVisibleCaptureRow,removeVisibleCaptureRow} from '../services/workCaptureGrid';
import type {TimesheetEntry,DuplicateEntryCheck,OvertimeWarning} from '../types';
import {getOrganizationScope,getToken,ApiClientError,resetBackendCheck} from '../services/apiClient';
import { TerminologyRevision } from '../config/RuntimeTerminology';
import { Fragment, startTransition, useCallback, useContext, useId, useState, useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { Link, useNavigate, useSearchParams, Navigate } from 'react-router-dom';
import { validCapabilityDate } from '../../shared/workforce-capabilities.mjs';
import { PageHeader } from '../components/ui/PageHeader';
import { Badge } from '../components/ui/Badge';
import { NoticeBanner } from '../components/ui/NoticeBanner';
import { cn } from '../lib/utils';
import { authService } from '../services/authService';
import {captureWorkCaptureContext,isWorkCaptureContextCurrent,workCaptureWorkspaceService,type WorkCaptureContext,type CaptureMode,type CaptureModesProjection} from '../services/workCaptureModes';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Plus,
  Save,
  Send,
  Trash2,
  MessageSquare,
  X,
  XCircle
} from 'lucide-react';
import { WorkType, WorkSubmissionAssurance as Assurance } from '../types';
import { WorkSubmissionAssurance } from '../components/WorkSubmissionAssurance';
import { isProjectAvailableForPlanning, overlapsDateRange } from '../services/calculations';

import { termTitle } from '../config/terminology';
const toIsoDate=captureUtcDate;
const shiftDate=(date:Date,days:number)=>{const next=new Date(date);next.setUTCDate(next.getUTCDate()+days);return next;};
// Preserve the existing Friday header identity. Saturday/Sunday belong to the
// following Friday's rolling seven-day header, not a new daily approval unit.
const getWeekStart=(date:Date)=>new Date(`${captureHeaderMonday(toIsoDate(date))}T00:00:00Z`);
const getWeekEnding=(weekStart:Date)=>toIsoDate(shiftDate(weekStart,4));
const allDays=['Saturday','Sunday','Monday','Tuesday','Wednesday','Thursday','Friday'];
const reviewDate = new Intl.DateTimeFormat('en-GB',{weekday:'long',day:'numeric',month:'short',timeZone:'UTC'});
const hasEntryDetails = (row: any, index: number) => Boolean(
  row.evidenceUrls?.[index] || row.workReferences?.[index] || row.sourceIdentities?.[index] || row.categoryCodes?.[index]
);
const WorkReference=({value}:{value?:string|null})=>value?<span className="block text-xs text-body break-words">Reference: {value}</span>:null;
const EvidenceLink=({value}:{value?:string|null})=>{
  if(!value)return null;
  if(!evidenceUrlIsValid(value))return <span>Invalid evidence URL</span>;
  return <a href={normalizeEvidenceUrl(value)!} target="_blank" rel="noopener noreferrer" className="text-primary underline text-xs">Open evidence</a>;
};

const currentOwner = () => {
  const user = authService.getCurrentUser();
  const scope = getOrganizationScope();
  return JSON.stringify([user?.id, user?.role, getToken(), scope?.organizationId, scope?.legalEntityId]);
};

export const MyTimesheet = ({initialLayout = 'compact'}: {initialLayout?: 'compact' | 'detailed'}) => {
  const [detailed,setDetailed] = useState(initialLayout === 'detailed');
  useContext(TerminologyRevision);
  const [params] = useSearchParams();
  const savedWeek = params.get('savedWeek');
  if (savedWeek !== null && (!validCapabilityDate(savedWeek) || new Date(`${savedWeek}T00:00:00Z`).getUTCDay() !== 5)) {
    return <p role="alert">Invalid saved timesheet week. <Link to="/timesheets">Open current week</Link></p>;
  }
  return <Fragment key={savedWeek ?? 'current'}><TimesheetWeek layout={{detailed,setDetailed}} savedWeek={savedWeek} /></Fragment>;
};

type EditorLayout = {detailed:boolean;setDetailed:(value:boolean)=>void};
const TimesheetWeek = ({savedWeek,layout}: {savedWeek: string | null;layout:EditorLayout}) => {
  const [currentWeek, setCurrentWeek] = useState(() => getWeekStart(savedWeek ? new Date(`${savedWeek}T00:00:00Z`) : new Date()));
  const owner = currentOwner();
  const aligned = useRef(savedWeek !== null);
  const [visit, setVisit] = useState(0);
  // History can return before React unmounts this route. Always retire the discarded editor.
  const retire = () => startTransition(() => setVisit(value => value + 1));
  return <Fragment key={`${owner}:${toIsoDate(currentWeek)}:${visit}`}><TimesheetEditor layout={layout} onDeparture={retire} aligned={aligned} owner={owner} savedWeek={savedWeek} currentWeek={currentWeek} setCurrentWeek={setCurrentWeek} /></Fragment>;
};

const TimesheetEditor = ({owner, savedWeek, currentWeek, setCurrentWeek, aligned, onDeparture, layout}: {
  layout: EditorLayout;
  onDeparture: () => void;
  aligned: {current: boolean}; owner: string; savedWeek: string | null; currentWeek: Date; setCurrentWeek: Dispatch<SetStateAction<Date>>;
}) => {
  const navigate = useNavigate();
  const user = authService.getCurrentUser();
  const [params] = useSearchParams();
  const teamsPreview = params.get("teamsPreview");
  const currentWeekKey = toIsoDate(currentWeek);
  const currentUserId = user?.id;
  const [serverDate,setServerDate]=useState(new Date().toISOString().slice(0,10));
  const today=new Date(`${serverDate}T00:00:00Z`);
  const currentSystemWeek = getWeekStart(today);
  const gridStart=toIsoDate(shiftDate(currentWeek,-2));
  const [modes,setModes]=useState<CaptureModesProjection|null>(null);
  const [mode,setMode]=useState<CaptureMode|null>(null),[dailyIndex,setDailyIndex]=useState(2);
  const [writeToken,setWriteToken]=useState<string|null>(null);
  const [loadedOwner,setLoadedOwner]=useState<WorkCaptureContext|null>(null);
  const loadedContext=useRef<WorkCaptureContext|null>(null),blocked=useRef(false);
  const [status, setStatus] = useState<'Draft' | 'Submitted' | 'Approved' | 'Rejected'>('Draft');
  const readOnlyWeek = status === 'Submitted' || status === 'Approved';
  const detailed = !readOnlyWeek && (layout.detailed || !!teamsPreview || status === 'Rejected');
  const visibleIndices=mode==='daily'?[dailyIndex]:detailed?[2,3,4,5,6]:[0,1,2,3,4,5,6];
  const isFutureWeek = currentWeek > currentSystemWeek;

  const [captureWarnings,setCaptureWarnings]=useState<OvertimeWarning[]|undefined>();
  const [historyHeader,setHistoryHeader]=useState<string|undefined>();
  const [duplicateEntryCheck,setDuplicateEntryCheck]=useState<DuplicateEntryCheck|undefined>();
  const [workAssurance, setWorkAssurance] = useState<Assurance | undefined>();
  const [rows, setRows] = useState<any[]>([]);
  const gridId = useId();
  const hoursId = (rowIndex: number, day: number) => `${gridId}-hours-${rowIndex}-${day}`;
  const savedRows = useRef(rows);
  const [departure, setDeparture] = useState<-7 | 0 | 7 | null>(null);
  const loadRows = (next: typeof rows) => {
    savedRows.current = next;
    setRows(next);
    setDeparture(null);
  };
  const [hourDrafts,setHourDrafts]=useState<Record<string,string>>({});
  const hasInvalidHours=rows.some(row=>row.hours.some((_,index)=>{
    const raw=hourDrafts[`${row.id}:${index}`];return raw!==undefined&&parseCaptureHourInput(raw)===null;
  }));
  const hasInvalidSource=rows.some(row=>row.sourceIdentities?.some(value=>!workSourceIdentityIsValid(value)));
  const hasInvalidReference=rows.some(row=>row.workReferences?.some(value=>!workReferenceIsValid(value)));
  const hasInvalidEvidence=rows.some(row=>row.evidenceUrls?.some(value=>!evidenceUrlIsValid(value)));
  // A comment alone does not create an entry in the save payload. Point to
  // the affected date even when a different day is currently being edited.
  const unlinkedRemarkDay = allDays.findIndex((_, index) => rows.some(row =>
    row.remarks[index] && !hasEntryDetails(row, index) && compareHours(captureCellHours(row, index, hourDrafts), '0') === 0
  ));
  const unlinkedRemark = unlinkedRemarkDay < 0 ? null : toIsoDate(shiftDate(currentWeek, unlinkedRemarkDay - 2));
  const [preservedEntries,setPreservedEntries]=useState<TimesheetEntry[]>([]);
  const [categoryDays,setCategoryDays]=useState<CategoryDay[]>([]);
  const [loaded,setLoaded]=useState(false);
  const [saving,setSaving]=useState(false);
  const savePending=useRef(false),generation=useRef(0),mounted=useRef(true);
  const ownsView=()=>mounted.current&&currentOwner()===owner;
  const [scopeRevision,setScopeRevision]=useState(0);
  const blockWork=()=>{
    blocked.current=true;++generation.current;loadedContext.current=null;
    setCategoryDays([]);setLoaded(false);setLoadedOwner(null);loadRows([]);setHourDrafts({});setPreservedEntries([]);setActiveRemark(null);
    setStatus('Draft');setWorkAssurance(undefined);setDuplicateEntryCheck(undefined);setHistoryHeader(undefined);setCaptureWarnings(undefined);setRejectionNote(undefined);setAssignedProjects([]);setModes(null);setMode(null);setWriteToken(null);
    setNotice({type:'warning',message:'Access or scope changed. Reload work explicitly for the selected legal entity.'});
  };
  useEffect(()=>{
    mounted.current=true;
    const changed=()=>blockWork();
    const check=()=>{if(loadedContext.current&&!isWorkCaptureContextCurrent(loadedContext.current))blockWork();};
    window.addEventListener('workos:organization-scope-switch-requested',changed);
    window.addEventListener('workos:organization-scope-changed',changed);window.addEventListener('storage',check);window.addEventListener('focus',check);
    return()=>{mounted.current=false;++generation.current;window.removeEventListener('workos:organization-scope-switch-requested',changed);window.removeEventListener('workos:organization-scope-changed',changed);window.removeEventListener('storage',check);window.removeEventListener('focus',check);};
  },[]);
  const [assignedProjects, setAssignedProjects] = useState<AssignedWork[]>([]);
  const [lastNotice, setNotice] = useState<{ type: 'success' | 'warning' | 'danger'; message: string; writeConflict?: boolean; routingRefused?: boolean } | null>(null);
  // Only the exact rows acknowledged by this save can carry its confirmation.
  // Invalid hour text lives outside the rows and must also retire that feedback.
  const draftSaved = lastNotice?.type === 'success' && status === 'Draft';
  const confirmedDraft = draftSaved && loaded && !saving && rows === savedRows.current && !hasInvalidHours;
  const notice = draftSaved && (!confirmedDraft || !detailed) ? null : lastNotice;
  const noticeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (notice?.routingRefused) noticeRef.current?.scrollIntoView({block:'nearest'});
  }, [notice]);

  const [rejectionNote, setRejectionNote] = useState<string | undefined>(undefined);

  useEffect(() => {
    if(!user||blocked.current)return;
    const request=++generation.current;let cancelled=false;
    const context=captureWorkCaptureContext(()=>!cancelled&&request===generation.current&&ownsView());
    setLoaded(false);setLoadedOwner(null);loadedContext.current=null;loadRows([]);setPreservedEntries([]);setHourDrafts({});setNotice(null);setActiveRemark(null);
    setStatus('Draft');setWorkAssurance(undefined);setDuplicateEntryCheck(undefined);setHistoryHeader(undefined);setCaptureWarnings(undefined);setRejectionNote(undefined);setAssignedProjects([]);setModes(null);setMode(null);setWriteToken(null);
    const categoryOwner=captureCategoryContext('capture',()=>!cancelled&&request===generation.current&&ownsView());
    setCategoryDays([]);
    // One deadline for all reads that must agree before the week is editable.
    // Retire this load even if a late response ignores cancellation.
    const controller = new AbortController();
    const deadline = window.setTimeout(() => {
      cancelled = true;
      controller.abort();
      if (request === generation.current && ownsView()) {
        setNotice({type:'danger', message:'Loading this week took too long. Choose Reload work to try again.'});
      }
    }, 12_000);
    Promise.all([
      workCaptureWorkspaceService.get(context, controller.signal),
      workCategoryService.options(gridStart, getWeekEnding(currentWeek), categoryOwner, controller.signal),
    ]).then(([{projects,allocations,timesheets,modes:projection},categories])=>{
      if(cancelled||request!==generation.current||!ownsView())return;
      if(!context||!isWorkCaptureContextCurrent(context)){blockWork();return;}
      setCategoryDays(categories);setServerDate(projection.serverDate);
      if(!aligned.current){
        aligned.current=true;const system=getWeekStart(new Date(`${projection.serverDate}T00:00:00Z`));
        if(toIsoDate(system)!==currentWeekKey){setCurrentWeek(system);return;}
      }
      const weekEnding=getWeekEnding(currentWeek);
      const assigned=allocations.filter(a=>{
        const project=projects.find(p=>p.id===a.projectId);
        return a.employeeId===user.id&&a.status==='Active'&&project&&isProjectAvailableForPlanning(project,gridStart,weekEnding)
          &&overlapsDateRange(a.startDate,a.endDate,gridStart,weekEnding);
      }).map(a=>{
        const project = projects.find(p=>p.id===a.projectId)!;
        return {id:a.projectId,name:project.name,code:project.projectCode,billable:project.billable && a.billable,
          startsOn:a.startDate > project.startDate ? a.startDate : project.startDate,
          endsOn:a.endDate < project.endDate ? a.endDate : project.endDate};
      });
      setAssignedProjects(assigned);setModes(projection);setMode(previous=>{
        if (previous && projection.enabledModes.includes(previous)) return previous;
        if (!detailed && projection.enabledModes.includes('daily')) return 'daily';
        return projection.enabledModes[0] || null;
      });
      setDailyIndex(Math.max(0,Math.min(6,Math.floor((Date.parse(projection.serverDate+'T00:00:00Z')-Date.parse(gridStart+'T00:00:00Z'))/86400000))));
      const existing=timesheets.find(t=>t.employeeId===user.id&&t.weekEnding===weekEnding);
      if (savedWeek === weekEnding && !existing) {
        setNotice({type:'warning', message:'This saved timesheet is unavailable in your current workspace.'});
        return;
      }
      if(existing){
        const hydrated=hydrateWorkCaptureGrid(existing.entries,gridStart,7);loadRows(hydrated.rows);setPreservedEntries(hydrated.preservedEntries);
        setStatus(existing.status);setWriteToken(existing.writeToken!);setWorkAssurance(existing.workAssurance);setDuplicateEntryCheck(existing.duplicateEntryCheck);setHistoryHeader(existing.id);setCaptureWarnings(existing.captureWarnings);setRejectionNote(existing.rejectionNote||existing.rejectionReason);
      }else{
        const first=assigned[0];loadRows(first?[{id:crypto.randomUUID(),workType:'Project Work',category:'',clientName:'',projectId:first.id,projectName:first.name,
          hours:Array(7).fill(0),exactHours:Array(7).fill('0'),remarks:Array(7).fill(''),evidenceUrls:Array(7).fill(null),workReferences:Array(7).fill(null),rowRemark:'',billable:true}]:[]);
        setStatus('Draft');setWriteToken(null);setWorkAssurance(undefined);setDuplicateEntryCheck(undefined);setHistoryHeader(undefined);setCaptureWarnings(undefined);setRejectionNote(undefined);
      }
      loadedContext.current=context;setLoadedOwner(context);setLoaded(true);
    }).catch(() => {
      controller.abort();
      if (!cancelled && request === generation.current && ownsView()) {
        setNotice({type:'danger',message:'Work could not be loaded. Reload before editing.'});
      }
    }).finally(() => window.clearTimeout(deadline));
    return () => {
      cancelled = true;
      window.clearTimeout(deadline);
      controller.abort();
    };
  },[currentUserId,currentWeekKey,scopeRevision,user?.role]);
  const reloadWork=()=>{
    resetBackendCheck();
    blocked.current=false;
    ++generation.current;
    setLoaded(false);
    setLoadedOwner(null);
    setActiveRemark(null);
    setScopeRevision(value=>value+1);
  };
  const editable=()=>ownsView()&&loaded&&!saving&&!savePending.current&&['Draft','Rejected'].includes(status)&&Boolean(mode&&loadedOwner&&isWorkCaptureContextCurrent(loadedOwner));
  const patchRow=(rowId:string,patch:Record<string,unknown>)=>{
    if(!editable()||visibleIndices.some(index=>rows.find(row=>row.id===rowId)?.sourceIdentityRecorded?.[index]))return;const next=patchVisibleCaptureRow(rows,hourDrafts,rowId,visibleIndices,patch,crypto.randomUUID());setRows(next.rows);setHourDrafts(next.drafts);
  };

  const changeWeek=(days:number)=>{
    if(!ownsView())return;
    aligned.current=true;
    ++generation.current;loadedContext.current=null;setLoaded(false);setLoadedOwner(null);setActiveRemark(null);
    setStatus('Draft');setWorkAssurance(undefined);setDuplicateEntryCheck(undefined);setHistoryHeader(undefined);setCaptureWarnings(undefined);setRejectionNote(undefined);setAssignedProjects([]);setModes(null);setMode(null);setWriteToken(null);
    setCurrentWeek(previous=>shiftDate(previous,days));
  };

  // Only compare immutable, full-week rows on departure. Invalid text lives
  // outside the rows so the last valid exact quantity can still be displayed.
  const hasEdits = useCallback(() => hasInvalidHours ||
    (rows !== savedRows.current && JSON.stringify(rows) !== JSON.stringify(savedRows.current)),
  [rows, hasInvalidHours]);
  const savingEdits = saving && hasEdits();
  const canHaveEdits = Boolean(loadedOwner && (status === 'Draft' || status === 'Rejected') &&
    (rows !== savedRows.current || hasInvalidHours));
  const reviewCurrentWeek = () => {
    const context = loadedContext.current;
    if (!mounted.current || !context || context !== loadedOwner || blocked.current) return false;
    if (!ownsView() || !isWorkCaptureContextCurrent(context)) {
      blockWork();
      return false;
    }
    return hasEdits();
  };

  useEffect(() => {
    if (!canHaveEdits || !loadedOwner) return;
    // Keep conflicted edits protected even when the editor requires a reload.
    const confirmExit = (event: BeforeUnloadEvent) => {
      if (!isWorkCaptureContextCurrent(loadedOwner) || !hasEdits()) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', confirmExit);
    return () => window.removeEventListener('beforeunload', confirmExit);
  }, [loadedOwner, canHaveEdits, hasEdits]);

  const requestNavigation = (days: -7 | 0 | 7, discard = false) => {
    const context = loadedContext.current;
    if (!ownsView() || (context && !isWorkCaptureContextCurrent(context))) {
      blockWork();
      return;
    }
    if (discard && (!context || blocked.current || savePending.current)) return;
    if (!discard && context && (status === 'Draft' || status === 'Rejected')) {
      if (hasEdits()) {
        if (!savePending.current) setDeparture(days);
        return;
      }
    }
    setDeparture(null);
    if (days === 0) reloadWork();
    else changeWeek(days);
  };

  const persistTimesheet = async (nextStatus: 'Draft' | 'Submitted') => {
    if (!user||!editable()||unlinkedRemark||hasInvalidHours||hasInvalidEvidence||hasInvalidReference||hasInvalidSource||!mode||!loadedOwner) return;
    const owner=generation.current,context=loadedOwner;
    const current=()=>ownsView()&&owner===generation.current&&isWorkCaptureContextCurrent(context);
    savePending.current=true;setSaving(true);setActiveRemark(null);
    try{
    const weekEnding = getWeekEnding(currentWeek);
    if (isFutureWeek||(nextStatus==='Submitted'&&weekEnding>serverDate)) {
      setNotice({ type: 'warning', message: 'Future week timesheets cannot be saved or submitted.' });
      return;
    }
    let systemSettings;
    try{systemSettings=await workCaptureWorkspaceService.submissionSettings(context);}catch{if(current())setNotice({type:'danger',message:'Submission settings could not be loaded. No save was sent.'});return;}
    if(!current())return;
    if (nextStatus === 'Submitted' && user.role === 'Admin' && !systemSettings.demoSubmissionMode) {
      setNotice({ type: 'warning', message: "Self-submission is disabled for Admins." });
      return;
    }

    const hasFutureHours=rows.some(row=>row.hours.some((_:number,index:number)=>
      compareHours(captureCellHours(row,index,hourDrafts),'0')>0&&toIsoDate(shiftDate(currentWeek,index-2))>serverDate))
      ||preservedEntries.some(entry=>entry.date>serverDate);
    if(hasFutureHours){setNotice({type:'warning',message:'Future-dated work cannot be saved or submitted.'});return;}

    // Validation: Client Misc Task requires remarks
    const missingRemarks = rows.some(row =>
      row.workType === 'Client Misc Task' &&
      row.hours.some((h: number, i: number) => {const quantity=canonicalCaptureHourInput(hourDrafts[`${row.id}:${i}`]??row.exactHours?.[i]??String(h));return quantity!==null&&compareHours(quantity,'0')>0&&!row.remarks[i];})
    );

    if (nextStatus === 'Submitted' && missingRemarks) {
      setNotice({
        type: 'danger',
        message: "Submission blocked: remarks are mandatory for all 'Client Misc Task' entries with hours.",
      });
      return;
    }

    // Flatten rows to entries
    const entries: any[] = preservedEntries.map(entry=>({...entry,hours:entry.hoursExact??entry.hours,status:nextStatus}));
    rows.forEach(row => {
      row.hours.forEach((h: number, i: number) => {
        const quantity=canonicalCaptureHourInput(hourDrafts[`${row.id}:${i}`]??row.exactHours?.[i]??String(h));
        if (quantity!==null&&(compareHours(quantity,'0')>0||hasEntryDetails(row,i))) {
          const d = shiftDate(currentWeek,i-2);
          entries.push({
            id: Math.random().toString(),
            employeeId: user.id,
            projectId: row.projectId,
            projectName: row.projectName,
            workType: row.workType,
            clientName: row.clientName,
            category: row.categoryLabels?.[i]??row.category,
            categoryCode:row.categoryCodes?.[i]??null,
            categoryReference:row.categoryReferences?.[i]??null,
            date: toIsoDate(d),
            hours: quantity,
            remark: row.remarks[i],
            evidenceUrl: normalizeEvidenceUrl(row.evidenceUrls?.[i]??null),
            workReference: normalizeWorkReference(row.workReferences?.[i]??null),
            sourceIdentity:normalizeWorkSourceIdentity(row.sourceIdentities?.[i]??null),
            status: nextStatus,
            billable: row.billables?.[i]??row.billable,
            weekEnding
          });
        }
      });
    });

    if(!current())return;
    try {
      const saved=await workCaptureWorkspaceService.save({employeeId:user.id,weekEnding,status:nextStatus,entries},
        {writeToken,mode,modePolicyId:modes?.latestId||null},context);
      if(!current())return;
      setWriteToken(saved.writeToken);setStatus(nextStatus);setWorkAssurance(saved.workAssurance);setDuplicateEntryCheck(saved.duplicateEntryCheck);setHistoryHeader(saved.timesheetId);setCaptureWarnings(saved.captureWarnings);
      loadRows(rows.map(row=>({...row,categoryReferences:row.hours.map((_:number,index:number)=>saved.categoryEvidence.find(e=>e.date===toIsoDate(shiftDate(currentWeek,index-2))&&e.code===row.categoryCodes?.[index])?.reference??row.categoryReferences?.[index]??null),sourceIdentityRecorded:row.hours.map((_:number,index:number)=>Boolean(row.sourceIdentities?.[index]))})));
      setRejectionNote(undefined);
      setNotice({
        type: 'success',
        message: nextStatus === 'Submitted' ? 'Timesheet submitted for review.' : 'Draft timesheet saved.',
      });
    } catch (error) {
      if(!current())return;
      // These two refusals roll back submission. A draft still uses the loaded write token.
      if (nextStatus === 'Submitted' && error instanceof ApiClientError && error.status === 409 &&
          (error.code === 'WORK_APPROVAL_ACTOR_UNAVAILABLE' || error.code === 'WORK_APPROVAL_RELATIONSHIP_UNAVAILABLE')) {
        setNotice({
          type: 'warning', routingRefused: true,
          message: 'This week could not be sent for approval. Choose Save Draft to keep your changes. Ask an administrator to check the approval route before you submit again.',
        });
        return;
      }
      const rejected=error instanceof ApiClientError&&([400,422].includes(error.status)||(error.status===409&&error.code?.startsWith('WORK_SOURCE_')));
      if(!rejected)setLoaded(false);
      if (error instanceof ApiClientError && error.status === 409 && error.code === 'WORK_CAPTURE_WRITE_CONFLICT') {
        setNotice({
          type: 'warning', writeConflict: true,
          message: 'Work changed since it was loaded. Your changes were not saved. Review your local entries before you reload the latest week.',
        });
        return;
      }
      setNotice({
        type: 'danger',
        message: (error instanceof Error ? error.message : 'Timesheet could not be saved.')+(rejected?'':' Reload work before trying again.'),
      });
    }
    } finally {
      savePending.current=false;
      if(ownsView()) {
        if(!current())blockWork();
        setSaving(false);
      }
    }
  };

  const handleSubmit = () => {
    persistTimesheet('Submitted');
  };

  const handleSaveDraft = () => {
    persistTimesheet('Draft');
  };

  const [activeRemark, setActiveRemark] = useState<{rowId: string, dayIdx: number} | null>(null);

  const remarkDialog = useRef<HTMLDialogElement>(null);
  const remarkTrigger = useRef<HTMLButtonElement>(null);
  const remarkRow = rows.find(row => row.id === activeRemark?.rowId);
  const closeRemark = () => {
    remarkDialog.current?.close();
    setActiveRemark(null);
    remarkTrigger.current?.focus();
  };
  useEffect(() => {
    const dialog = remarkDialog.current;
    if (!activeRemark || !dialog) return;
    dialog.showModal();
    dialog.querySelector('textarea')?.focus();
    return () => dialog.close();
  }, [activeRemark]);

  const days=visibleIndices.map(index=>allDays[index]);
  const dates=visibleIndices.map(index=>shiftDate(currentWeek,index-2).toLocaleDateString('en-GB',{day:'2-digit',month:'short',timeZone:'UTC'}));
  const weekLabel=`${toIsoDate(shiftDate(currentWeek,-2))} - ${getWeekEnding(currentWeek)}`;
  const visibleRows=rows.filter(row=>visibleIndices.some(index=>captureCellPresent(row,index,hourDrafts))||!row.hours.some((_:number,index:number)=>captureCellPresent(row,index,hourDrafts)));
  const correctionTargets = loaded && status === 'Rejected' && mode
    ? visibleIndices.flatMap((day, position) => visibleRows.flatMap((row, rowIndex) => {
        if (!captureCellPresent(row, day, hourDrafts)) return [];
        const label = row.workType === 'Project Work'
          ? row.projectName || assignedProjects.find(project => project.id === row.projectId)?.name || termTitle('project')
          : [row.clientName, row.category].filter(Boolean).join(' · ') || row.workType;
        const hours = canonicalCaptureHourInput(captureCellText(row, day, hourDrafts));
        return [{id: hoursId(rowIndex, day), day: allDays[day], date: dates[position], label, rowIndex, hours}];
      }))
    : [];
  const focusHours = (id: string) => {
    if (!editable()) return;
    const input = document.getElementById(id);
    input?.focus({preventScroll: true});
    input?.scrollIntoView({block: 'center', inline: 'nearest'});
  };
  const hiddenCells=rows.flatMap(row=>row.hours.map((_:number,index:number)=>({row,index})).filter(({index})=>!visibleIndices.includes(index)&&captureCellPresent(row,index,hourDrafts)));

  const updateHours = (rowId: string, dayIdx: number, val: string) => {
    if (!editable()||rows.find(row=>row.id===rowId)?.sourceIdentityRecorded?.[dayIdx]) return;
    setHourDrafts(previous=>({...previous,[`${rowId}:${dayIdx}`]:val}));
    const num = parseCaptureHourInput(val);
    if(num===null)return; // Invalid text stays visible and cannot be saved.
    setRows(rows.map(row=>row.id===rowId?setCaptureRowHours(row,dayIdx,val):row));
  };

  const updateSource=(rowId:string,dayIdx:number,field:'namespace'|'externalId',value:string)=>{
    if(!editable()||rows.find(row=>row.id===rowId)?.sourceIdentityRecorded?.[dayIdx])return;
    setRows(rows.map(row=>{if(row.id!==rowId)return row;const next={namespace:row.sourceIdentities?.[dayIdx]?.namespace??'',externalId:row.sourceIdentities?.[dayIdx]?.externalId??'',[field]:value};return {...row,sourceIdentities:row.hours.map((_:number,index:number)=>index===dayIdx?(!next.namespace&&!next.externalId?null:next):row.sourceIdentities?.[index]??null)};}));
  };
  const updateReference=(rowId:string,dayIdx:number,value:string)=>{
    if(!editable()||rows.find(row=>row.id===rowId)?.sourceIdentityRecorded?.[dayIdx])return;
    setRows(rows.map(row=>row.id===rowId?{...row,workReferences:row.hours.map((_:number,index:number)=>index===dayIdx?value:row.workReferences?.[index]??null)}:row));
  };
  const updateEvidence = (rowId:string,dayIdx:number,value:string)=>{
    if(!editable()||rows.find(row=>row.id===rowId)?.sourceIdentityRecorded?.[dayIdx])return;
    setRows(rows.map(row=>row.id===rowId?{...row,evidenceUrls:row.hours.map((_:number,index:number)=>index===dayIdx?value:row.evidenceUrls?.[index]??null)}:row));
  };

  const updateRemark = (rowId: string, dayIdx: number, val: string) => {
    if (!editable()||rows.find(row=>row.id===rowId)?.sourceIdentityRecorded?.[dayIdx]) return;
    setRows(rows.map(r => r.id === rowId ? {
      ...r,
      remarks: r.remarks.map((rm: string, i: number) => i === dayIdx ? val : rm)
    } : r));
  };

  const emptyRow = (type: WorkType, firstProject?: AssignedWork) => ({
      id: crypto.randomUUID(),
      workType: type,
      category: '',
      clientName: '',
      projectId: type === 'Project Work' ? firstProject?.id || '' : undefined,
      projectName: type === 'Project Work' ? firstProject?.name : undefined,
      hours: Array(7).fill(0), exactHours:Array(7).fill('0'),
      remarks: Array(7).fill(''), evidenceUrls:Array(7).fill(null),workReferences:Array(7).fill(null),
      rowRemark: '',
      billable: type==='Project Work'
    });
  const addRow = (type: WorkType = 'Project Work') => {
    if (editable()) setRows([...rows, emptyRow(type, assignedProjects[0])]);
  };
  const addTime = ({target,items,client,note,reference}:TimeAddition) => {
    if (!editable() || items.some(item=>!visibleIndices.includes(item.day))) return;
    const project=assignedProjects.find(p=>p.id===target.projectId);
    if (target.type==='Project Work' && !project) return;
    let next=rows;
    const drafts={...hourDrafts};
    let fresh:any = emptyRow(target.type,project);
    fresh.clientName=client;
    fresh.categoryCodes=Array(7).fill(null);
    fresh.categoryLabels=Array(7).fill(null);
    fresh.billables=Array(7).fill(null);
    let appended=false;
    for (const {day,hours,category,billable} of items) {
      // Merge only an unambiguous match with the same evidence. Never overwrite
      // a recorded source or fold a different category into an existing entry.
      const matches=next.filter(row=>row.workType===target.type && (row.projectId||'')===(project?.id||'')
        && (row.clientName||'')===client && (row.categoryCodes?.[day]??null)===(category?.code??null)
        && (row.billables?.[day]??row.billable)===billable && (row.remarks[day]||'')===note
        && (row.workReferences?.[day]||'')===reference && !row.evidenceUrls?.[day]
        && !row.sourceIdentities?.[day] && !row.sourceIdentityRecorded?.[day]
        && captureCellPresent(row,day,drafts));
      if (matches.length===1) {
        const row=matches[0];
        const total=sumHours([captureCellHours(row,day,drafts),hours]);
        next=next.map(r=>r===row?setCaptureRowHours(r,day,total):r);
        delete drafts[row.id+':'+day];
      } else {
        fresh=setCaptureRowHours(fresh,day,hours);
        fresh.categoryCodes[day]=category?.code??null;
        fresh.categoryLabels[day]=category?.label??null;
        fresh.billables[day]=billable;
        fresh.remarks[day]=note;
        fresh.workReferences[day]=reference||null;
        appended=true;
      }
    }
    setRows(appended?[...next,fresh]:next);
    setHourDrafts(drafts);
    setNotice(null);
  };
  const quickReview = useRef<HTMLElement>(null);
  const showPreviewDay = (day: number) => {
    if (!teamsPreview || !editable() || !modes?.enabledModes.includes('daily') ||
        !Number.isInteger(day) || day < 0 || day > 6 || toIsoDate(shiftDate(currentWeek,day-2)) > serverDate) return;
    // Keep keyboard focus here as the editor rechecks the link for the newly visible date.
    quickReview.current?.focus();
    setActiveRemark(null);
    setMode('daily');
    setDailyIndex(day);
  };

  const applyQuickEntries = (items: ReviewedEntry[]) => {
    if (!editable() || isFutureWeek || hasInvalidHours) return;
    const additions = items.map(({day,project,hours,reference,category}) => {
      const row = emptyRow(project ? 'Project Work' : 'Non-client Work', project ?? undefined);
      row.workReferences[day] = reference;
      row.billable = category?.billability !== 'non_billable' && !!project?.billable;
      return setCaptureRowHours({...row,
        categoryCodes: row.hours.map((_,i) => i === day ? category?.code ?? null : null),
        categoryLabels: row.hours.map((_,i) => i === day ? category?.label ?? null : null),
      }, day, hours);
    });
    setRows([...rows,...additions]);
  };

  const removeRow = (id: string) => {
    if (!editable()||visibleIndices.some(index=>rows.find(row=>row.id===id)?.sourceIdentityRecorded?.[index])) return;
    const next=removeVisibleCaptureRow(rows,hourDrafts,id,visibleIndices);setRows(next.rows);setHourDrafts(next.drafts);
  };

  const rowTotal=(row:any)=>sumHours(row.hours.map((_:number,index:number)=>captureCellHours(row,index,hourDrafts)));
  const totalHours=sumHours([...preservedEntries.map(entry=>entry.hoursExact??entry.hours),...rows.map(rowTotal)]);
  const projectHours=sumHours([...preservedEntries.filter(entry=>entry.workType==='Project Work').map(entry=>entry.hoursExact??entry.hours),...rows.filter(row=>row.workType==='Project Work').map(rowTotal)]);
  const miscHours=sumHours([...preservedEntries.filter(entry=>entry.workType==='Client Misc Task').map(entry=>entry.hoursExact??entry.hours),...rows.filter(row=>row.workType==='Client Misc Task').map(rowTotal)]);

  const workTypes: WorkType[] = [
    'Project Work',
    'Client Misc Task',
    'Non-client Work'
  ];

  const nonClientHours = sumHours([
    ...preservedEntries.filter(entry => entry.workType === 'Non-client Work').map(entry => entry.hoursExact ?? entry.hours),
    ...rows.filter(row => row.workType === 'Non-client Work').map(rowTotal),
  ]);
  const dayTotals = allDays.map((_,i)=>sumHours([
    ...rows.map(row=>captureCellHours(row,i,hourDrafts)),
    ...preservedEntries.filter(entry=>entry.date===categoryDays[i]?.date).map(entry=>entry.hoursExact??entry.hours)
  ]));
  const canSave = !isFutureWeek && editable() && !unlinkedRemark && !hasInvalidHours && !hasInvalidEvidence && !hasInvalidReference && !hasInvalidSource;
  const weeklyHours = (
    <dl aria-label="Weekly hours" className="entry-weekly-hours">
      {[
        ['Total hours', totalHours],
        [termTitle('project') + ' work', projectHours],
        ['Client misc tasks', miscHours],
        ['Non-client work', nonClientHours],
      ].map(([label, hours]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{canonicalHours(hours)}h</dd>
        </div>
      ))}
    </dl>
  );
  const reviewDays = loaded && readOnlyWeek ? categoryDays.map(({date},i)=>({
    date, i, entries: rows.filter(row=>captureCellPresent(row,i,hourDrafts)),
  })) : [];
  const otherDays = reviewDays.filter(day=>!day.entries.length);
  const weekDetails = loaded && readOnlyWeek ? (
    <details className="border-t border-border-light [overflow-wrap:anywhere]">
      <summary className="cursor-pointer px-4 py-3 font-semibold text-primary-strong focus-visible:outline-2 focus-visible:-outline-offset-2">Week details</summary>
      <section aria-label="Daily hours">
        {reviewDays.filter(day=>day.entries.length).map(({date,i,entries})=>(
          <section key={date} aria-label={date}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-y border-border-light bg-bg-secondary px-4 py-2">
              <h3 className="font-semibold text-primary-strong"><time dateTime={date}>{reviewDate.format(new Date(date))}</time></h3>
              <strong className="ms-auto tabular-nums text-heading">{dayTotals[i]}h</strong>
            </div>
            <div className="divide-y divide-border-light px-4">
              {entries.map((row,index)=>{
                const activity = row.categoryLabels?.[i] || row.category;
                const name = row.projectName || assignedProjects.find(project=>project.id===row.projectId)?.name || row.clientName || activity || row.workType;
                return <article key={row.id} className="py-3">
                  <div className="flex flex-wrap justify-between gap-x-4 font-semibold text-heading">
                    <h4>{name}</h4>
                    <strong className="ms-auto tabular-nums">{captureCellHours(row,i,hourDrafts)}h</strong>
                  </div>
                  {activity && activity!==name && <p>{activity}</p>}
                  {row.workType==='Project Work' && <p className="text-xs font-medium text-primary-strong">
                    {(row.billables?.[i]??row.billable) ? 'Billing requested' : 'No billing requested'}
                  </p>}
                  {row.remarks[i] && <p className="my-1 whitespace-pre-wrap">{row.remarks[i]}</p>}
                  <WorkReference value={row.workReferences?.[i]}/>
                  <EvidenceLink value={row.evidenceUrls?.[i]}/>
                  <WorkSourceIdentity value={row.sourceIdentities?.[i]}/>
                  {row.categoryReferences?.[i] ?
                    <details className="text-sm">
                      <summary className="min-h-11 cursor-pointer content-center font-medium text-primary-strong">
                        Category details<span className="sr-only"> for {name}, {allDays[i]}, entry {index+1}</span>
                      </summary>
                      <WorkCategory value={row.categoryReferences[i]} code={row.categoryCodes?.[i]} readOnly/>
                    </details> :
                    <WorkCategory code={row.categoryCodes?.[i]} readOnly/>}
                </article>;
              })}
            </div>
          </section>
        ))}
        {otherDays.length>0 && <div className="flex flex-wrap gap-x-6 gap-y-2 border-t border-border-light px-4 py-3 text-sm">
          {otherDays.map(({date,i})=><div key={date} className="flex max-w-full flex-wrap gap-x-2">
            <time dateTime={date}>{reviewDate.format(new Date(date))}</time>
            <strong className="tabular-nums text-heading">{dayTotals[i]}h</strong>
          </div>)}
        </div>}
      </section>
      {weeklyHours}
    </details>
  ) : null;
  const weekOpen = getWeekEnding(currentWeek) > serverDate;
  // A version conflict leaves the tab's draft available for review only.
  // Uncertain saves and access failures must never open this view.
  const reviewConflict = Boolean(!loaded && notice?.writeConflict && !readOnlyWeek &&
    loadedOwner && loadedContext.current === loadedOwner && !blocked.current && isWorkCaptureContextCurrent(loadedOwner));
  const showAssuranceFirst = status !== 'Draft' || Boolean(workAssurance || duplicateEntryCheck?.groups.length);
  const assurancePanel = loaded && (detailed || showAssuranceFirst) && <WorkSubmissionAssurance assurance={workAssurance} status={status} entryCheck={duplicateEntryCheck} />;

  if (user?.role === 'CountryDirector') {
    return <Navigate to="/timesheets/approval" replace />;
  }

  return (
    <div className="work-entry space-y-4 pb-12 text-sm text-body [overflow-wrap:anywhere]">
      <WorkspaceDepartureReview title="Leave this week?" recordParam="savedWeek"
        enabled={canHaveEdits} isCurrent={reviewCurrentWeek} canDiscard={!saving}
        reviewOpen={departure !== null || activeRemark !== null}
        stayLabel={saving || !loaded ? 'Stay on this week' : 'Keep editing'}
        onDiscard={() => {
          ++generation.current;
          loadedContext.current = null;
          onDeparture();
        }}>
        <p className="font-medium tabular-nums">{weekLabel}</p>
        {saving ? <p>Saving work. Stay on this week until the save finishes, then check the result.</p> : <>
          <p>Leaving will discard local changes for all seven days, including days hidden from view.</p>
          {!loaded && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">The last save needs review. Check the saved version before trying again.</p>}
        </>}
      </WorkspaceDepartureReview>
      {departure !== null && (
        <UnsavedWorkReview
          weekLabel={weekLabel}
          destination={departure === 0 ? null : getWeekEnding(shiftDate(currentWeek, departure))}
          needsReload={!loaded}
          writeConflict={reviewConflict}
          onStay={() => setDeparture(null)}
          onDiscard={() => requestNavigation(departure, true)}
        />
      )}
      <PageHeader title={`My ${termTitle('worklog')}`}
        actions={loaded && !teamsPreview && status !== 'Rejected' && (detailed ?
          <button type="button" className="entry-add" disabled={saving} onClick={()=>layout.setDetailed(false)}>Compact editor</button> :
          mode && <div role="group" aria-label="Capture mode" className="flex rounded-xl border border-border-light bg-white p-1">
            {(['daily','weekly'] as const).filter(m=>modes?.enabledModes.includes(m)).map(m=>
              <button key={m} type="button" aria-pressed={mode===m} disabled={saving}
                className="min-h-10 rounded-lg px-5 font-semibold text-heading aria-pressed:bg-heading aria-pressed:text-white"
                onClick={()=>{if(loadedOwner && isWorkCaptureContextCurrent(loadedOwner))setMode(m);}}>
                {m==='daily'?'Day':'Week'}</button>)}
          </div>)}
        subtitle={detailed?'Record hours and supporting details by day. Saving or submitting includes the entire week.':undefined} />
      <section aria-label="Work period" className="rounded-2xl border border-border-light bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 p-3 sm:p-4">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="inline-flex max-w-full items-center rounded-xl border border-border-light">
              <button aria-label="Previous week" disabled={savingEdits} onClick={() => requestNavigation(-7)} className="shell-action hover:bg-bg-secondary disabled:opacity-40">
                <ChevronLeft size={17} />
              </button>
              <span className="flex min-w-0 items-center gap-2 text-center text-xs font-semibold tabular-nums text-heading sm:text-sm">
                <Calendar className="hidden shrink-0 sm:block" size={16} aria-hidden="true" />{weekLabel}
              </span>
              <button onClick={() => requestNavigation(7)} disabled={savingEdits || currentWeek >= currentSystemWeek}
                className="shell-action hover:bg-bg-secondary disabled:opacity-40"
                aria-label="Next week" title={currentWeek >= currentSystemWeek ? 'Future weeks are locked' : 'Next week'}>
                <ChevronRight size={17} />
              </button>
            </div>
            {loaded && <Badge variant={status === 'Approved' ? 'success' : status === 'Rejected' ? 'danger' : 'neutral'}>
              {status === 'Submitted' ? 'Awaiting Review' : status}
            </Badge>}
          </div>
          <div className="entry-period-actions">
            <button className="btn-secondary min-h-11 px-3" disabled={saving} onClick={() => requestNavigation(0)}>Reload work</button>
            {!detailed && loaded && <strong className="text-lg text-heading">Week total · {totalHours}h</strong>}
            {detailed && (status === 'Draft' || status === 'Rejected') && <>
              <button onClick={handleSaveDraft} disabled={!canSave} className="btn-secondary inline-flex min-h-11 items-center gap-2 px-3">
                <Save size={15} /> Save Draft
              </button>
              <button onClick={handleSubmit} disabled={!canSave || weekOpen} className="entry-submit">
                <Send size={15} /> Submit for Approval
              </button>
            </>}
          </div>
        </div>
        {loaded && detailed && weeklyHours}
      </section>
      {loaded && readOnlyWeek && <p role="status">
        {status === 'Approved' ? 'This week is approved. Hours are read-only.' : 'This week is under review. Hours are read-only.'}
      </p>}
      {!detailed && loaded && !mode && !readOnlyWeek && <p role="status">No capture modes enabled. Ask an administrator to enable work entry.</p>}
      {reviewConflict && notice && <div role="alert"><NoticeBanner type="warning" title="Saved week changed" message={notice.message} /></div>}
      {!detailed && (loaded || reviewConflict) && <WorklogEntries
        rows={rows} drafts={hourDrafts} projects={assignedProjects} catalogs={categoryDays}
        today={serverDate} days={reviewConflict ? allDays.map((_,i)=>i) : visibleIndices} disabled={saving} opening={weekOpen} total={totalHours}
        reviewConflict={reviewConflict} weekDetails={weekDetails}
        totals={dayTotals} save={handleSaveDraft} submit={handleSubmit} canSave={canSave} dirty={hasEdits()}
        details={(button,rowId,dayIdx)=>{remarkTrigger.current=button;setActiveRemark({rowId,dayIdx});}}
        remove={(id,day)=>{
          if(!editable() || rows.find(row=>row.id===id)?.sourceIdentityRecorded?.[day])return;
          const next=removeVisibleCaptureRow(rows,hourDrafts,id,[day]);setRows(next.rows);setHourDrafts(next.drafts);
        }}
        change={updateHours} apply={addTime} selectDay={setDailyIndex}
        confirmation={confirmedDraft ? {message:lastNotice.message, dismiss:()=>setNotice(null)} : undefined}
        editable={editable()} invalid={hasInvalidHours} reviewable={totalHours!=='0'}
        advanced={()=>layout.setDetailed(true)}/>}
      {loaded && status === 'Rejected' && rejectionNote && (
        <section aria-label="Returned for correction" className="overflow-hidden rounded-2xl border border-border-light bg-white [overflow-wrap:anywhere]">
          <div className="flex items-start gap-3 bg-rose-50 p-4 sm:p-5">
            <XCircle aria-hidden="true" size={20} className="shrink-0 text-rose-700" />
            <div className="min-w-0">
              <h2 className="font-semibold text-rose-900">Returned for correction</h2>
              <p className="mt-1 whitespace-pre-wrap text-rose-900">"{rejectionNote}"</p>
              <p className="mt-2 text-sm text-body">Review the feedback, update your entries and resubmit the week.</p>
            </div>
          </div>
          {mode === 'daily' && (
            <fieldset disabled={!editable()} className="mx-4 my-4 min-w-0 sm:mx-5">
              <legend className="mb-2 font-semibold text-heading">Choose a day to review</legend>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                {allDays.map((day, index) => {
                  const count = rows.filter(row => captureCellPresent(row, index, hourDrafts)).length;
                  const date = shiftDate(currentWeek, index-2).toLocaleDateString('en-GB', {day:'numeric',month:'short',timeZone:'UTC'});
                  return <label key={day} className="min-w-0 cursor-pointer">
                    <input type="radio" name={gridId+'-correction-day'} value={index} checked={dailyIndex === index}
                      className="peer sr-only" onChange={() => setDailyIndex(index)} />
                    <span className="block min-h-11 rounded-lg border border-border-light px-1 py-2 text-center text-xs peer-checked:border-primary peer-checked:bg-primary-soft peer-checked:text-primary-strong peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary">
                      <span className="sr-only">{day} </span>
                      <span aria-hidden="true">{day.slice(0,3)} </span>{date}
                      <span className="mt-1 block font-semibold">{count === 1 ? '1 entry' : count+' entries'}</span>
                    </span>
                  </label>;
                })}
              </div>
            </fieldset>
          )}
          {detailed && correctionTargets.length > 0 && (
            <div className="p-4 sm:p-5">
              <h3 className="mb-2 font-semibold text-heading">Jump to hours in this view</h3>
              <div className="grid max-h-64 gap-2 overflow-y-auto p-1 [grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr))]">
                {correctionTargets.map(target => (
                  <button key={target.id} type="button" disabled={saving} aria-controls={target.id}
                    onClick={() => focusHours(target.id)}
                    className="flex min-h-11 min-w-0 items-center justify-between gap-2 rounded-xl border border-border-light px-3 py-2 text-left hover:border-primary focus-visible:outline-2 focus-visible:outline-primary">
                    <span className="min-w-0">
                      <span className="block font-semibold text-primary-strong">{target.day} · {target.date}</span>
                      <span className="block text-sm text-heading">{target.label} · Entry {target.rowIndex + 1}</span>
                    </span>
                    <span className="min-w-0 font-semibold tabular-nums text-heading">{target.hours === null ? 'Check hours' : target.hours + 'h'}</span>
                    <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-primary-strong" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {loaded && editable() && weekOpen && (
        <p className="text-sm">Save a draft now. Submission opens on {getWeekEnding(currentWeek)} (UTC).</p>
      )}
      {loaded && unlinkedRemark && (
        <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
          A remark on {unlinkedRemark} has no work entry. Add hours or clear the remark before saving.
        </p>
      )}
      {loaded&&<WorkCaptureWarnings warnings={captureWarnings}/>}
      {loaded&&!saving&&!['Submitted','Approved'].includes(status)&&<SubmissionDeadlinePreview compact={!detailed} dates={[getWeekEnding(currentWeek),...preservedEntries.map(entry=>entry.date),...rows.flatMap(row=>row.hours.flatMap((_,index)=>captureCellPresent(row,index,hourDrafts)?[toIsoDate(shiftDate(currentWeek,index-2))]:[]))]}/>}
      {showAssuranceFirst && assurancePanel}
      {loaded&&historyHeader&&status==='Submitted'&&!saving&&
        <MyTimesheetApprovalRecovery key={historyHeader+':'+writeToken} timesheetId={historyHeader} reloadWork={reloadWork}/>}
      {loaded&&historyHeader&&!saving&&<div key={`${historyHeader}:${writeToken}`}><WorkSubmissionHistory timesheetId={historyHeader}/></div>}
      {notice && !reviewConflict && (
        <div ref={noticeRef} role={notice.type === 'success' ? 'status' : 'alert'}>
          <NoticeBanner type={notice.type}
            title={termTitle('worklog')}
            message={notice.message}
            onClose={loaded ? () => setNotice(null) : undefined} />
        </div>
      )}

      {detailed && <>
      <section aria-label="Capture presentation" className="flex flex-wrap items-end gap-3 rounded-2xl border border-border-light bg-white p-4">
        <label className="w-full min-w-0 text-xs font-medium sm:w-44">Capture mode <select className="entry-control mt-1" aria-label="Capture mode" disabled={!loaded||saving||!loadedOwner||!isWorkCaptureContextCurrent(loadedOwner)} value={mode||''} onChange={event=>{if(!loadedOwner||!isWorkCaptureContextCurrent(loadedOwner)||saving)return;setActiveRemark(null);setMode(event.target.value as CaptureMode);}}>
          {!mode&&<option value="">Not configured</option>}{modes?.enabledModes.map(value=><option key={value} value={value}>{value==='weekly'?'Weekly grid':'Daily entry'}</option>)}
        </select></label>
        {mode==='daily'&&<label className="w-full min-w-0 text-xs font-medium sm:w-60">Work date <select className="entry-control mt-1" aria-label="Work date" disabled={!loaded||saving||!loadedOwner||!isWorkCaptureContextCurrent(loadedOwner)} value={dailyIndex} onChange={event=>{if(!loadedOwner||!isWorkCaptureContextCurrent(loadedOwner)||saving)return;setActiveRemark(null);setDailyIndex(Number(event.target.value));}}>{allDays.map((day,index)=><option key={day} value={index}>{day} {toIsoDate(shiftDate(currentWeek,index-2))}</option>)}</select></label>}
        <p className="min-w-[min(100%,14rem)] flex-1 self-center leading-6">Use the note button beside each day for remarks, references and evidence. Client misc tasks require remarks.</p>
        {loaded&&!mode&&<p role="status">No capture modes enabled. Ask an authorized administrator to configure modes explicitly.</p>}
      </section>
      {editable() && !isFutureWeek && !hasInvalidHours &&
        <section aria-label={teamsPreview ? 'Quick entry review' : undefined} ref={quickReview} tabIndex={teamsPreview ? -1 : undefined}>
          <Fragment key={currentWeekKey + ':' + mode + ':' + dailyIndex + ':' + teamsPreview}><WeeklyQuickEntry
            teamsPreview={teamsPreview} workerId={currentUserId}
            onShowDay={modes?.enabledModes.includes('daily') ? showPreviewDay : undefined}
            weekStart={gridStart} today={serverDate} visibleDays={visibleIndices} projects={assignedProjects} categoryDays={categoryDays}
            dayHours={day => sumHours(rows.map(row => captureCellHours(row,day,hourDrafts)))}
            occupied={(day,id) => rows.some(row => (id === null ? row.workType === 'Non-client Work' : row.projectId === id)
              && captureCellPresent(row,day,hourDrafts))}
            onApply={applyQuickEntries}/></Fragment>
        </section>}
      <fieldset disabled={!editable()} className="min-w-0">
        <legend className="sr-only">Work entries</legend>
        <table aria-label="Work entries" className="entry-table block w-full text-left">
          <thead className="sr-only">
            <tr>
              <th scope="col">Work type</th>
              <th scope="col">Assignment or client</th>
              {days.map((day, i) => <th key={day} scope="col">{day} {dates[i]}</th>)}
              <th scope="col">Row hours</th>
            </tr>
          </thead>
          <tbody className="block space-y-4">
            {visibleRows.map((row, rowIndex) => (
              <tr key={row.id} className="entry-row rounded-2xl border border-border-light bg-white p-4 shadow-sm">
                  <td className="entry-kind">
                    <span className="entry-label">Work type</span>
                    <select aria-label={`Work type for entry ${rowIndex + 1}`}
                      disabled={visibleIndices.some(index=>row.sourceIdentityRecorded?.[index])}
                      className="entry-control"
                      value={row.workType}
                      onChange={(e) => {
                        const val = e.target.value as WorkType;
                        patchRow(row.id,{workType:val,projectId:val==='Project Work'?row.projectId:undefined,
                          projectName:val==='Project Work'?row.projectName:undefined,clientName:val==='Client Misc Task'?row.clientName:undefined,billable:val==='Project Work',categoryCodes:Array(7).fill(null),categoryReferences:Array(7).fill(null),categoryLabels:Array(7).fill(null),billables:Array(7).fill(null)});
                      }}
                    >
                      {workTypes.map(wt => <option key={wt} value={wt}>{wt}</option>)}
                    </select>
                  </td>
                  <td className="entry-context">
                    <span className="entry-label">{row.workType === 'Project Work' ? termTitle('project') : row.workType === 'Client Misc Task' ? 'Client and task' : 'Context'}</span>
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        {row.workType === 'Project Work' ? (
                          <select
                            className="entry-control" aria-label={`${termTitle('project')} for entry ${rowIndex + 1}`}
                            value={row.projectId} disabled={visibleIndices.some(index=>row.sourceIdentityRecorded?.[index])}
                            onChange={(e) => {
                              const p = assignedProjects.find(pr => pr.id === e.target.value);
                              patchRow(row.id,{projectId:e.target.value,projectName:p?.name||''});
                            }}
                          >
                            <option value="">{row.projectName || 'Choose an assignment'}</option>
                            {assignedProjects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                          </select>
                        ) : row.workType==='Client Misc Task' ? (
                          <div className="space-y-1">
                            <input
                              type="text"
                              readOnly={visibleIndices.some(index=>row.sourceIdentityRecorded?.[index])} placeholder="Client Name..."
                              className="entry-control" aria-label={`Client for entry ${rowIndex + 1}`}
                              value={(row as any).clientName || ''}
                              onChange={(e) => patchRow(row.id,{clientName:e.target.value})}
                            />
                            <input
                              type="text"
                              readOnly={visibleIndices.some(index=>row.sourceIdentityRecorded?.[index])} placeholder="Misc Task (e.g. Call, Escalation)..."
                              className="entry-control" aria-label={`Task for entry ${rowIndex + 1}`}
                              value={row.category || ''}
                              onChange={(e) => patchRow(row.id,{category:e.target.value})}
                            />
                          </div>
                        ) : <p>Non-client work · no project or client</p>}
                        {row.workType === 'Project Work' && row.projectId && (
                          <p className="mt-1 text-xs sm:hidden">{row.projectName}</p>
                        )}
                      </div>
                      <button
                        disabled={visibleIndices.some(index=>row.sourceIdentityRecorded?.[index])} aria-label="Remove visible entry" onClick={() => removeRow(row.id)}
                        className="shell-action text-body hover:bg-red-50 hover:text-red-800 disabled:opacity-40"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                  {visibleIndices.map((i, position) => {const hour=row.hours[i];return (
                    <td key={i} className={cn("entry-day", mode === 'daily' && 'entry-single-day')}>
                      <span className="entry-label">{allDays[i]} <span className="font-normal">{dates[position]}</span></span>
                      <div className="flex min-w-0 items-center gap-1">
                        <input
                          type="text" inputMode="decimal"
                          id={hoursId(rowIndex, i)}
                          aria-label={`${allDays[i]} hours for entry ${rowIndex + 1}`}
                          value={hourDrafts[`${row.id}:${i}`]??(row.exactHours?.[i]&&row.exactHours[i]!=='0'?row.exactHours[i]:hour === 0 ? '' : String(hour))}
                          aria-invalid={parseCaptureHourInput(hourDrafts[`${row.id}:${i}`]??row.exactHours?.[i]??String(hour))===null}
                          readOnly={Boolean(row.sourceIdentityRecorded?.[i])} placeholder="0.0"
                          onChange={(e) => updateHours(row.id, i, e.target.value)}
                          className={cn(
                            "entry-control px-1 text-center font-semibold tabular-nums aria-invalid:border-red-700",
                            row.remarks[i] && "border-primary/30",
                            (row.workType === 'Client Misc Task' && hour > 0 && !row.remarks[i]) && "border-rose-300 ring-rose-100"
                          )}
                        />
                        <button
                          type="button" aria-label={`Edit ${allDays[i]} remark`} aria-haspopup="dialog"
                          title={row.remarks[i] || 'Add remarks, reference or evidence'}
                          onClick={event => {
                            if (!editable()) return;
                            remarkTrigger.current = event.currentTarget;
                            setActiveRemark({rowId: row.id, dayIdx: i});
                          }}
                          className={cn("shell-action hover:bg-bg-secondary", row.remarks[i] ? "bg-slate-dark text-white hover:bg-heading" : "text-body")}>
                          <MessageSquare size={17} />
                        </button>
                      </div>
                      {row.remarks[i] && <p className="mt-1 whitespace-pre-wrap text-xs">{row.remarks[i]}</p>}
                      {categoryDays[i]?.enabled&&<><label className="mt-1 block min-w-0 text-xs">Category {allDays[i]}<select aria-label={`Category ${allDays[i]}`} className="block w-full rounded border p-1" disabled={!editable()||Boolean(row.sourceIdentityRecorded?.[i])} value={row.categoryCodes?.[i]??''} onChange={e=>{
                        const choice=categoryDays[i].categories.find(c=>c.code===e.target.value);setRows(current=>current.map(r=>r.id===row.id?{...r,categoryCodes:r.hours.map((_:number,j:number)=>j===i?choice?.code??null:r.categoryCodes?.[j]??null),categoryReferences:r.hours.map((_:number,j:number)=>j===i?null:r.categoryReferences?.[j]??null),categoryLabels:r.hours.map((_:number,j:number)=>j===i?choice?.label??null:r.categoryLabels?.[j]??null),billables:r.hours.map((_:number,j:number)=>j===i?choice?.billability==='non_billable'?false:r.billables?.[j]??r.billable:r.billables?.[j]??null)}:r));
                      }}><option value="">Choose category explicitly</option>{categoryDays[i].categories.filter(c=>c.contexts.includes(categoryContext(row.workType))).map(c=><option key={c.code} value={c.code}>{c.label} ({c.code})</option>)}</select></label>
                      {categoryDays[i].categories.find(c=>c.code===row.categoryCodes?.[i])?.billability==='project_bound'&&<label className="block text-xs"><input type="checkbox" aria-label={`Billable ${allDays[i]}`} disabled={!editable()||Boolean(row.sourceIdentityRecorded?.[i])} checked={row.billables?.[i]??row.billable} onChange={e=>setRows(current=>current.map(r=>r.id===row.id?{...r,billables:r.hours.map((_:number,j:number)=>j===i?e.target.checked:r.billables?.[j]??null)}:r))}/>Request billable within project/assignment eligibility</label>}</>}
                      {captureCellPresent(row,i,hourDrafts) && <WorkCategory value={row.categoryReferences?.[i]} code={row.categoryCodes?.[i]}/>}
                      <WorkSourceIdentity value={row.sourceIdentities?.[i]}/><WorkReference value={row.workReferences?.[i]}/><EvidenceLink value={row.evidenceUrls?.[i]}/>
                    </td>
                  );})}
                  <td className="entry-total text-right font-semibold tabular-nums text-heading"
                    aria-label={`Entry ${rowIndex + 1}, ${canonicalHours(rowTotal(row))} hours this week`}>{canonicalHours(rowTotal(row))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {loaded && mode && !visibleRows.length && (
          <p className="rounded-xl border border-dashed border-border-light bg-white p-5 text-center">No entries in this view.</p>
        )}
        {editable() && <div className="mt-4 flex flex-wrap gap-2">
          <button onClick={() => addRow('Project Work')} className="entry-add"><Plus size={16} /> Add Project Entry</button>
          <button onClick={() => addRow('Client Misc Task')} className="entry-add"><Plus size={16} /> Add Client Misc Task</button>
          <button onClick={() => addRow('Non-client Work')} className="entry-add"><Plus size={16} /> Add Non-client Work</button>
        </div>}
      </fieldset>
      {loaded && mode && (
        <section aria-label="Daily hours" className="flex flex-wrap gap-x-6 gap-y-2 rounded-xl border border-border-light bg-white p-4">
          {visibleIndices.map(i => (
            <div className="flex flex-wrap gap-2" key={i}>
              <span>{allDays[i]}</span>
              <strong className="font-semibold tabular-nums text-heading">{canonicalHours(sumHours(rows.map(row => captureCellHours(row,i,hourDrafts))))}h</strong>
            </div>
          ))}
        </section>
      )}
      </>}
      {hasInvalidHours&&<p role="alert">Correct invalid hours before saving. Use a decimal quantity from 0 to 24; invalid values have not changed the work totals.</p>}
      {hasInvalidSource&&<p role="alert">Provide both exact source identity fields, or leave both blank before capture. Recorded source-linked content is create-only.</p>}
      {hasInvalidReference&&<p role="alert">Use a single-line work reference of at most 200 characters without control characters.</p>}
      {hasInvalidEvidence&&<p role="alert">Use an absolute HTTP or HTTPS evidence URL of at most 2048 characters without embedded credentials.</p>}
      {preservedEntries.length>0&&<section aria-label="Preserved off-grid entries" className="mt-4 rounded-xl border p-4"><p>{preservedEntries.length} existing entries are outside this compatibility grid or have zero hours. {readOnlyWeek ? 'They are included in the totals.' : 'They are retained unchanged on save and included in totals.'}</p>{preservedEntries.map(entry=><p key={entry.id}>{entry.date}: {canonicalHours(entry.hoursExact??entry.hours)}h, {entry.projectName||entry.clientName||entry.workType}, {entry.remark||'No comment'} <WorkCategory value={entry.categoryReference} code={entry.categoryCode} readOnly={readOnlyWeek}/><WorkSourceIdentity value={entry.sourceIdentity}/><WorkReference value={entry.workReference}/><EvidenceLink value={entry.evidenceUrl}/></p>)}</section>}
      {detailed&&hiddenCells.length>0&&<section aria-label="Preserved unseen entries" className="mt-4 rounded-xl border p-4"><p>These cells are outside the current view and remain in the same whole-header save. Change their context only in a view that includes their dates.</p>{hiddenCells.map(({row,index})=><p key={`${row.id}:${index}`}>{toIsoDate(shiftDate(currentWeek,index-2))}: {captureCellText(row,index,hourDrafts)}h, {row.projectName||row.clientName||row.workType}, {row.category||'No category'}, {row.remarks[index]||'No comment'} <WorkCategory value={row.categoryReferences?.[index]} code={row.categoryCodes?.[index]}/><WorkSourceIdentity value={row.sourceIdentities?.[index]}/><WorkReference value={row.workReferences?.[index]}/><EvidenceLink value={row.evidenceUrls?.[index]}/></p>)}</section>}
      {!showAssuranceFirst && assurancePanel}
      {!loaded && !notice && <p role="status">Loading work entries…</p>}
      {saving&&<p role="status">Saving work…</p>}
      {activeRemark && (
        <dialog ref={remarkDialog} aria-label="Entry remarks"
          onCancel={event => { event.preventDefault(); closeRemark(); }}
          className="fixed inset-0 m-auto max-h-[90dvh] w-[min(30rem,calc(100vw-2rem))] max-w-none overflow-y-auto rounded-2xl border border-border-light bg-white text-body shadow-xl backdrop:bg-black/45">
            <div className="flex items-start justify-between gap-3 border-b border-border-light bg-bg-secondary p-4">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold text-heading">Entry remarks</h2>
                <p className="mt-1 text-sm">
                  {allDays[activeRemark.dayIdx]} · {remarkRow?.projectName || remarkRow?.clientName || remarkRow?.workType}
                </p>
              </div>
              <button aria-label="Close entry remarks" onClick={closeRemark} className="shell-action hover:bg-white">
                <X size={18} />
              </button>
            </div>
            <div className="p-4">
              <label htmlFor="daily-remark" className="mb-2 block text-sm font-medium text-heading">
                Remark {remarkRow?.workType === 'Client Misc Task' ? '(required for submission)' : ''}
              </label>
              <textarea id="daily-remark"
                disabled={!editable()||Boolean(remarkRow?.sourceIdentityRecorded?.[activeRemark.dayIdx])}
                className="h-28 w-full rounded-lg border border-border-light p-3 text-base text-heading sm:text-sm"
                placeholder="Describe your work for this day in detail..."
                value={remarkRow?.remarks[activeRemark.dayIdx] || ''}
                onChange={(e) => updateRemark(activeRemark.rowId, activeRemark.dayIdx, e.target.value)}
              />
              <label className="block mt-3 text-sm">Task / ticket / milestone reference (optional)
                <input type="text" maxLength={400} disabled={!editable()||Boolean(remarkRow?.sourceIdentityRecorded?.[activeRemark.dayIdx])} placeholder="Task ID, ticket ID or milestone label"
                  className="w-full border rounded-lg p-2 mt-1 text-sm"
                  value={remarkRow?.workReferences?.[activeRemark.dayIdx]??''}
                  aria-invalid={!workReferenceIsValid(remarkRow?.workReferences?.[activeRemark.dayIdx]??null)}
                  onChange={event=>updateReference(activeRemark.rowId,activeRemark.dayIdx,event.target.value)}/>
              </label>
              <p className="text-xs mt-1">Up to 200 characters. An empty reference clears it.</p>
              <label className="block mt-3 text-sm">Evidence URL (optional)
                <input type="url" maxLength={2048} disabled={!editable()||Boolean(remarkRow?.sourceIdentityRecorded?.[activeRemark.dayIdx])} placeholder="https://example.test/work-reference"
                  className="w-full border rounded-lg p-2 mt-1 text-sm"
                  value={remarkRow?.evidenceUrls?.[activeRemark.dayIdx]??''}
                  aria-invalid={!evidenceUrlIsValid(remarkRow?.evidenceUrls?.[activeRemark.dayIdx]??null)}
                  onChange={event=>updateEvidence(activeRemark.rowId,activeRemark.dayIdx,event.target.value)}/>
              </label>
              <p className="text-xs mt-1">An empty URL clears this entry's link. The link is stored without a preview.</p>
              <fieldset disabled={!editable()||Boolean(remarkRow?.sourceIdentityRecorded?.[activeRemark.dayIdx])} className="mt-3 min-w-0 space-y-2">
                <legend className="text-sm font-semibold">Source identity (optional)</legend>
                <label className="block text-sm">Source namespace<input className="w-full border rounded-lg p-2 mt-1" maxLength={128} value={remarkRow?.sourceIdentities?.[activeRemark.dayIdx]?.namespace??''} onChange={event=>updateSource(activeRemark.rowId,activeRemark.dayIdx,'namespace',event.target.value)}/></label>
                <label className="block text-sm">External worklog ID<input className="w-full border rounded-lg p-2 mt-1" maxLength={400} value={remarkRow?.sourceIdentities?.[activeRemark.dayIdx]?.externalId??''} onChange={event=>updateSource(activeRemark.rowId,activeRemark.dayIdx,'externalId',event.target.value)}/></label>
              </fieldset>
              <p className="text-xs mt-1">Enter exact, case-sensitive values. These are user-entered keys without provider verification. After saving, linked work cannot be changed, cleared or moved here. Leave both blank for ordinary editable work.</p>
              <p className="mt-4 text-sm font-medium">Add hours for this day and save the draft or submit the week to keep your changes.</p>
              <button onClick={closeRemark} className="entry-submit mt-4 w-full">
                Save Daily Remark
              </button>
            </div>
        </dialog>
      )}

    </div>
  );
};
