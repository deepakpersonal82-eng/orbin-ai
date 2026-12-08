import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { BusinessCategoriesService } from './business-categories.service';
@ApiTags('business-categories')
@Controller('public/business-categories')
export class BusinessCategoriesController {
  constructor(private readonly service: BusinessCategoriesService) {}
  @Get() list() {
    return this.service.list();
  }
}
