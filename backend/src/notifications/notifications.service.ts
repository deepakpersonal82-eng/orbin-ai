import { BadRequestException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/client';
@Injectable()
export class NotificationsService {
  constructor(private readonly db: DatabaseService) {}
  async list(t: string, userId: string) {
    return (
      await this.db.query('select * from notifications where tenant_id=$1 and user_id=$2 order by created_at desc limit 100', [t, userId])
    ).rows;
  }
  async unread(t: string, userId: string) {
    const r = await this.db.query('select count(*)::int count from notifications where tenant_id=$1 and user_id=$2 and read_at is null', [
      t,
      userId,
    ]);
    return r.rows[0];
  }
  async markRead(t: string, userId: string, id?: string) {
    if (id !== undefined && !/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('id must be a UUID');
    await this.db.query(`update notifications set read_at=now() where tenant_id=$1 and user_id=$2 and ($3::uuid is null or id=$3)`, [
      t,
      userId,
      id ?? null,
    ]);
    return { success: true };
  }
}
