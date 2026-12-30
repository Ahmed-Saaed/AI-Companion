import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ApiEnv } from '../../config/env.schema.js';
import { DOCUMENT_PARSER_PORT, type DocumentParserPort } from '../ports/index.js';
import { IsolatedDocumentParserAdapter } from './isolated-document-parser.adapter.js';

function createStubDocumentParser(): DocumentParserPort {
  return {
    async parseFromTempFile() {
      return {
        status: 'ok',
        title: null,
        author: null,
        totalPages: 1,
        chapterCount: 1,
        detectedLanguage: 'en',
        segments: [
          {
            ordinal: 0,
            text: 'Stub extracted book passage for offline development.',
            pageNumber: 1,
            chapterIndex: 1,
            chapterTitle: 'Chapter 1',
            spineHref: null,
            sectionPath: 'Chapter 1',
            charStart: 0,
            charEnd: 52,
          },
        ],
      };
    },
  };
}

@Global()
@Module({
  providers: [
    {
      provide: DOCUMENT_PARSER_PORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<ApiEnv, true>): DocumentParserPort => {
        const adapterMode = config.get('ADAPTER_MODE', { infer: true });
        if (adapterMode === 'stub') {
          return createStubDocumentParser();
        }
        return new IsolatedDocumentParserAdapter();
      },
    },
  ],
  exports: [DOCUMENT_PARSER_PORT],
})
export class DocumentParserModule {}
