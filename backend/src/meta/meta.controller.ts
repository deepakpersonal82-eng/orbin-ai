import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { DatabaseService } from '../database/client';
import { metaOptions, type Option } from './options';

/** The option lists the web app renders (stages, statuses, providers, tools…), straight from the backend's own lists. */
@ApiTags('meta')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('meta')
export class MetaController {
  constructor(private readonly db: DatabaseService) {}

  @Get('options') async options() {
    const types = await this.db.system(() =>
      this.db.query<Option>('select code as value, label from ai_employee_types where enabled order by label'),
    );
    return metaOptions(types.rows);
  }
}
