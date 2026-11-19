import { Module } from '@nestjs/common';
import { MovementsModule } from '../movements/movements.module';
import { ProjectsModule } from '../projects/projects.module';
import { EditRequestsController } from './edit-requests.controller';
import { EditRequestsService } from './edit-requests.service';

/** AuditModule and PrismaModule are global. CorrectionsService comes from MovementsModule. */
@Module({
  imports: [MovementsModule, ProjectsModule],
  controllers: [EditRequestsController],
  providers: [EditRequestsService],
})
export class EditRequestsModule {}
