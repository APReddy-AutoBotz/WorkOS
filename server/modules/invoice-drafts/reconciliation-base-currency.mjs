import {z} from 'zod';
import {createHash} from 'node:crypto';

export const portfolioCurrencyInput = {
  fxRateOn:z.string().date().optional(),
  fxPrecision:z.enum(['0','1','2','3','4']).optional(),
  fxRounding:z.enum(['HALF_UP','HALF_EVEN','DOWN']).optional(),
};

export function validPortfolioCurrencyInput(value) {
  const {fxRateOn,fxPrecision,fxRounding,source}=value;
  return fxRateOn || fxPrecision || fxRounding
    ? Boolean(source==='all' && fxRateOn && fxPrecision && fxRounding)
    : true;
}

export async function addPortfolioBaseCurrency(client, scope, report, {fxRateOn,fxPrecision,fxRounding}) {
  const {rows:[profile]}=await client.query(
    "select id,base_currency as currency from organization_profile_versions where organization_id=$1 "
    + "and $2::date between effective_from and coalesce(effective_to,'infinity')",
    [scope.organizationId,fxRateOn]);
  const native=[...report.controls,...report.totals];
  const currencies=[...new Set(native.map(row=>row.currency))].sort();
  const rates=profile ? (await client.query(
    "select currency, case when currency=$5 then '1' else offer->'rate'->>'rate' end as rate,"
    + " offer->'rate'->>'id' as revision_id,(offer->'rate'->>'revision')::int as revision,"
    + " offer->'rate'->>'sourceReference' as source_reference"
    + " from (select currency, case when currency<>$5 then tm_base_rate_offer($1,$2,currency,$3::date) end as offer"
    + " from unnest($4::text[]) as native(currency)) inputs order by currency",
    [scope.organizationId,scope.legalEntityId,fxRateOn,currencies,profile.currency])).rows : [];
  const missingCurrencies=profile ? rates.filter(row=>row.rate===null).map(row=>row.currency) : currencies;
  const available=Boolean(profile && !missingCurrencies.length);
  const byCurrency=new Map(rates.map(row=>[row.currency,row.rate]));
  const values=available && native.length ? (await client.query(
    "select commercial_tm_fixed(input.amount * input.rate,$2::int,$3::text) as amount"
    + " from jsonb_to_recordset($1::jsonb) as input(position integer,amount numeric,rate numeric) order by input.position",
    [JSON.stringify(native.map((row,position)=>({position,amount:row.amount,rate:byCurrency.get(row.currency)}))),
      fxPrecision,fxRounding])).rows.map(row=>row.amount) : native.map(()=>null);
  const baseCurrency={
    fxRateOn,fxPrecision,fxRounding,target:profile?.currency??null,profileId:profile?.id??null,available,missingCurrencies,
    rates:rates.filter(row=>row.rate!==null).map(({currency,rate,revision_id,revision,source_reference})=>({
      currency,rate,rateId:revision_id,revision,sourceReference:source_reference,
    })),
    controls:values.slice(0,report.controls.length),totals:values.slice(report.controls.length),
  };
  const reportToken=report.reportToken ? createHash('sha256')
    .update(JSON.stringify([report.reportToken,baseCurrency])).digest('hex') : null;
  return {...report,baseCurrency,...(reportToken ? {reportToken} : {})};
}
