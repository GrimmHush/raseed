import { Module } from '@nestjs/common';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { CompanyController } from './company.controller';
import { CompanyService } from './company.service';

@Module({ imports: [EntitlementsModule], controllers: [CompanyController], providers: [CompanyService] })
export class CompanyModule {}
