import { Module } from '@nestjs/common';
import { PublicChatController } from './public-chat.controller';
import { PublicChatService } from './public-chat.service';
import { PublicChatPolicyService } from './public-chat-policy.service';
import { ChatSessionGuard } from './chat-session.guard';
import { AiEngineModule } from '../ai-engine/ai-engine.module';

@Module({
  imports: [AiEngineModule],
  controllers: [PublicChatController],
  providers: [PublicChatService, PublicChatPolicyService, ChatSessionGuard],
  exports: [PublicChatService, ChatSessionGuard],
})
export class PublicChatModule {}
