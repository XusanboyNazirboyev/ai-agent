import { z } from 'zod';

/** ADR 106: one health check; `facts` hold numbers, ISO timestamps and codes only. */
export const HealthCheckSchema = z.object({
  key: z.string().min(1).max(100),
  status: z.enum(['OK', 'WARN', 'FAIL', 'IDLE']),
  code: z.string().min(1).max(100),
  facts: z.record(z.string(), z.union([z.number(), z.string(), z.null()])),
});
export type HealthCheck = z.infer<typeof HealthCheckSchema>;

export const SystemHealthSchema = z.object({
  generatedAt: z.string(),
  checks: z.array(HealthCheckSchema),
});
export type SystemHealth = z.infer<typeof SystemHealthSchema>;
