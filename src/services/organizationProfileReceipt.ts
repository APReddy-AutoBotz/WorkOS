import {ApiClientError} from './apiClient';
import type {OrganizationBranding, OrganizationProfile} from '../types';

export const normalizeOrganizationProfileDate = (value: unknown) => {
  // Legacy UTC midnight represents the same day. Reject shifted timestamps and impossible dates.
  if (typeof value==='string' && /^\d{4}-\d{2}-\d{2}(?:T00:00:00(?:\.000)?Z)?$/.test(value)) {
    const day=value.slice(0,10);
    const date=new Date(day+'T00:00:00Z');
    if (Number.isFinite(date.valueOf()) && date.toISOString().slice(0,10)===day) return day;
  }
  throw new ApiClientError('Organization profile effective date is invalid.', {status: 502});
};
const profileText=(value:unknown) => {
  if ((typeof value==='string' && value.trim()) || (typeof value==='number' && Number.isFinite(value))) return String(value);
  throw new ApiClientError('Incomplete organization profile.',{status:502});
};
export const normalizeOrganizationProfile = (row: Record<string, unknown>): OrganizationProfile => {
  if (!row || (row.branding!=null && !validProfileBranding(row.branding)) ||
      !/^[0-9]+$/.test(profileText(row.default_week_start))) {
    throw new ApiClientError('Invalid organization profile.',{status:502});
  }
  return {
    organizationId:profileText(row.organization_id),code:profileText(row.organization_code),name:profileText(row.organization_name),
    ...(row.branding ? {branding:row.branding as OrganizationProfile['branding']} : {}),
    legalName:profileText(row.legal_name),productDisplayName:profileText(row.product_display_name),supportContact:profileText(row.support_contact),
    defaultLocale:profileText(row.default_locale),defaultTimeZone:profileText(row.default_time_zone),baseCurrency:profileText(row.base_currency),
    fiscalYearStart:profileText(row.fiscal_year_start),defaultWeekStart:Number(row.default_week_start),effectiveFrom:normalizeOrganizationProfileDate(row.profile_effective_from),
  };
};

const labels = {
  organizationId:'Organization ID', code:'Organization code', name:'Organization name', legalName:'Legal name',
  productDisplayName:'Product display name', supportContact:'Support contact', defaultLocale:'Default locale',
  defaultTimeZone:'Time zone', baseCurrency:'Base currency', fiscalYearStart:'Fiscal year start',
  defaultWeekStart:'Week start day', effectiveFrom:'Effective date',
} satisfies Record<Exclude<keyof OrganizationProfile,'branding'>,string>;
const brandLabels = {
  logoUrl:'Logo', compactMarkUrl:'Compact mark', faviconUrl:'Favicon', primaryAccent:'Primary accent',
  secondaryAccent:'Secondary accent', emailBrand:'Email brand', reportBrand:'Report brand',
} satisfies Record<keyof OrganizationBranding,string>;

// Compare exactly what the server persists. Branding order and absent empty overrides are immaterial.
export function profileDifferences(submitted:OrganizationProfile, saved:OrganizationProfile, mode:'receipt'|'draft'='receipt') {
  const differences:string[]=[];
  for (const field of Object.keys(labels) as (keyof typeof labels)[]) {
    const value=submitted[field];
    const expected=mode==='receipt' && typeof value==='string' && field!=='organizationId' && field!=='code'?value.trim():value;
    if (saved[field]!==expected) differences.push(labels[field]);
  }
  for (const key of Object.keys(brandLabels) as (keyof OrganizationBranding)[]) {
    const value=submitted.branding?.[key];
    if ((mode==='receipt'?value?.trim():value)!==saved.branding?.[key]) differences.push(brandLabels[key]);
  }
  return differences;
}

function validProfileBranding(value:unknown):value is OrganizationBranding {
  return typeof value==='object' && value!==null && !Array.isArray(value) &&
    Object.entries(value).every(([key,entry])=>Object.hasOwn(brandLabels,key) && typeof entry==='string' && entry.trim().length>0);
}
