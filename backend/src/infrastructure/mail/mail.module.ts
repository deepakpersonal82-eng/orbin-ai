import { Global, Module } from '@nestjs/common';
import { createMailer } from './mailer';
import { MailService } from './mail.service';

@Global()
@Module({ providers: [{ provide: 'MAILER', useFactory: () => createMailer() }, MailService], exports: ['MAILER', MailService] })
export class MailModule {}
