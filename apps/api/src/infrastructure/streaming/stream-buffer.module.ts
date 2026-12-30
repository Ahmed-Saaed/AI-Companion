import { Global, Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { STREAM_BUFFER_PORT, type StreamBufferPort } from '../ports/index.js';
import { REDIS_CLIENT } from '../redis/redis.module.js';
import {
  InMemoryStreamBufferAdapter,
  RedisStreamBufferAdapter,
} from './redis-stream-buffer.adapter.js';

@Global()
@Module({
  providers: [
    {
      provide: STREAM_BUFFER_PORT,
      inject: [{ token: REDIS_CLIENT, optional: true }],
      useFactory: (redis: Redis | null): StreamBufferPort => {
        if (redis) {
          return new RedisStreamBufferAdapter(redis);
        }
        return new InMemoryStreamBufferAdapter();
      },
    },
  ],
  exports: [STREAM_BUFFER_PORT],
})
export class StreamBufferModule {}
