/**
 * WHY STREAMING yauzl + fast-xml-parser (NO ENTITIES) + htmlparser2 FOR EPUB:
 * 1. EPUB files are untrusted ZIP archives. Opening with yauzl lazyEntries: true and
 *    validateEntrySizes: true while counting ACTUAL streamed decompressed bytes defeats
 *    forged ZIP central-directory headers, archive bombs (>200 MB total, >20 MB entry,
 *    >500 entries, >50:1 ratio over 1 MB), symlinks, and URL-decoded path traversal.
 * 2. fast-xml-parser runs with processEntities: false to block XXE/billion-laughs attacks,
 *    and normalizes opf:/dc: prefixes + single-item <spine><itemref> arrays.
 * 3. META-INF/encryption.xml explicitly distinguishes benign font obfuscation
 *    (IDPF http://www.idpf.org/2008/embedding and Adobe http://ns.adobe.com/pdf/enc#RC,
 *    common in Arabic ebooks) from true DRM encryption.
 */
import { posix as posixPath } from 'node:path';
import { detectDocumentLanguage, SYSTEM_LIMITS } from '@ai-companion/shared';
import { XMLParser } from 'fast-xml-parser';
import { Parser as HtmlParser } from 'htmlparser2';
import yauzl from 'yauzl';
import type {
  DocumentParseOutcome,
  ExtractedDocumentSegment,
  ParseDocumentFileRequest,
} from '../ports/index.js';
import { sanitizeBookAuthor, sanitizeBookTitle, sanitizeExtractedText } from './text-sanitizer.js';

const ALLOWED_FONT_OBFUSCATION_ALGORITHMS = new Set([
  'http://www.idpf.org/2008/embedding',
  'http://ns.adobe.com/pdf/enc#rc',
]);

const RATIO_CHECK_MIN_BYTES = 1024 * 1024; // 1 MB

class ArchiveBombError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArchiveBombError';
  }
}

function isUnsafeZipPath(rawPath: string): boolean {
  let decoded = rawPath;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return true;
  }

  if (
    decoded.includes('\0') ||
    decoded.startsWith('/') ||
    decoded.startsWith('\\') ||
    /^[A-Za-z]:/.test(decoded)
  ) {
    return true;
  }

  const parts = decoded.split(/[\\/]/);
  return parts.some((segment) => segment === '..');
}

function isSymlinkEntry(entry: yauzl.Entry): boolean {
  const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
  return unixMode === 0o120000;
}

function shouldRetainEntryBuffer(normalizedPath: string): boolean {
  const lower = normalizedPath.toLowerCase();
  return (
    lower === 'meta-inf/container.xml' ||
    lower === 'meta-inf/encryption.xml' ||
    lower.endsWith('.opf') ||
    lower.endsWith('.ncx') ||
    lower.endsWith('.xhtml') ||
    lower.endsWith('.html') ||
    lower.endsWith('.htm') ||
    lower.endsWith('.xml')
  );
}

