import { Module } from '@nestjs/common';
import { PlanPricesService } from '../billing/plan-prices.service';
import { PublicController } from './public.controller';

@Module({ controllers: [PublicController], providers: [PlanPricesService] })
export class PublicModule {}
