import { Module } from '@nestjs/common';
import { PlatformQuestionnairesController, QuestionnairesController } from './questionnaires.controller';
import { QuestionnairesService } from './questionnaires.service';
import { PlatformGuard } from '../platform/platform.guard';

@Module({ controllers: [QuestionnairesController, PlatformQuestionnairesController], providers: [QuestionnairesService, PlatformGuard] })
export class QuestionnairesModule {}
