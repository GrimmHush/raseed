import { Controller, Get, UseGuards } from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { BillingPlan } from '@raseed/shared';
import { PUBLIC_THROTTLER, skipAllBut } from '../auth/auth.throttle';
import { Public } from '../auth/decorators/public.decorator';
import { PlanPricesService } from '../billing/plan-prices.service';
import { Clock } from '../common/clock';

@Controller('public')
export class PublicController {
  constructor(
    private readonly prices: PlanPricesService,
    private readonly clock: Clock,
  ) {}

  /**
   * The price list for the landing page (D-064). Throttled on the `public` bucket only, so it
   * shares no allowance with login or signup. There is no tenant context before login; the
   * prices are the `plan_prices` rows in effect now (M15, D-117), with no per-company notice rule
   * (`PlanPricesService.publicPlans`).
   */
  @Public()
  @Get('plans')
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(PUBLIC_THROTTLER))
  async plans(): Promise<{ plans: BillingPlan[] }> {
    return { plans: await this.prices.publicPlans(this.clock.now()) };
  }
}
