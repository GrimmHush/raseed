import { z } from 'zod';

const projectName = z.string().trim().min(2).max(120);

export const createProjectSchema = z.object({ name: projectName });
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = z.object({
  name: projectName.optional(),
  storekeeperCanEnterPrices: z.boolean().optional(),
  requireApprovalOverPlan: z.boolean().optional(),
  extraSeats: z.number().int().min(0).max(100).optional(),
});
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
