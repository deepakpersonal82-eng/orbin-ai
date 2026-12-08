import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { PublicChatService } from './public-chat.service';

/**
 * Authenticates a public chat session from `x-chat-session-token` (or `?token=` for EventSource clients, which cannot
 * send headers) and attaches `req.chatSession = { tenant_id, conversation_id }`.
 */
@Injectable()
export class ChatSessionGuard implements CanActivate {
  constructor(private readonly chat: PublicChatService) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const token = req.headers['x-chat-session-token'] ?? req.query?.token;
    req.chatSession = await this.chat.sessionContext(String(req.params?.id ?? ''), typeof token === 'string' ? token : undefined);
    return true;
  }
}
