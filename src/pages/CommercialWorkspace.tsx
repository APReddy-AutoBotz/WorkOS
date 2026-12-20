import React, {useState} from 'react';
import {lazyPage} from '../config/lazyPage';

const Drafting = lazyPage('CommercialDraftingWorkspace', () => import('./CommercialDraftingWorkspace').then(module => ({default: module.CommercialDraftingWorkspace})));
const Lifecycle = lazyPage('CommercialLifecycleWorkspace', () => import('../components/CommercialLifecycleWorkspace').then(module => ({default: module.CommercialLifecycleWorkspace})));

export const CommercialWorkspace = () => {
  // Invalidate only this route's snapshot. The lifecycle service rechecks access and reads its own records.
  const [revision, setRevision] = useState(0);
  return <>
    <Drafting onLifecycleChange={() => setRevision(current => current + 1)} />
    <Lifecycle draftRevision={revision} />
  </>;
};
