import {z} from 'zod';

const timestamp = z.string().datetime({offset:true});
export const commercialStageDeadline = z.object({
  stage:z.number().int().min(0).max(9), dueAt:timestamp, observedAt:timestamp, overdue:z.boolean(),
}).strict().optional();
export const commercialStageDueMinutes = z.number().int().positive().max(2147483647).optional();
