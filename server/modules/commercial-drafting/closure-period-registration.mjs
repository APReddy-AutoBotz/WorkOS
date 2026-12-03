// Both period readers preserve the retained amount and aggregate only within a
// currency and evidence outcome.
export const periodRegistrationExceptionsSql=`
  select coalesce(jsonb_agg(to_jsonb(exceptions) order by currency,reason),'[]'::jsonb)
  from (
    select currency,reason,count(*)::int as count,trim_scale(sum(amount))::text as amount
    from assessed where reason is not null group by currency,reason
  ) exceptions
`;
