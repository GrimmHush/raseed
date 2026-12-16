import { Module } from '@nestjs/common';
import { LegalVersionsProvider } from '../auth/legal-versions';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { LegalController } from './legal.controller';
import { LegalService } from './legal.service';

/**
 * M17 (O2, M17-l): the terms-change flow. It owns the one `LegalVersionsProvider` instance (M16-g's seam,
 * `auth/legal-versions.ts`), so signup (AuthModule), the status and acceptance routes, the notice job and its email
 * read the same object, and a test's `jest.spyOn(app.get(LegalVersionsProvider), 'current')` reaches all of them. It
 * must never be listed in a second module's providers. `POST /company/terms-acceptance` lives on CompanyController.
 */
@Module({
  imports: [EntitlementsModule],
  controllers: [LegalController],
  providers: [LegalVersionsProvider, LegalService],
  exports: [LegalVersionsProvider, LegalService],
})
export class LegalModule {}
