import type {CommercialReviewPage} from '../services/commercialReviewTiming';

export function CommercialReviewPageButtons({page,nextBefore,label,disabled,onLoad}:{
  page:CommercialReviewPage;nextBefore?:string;label:string;disabled?:boolean;
  onLoad:(page:CommercialReviewPage)=>void;
}) {
  return <>
    {page.before&&<button type="button" disabled={disabled} onClick={()=>onLoad(page)}>Reload this {label} page</button>}
    {nextBefore&&<button type="button" disabled={disabled} onClick={()=>onLoad({...page,before:nextBefore})}>Load older {label} reviews</button>}
  </>;
}
