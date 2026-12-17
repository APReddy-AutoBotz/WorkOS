import {z} from 'zod';

const boundary=z.tuple([z.string().datetime({precision:6}).refine(value=>!value.startsWith('0000')),z.string().uuid()]);
export const commercialReviewQuery=z.object({
  overdueOnly:z.literal('true').optional(),
  before:z.string().max(64).transform(value=>value.split('~')).pipe(boundary).optional(),
}).strict();

const pageSize=20;
// Keep PostgreSQL microseconds. A JavaScript Date would round the boundary to milliseconds.
export const commercialReviewPageStamp=`to_char(d.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "pageCreatedAt"`;
export const commercialReviewPageOrder=`order by d.created_at desc,d.id limit ${pageSize+1}`;
export const commercialReviewBefore=(time,id)=>`($${time}::timestamptz is null or d.created_at<$${time}
  or (d.created_at=$${time} and d.id>$${id}::uuid))`;

export async function commercialReviewPage(rows,read) {
  const drafts=[];
  for (const row of rows.slice(0,pageSize)) drafts.push(await read(row));
  if (rows.length<=pageSize) return {drafts};
  const last=rows[pageSize-1];
  return {drafts,nextBefore:`${last.pageCreatedAt}~${last.id}`};
}