async function safelyReadEpubEntries(
  filePath: string,
): Promise<{ entries: Map<string, Buffer>; lowerLookup: Map<string, string> }> {
  return new Promise((resolve, reject) => {
    yauzl.open(
      filePath,
      { lazyEntries: true, validateEntrySizes: true, autoClose: false },
      (openErr, zipfile) => {
        if (openErr || !zipfile) {
          reject(openErr ?? new Error('Unable to open EPUB archive'));
          return;
        }

        const entries = new Map<string, Buffer>();
        const lowerLookup = new Map<string, string>();
        let entryCount = 0;
        let totalUncompressedBytes = 0;
        let settled = false;

        const fail = (err: Error) => {
          if (settled) {
            return;
          }
          settled = true;
          try {
            zipfile.close();
          } catch {
            // ignore
          }
          reject(err);
        };

        zipfile.on('error', (err) => {
          const msg = err?.message ?? '';
          if (/relative path|absolute path|invalid characters in filename/i.test(msg)) {
            fail(new ArchiveBombError(`EPUB contains unsafe ZIP path: ${msg}`));
            return;
          }
          fail(err);
        });
        zipfile.on('end', () => {
          if (!settled) {
            settled = true;
            try {
              zipfile.close();
            } catch {
              // ignore
            }
            resolve({ entries, lowerLookup });
          }
        });

        zipfile.on('entry', (entry: yauzl.Entry) => {
          if (settled) {
            return;
          }
          entryCount += 1;
          if (entryCount > SYSTEM_LIMITS.maxEpubEntries) {
            fail(new ArchiveBombError(`EPUB exceeds ${SYSTEM_LIMITS.maxEpubEntries} ZIP entries`));
            return;
          }

          if (isSymlinkEntry(entry)) {
            fail(new ArchiveBombError('EPUB contains a forbidden symlink entry'));
            return;
          }

          if (isUnsafeZipPath(entry.fileName)) {
            fail(new ArchiveBombError('EPUB contains a forbidden path traversal entry'));
            return;
          }

          if (entry.fileName.endsWith('/')) {
            zipfile.readEntry();
            return;
          }

          const normalizedKey = posixPath.normalize(entry.fileName.replace(/\\/g, '/'));
          const retain = shouldRetainEntryBuffer(normalizedKey);

          zipfile.openReadStream(entry, (streamErr, readStream) => {
            if (streamErr || !readStream) {
              fail(streamErr ?? new Error('Failed to open ZIP entry stream'));
              return;
            }

            const chunks: Buffer[] = [];
            let entryBytes = 0;

            readStream.on('data', (rawChunk: Buffer | Uint8Array) => {
              if (settled) {
                readStream.destroy();
                return;
              }
              const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
              entryBytes += chunk.byteLength;
              totalUncompressedBytes += chunk.byteLength;

              if (entryBytes > SYSTEM_LIMITS.maxEpubEntryBytes) {
                readStream.destroy();
                fail(
                  new ArchiveBombError(
                    `EPUB entry exceeds ${SYSTEM_LIMITS.maxEpubEntryBytes} bytes`,
                  ),
                );
                return;
              }

              if (totalUncompressedBytes > SYSTEM_LIMITS.maxEpubUncompressedBytes) {
                readStream.destroy();
                fail(
                  new ArchiveBombError(
                    `EPUB uncompressed total exceeds ${SYSTEM_LIMITS.maxEpubUncompressedBytes} bytes`,
                  ),
                );
                return;
              }

              if (entryBytes > RATIO_CHECK_MIN_BYTES) {
                const compressed = entry.compressedSize;
                if (
                  compressed <= 0 ||
                  entryBytes / compressed > SYSTEM_LIMITS.maxEpubCompressionRatio
                ) {
                  readStream.destroy();
                  fail(
                    new ArchiveBombError(
                      `EPUB entry exceeds ${SYSTEM_LIMITS.maxEpubCompressionRatio}:1 compression ratio`,
                    ),
                  );
                  return;
                }
              }

              if (retain) {
                chunks.push(chunk);
              }
            });

            readStream.on('error', (err) => fail(err));
            readStream.on('end', () => {
              if (settled) {
                return;
              }
              if (retain) {
                entries.set(normalizedKey, Buffer.concat(chunks));
                lowerLookup.set(normalizedKey.toLowerCase(), normalizedKey);
              }
              zipfile.readEntry();
            });
          });
        });

        zipfile.readEntry();
      },
    );
  });
}

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) {
    return [];
  }
  return Array.isArray(val) ? val : [val];
}

function extractXmlText(value: unknown): string | null {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const text = extractXmlText(item);
      if (text && text.trim().length > 0) {
        return text;
      }
    }
    return null;
  }
  if (typeof value === 'object' && value !== null && '#text' in value) {
    const inner = (value as Record<string, unknown>)['#text'];
    return typeof inner === 'string' ? inner : null;
  }
  return null;
}

function resolveRelativeHref(baseDir: string, href: string): string {
  const withoutFragment = href.split('#')[0] ?? href;
  let decoded = withoutFragment;
  try {
    decoded = decodeURIComponent(withoutFragment);
  } catch {
    // keep raw if malformed percent-encoding
  }
  const joined = baseDir && baseDir !== '.' ? posixPath.join(baseDir, decoded) : decoded;
  return posixPath.normalize(joined).replace(/^\/+/, '');
}

