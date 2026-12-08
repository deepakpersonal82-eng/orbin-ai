import { Module } from '@nestjs/common';
import { PlatformController } from './platform.controller';
import { PlatformPrivacyController } from './platform-privacy.controller';
import { PrivacyRequestController } from './privacy-request.controller';
import { PlatformGuard } from './platform.guard';
import { PlatformService } from './platform.service';
import { PlatformPrivacyService } from './platform-privacy.service';
import { PrivacyRequestService } from './privacy-request.service';
@Module({
  controllers: [PlatformController, PlatformPrivacyController, PrivacyRequestController],
  providers: [PlatformGuard, PlatformService, PlatformPrivacyService, PrivacyRequestService],
})
export class PlatformModule {}
