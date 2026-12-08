import { Module } from '@nestjs/common';
import { OutboxWorker } from './outbox.worker';
import { PrivacyExportWorker } from './privacy-export.worker';
import { ApprovalExecutionWorker } from './approval-execution.worker';
import { AgentApprovalsModule } from '../agent-approvals/agent-approvals.module';
@Module({
  imports: [AgentApprovalsModule],
  providers: [OutboxWorker, PrivacyExportWorker, ApprovalExecutionWorker],
  exports: [PrivacyExportWorker, ApprovalExecutionWorker],
})
export class JobsModule {}
