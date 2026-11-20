import type { LocaleValue } from '@raseed/shared';
import type { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { toLocale } from './report-labels';

/** The requesting user's stored language (HANDOVER section 12: reports and exports follow it). */
export async function callerLocale(prisma: PrismaService): Promise<LocaleValue> {
  const { userId } = currentTenant();
  const user = await prisma.db.user.findFirst({ where: { id: userId }, select: { locale: true } });
  return toLocale(user?.locale);
}
