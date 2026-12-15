import { Injectable } from '@nestjs/common';
import { LEGAL_VERSIONS, type LegalVersions } from '@raseed/shared';

/**
 * M16 (O2, Ruling M16-g): the Terms and Privacy versions signup holds a new owner to. One provider so a test can
 * switch acceptance on (`overrideProvider(LegalVersionsProvider)`, or a stub in a unit test) while the shipped
 * constant stays null. Production always answers the shared `LEGAL_VERSIONS`, which the web form reads too.
 */
@Injectable()
export class LegalVersionsProvider {
  current(): LegalVersions | null {
    return LEGAL_VERSIONS;
  }
}
