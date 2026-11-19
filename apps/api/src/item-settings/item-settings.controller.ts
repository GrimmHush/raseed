import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { Role, upsertItemMinSchema } from '@raseed/shared';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ItemSettingsService } from './item-settings.service';

const idParam = new ZodValidationPipe(z.string().uuid());
const bodySchema = upsertItemMinSchema.omit({ itemId: true });
type Body_ = z.infer<typeof bodySchema>;

/** HANDOVER 7.1: per-project minimum quantity overrides. Stores manager writes; management also reads. */
@Controller('items/:itemId/project-settings')
export class ItemSettingsController {
  constructor(private readonly settings: ItemSettingsService) {}

  @Get()
  @Roles(Role.STORES_MANAGER, Role.MANAGEMENT)
  list(@Param('itemId', idParam) itemId: string) {
    return this.settings.list(itemId);
  }

  @Put()
  @Roles(Role.STORES_MANAGER)
  set(@Param('itemId', idParam) itemId: string, @Body(new ZodValidationPipe(bodySchema)) body: Body_) {
    return this.settings.set({ ...body, itemId });
  }
}
