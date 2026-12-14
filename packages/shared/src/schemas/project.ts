import { z } from 'zod';
import { editVersion } from './edit-version';

const projectName = z.string().trim().min(2).max(120);

export const createProjectSchema = z.object({ name: projectName });
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = z.object({
  name: projectName.optional(),
  storekeeperCanEnterPrices: z.boolean().optional(),
  requireApprovalOverPlan: z.boolean().optional(),
  extraSeats: z.number().int().min(0).max(100).optional(),
  /** M15 (O8, D-128): the project's `version` as loaded; absent keeps last-write-wins. */
  version: editVersion,
});
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
