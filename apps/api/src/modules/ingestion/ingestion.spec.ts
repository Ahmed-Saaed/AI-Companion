import { describe, expect, it } from 'vitest';
import {
  detectDocumentLanguage,
  normalizeArabicSearchText,
  normalizeNoteFilename,
} from '@ai-companion/shared';
import { IngestionValidationService } from '../documents/ingestion-validation.service.js';
import { MarkdownChunkerService } from './markdown-chunker.service.js';

const chunker = new MarkdownChunkerService();
const validator = new IngestionValidationService();
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('MarkdownChunkerService', () => {
  it('splits markdown by heading and keeps offsets reproducing content', () => {
    const text = '# Intro\n\nHello world.\n\n## Part\n\nSecond section text.\n';
    const chunks = chunker.chunk(text, 'md');
    expect(chunks.length).toBe(2);
    for (const c of chunks) {
      expect(text.slice(c.charStart, c.charEnd)).toBe(c.content);
    }
    expect(chunks[0]?.sectionPath).toBe('Intro');
    expect(chunks[1]?.sectionPath).toBe('Intro > Part');
    expect(chunks[1]?.lineStart).toBe(5);
  });

  it('ignores # inside code fences and for txt files', () => {
    const fenced = '```\n# not a heading\n```\n\ntext';
    expect(chunker.chunk(fenced, 'md').every((c) => c.headingLevel === null)).toBe(true);
    const txt = '# looks like heading\n\nbody';
    expect(chunker.chunk(txt, 'txt')[0]?.sectionPath).toBeNull();
  });

  it('respects the hard cap and overlaps long prose without a heading', () => {
    const sentence = 'The quick brown fox jumps over the lazy dog. ';
    const text = sentence.repeat(400);
    const chunks = chunker.chunk(text, 'txt', {
      targetTokens: 100,
      overlapTokens: 20,
      hardCapTokens: 150,
    });
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((c) => c.tokenCount <= 150)).toBe(true);
    const second = chunks[1];
    const first = chunks[0];
    if (first && second) {
      expect(second.charStart).toBeLessThan(first.charEnd);
    }
  });

  it('splits a single oversized paragraph under the hard cap', () => {
    const text = 'word '.repeat(3000);
    const chunks = chunker.chunk(text, 'txt', { hardCapTokens: 200, targetTokens: 150 });
    expect(chunks.every((c) => c.tokenCount <= 200)).toBe(true);
  });

  it('chunks Arabic text and resets overlap at heading boundaries (Spec 0005 AC-6)', () => {
    // covers: Spec 0005 AC-6
    const text =
      '# مقدمة\n\nهذا نص عربي للاختبار.\n\n## تفاصيل\n\nفقرة ثانية مستقلة.\n\n# خاتمة\n\nنهاية الملاحظة.';
    const chunks = chunker.chunk(text, 'md');
    expect(chunks).toHaveLength(3);
    expect(chunks[0]?.sectionPath).toBe('مقدمة');
    expect(chunks[1]?.sectionPath).toBe('مقدمة > تفاصيل');
    expect(chunks[1]?.content.startsWith('## تفاصيل')).toBe(true);
    expect(chunks[1]?.content).not.toContain('هذا نص عربي');
    expect(chunks[2]?.sectionPath).toBe('خاتمة');
    for (const c of chunks) {
      expect(text.slice(c.charStart, c.charEnd)).toBe(c.content);
    }
  });
});

describe('IngestionValidationService', () => {
  it('accepts plain text starting with MZ', () => {
    expect(validator.validateNoteBytes(enc('MZ is fine'), 1000).ok).toBe(true);
  });

  it('rejects NUL, PDF, invalid UTF-8, empty and whitespace only in precedence order', () => {
    const code = (b: Uint8Array): string | true => {
      const r = validator.validateNoteBytes(b, 100);
      return r.ok ? true : r.failureCode;
    };
    expect(code(new Uint8Array())).toBe('EMPTY_DOCUMENT');
    expect(code(enc('%PDF-1.4 hi'))).toBe('INVALID_FILE_SIGNATURE');
    expect(code(new Uint8Array([0x61, 0x00, 0x62]))).toBe('INVALID_FILE_SIGNATURE');
    expect(code(new Uint8Array([0xc3, 0x28]))).toBe('INVALID_UTF8_ENCODING');
    expect(code(enc('   \n\t'))).toBe('EMPTY_DOCUMENT');
    expect(code(new Uint8Array(101).fill(0x61))).toBe('FILE_TOO_LARGE');
  });

  it('rejects a real PE header but strips a BOM and normalizes CRLF (Spec 0005 AC-3)', () => {
    const pe = new Uint8Array(128);
    pe[0] = 0x4d;
    pe[1] = 0x5a;
    pe[0x3c] = 0x40;
    pe.set([0x50, 0x45, 0x00, 0x00], 0x40);
    const bad = validator.validateNoteBytes(pe, 1000);
    expect(bad.ok).toBe(false);
    const ok = validator.validateNoteBytes(enc('\uFEFFa\r\nb'), 100);
    expect(ok.ok && ok.normalizedText).toBe('a\nb');
  });

  it('rejects PNG, JPEG, GIF, ZIP, ELF, and BOM-only whitespace (Spec 0005 AC-3)', () => {
    // covers: Spec 0005 AC-3
    const samples: ReadonlyArray<[Uint8Array, string]> = [
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'INVALID_FILE_SIGNATURE'],
      [new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'INVALID_FILE_SIGNATURE'],
      [enc('GIF89a...'), 'INVALID_FILE_SIGNATURE'],
      [new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14]), 'INVALID_FILE_SIGNATURE'],
      [new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02]), 'INVALID_FILE_SIGNATURE'],
      [enc('\uFEFF   \r\n\t '), 'EMPTY_DOCUMENT'],
    ];

    for (const [bytes, expectedCode] of samples) {
      const res = validator.validateNoteBytes(bytes, 1000);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.failureCode).toBe(expectedCode);
      }
    }
  });
});

describe('shared text helpers', () => {
  it('detects languages and normalizes Arabic', () => {
    expect(detectDocumentLanguage('12345 ---')).toBe('en');
    expect(detectDocumentLanguage('هذا نص عربي طويل')).toBe('ar');
    expect(detectDocumentLanguage('hello world and some مرحبا بك في')).toBe('mixed');
    expect(normalizeArabicSearchText('أَحْمَد')).toBe('احمد');
    expect(normalizeNoteFilename('ملاحظة.md', 'md')).toBe('note.md');
    expect(normalizeNoteFilename('My Notes.TXT', 'txt')).toBe('my-notes.txt');
  });
});