function hasDrmEncryption(encryptionXml: string, xmlParser: XMLParser): boolean {
  const parsed = xmlParser.parse(encryptionXml) as Record<string, unknown>;
  const encryption = parsed['encryption'] as Record<string, unknown> | undefined;
  if (!encryption) {
    return false;
  }
  const encryptedDataList = asArray(
    encryption['EncryptedData'] as Record<string, unknown> | Record<string, unknown>[] | undefined,
  );
  for (const item of encryptedDataList) {
    const method = item?.['EncryptionMethod'] as Record<string, unknown> | undefined;
    const algorithm =
      typeof method?.['@_Algorithm'] === 'string' ? method['@_Algorithm'].trim().toLowerCase() : '';
    if (!algorithm || !ALLOWED_FONT_OBFUSCATION_ALGORITHMS.has(algorithm)) {
      return true;
    }
  }
  return false;
}

function parseNavXhtmlTitles(html: string, navDir: string): Map<string, string> {
  const titles = new Map<string, string>();
  let inTocNav = false;
  let navDepth = 0;
  let currentHref: string | null = null;
  let linkText = '';

  const parser = new HtmlParser({
    onopentag(name, attribs) {
      const lower = name.toLowerCase();
      if (lower === 'nav') {
        const epubType = (attribs['epub:type'] ?? attribs['type'] ?? '').toLowerCase();
        if (epubType.split(/\s+/).includes('toc')) {
          inTocNav = true;
          navDepth = 1;
          return;
        }
        if (inTocNav) {
          navDepth += 1;
        }
      } else if (inTocNav && lower === 'a' && attribs['href']) {
        currentHref = resolveRelativeHref(navDir, attribs['href']);
        linkText = '';
      }
    },
    ontext(text) {
      if (inTocNav && currentHref !== null) {
        linkText += text;
      }
    },
    onclosetag(name) {
      const lower = name.toLowerCase();
      if (lower === 'a' && inTocNav && currentHref !== null) {
        const cleaned = sanitizeBookTitle(linkText);
        if (cleaned && !titles.has(currentHref)) {
          titles.set(currentHref, cleaned);
        }
        currentHref = null;
        linkText = '';
      } else if (lower === 'nav' && inTocNav) {
        navDepth -= 1;
        if (navDepth <= 0) {
          inTocNav = false;
        }
      }
    },
  });

  parser.write(html);
  parser.end();
  return titles;
}

function parseNcxTitles(ncxXml: string, ncxDir: string, xmlParser: XMLParser): Map<string, string> {
  const titles = new Map<string, string>();
  try {
    const parsed = xmlParser.parse(ncxXml) as Record<string, unknown>;
    const ncx = parsed['ncx'] as Record<string, unknown> | undefined;
    const navMap = ncx?.['navMap'] as Record<string, unknown> | undefined;
    const walkNavPoints = (rawPoints: unknown) => {
      for (const point of asArray(
        rawPoints as Record<string, unknown> | Record<string, unknown>[] | undefined,
      )) {
        const navLabel = point?.['navLabel'] as Record<string, unknown> | undefined;
        const label = sanitizeBookTitle(extractXmlText(navLabel?.['text']));
        const content = point?.['content'] as Record<string, unknown> | undefined;
        const src = typeof content?.['@_src'] === 'string' ? content['@_src'] : null;
        if (label && src) {
          const resolved = resolveRelativeHref(ncxDir, src);
          if (!titles.has(resolved)) {
            titles.set(resolved, label);
          }
        }
        if (point?.['navPoint']) {
          walkNavPoints(point['navPoint']);
        }
      }
    };
    walkNavPoints(navMap?.['navPoint']);
  } catch {
    // Ignore malformed NCX and fall back to spine order.
  }
  return titles;
}

interface HtmlSection {
  readonly heading: string | null;
  readonly text: string;
}

