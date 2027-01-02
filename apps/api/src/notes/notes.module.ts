import { Module } from '@nestjs/common';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { ProjectsModule } from '../projects/projects.module';
import { PdfModule } from '../reports/pdf/pdf.module';
import { TransfersModule } from '../transfers/transfers.module';
import { NotesController } from './notes.controller';
import { NotesService } from './notes.service';

/** AuditModule and PrismaModule are global, so they are not imported here. */
@Module({
  imports: [CustomFieldsModule, ProjectsModule, TransfersModule, PdfModule],
  controllers: [NotesController],
  providers: [NotesService],
})
export class NotesModule {}
