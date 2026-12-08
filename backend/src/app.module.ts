import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { TenantContextInterceptor } from './database/tenant-context.interceptor';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './config/env';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { JobsModule } from './jobs/jobs.module';
import { AuthModule } from './auth/auth.module';
import { BusinessCategoriesModule } from './business-categories/business-categories.module';
import { BusinessModule } from './business/business.module';
import { AiWorkforceModule } from './ai-workforce/ai-workforce.module';
import { KnowledgeModule } from './knowledge/knowledge.module';
import { CrmModule } from './crm/crm.module';
import { AppointmentsModule } from './appointments/appointments.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { PlatformModule } from './platform/platform.module';
import { AiEngineModule } from './ai-engine/ai-engine.module';
import { PublicChatModule } from './public-chat/public-chat.module';
import { ReliabilityModule } from './infrastructure/reliability.module';
import { RealtimeModule } from './realtime/realtime.module';
import { BillingModule } from './billing/billing.module';
import { MailModule } from './infrastructure/mail/mail.module';
import { RateLimitModule } from './common/rate-limit/rate-limit';
import { AuditModule } from './audit/audit.module';
import { ProvidersModule } from './infrastructure/providers/providers.module';
import { QuestionnairesModule } from './questionnaires/questionnaires.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { AgentTasksModule } from './agent-tasks/agent-tasks.module';
import { AgentApprovalsModule } from './agent-approvals/agent-approvals.module';
import { WorkflowsModule } from './workflows/workflows.module';
import { MetaModule } from './meta/meta.module';
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    DatabaseModule,
    HealthModule,
    MetaModule,
    JobsModule,
    AuthModule,
    BusinessCategoriesModule,
    BusinessModule,
    QuestionnairesModule,
    AiWorkforceModule,
    KnowledgeModule,
    CrmModule,
    AppointmentsModule,
    NotificationsModule,
    AnalyticsModule,
    PlatformModule,
    AiEngineModule,
    PublicChatModule,
    ReliabilityModule,
    RealtimeModule,
    BillingModule,
    MailModule,
    RateLimitModule,
    AuditModule,
    ProvidersModule,
    WebhooksModule,
    IntegrationsModule,
    AgentTasksModule,
    AgentApprovalsModule,
    WorkflowsModule,
  ],
  providers: [{ provide: APP_INTERCEPTOR, useClass: TenantContextInterceptor }],
})
export class AppModule {}
