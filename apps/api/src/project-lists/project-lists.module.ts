import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { ProjectListsController } from './project-lists.controller';
import { ProjectListsService } from './project-lists.service';

@Module({
  imports: [ProjectsModule],
  controllers: [ProjectListsController],
  providers: [ProjectListsService],
  exports: [ProjectListsService],
})
export class ProjectListsModule {}
