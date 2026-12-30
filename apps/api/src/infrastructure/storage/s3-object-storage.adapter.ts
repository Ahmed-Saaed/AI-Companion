/**
 * WHY TWO S3Client INSTANCES AND WHEN_REQUIRED CHECKSUMS:
 * 1. Mobile clients on an Android emulator or device upload directly to S3_PUBLIC_ENDPOINT
 *    (e.g. http://10.0.2.2:9000 or public Cloudflare R2), whereas the API and worker run
 *    inside Docker/server networks and inspect/stream via S3_INTERNAL_ENDPOINT. Signing
 *    presigned PUT URLs with S3_PUBLIC_ENDPOINT guarantees the SigV4 Host header matches.
 * 2. AWS SDK v3.729+ defaults to adding CRC32 checksum headers on PutObject requests,
 *    which breaks direct mobile PUT uploads to MinIO and R2 unless set to WHEN_REQUIRED.
 */
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type {
  CreatePresignedUploadRequest,
  ObjectInspectAndHashSnapshot,
  ObjectMetadataSnapshot,
  ObjectStoragePort,
  PresignedUploadInstruction,
  PutObjectBufferRequest,
} from '../ports/index.js';

export interface S3ObjectStorageConfig {
  readonly internalEndpoint: string;
  readonly publicEndpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly forcePathStyle: boolean;
}

function isS3NotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const err = error as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    err.name === 'NotFound' ||
    err.name === 'NoSuchKey' ||
    err.Code === 'NotFound' ||
    err.Code === 'NoSuchKey' ||
    err.$metadata?.httpStatusCode === 404
  );
}

async function bodyToUint8Array(body: unknown): Promise<Uint8Array> {
  if (!body) {
    return new Uint8Array();
  }
  if (
    typeof body === 'object' &&
    'transformToByteArray' in body &&
    typeof (body as { transformToByteArray?: unknown }).transformToByteArray === 'function'
  ) {
    return (body as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray();
  }
  if (body instanceof Readable) {
    const chunks: Buffer[] = [];
    for await (const chunk of body) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    }
    return Buffer.concat(chunks);
  }
  throw new Error('Unsupported S3 response body stream type');
}

export class S3ObjectStorageAdapter implements ObjectStoragePort {
  private readonly internalClient: S3Client;
  private readonly publicPresignClient: S3Client;
  private readonly bucket: string;

  constructor(config: S3ObjectStorageConfig) {
    this.bucket = config.bucket;
    const sharedConfig = {
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      requestChecksumCalculation: 'WHEN_REQUIRED' as const,
      responseChecksumValidation: 'WHEN_REQUIRED' as const,
    };

    this.internalClient = new S3Client({
      ...sharedConfig,
      endpoint: config.internalEndpoint,
    });
    this.publicPresignClient = new S3Client({
      ...sharedConfig,
      endpoint: config.publicEndpoint,
    });
  }

