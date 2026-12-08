import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/client';

@Injectable()
export class BusinessCategoriesService {
  constructor(private readonly db: DatabaseService) {}

  async list() {
    return (await this.db.query('select code,label,description from business_categories where active=true order by sort_order, label'))
      .rows;
  }
}
