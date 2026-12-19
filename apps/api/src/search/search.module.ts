import { Module } from '@nestjs/common';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

/** The global search (M23-b). PrismaModule is global; nothing here writes. */
@Module({
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}