  async createPresignedUpload(
    request: CreatePresignedUploadRequest,
  ): Promise<PresignedUploadInstruction> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: request.objectKey,
      ContentType: request.contentType,
      ContentLength: request.exactByteLength,
    });

    const uploadUrl = await getSignedUrl(this.publicPresignClient, command, {
      expiresIn: request.expiresInSeconds,
    });

    return {
      uploadUrl,
      method: 'PUT',
      requiredHeaders: {
        'content-type': request.contentType,
      },
      expiresAtIso: new Date(Date.now() + request.expiresInSeconds * 1000).toISOString(),
    };
  }

  async putObjectBuffer(request: PutObjectBufferRequest): Promise<void> {
    await this.internalClient.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: request.objectKey,
        ContentType: request.contentType,
        ContentLength: request.body.byteLength,
        Body: request.body,
      }),
    );
  }

  async inspectUploadedObjectHeader(
    objectKey: string,
    headerByteCount: number,
  ): Promise<ObjectMetadataSnapshot> {
    let byteLength = 0;
    let contentType: string | null = null;

    try {
      const head = await this.internalClient.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
        }),
      );
      byteLength = typeof head.ContentLength === 'number' ? head.ContentLength : 0;
      contentType = head.ContentType ?? null;
    } catch (error) {
      if (isS3NotFoundError(error)) {
        return {
          exists: false,
          byteLength: 0,
          contentType: null,
          headerBytes: new Uint8Array(),
        };
      }
      throw error;
    }

    if (byteLength === 0 || headerByteCount <= 0) {
      return {
        exists: true,
        byteLength,
        contentType,
        headerBytes: new Uint8Array(),
      };
    }

    const endByte = Math.min(byteLength, headerByteCount) - 1;
    const rangeResult = await this.internalClient.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
        Range: `bytes=0-${endByte}`,
      }),
    );
    const headerBytes = await bodyToUint8Array(rangeResult.Body);

    return {
      exists: true,
      byteLength,
      contentType,
      headerBytes,
    };
  }

  /**
   * WHY O(1) STREAMING inspectAndHashObject:
   * Finalizing a 50 MB PDF or EPUB must never buffer the whole file into Node heap RAM.
   * Streaming chunks from R2/MinIO lets us capture the leading magic bytes, compute the
   * authoritative SHA256 digest in one pass, and destroy the stream immediately if actual
   * bytes exceed maxBytes.
   */
  async inspectAndHashObject(
    objectKey: string,
    headerByteCount: number,
    maxBytes: number,
  ): Promise<ObjectInspectAndHashSnapshot> {
    let response;
    try {
      response = await this.internalClient.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
        }),
      );
    } catch (error) {
      if (isS3NotFoundError(error)) {
        return {
          exists: false,
          byteLength: 0,
          contentType: null,
          headerBytes: new Uint8Array(),
          contentHash: '',
          exceededMaxBytes: false,
        };
      }
      throw error;
    }

    const contentType = response.ContentType ?? null;
    const declaredLength =
      typeof response.ContentLength === 'number' ? response.ContentLength : null;

    if (declaredLength !== null && declaredLength > maxBytes) {
      if (response.Body instanceof Readable) {
        response.Body.destroy();
      }
      return {
        exists: true,
        byteLength: declaredLength,
        contentType,
        headerBytes: new Uint8Array(),
        contentHash: '',
        exceededMaxBytes: true,
      };
    }

    if (!response.Body) {
      return {
        exists: true,
        byteLength: 0,
        contentType,
        headerBytes: new Uint8Array(),
        contentHash: createHash('sha256').digest('hex'),
        exceededMaxBytes: false,
      };
    }

    const hash = createHash('sha256');
    const headerBuf = Buffer.alloc(Math.max(0, headerByteCount));
    let headerFilled = 0;
    let bytesRead = 0;

    if (response.Body instanceof Readable) {
      for await (const rawChunk of response.Body) {
        const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk as Uint8Array);
        bytesRead += chunk.byteLength;
        if (bytesRead > maxBytes) {
          response.Body.destroy();
          return {
            exists: true,
            byteLength: bytesRead,
            contentType,
            headerBytes: new Uint8Array(headerBuf.subarray(0, headerFilled)),
            contentHash: '',
            exceededMaxBytes: true,
          };
        }
        if (headerFilled < headerBuf.byteLength) {
          const toCopy = Math.min(chunk.byteLength, headerBuf.byteLength - headerFilled);
          chunk.copy(headerBuf, headerFilled, 0, toCopy);
          headerFilled += toCopy;
        }
        hash.update(chunk);
      }
    } else {
      const bytes = await bodyToUint8Array(response.Body);
      bytesRead = bytes.byteLength;
      if (bytesRead > maxBytes) {
        return {
          exists: true,
          byteLength: bytesRead,
          contentType,
          headerBytes: bytes.subarray(0, Math.max(0, headerByteCount)),
          contentHash: '',
          exceededMaxBytes: true,
        };
      }
      const toCopy = Math.min(bytes.byteLength, headerBuf.byteLength);
      Buffer.from(bytes.buffer, bytes.byteOffset, toCopy).copy(headerBuf, 0, 0, toCopy);
      headerFilled = toCopy;
      hash.update(bytes);
    }

    return {
      exists: true,
      byteLength: bytesRead,
      contentType,
      headerBytes: new Uint8Array(headerBuf.subarray(0, headerFilled)),
      contentHash: hash.digest('hex'),
      exceededMaxBytes: false,
    };
  }

  async downloadObjectToTempFile(objectKey: string, destinationFilePath: string): Promise<void> {
    await mkdir(dirname(destinationFilePath), { recursive: true });
    const response = await this.internalClient.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
      }),
    );

    if (!response.Body) {
      throw new Error(`Object ${objectKey} returned an empty response body`);
    }

    if (response.Body instanceof Readable) {
      await pipeline(response.Body, createWriteStream(destinationFilePath));
      return;
    }

    const bytes = await bodyToUint8Array(response.Body);
    await pipeline(Readable.from([bytes]), createWriteStream(destinationFilePath));
  }

  async deleteObject(objectKey: string): Promise<void> {
    try {
      await this.internalClient.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
        }),
      );
    } catch (error) {
      if (isS3NotFoundError(error)) {
        return;
      }
      throw error;
    }
  }

  destroy(): void {
    this.internalClient.destroy();
    this.publicPresignClient.destroy();
  }
}
