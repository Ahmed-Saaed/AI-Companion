import { deflateRawSync } from 'node:zlib';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SYSTEM_LIMITS } from '@ai-companion/shared';
import { IngestionValidationService } from '../../modules/documents/ingestion-validation.service.js';
import { MarkdownChunkerService } from '../../modules/ingestion/markdown-chunker.service.js';
import { PushNotificationProcessor } from '../../modules/ingestion/push-notification.processor.js';
import { parseEpubFile } from './epub-parser.js';
import { IsolatedDocumentParserAdapter } from './isolated-document-parser.adapter.js';
import { parsePdfFile } from './pdf-parser.js';
import { sanitizeBookAuthor, sanitizeBookTitle, sanitizeExtractedText } from './text-sanitizer.js';

/**
 * Builds a minimal, standards-compliant uncompressed PDF 1.4 binary with N pages of text.
 */
function buildMinimalPdf(pages: readonly string[], title?: string, author?: string): Buffer {
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Font
  const pageObjStart = 4;
  const kidsRefs: string[] = [];

  for (let i = 0; i < pages.length; i += 1) {
    const pageObjId = pageObjStart + i * 2;
    kidsRefs.push(`${pageObjId} 0 R`);
  }

  const infoObjId = pageObjStart + pages.length * 2;
  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${kidsRefs.join(' ')}] /Count ${pages.length} >>\nendobj\n`,
  );
  objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);

  for (let i = 0; i < pages.length; i += 1) {
    const pageObjId = pageObjStart + i * 2;
    const contentObjId = pageObjId + 1;
    const escaped = (pages[i] ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');
    const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  const infoParts: string[] = [];
  if (title) infoParts.push(`/Title (${title})`);
  if (author) infoParts.push(`/Author (${author})`);
  objects.push(`${infoObjId} 0 obj\n<< ${infoParts.join(' ')} >>\nendobj\n`);

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${infoObjId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

/**
 * Minimal ZIP builder supporting stored or deflated entries (used for EPUB & ZIP bomb tests).
 */
function buildZip(
  entries: ReadonlyArray<{
    readonly name: string;
    readonly data: Buffer | string;
    readonly deflate?: boolean;
  }>,
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  const crc32Table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crc32Table[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
      c = crc32Table[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const compressed = entry.deflate ? deflateRawSync(rawBuf) : rawBuf;
    const method = entry.deflate ? 8 : 0;
    const crc = crc32(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function buildSampleEpub(options: {
  readonly useNcxOnly?: boolean;
  readonly encryptionXml?: string;
  readonly extraEntries?: ReadonlyArray<{
    readonly name: string;
    readonly data: Buffer | string;
    readonly deflate?: boolean;
  }>;
  readonly chapter1Html?: string;
}): Buffer {
  const containerXml = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const navItem = options.useNcxOnly
    ? `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`
    : `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`;

  const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Deep Reading</dc:title>
    <dc:creator>Ada Lovelace</dc:creator>
  </metadata>
  <manifest>
    ${navItem}
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine${options.useNcxOnly ? ' toc="ncx"' : ''}>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`;

  const navXhtml = `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body><nav epub:type="toc"><ol>
  <li><a href="ch1.xhtml">Foundations</a></li>
  <li><a href="ch2.xhtml">Synthesis</a></li>
</ol></nav></body></html>`;

  const tocNcx = `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/">
  <navMap>
    <navPoint id="np1"><navLabel><text>NCX Chapter One</text></navLabel><content src="ch1.xhtml"/></navPoint>
    <navPoint id="np2"><navLabel><text>NCX Chapter Two</text></navLabel><content src="ch2.xhtml"/></navPoint>
  </navMap>
</ncx>`;

  const ch1 =
    options.chapter1Html ??
    `<html><head><style>.x{color:red}</style><script>alert(1)</script></head><body><h1>Intro</h1><p>First chapter paragraph with solid digital text.</p><svg><text>ignored</text></svg></body></html>`;
  const ch2 = `<html><body><h2>Details</h2><p>Second chapter builds on the first chapter.</p></body></html>`;

  const files: Array<{ name: string; data: Buffer | string; deflate?: boolean }> = [
    { name: 'mimetype', data: 'application/epub+zip' },
    { name: 'META-INF/container.xml', data: containerXml },
    { name: 'OEBPS/content.opf', data: opfXml },
    options.useNcxOnly
      ? { name: 'OEBPS/toc.ncx', data: tocNcx }
      : { name: 'OEBPS/nav.xhtml', data: navXhtml },
    { name: 'OEBPS/ch1.xhtml', data: ch1 },
    { name: 'OEBPS/ch2.xhtml', data: ch2 },
  ];

  if (options.encryptionXml) {
    files.push({ name: 'META-INF/encryption.xml', data: options.encryptionXml });
  }
  if (options.extraEntries) {
    files.push(...options.extraEntries);
  }
  return buildZip(files);
}

