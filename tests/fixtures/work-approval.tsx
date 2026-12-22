// Real production pages and API transport; only navigation/session fixtures are synthetic.
import {loadRuntimeTerminology} from '../../src/config/RuntimeTerminology';
import React, { useState } from 'react';
import {renderRoutedFixture} from './renderRoutedFixture';
import { MyTimesheet } from '../../src/pages/MyTimesheet';
import {ReviewedApprovalBatch} from '../../src/components/ReviewedApprovalBatch';
import { ApprovalsWorkspace } from '../../src/pages/ApprovalsWorkspace';
import { NotificationCenter } from '../../src/pages/NotificationCenter';
import '../../src/index.css';
import { authService } from '../../src/services/authService';
const Journey = () => { const [view, setView] = useState(new URLSearchParams(window.location.search).has('reviewedBulk') ? 'bulk' : authService.getCurrentUser()?.role === 'Employee' ? 'work' : 'approvals'); return <><main className="mx-auto max-w-7xl p-5"><nav aria-label="Synthetic approval navigation"><button onClick={() => setView('work')}>Enter submitted work</button><button onClick={() => setView('approvals')}>Governed approvals</button><button onClick={() => setView('notifications')}>My notifications</button></nav><div key={view}>{view === 'bulk' ? <ReviewedApprovalBatch/> : view === 'work' ? <MyTimesheet initialLayout="detailed"/> : view === 'notifications' ? <NotificationCenter /> : <ApprovalsWorkspace />}</div></main></>; };
void loadRuntimeTerminology().then(() => renderRoutedFixture(<Journey />));
