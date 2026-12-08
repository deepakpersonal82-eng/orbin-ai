import { Module } from '@nestjs/common';
import { CrmController } from './crm.controller';
import { CrmService } from './crm.service';
import { ReliabilityModule } from '../infrastructure/reliability.module';
@Module({ imports: [ReliabilityModule], controllers: [CrmController], providers: [CrmService] })
export class CrmModule {}
