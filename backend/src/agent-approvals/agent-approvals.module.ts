import { Module } from '@nestjs/common';
import { AgentApprovalsController } from './agent-approvals.controller';
import { AgentApprovalsService } from './agent-approvals.service';
import { ApprovedToolExecutionService } from './approved-tool-execution.service';
import { AiEngineModule } from '../ai-engine/ai-engine.module';
@Module({
  imports: [AiEngineModule],
  controllers: [AgentApprovalsController],
  providers: [AgentApprovalsService, ApprovedToolExecutionService],
  exports: [ApprovedToolExecutionService],
})
export class AgentApprovalsModule {}
