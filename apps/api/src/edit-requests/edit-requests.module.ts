import { Module } from '@nestjs/common';
import { MovementsModule } from '../movements/movements.module';
import { ProjectsModule } from '../projects/projects.module';
import { EditRequestsController } from './edit-requests.controller';
import { EditRequestsService } from './edit-requests.service';

/** AuditModule and PrismaModule are global. CorrectionsService comes from MovementsModule. Exports the service for the alerts engine's pending count. */
@Module({
  imports: [MovementsModule, ProjectsModule],
  controllers: [EditRequestsController],
  providers: [EditRequestsService],
  exports: [EditRequestsService],
})
export class EditRequestsModule {}
