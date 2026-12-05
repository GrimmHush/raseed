import { Controller, Get, UseGuards } from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { BillingPlan } from '@raseed/shared';
import { LOGIN_THROTTLER, SIGNUP_THROTTLER } from '../auth/auth.throttle';
import { Public } from '../auth/decorators/public.decorator';
import { planView } from '../billing/plan-view';
import { PrismaService } from '../prisma/prisma.service';

@Controller('public')
export class PublicController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The price list for the landing page (D-064). Throttled on the `public` bucket only, so it
   * shares no allowance with login or signup. `plans` has no RLS (m0_rls) and holds no tenant
   * data, so the unscoped client is correct: there is no tenant context before login.
   */
  @Public()
  @Get('plans')
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ [LOGIN_THROTTLER]: true, [SIGNUP_THROTTLER]: true })
  async plans(): Promise<{ plans: BillingPlan[] }> {
    const plans = await this.prisma.raw.plan.findMany({ orderBy: [{ monthlyPriceKes: 'asc' }, { id: 'asc' }] });
    return { plans: plans.map(planView) };
  }
}
