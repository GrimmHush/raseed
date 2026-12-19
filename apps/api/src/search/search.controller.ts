import { Controller, Get, Query } from '@nestjs/common';
import { globalSearchQuerySchema, Role, type GlobalSearchQuery, type GlobalSearchResponse } from '@raseed/shared';
import { Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { SearchService } from './search.service';

/** The global search (M23-b): items, transfers and movements by one term, for the two company-wide manager roles. */
@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get()
  @Roles(Role.MANAGEMENT, Role.STORES_MANAGER)
  get(@Query(new ZodValidationPipe(globalSearchQuerySchema)) query: GlobalSearchQuery): Promise<GlobalSearchResponse> {
    return this.search.search(query);
  }
}
