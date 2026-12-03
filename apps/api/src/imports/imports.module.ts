import { Module } from '@nestjs/common';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { ProjectsModule } from '../projects/projects.module';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';
import { ImportPipelineRegistry } from './pipeline/registry';

/** D-039. Tasks 3 and 4 add their pipelines here and register them with ImportPipelineRegistry. */
@Module({
  imports: [ProjectsModule, CustomFieldsModule],
  controllers: [ImportsController],
  providers: [ImportsService, ImportPipelineRegistry],
  exports: [ImportPipelineRegistry],
})
export class ImportsModule {}
