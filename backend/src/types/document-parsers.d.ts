/**
 * 两个"读文档"的库没有自带类型声明（2026-10-08 加）。
 *
 * 我们只用它们最核心的一个函数，所以这里按实际用法声明最小的类型，
 * 而不是引一整个 @types 包（那两个包也不存在）。
 */
declare module 'pdf-parse' {
  interface PdfParseResult {
    text: string;
    numpages?: number;
    info?: Record<string, unknown>;
  }
  function pdfParse(data: Buffer | Uint8Array): Promise<PdfParseResult>;
  export default pdfParse;
}

declare module 'mammoth' {
  interface MammothResult {
    value: string;
    messages?: unknown[];
  }
  export function extractRawText(input: {
    buffer?: Buffer;
    path?: string;
  }): Promise<MammothResult>;
}

declare module 'word-extractor' {
  interface WordExtractorDocument {
    getBody(): string;
  }
  class WordExtractor {
    extract(input: Buffer | Uint8Array | string): Promise<WordExtractorDocument>;
  }
  export default WordExtractor;
}

declare module 'pdfjs-dist/legacy/build/pdf.js' {
  export function getDocument(src: Record<string, unknown>): {
    promise: Promise<{
      numPages: number;
      getPage(pageNumber: number): Promise<{
        getViewport(params: { scale: number }): { width: number; height: number };
        render(params: Record<string, unknown>): { promise: Promise<void> };
      }>;
      destroy(): Promise<void>;
    }>;
  };
}
