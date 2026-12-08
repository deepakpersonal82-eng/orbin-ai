import { Module } from '@nestjs/common';
import { RealtimeController } from './realtime.controller';
import { PublicChatModule } from '../public-chat/public-chat.module';

@Module({ imports: [PublicChatModule], controllers: [RealtimeController] })
export class RealtimeModule {}
