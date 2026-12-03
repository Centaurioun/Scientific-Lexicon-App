import { parseMarkdownDocument } from '@/adapters/documents/markdown';
import { InputLimitError, validateInputText } from '@/application/extraction';
import {
  TXT_PARSER_VERSION,
  validateParsedDocument,
  type DocumentFormat,
  type DocumentSection,
  type ParsedDocument,
} from '@/domain/document-input';
import {
  DEFAULT_PROCESSING_LIMITS,
  MAX_CHUNKED_DOCUMENT_UTF16_CODE_UNITS,
  parseProcessingLimits,
  resolveChunkedDocumentCapacityBounds,
  type ProcessingLimits,
} from '@/domain/processing-limits';

export interface ReadableDocumentFile {
  name?: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface ParseDocumentOptions {
  readonly enableAcademicMarkupExclusion?: boolean;
  /**
   * FC02: When true, validates whole-document text length against the bounded chunked
   * document ceiling (`maxChunkedDocumentUtf16CodeUnits`, default 1,000,000 UTF-16 code units)
   * rather than the single-block 200,000 UTF-16 code unit limit.
   */
  readonly allowChunkedDocumentCapacity?: boolean;
  readonly maxChunkedDocumentUtf16CodeUnits?: number;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Document reading was aborted.', 'AbortError');
  }
}

export function detectDocumentFormat(filename?: string): DocumentFormat {
  const lower = (filename ?? '').toLowerCase();
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'markdown';
  return 'txt';
}

export function parsePlainTextDocument(text: string): ParsedDocument {
  const sections: DocumentSection[] = [];
  const blankLineRe = /\r?\n[ \t]*\r?\n+/g;
  let cursor = 0;
  let match = blankLineRe.exec(text);
  while (match !== null) {
    const end = match.index;
    if (end > cursor && text.slice(cursor, end).trim().length > 0) {
      sections.push({ start: cursor, end, kind: 'paragraph' });
    }
    cursor = match.index + match[0].length;
    match = blankLineRe.exec(text);
  }
  if (cursor < text.length && text.slice(cursor).trim().length > 0) {
    sections.push({ start: cursor, end: text.length, kind: 'paragraph' });
  }

  return validateParsedDocument({
    format: 'txt',
    text,
    parserVersion: TXT_PARSER_VERSION,
    sections,
    excludedRanges: [],
    warnings: [],
  });
}

function resolveEffectiveUtf16Ceiling(
  limits: ProcessingLimits,
  options?: ParseDocumentOptions,
): number {
  if (!options?.allowChunkedDocumentCapacity) {
    return limits.maxTextUtf16CodeUnits;
  }
  const chunkedMax = options.maxChunkedDocumentUtf16CodeUnits;
  if (chunkedMax !== undefined) {
    if (
      !Number.isSafeInteger(chunkedMax) ||
      chunkedMax < 1 ||
      chunkedMax > MAX_CHUNKED_DOCUMENT_UTF16_CODE_UNITS
    ) {
      throw new RangeError(
        `maxChunkedDocumentUtf16CodeUnits must be a safe integer between 1 and ${MAX_CHUNKED_DOCUMENT_UTF16_CODE_UNITS.toLocaleString('en-US')}.`,
      );
    }
  }
  const bounds = resolveChunkedDocumentCapacityBounds(limits);
  return chunkedMax !== undefined
    ? Math.min(bounds.maxWholeDocumentUtf16CodeUnits, chunkedMax)
    : bounds.maxWholeDocumentUtf16CodeUnits;
}

export function parseDocumentText(
  text: string,
  format: 'txt' | 'markdown',
  inputLimits: ProcessingLimits = DEFAULT_PROCESSING_LIMITS,
  options: ParseDocumentOptions = {},
): ParsedDocument {
  const limits = parseProcessingLimits(inputLimits);
  if (!options.allowChunkedDocumentCapacity) {
    validateInputText(text, limits);
  } else {
    if (typeof text !== 'string' || text.trim().length === 0) {
      throw new InputLimitError('Input text must not be empty or whitespace-only.');
    }
    const maxUtf16 = resolveEffectiveUtf16Ceiling(limits, options);
    if (text.length > maxUtf16) {
      throw new InputLimitError(
        `Input text exceeds the ${maxUtf16.toLocaleString('en-US')} UTF-16 character limit (${text.length.toLocaleString('en-US')} provided). Input is rejected rather than truncated.`,
      );
    }
    const byteLength = new TextEncoder().encode(text).byteLength;
    if (byteLength > limits.maxTxtInputBytes) {
      throw new InputLimitError(
        `Input text exceeds the ${limits.maxTxtInputBytes.toLocaleString('en-US')} byte size limit (${byteLength.toLocaleString('en-US')} UTF-8 bytes). Input is rejected rather than truncated.`,
      );
    }
  }
  if (format === 'markdown') {
    return parseMarkdownDocument(text, options);
  }
  return parsePlainTextDocument(text);
}

/**
 * Reads a browser-local TXT or Markdown document strictly enforcing configured
 * byte and UTF-16 ceilings, fatal UTF-8 decoding, and cancellation.
 * DOCX input is explicitly rejected unless a browser-local parser passes separate G1 qualification.
 */
export async function readDocument(
  file: ReadableDocumentFile,
  inputLimits: ProcessingLimits = DEFAULT_PROCESSING_LIMITS,
  signal?: AbortSignal,
  options: ParseDocumentOptions = {},
): Promise<ParsedDocument> {
  throwIfAborted(signal);
  const limits = parseProcessingLimits(inputLimits);
  const format = detectDocumentFormat(file.name);

  if (format === 'docx') {
    throw new InputLimitError(
      'DOCX input is not enabled because no browser-local DOCX parser has passed G1 qualification yet (see docs/qualification/WP02-DOCX-CANDIDATE.md). Use UTF-8 TXT or Markdown instead.',
    );
  }

  if (file.size === 0) {
    throw new InputLimitError(`Selected ${format.toUpperCase()} file is empty.`);
  }
  if (file.size > limits.maxTxtInputBytes) {
    throw new InputLimitError(
      `File exceeds the ${limits.maxTxtInputBytes.toLocaleString('en-US')} byte size limit (${file.size.toLocaleString('en-US')} bytes). File rejected without truncation.`,
    );
  }

  const buffer = await file.arrayBuffer();
  throwIfAborted(signal);

  if (buffer.byteLength > limits.maxTxtInputBytes) {
    throw new InputLimitError(
      `File content exceeds the ${limits.maxTxtInputBytes.toLocaleString('en-US')} byte size limit (${buffer.byteLength.toLocaleString('en-US')} bytes). File rejected without truncation.`,
    );
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  let decoded: string;
  try {
    decoded = decoder.decode(buffer);
  } catch {
    throw new InputLimitError(
      'File contains invalid UTF-8 byte sequences and cannot be decoded safely.',
    );
  }

  if (decoded.charCodeAt(0) === 0xfeff) {
    decoded = decoded.slice(1);
  }

  const maxUtf16 = resolveEffectiveUtf16Ceiling(limits, options);
  if (decoded.length > maxUtf16) {
    throw new InputLimitError(
      `Decoded text exceeds the ${maxUtf16.toLocaleString('en-US')} UTF-16 character limit.`,
    );
  }

  throwIfAborted(signal);
  return parseDocumentText(decoded, format, limits, options);
}
