import { Global, Module } from '@nestjs/common';
import { DatabaseService } from './client';
@Global()
@Module({ providers: [DatabaseService], exports: [DatabaseService] })
export class DatabaseModule {}
