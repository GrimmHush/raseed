import { z } from 'zod';
import { editVersion } from './edit-version';

/** The most extra seats one project can be set to. Above what purchases reach, so a bought number can always be lowered. */
export const EXTRA_SEATS_MAX = 500;

const projectName = z.string().trim().min(2).max(120);

export const createProjectSchema = z.object({ name: projectName });
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = z.object({
  name: projectName.optional(),
  storekeeperCanEnterPrices: z.boolean().optional(),
  requireApprovalOverPlan: z.boolean().optional(),
  extraSeats: z.number().int().min(0).max(EXTRA_SEATS_MAX).optional(),
  /** M15 (O8, D-128): the project's `version` as loaded; absent keeps last-write-wins. */
  version: editVersion,
});
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