const SKIPPED_TAGS = new Set(['script', 'style', 'svg', 'math', 'noscript', 'head']);
const BLOCK_TAGS = new Set([
  'p',
  'div',
  'li',
  'br',
  'blockquote',
  'section',
  'article',
  'tr',
  'dd',
  'dt',
  'pre',
]);
const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function extractXhtmlSections(html: string): {
  readonly firstHeading: string | null;
  readonly sections: readonly HtmlSection[];
} {
  const sections: HtmlSection[] = [];
  let skipDepth = 0;
  let activeHeadingTag: string | null = null;
  let headingBuffer = '';
  let currentHeading: string | null = null;
  let firstHeading: string | null = null;
  let bodyBuffer = '';

  const flushSection = () => {
    const cleaned = sanitizeExtractedText(bodyBuffer)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    bodyBuffer = '';
    if (cleaned.length > 0) {
      sections.push({ heading: currentHeading, text: cleaned });
    }
  };

  const parser = new HtmlParser(
    {
      onopentag(name) {
        const lower = name.toLowerCase();
        if (SKIPPED_TAGS.has(lower)) {
          skipDepth += 1;
          return;
        }
        if (skipDepth > 0) {
          return;
        }
        if (HEADING_TAGS.has(lower)) {
          flushSection();
          activeHeadingTag = lower;
          headingBuffer = '';
        } else if (lower === 'br') {
          bodyBuffer += '\n';
        } else if (BLOCK_TAGS.has(lower) && bodyBuffer.length > 0 && !bodyBuffer.endsWith('\n')) {
          bodyBuffer += '\n';
        }
      },
      ontext(text) {
        if (skipDepth > 0) {
          return;
        }
        if (activeHeadingTag) {
          headingBuffer += text;
        } else {
          bodyBuffer += text;
        }
      },
      onclosetag(name) {
        const lower = name.toLowerCase();
        if (SKIPPED_TAGS.has(lower) && skipDepth > 0) {
          skipDepth -= 1;
          return;
        }
        if (skipDepth > 0) {
          return;
        }
        if (activeHeadingTag && lower === activeHeadingTag) {
          const cleanedHeading = sanitizeBookTitle(headingBuffer);
          activeHeadingTag = null;
          headingBuffer = '';
          if (cleanedHeading) {
            currentHeading = cleanedHeading;
            firstHeading ??= cleanedHeading;
          }
        } else if (BLOCK_TAGS.has(lower) && bodyBuffer.length > 0 && !bodyBuffer.endsWith('\n\n')) {
          bodyBuffer += '\n\n';
        }
      },
    },
    { decodeEntities: true },
  );

  parser.write(html);
  parser.end();
  flushSection();

  return { firstHeading, sections };
}

