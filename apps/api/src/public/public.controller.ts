import { Controller, Get, UseGuards } from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { BillingPlan } from '@raseed/shared';
import { PUBLIC_THROTTLER, skipAllBut } from '../auth/auth.throttle';
import { Public } from '../auth/decorators/public.decorator';
import { PlanPricesService } from '../billing/plan-prices.service';
import { planList } from '../billing/plan-view';
import { Clock } from '../common/clock';
import { PrismaService } from '../prisma/prisma.service';

@Controller('public')
export class PublicController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly prices: PlanPricesService,
    private readonly clock: Clock,
  ) {}

  /**
   * The price list for the landing page (D-064). Throttled on the `public` bucket only, so it
   * shares no allowance with login or signup. `plans` has no RLS (m0_rls) and holds no tenant
   * data, so the unscoped client is correct: there is no tenant context before login. The prices are the
   * `plan_prices` rows in effect now (M15, D-117), with no per-company notice rule.
   */
  @Public()
  @Get('plans')
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(PUBLIC_THROTTLER))
  async plans(): Promise<{ plans: BillingPlan[] }> {
    const plans = await this.prisma.raw.plan.findMany();
    return { plans: planList(plans, await this.prices.publicPricesAt(this.clock.now())) };
  }
}
