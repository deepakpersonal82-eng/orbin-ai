import { Global, Module } from '@nestjs/common';
import { createEmbeddingProvider } from './embedding.provider';
import { LocalStorageProvider } from '../storage/storage.provider';
@Global()
@Module({
  providers: [
    { provide: 'EMBEDDING_PROVIDER', useFactory: createEmbeddingProvider },
    { provide: 'STORAGE_PROVIDER', useFactory: () => new LocalStorageProvider(process.env.STORAGE_ROOT || './storage') },
  ],
  exports: ['EMBEDDING_PROVIDER', 'STORAGE_PROVIDER'],
})
export class ProvidersModule {}