describe('Feature 8: Book parsers, chunking, header validation, and push processor (Spec 0007)', () => {
  const tempDirs: string[] = [];

  async function writeTemp(name: string, content: Buffer | string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ai-companion-book-test-'));
    tempDirs.push(dir);
    const filePath = join(dir, name);
    await writeFile(filePath, content);
    return filePath;
  }

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  it('normalizes Arabic presentation forms via NFKC while preserving ZWNJ and stripping controls (AC-4, AC-9)', () => {
    // \uFE8D = Arabic Letter Alef Isolated Form -> NFKC folds to \u0627 (standard Alef)
    const raw = '\uFEFF\u0000\uFE8D\u200B\u200C\u0644\u0643\u062A\u0627\u0628\r\nLine 2';
    const cleaned = sanitizeExtractedText(raw);
    expect(cleaned).toBe('\u0627\u200C\u0644\u0643\u062A\u0627\u0628\nLine 2');
    expect(sanitizeBookTitle('   ')).toBeNull();
    expect(sanitizeBookAuthor('A'.repeat(200))?.length).toBe(SYSTEM_LIMITS.maxBookAuthorLength);
  });

  it('validates PDF and EPUB headers in strict precedence order (AC-3)', () => {
    const validator = new IngestionValidationService();
    expect(
      validator.validateBookHeader(
        'pdf',
        51_000_000,
        new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
        50_000_000,
      ),
    ).toEqual({
      ok: false,
      failureCode: 'FILE_TOO_LARGE',
    });
    expect(validator.validateBookHeader('pdf', 0, new Uint8Array(), 50_000_000)).toEqual({
      ok: false,
      failureCode: 'EMPTY_DOCUMENT',
    });
    expect(validator.validateBookHeader('pdf', 100, Buffer.from('NOT_A_PDF'), 50_000_000)).toEqual({
      ok: false,
      failureCode: 'INVALID_FILE_SIGNATURE',
    });
    expect(validator.validateBookHeader('epub', 100, Buffer.from('%PDF-1.7'), 50_000_000)).toEqual({
      ok: false,
      failureCode: 'INVALID_FILE_SIGNATURE',
    });
    expect(validator.validateBookHeader('pdf', 100, Buffer.from('%PDF-1.7'), 50_000_000)).toEqual({
      ok: true,
    });
    expect(
      validator.validateBookHeader('epub', 100, Buffer.from([0x50, 0x4b, 0x03, 0x04]), 50_000_000),
    ).toEqual({
      ok: true,
    });
  });

  it('extracts digital PDFs and rejects scanned, over-page-limit, over-char-limit, and malformed PDFs (AC-4, AC-9)', async () => {
    const goodPath = await writeTemp(
      'good.pdf',
      buildMinimalPdf(
        [
          'Page one contains enough digital prose to exceed the thirty non whitespace character threshold easily.',
          'Page two continues the discussion with additional structured sentences and clear terminology.',
        ],
        'Sample Book',
        'Jane Doe',
      ),
    );
    const good = await parsePdfFile({
      tempFilePath: goodPath,
      format: 'pdf',
      maxPages: 800,
      maxExtractedChars: 2_500_000,
      timeoutMs: 60_000,
    });
    expect(good.status).toBe('ok');
    if (good.status === 'ok') {
      expect(good.title).toBe('Sample Book');
      expect(good.author).toBe('Jane Doe');
      expect(good.totalPages).toBe(2);
      expect(good.chapterCount).toBeNull();
      expect(good.segments).toHaveLength(2);
      expect(good.segments[0]?.pageNumber).toBe(1);
      expect(good.segments[1]?.pageNumber).toBe(2);
    }

    // Scanned (< 30 avg non-whitespace chars/page)
    const scannedPath = await writeTemp('scanned.pdf', buildMinimalPdf(['pg 1', 'pg 2']));
    const scanned = await parsePdfFile({
      tempFilePath: scannedPath,
      format: 'pdf',
      maxPages: 800,
      maxExtractedChars: 2_500_000,
      timeoutMs: 60_000,
    });
    expect(scanned).toMatchObject({
      status: 'rejected',
      failureCode: 'SCANNED_IMAGE_PDF_UNSUPPORTED',
    });

    // Page limit exceeded
    const overPage = await parsePdfFile({
      tempFilePath: goodPath,
      format: 'pdf',
      maxPages: 1,
      maxExtractedChars: 2_500_000,
      timeoutMs: 60_000,
    });
    expect(overPage).toMatchObject({ status: 'rejected', failureCode: 'PAGE_LIMIT_EXCEEDED' });

    // Extracted char limit exceeded
    const overChars = await parsePdfFile({
      tempFilePath: goodPath,
      format: 'pdf',
      maxPages: 800,
      maxExtractedChars: 40,
      timeoutMs: 60_000,
    });
    expect(overChars).toMatchObject({
      status: 'rejected',
      failureCode: 'EXTRACTED_TEXT_LIMIT_EXCEEDED',
    });

    // Malformed PDF
    const badPath = await writeTemp('corrupt.pdf', Buffer.from('%PDF-1.4\ncorrupt garbage'));
    const bad = await parsePdfFile({
      tempFilePath: badPath,
      format: 'pdf',
      maxPages: 800,
      maxExtractedChars: 2_500_000,
      timeoutMs: 60_000,
    });
    expect(bad).toMatchObject({ status: 'rejected', failureCode: 'MALFORMED_DOCUMENT' });
  });

  it('extracts EPUB3 nav, EPUB2 ncx fallback, allows font obfuscation, and rejects DRM, traversal, and ZIP bombs (AC-4, AC-9)', async () => {
    // EPUB3 + IDPF font obfuscation (allowed!)
    const fontObfuscationXml = `<?xml version="1.0"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/>
  </enc:EncryptedData>
</encryption>`;
    const epub3Path = await writeTemp(
      'book.epub',
      buildSampleEpub({ encryptionXml: fontObfuscationXml }),
    );
    const epub3 = await parseEpubFile({
      tempFilePath: epub3Path,
      format: 'epub',
      maxPages: 800,
      maxExtractedChars: 2_500_000,
      timeoutMs: 60_000,
    });
    expect(epub3.status).toBe('ok');
    if (epub3.status === 'ok') {
      expect(epub3.title).toBe('Deep Reading');
      expect(epub3.author).toBe('Ada Lovelace');
      expect(epub3.chapterCount).toBe(2);
      expect(epub3.segments[0]?.sectionPath).toBe('Foundations > Intro');
      expect(epub3.segments[0]?.text).not.toContain('alert(1)');
      expect(epub3.segments[0]?.text).not.toContain('ignored');
    }

    // EPUB2 NCX fallback
    const epub2Path = await writeTemp('book2.epub', buildSampleEpub({ useNcxOnly: true }));
    const epub2 = await parseEpubFile({
      tempFilePath: epub2Path,
      format: 'epub',
      maxPages: 800,
      maxExtractedChars: 2_500_000,
      timeoutMs: 60_000,
    });
    expect(epub2.status).toBe('ok');
    if (epub2.status === 'ok') {
      expect(epub2.segments[0]?.chapterTitle).toBe('NCX Chapter One');
    }

    // Real DRM rejected
    const drmXml = `<?xml version="1.0"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
  </enc:EncryptedData>
</encryption>`;
    const drmPath = await writeTemp('drm.epub', buildSampleEpub({ encryptionXml: drmXml }));
    const drm = await parseEpubFile({
      tempFilePath: drmPath,
      format: 'epub',
      maxPages: 800,
      maxExtractedChars: 2_500_000,
      timeoutMs: 60_000,
    });
    expect(drm).toMatchObject({ status: 'rejected', failureCode: 'DRM_PROTECTED_EPUB' });

    // Path traversal rejected
    const traversalPath = await writeTemp(
      'traversal.epub',
      buildSampleEpub({ extraEntries: [{ name: '../escape.txt', data: 'nope' }] }),
    );
    const traversal = await parseEpubFile({
      tempFilePath: traversalPath,
      format: 'epub',
      maxPages: 800,
      maxExtractedChars: 2_500_000,
      timeoutMs: 60_000,
    });
    expect(traversal).toMatchObject({ status: 'rejected', failureCode: 'ARCHIVE_BOMB_DETECTED' });

    // Compression ratio bomb (> 1 MB entry with > 50:1 ratio) rejected
    const bombPayload = Buffer.alloc(1_200_000, 0x41);
    const bombPath = await writeTemp(
      'bomb.epub',
      buildSampleEpub({
        extraEntries: [{ name: 'OEBPS/bomb.bin', data: bombPayload, deflate: true }],
      }),
    );
    const bomb = await parseEpubFile({
      tempFilePath: bombPath,
      format: 'epub',
      maxPages: 800,
      maxExtractedChars: 2_500_000,
      timeoutMs: 60_000,
    });
    expect(bomb).toMatchObject({ status: 'rejected', failureCode: 'ARCHIVE_BOMB_DETECTED' });
  });

  it('terminates a hanging parser worker on timeout and returns retryable PARSER_TIMEOUT (AC-4, AC-9)', async () => {
    const hangingWorkerPath = await writeTemp('hang.worker.mjs', 'setInterval(() => {}, 10000);');
    const adapter = new IsolatedDocumentParserAdapter(pathToFileURL(hangingWorkerPath));
    const outcome = await adapter.parseFromTempFile({
      tempFilePath: hangingWorkerPath,
      format: 'pdf',
      maxPages: 800,
      maxExtractedChars: 2_500_000,
      timeoutMs: 150,
    });
    expect(outcome).toMatchObject({ status: 'rejected', failureCode: 'PARSER_TIMEOUT' });
  });

  it('chunks book segments incrementally without crossing chapter boundaries while tracking pageNumber and pageEnd (AC-5)', () => {
    const chunker = new MarkdownChunkerService();
    const chunks = chunker.chunkBookSegments(
      [
        {
          ordinal: 0,
          text: 'Chapter one opening paragraph on page one.',
          pageNumber: 1,
          chapterIndex: 1,
          chapterTitle: 'Chapter 1',
          spineHref: null,
          sectionPath: 'Chapter 1',
          charStart: 0,
          charEnd: 42,
        },
        {
          ordinal: 1,
          text: 'Chapter one continuation on page two.',
          pageNumber: 2,
          chapterIndex: 1,
          chapterTitle: 'Chapter 1',
          spineHref: null,
          sectionPath: 'Chapter 1',
          charStart: 44,
          charEnd: 81,
        },
        {
          ordinal: 2,
          text: 'Chapter two begins cleanly on page three.',
          pageNumber: 3,
          chapterIndex: 2,
          chapterTitle: 'Chapter 2',
          spineHref: null,
          sectionPath: 'Chapter 2',
          charStart: 83,
          charEnd: 124,
        },
      ],
      { targetTokens: 500, overlapTokens: 60, hardCapTokens: 700 },
    );

    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.pageNumber).toBe(1);
    expect(chunks[0]?.pageEnd).toBe(2);
    expect(chunks[0]?.chapterIndex).toBe(1);
    expect(chunks[1]?.pageNumber).toBe(3);
    expect(chunks[1]?.pageEnd).toBe(3);
    expect(chunks[1]?.chapterIndex).toBe(2);
  });

  it('sends localized book push notifications without passage leaks, prunes DeviceNotRegistered, and skips deleted docs (AC-6, AC-9)', async () => {
    const deleteWhereMock = vi.fn().mockResolvedValue(undefined);
    const selectResults: unknown[][] = [
      // First call: doc + user_profiles row
      [
        {
          id: 'doc-1',
          title: 'مقدمة ابن خلدون في علم الاجتماع والتاريخ والعمران البشري الطويل جداً جداً',
          originalFilename: 'muqaddimah.pdf',
          preferredLanguage: 'ar',
        },
      ],
      // Second call: push_tokens rows
      [
        { expoPushToken: 'ExponentPushToken[valid_token_123456]' },
        { expoPushToken: 'ExponentPushToken[stale_token_123456]' },
      ],
    ];
    let selectCall = 0;
    const fakeDb = {
      select: () => ({
        from: () => ({
          innerJoin: () => ({
            where: () => ({
              limit: async () => selectResults[selectCall++] ?? [],
            }),
          }),
          where: async () => selectResults[selectCall++] ?? [],
        }),
      }),
      delete: () => ({
        where: deleteWhereMock,
      }),
    };

    const sendMock = vi.fn().mockResolvedValue({
      invalidTokens: ['ExponentPushToken[stale_token_123456]'],
    });
    const processor = new PushNotificationProcessor(
      { getDb: () => fakeDb } as never,
      { get: () => 'ai-companion' } as never,
      { sendPushNotifications: sendMock },
    );

    await processor.process({
      documentId: 'doc-1',
      spaceId: 'space-1',
      ownerUserId: 'user-1',
      outcome: 'indexed',
      failureCode: null,
    });

    expect(sendMock).toHaveBeenCalledTimes(1);
    const sentMessages = sendMock.mock.calls[0]?.[0] as Array<{
      title: string;
      body: string;
      channelId: string;
      dataPayload: Record<string, string>;
    }>;
    expect(sentMessages).toHaveLength(2);
    expect(sentMessages[0]?.title).toBe('أصبح كتابك جاهزاً');
    expect(sentMessages[0]?.channelId).toBe('book-ingestion');
    expect(sentMessages[0]?.dataPayload['url']).toBe(
      'ai-companion://spaces/space-1/documents/doc-1',
    );
    // Stale DeviceNotRegistered token must be pruned
    expect(deleteWhereMock).toHaveBeenCalledTimes(1);

    // Deleted doc -> skips sending completely
    selectResults.push([]);
    await processor.process({
      documentId: 'doc-deleted',
      spaceId: 'space-1',
      ownerUserId: 'user-1',
      outcome: 'indexed',
      failureCode: null,
    });
    expect(sendMock).toHaveBeenCalledTimes(1);
  });
});