export async function parseEpubFile(
  request: ParseDocumentFileRequest,
): Promise<DocumentParseOutcome> {
  let entries: Map<string, Buffer>;
  let lowerLookup: Map<string, string>;

  try {
    const result = await safelyReadEpubEntries(request.tempFilePath);
    entries = result.entries;
    lowerLookup = result.lowerLookup;
  } catch (error) {
    if (error instanceof ArchiveBombError) {
      return {
        status: 'rejected',
        failureCode: 'ARCHIVE_BOMB_DETECTED',
        safeDiagnosticMessage: error.message,
      };
    }
    return {
      status: 'rejected',
      failureCode: 'MALFORMED_DOCUMENT',
      safeDiagnosticMessage: 'EPUB ZIP archive could not be opened',
    };
  }

  const getEntryUtf8 = (targetPath: string): string | null => {
    const exact = entries.get(targetPath);
    if (exact) {
      return exact.toString('utf8');
    }
    const ciKey = lowerLookup.get(targetPath.toLowerCase());
    if (ciKey) {
      const ciBuf = entries.get(ciKey);
      return ciBuf ? ciBuf.toString('utf8') : null;
    }
    return null;
  };

  const xmlParser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    removeNSPrefix: true,
    processEntities: false,
    trimValues: true,
    isArray: (tagName) =>
      tagName === 'item' || tagName === 'itemref' || tagName === 'EncryptedData',
  });

  // 1. Validate META-INF/container.xml -> OPF path
  const containerXml = getEntryUtf8('META-INF/container.xml');
  if (!containerXml) {
    return {
      status: 'rejected',
      failureCode: 'MALFORMED_DOCUMENT',
      safeDiagnosticMessage: 'EPUB is missing META-INF/container.xml',
    };
  }

  let opfPath: string | null = null;
  try {
    const parsedContainer = xmlParser.parse(containerXml) as Record<string, unknown>;
    const container = parsedContainer['container'] as Record<string, unknown> | undefined;
    const rootfiles = container?.['rootfiles'] as Record<string, unknown> | undefined;
    const rootfileList = asArray(
      rootfiles?.['rootfile'] as Record<string, unknown> | Record<string, unknown>[] | undefined,
    );
    const fullPath = rootfileList[0]?.['@_full-path'];
    opfPath = typeof fullPath === 'string' && fullPath.trim().length > 0 ? fullPath.trim() : null;
  } catch {
    return {
      status: 'rejected',
      failureCode: 'MALFORMED_DOCUMENT',
      safeDiagnosticMessage: 'EPUB container.xml is malformed',
    };
  }

  if (!opfPath) {
    return {
      status: 'rejected',
      failureCode: 'MALFORMED_DOCUMENT',
      safeDiagnosticMessage: 'EPUB container.xml does not specify an OPF package path',
    };
  }

  const normalizedOpfPath = posixPath.normalize(opfPath.replace(/\\/g, '/')).replace(/^\/+/, '');
  const opfXml = getEntryUtf8(normalizedOpfPath);
  if (!opfXml) {
    return {
      status: 'rejected',
      failureCode: 'MALFORMED_DOCUMENT',
      safeDiagnosticMessage: 'EPUB OPF package document is missing',
    };
  }

  let pkg: Record<string, unknown> | undefined;
  let manifestItems: Record<string, unknown>[];
  let spineItemRefs: Record<string, unknown>[];
  let spineTocId: string | null = null;

  try {
    const parsedOpf = xmlParser.parse(opfXml) as Record<string, unknown>;
    pkg = parsedOpf['package'] as Record<string, unknown> | undefined;
    const manifest = pkg?.['manifest'] as Record<string, unknown> | undefined;
    const spine = pkg?.['spine'] as Record<string, unknown> | undefined;
    manifestItems = asArray(
      manifest?.['item'] as Record<string, unknown> | Record<string, unknown>[] | undefined,
    );
    spineItemRefs = asArray(
      spine?.['itemref'] as Record<string, unknown> | Record<string, unknown>[] | undefined,
    );
    spineTocId = typeof spine?.['@_toc'] === 'string' ? spine['@_toc'] : null;
  } catch {
    return {
      status: 'rejected',
      failureCode: 'MALFORMED_DOCUMENT',
      safeDiagnosticMessage: 'EPUB OPF package document is malformed',
    };
  }

  if (manifestItems.length === 0 || spineItemRefs.length === 0) {
    return {
      status: 'rejected',
      failureCode: 'MALFORMED_DOCUMENT',
      safeDiagnosticMessage: 'EPUB OPF manifest or spine is empty',
    };
  }

  // 2. DRM check (after MALFORMED_DOCUMENT per precedence order): allow font obfuscation only.
  const encryptionXml = getEntryUtf8('META-INF/encryption.xml');
  if (encryptionXml) {
    try {
      if (hasDrmEncryption(encryptionXml, xmlParser)) {
        return {
          status: 'rejected',
          failureCode: 'DRM_PROTECTED_EPUB',
          safeDiagnosticMessage: 'EPUB contains DRM-encrypted content',
        };
      }
    } catch {
      return {
        status: 'rejected',
        failureCode: 'DRM_PROTECTED_EPUB',
        safeDiagnosticMessage: 'EPUB encryption manifest could not be verified as non-DRM',
      };
    }
  }

  const metadata = pkg?.['metadata'] as Record<string, unknown> | undefined;
  const title = sanitizeBookTitle(extractXmlText(metadata?.['title']));
  const author = sanitizeBookAuthor(extractXmlText(metadata?.['creator']));

  const opfDir = posixPath.dirname(normalizedOpfPath);
  const manifestById = new Map<
    string,
    { readonly href: string; readonly mediaType: string; readonly properties: string }
  >();
  let navHref: string | null = null;
  let ncxHref: string | null = null;

  for (const item of manifestItems) {
    const id = typeof item['@_id'] === 'string' ? item['@_id'] : null;
    const href = typeof item['@_href'] === 'string' ? item['@_href'] : null;
    const mediaType = typeof item['@_media-type'] === 'string' ? item['@_media-type'] : '';
    const properties = typeof item['@_properties'] === 'string' ? item['@_properties'] : '';
    if (!id || !href) {
      continue;
    }
    const resolvedHref = resolveRelativeHref(opfDir, href);
    manifestById.set(id, { href: resolvedHref, mediaType, properties });

    if (!navHref && properties.split(/\s+/).includes('nav')) {
      navHref = resolvedHref;
    }
    if (
      !ncxHref &&
      (mediaType.toLowerCase() === 'application/x-dtbncx+xml' || (spineTocId && id === spineTocId))
    ) {
      ncxHref = resolvedHref;
    }
  }

  // Resolve TOC titles: EPUB3 nav.xhtml first, falling back to EPUB2 toc.ncx.
  let tocTitles = new Map<string, string>();
  if (navHref) {
    const navHtml = getEntryUtf8(navHref);
    if (navHtml) {
      tocTitles = parseNavXhtmlTitles(navHtml, posixPath.dirname(navHref));
    }
  }
  if (tocTitles.size === 0 && ncxHref) {
    const ncxXml = getEntryUtf8(ncxHref);
    if (ncxXml) {
      tocTitles = parseNcxTitles(ncxXml, posixPath.dirname(ncxHref), xmlParser);
    }
  }

  const segments: ExtractedDocumentSegment[] = [];
  let chapterIndex = 0;
  let totalExtractedChars = 0;
  let globalOffset = 0;
  let languageSample = '';

  for (const ref of spineItemRefs) {
    const idref = typeof ref['@_idref'] === 'string' ? ref['@_idref'] : null;
    if (!idref) {
      continue;
    }
    const manifestEntry = manifestById.get(idref);
    if (!manifestEntry) {
      continue;
    }
    const html = getEntryUtf8(manifestEntry.href);
    if (!html) {
      continue;
    }

    const { firstHeading, sections } = extractXhtmlSections(html);
    if (sections.length === 0) {
      continue;
    }

    chapterIndex += 1;
    const chapterTitle =
      tocTitles.get(manifestEntry.href) ?? firstHeading ?? `Chapter ${chapterIndex}`;

    for (const section of sections) {
      totalExtractedChars += section.text.length;
      if (totalExtractedChars > request.maxExtractedChars) {
        return {
          status: 'rejected',
          failureCode: 'EXTRACTED_TEXT_LIMIT_EXCEEDED',
          safeDiagnosticMessage: `Extracted EPUB text exceeded ${request.maxExtractedChars} characters`,
        };
      }

      if (languageSample.length < 50_000) {
        languageSample +=
          (languageSample.length > 0 ? '\n' : '') +
          section.text.slice(0, 50_000 - languageSample.length);
      }

      const sectionPath =
        section.heading && section.heading !== chapterTitle
          ? `${chapterTitle} > ${section.heading}`
          : chapterTitle;

      const charStart = globalOffset;
      const charEnd = charStart + section.text.length;
      globalOffset = charEnd + 2;

      segments.push({
        ordinal: segments.length,
        text: section.text,
        pageNumber: null,
        chapterIndex,
        chapterTitle,
        spineHref: manifestEntry.href,
        sectionPath,
        charStart,
        charEnd,
      });
    }
  }

  if (segments.length === 0) {
    return {
      status: 'rejected',
      failureCode: 'EMPTY_DOCUMENT',
      safeDiagnosticMessage: 'EPUB spine contains no extractable text',
    };
  }

  return {
    status: 'ok',
    title,
    author,
    totalPages: null,
    chapterCount: chapterIndex,
    detectedLanguage: detectDocumentLanguage(languageSample),
    segments,
  };
}
