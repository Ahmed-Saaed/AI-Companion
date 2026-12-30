import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ApiEnv } from '../../config/env.schema.js';
import { OBJECT_STORAGE_PORT, type ObjectStoragePort } from '../ports/index.js';
import { S3ObjectStorageAdapter } from './s3-object-storage.adapter.js';

function createStubObjectStorage(): ObjectStoragePort {
  return {
    async createPresignedUpload(request) {
      return {
        uploadUrl: `http://10.0.2.2:9000/ai-companion-private/${encodeURIComponent(request.objectKey)}`,
        method: 'PUT',
        requiredHeaders: { 'content-type': request.contentType },
        expiresAtIso: new Date(Date.now() + request.expiresInSeconds * 1000).toISOString(),
      };
    },
    async putObjectBuffer() {},
    async inspectUploadedObjectHeader() {
      return {
        exists: false,
        byteLength: 0,
        contentType: null,
        headerBytes: new Uint8Array(),
      };
    },
    async inspectAndHashObject() {
      return {
        exists: false,
        byteLength: 0,
        contentType: null,
        headerBytes: new Uint8Array(),
        contentHash: '',
        exceededMaxBytes: false,
      };
    },
    async downloadObjectToTempFile() {},
    async deleteObject() {},
  };
}

@Global()
@Module({
  providers: [
    {
      provide: OBJECT_STORAGE_PORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<ApiEnv, true>): ObjectStoragePort => {
        const adapterMode = config.get('ADAPTER_MODE', { infer: true });
        if (adapterMode === 'stub') {
          return createStubObjectStorage();
        }
        return new S3ObjectStorageAdapter({
          internalEndpoint: config.get('S3_INTERNAL_ENDPOINT', { infer: true }),
          publicEndpoint: config.get('S3_PUBLIC_ENDPOINT', { infer: true }),
          region: config.get('S3_REGION', { infer: true }),
          bucket: config.get('S3_BUCKET', { infer: true }),
          accessKeyId: config.get('S3_ACCESS_KEY_ID', { infer: true }),
          secretAccessKey: config.get('S3_SECRET_ACCESS_KEY', { infer: true }),
          forcePathStyle: config.get('S3_FORCE_PATH_STYLE', { infer: true }),
        });
      },
    },
  ],
  exports: [OBJECT_STORAGE_PORT],
})
export class StorageModule implements OnApplicationShutdown {
  constructor(@Inject(OBJECT_STORAGE_PORT) private readonly objectStorage: ObjectStoragePort) {}

  onApplicationShutdown(): void {
    if (this.objectStorage instanceof S3ObjectStorageAdapter) {
      this.objectStorage.destroy();
    }
  }
}
