import { Module } from '@nestjs/common';
import { ProjectListsModule } from '../project-lists/project-lists.module';
import { ProjectsModule } from '../projects/projects.module';
import { PlansController } from './plans.controller';
import { PlansService } from './plans.service';

/** AuditModule and PrismaModule are global. MovementsModule imports this for the over-plan check. */
@Module({
  imports: [ProjectsModule, ProjectListsModule],
  controllers: [PlansController],
  providers: [PlansService],
  exports: [PlansService],
})
export class PlansModule {}
