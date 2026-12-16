import { Module } from '@nestjs/common';
import { LegalVersionsProvider } from '../auth/legal-versions';
import { LegalController } from './legal.controller';
import { LegalService } from './legal.service';

/**
 * M17 (O2) and M17c (T3 to T6): the terms versions. It owns the one `LegalVersionsProvider` instance (M16-g's seam,
 * `auth/legal-versions.ts`), so signup (AuthModule), the status route, the notice job and its email read the same
 * object, and a test's `jest.spyOn(app.get(LegalVersionsProvider), ...)` reaches all of them. It must never be listed
 * in a second module's providers.
 */
@Module({
  controllers: [LegalController],
  providers: [LegalVersionsProvider, LegalService],
  exports: [LegalVersionsProvider, LegalService],
})
export class LegalModule {}
