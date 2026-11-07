/**
 * Lets a service omit `companyId` from a create payload, which the tenancy
 * extension injects, while keeping every OTHER required field type-checked.
 * Do not replace this with `as Prisma.XUncheckedCreateInput` -- that cast
 * silences every missing field, not just companyId.
 *
 *   db.project.create({ data: tenantCreate<Prisma.ProjectUncheckedCreateInput>({ name }) })
 *
 * Use the unchecked (scalar FK) input style. A `company: { connect: ... }`
 * create fails at runtime, because the injected companyId scalar conflicts
 * with the relation.
 */
export function tenantCreate<T extends { companyId: string }>(data: Omit<T, 'companyId'>): T {
  return data as T;
}
