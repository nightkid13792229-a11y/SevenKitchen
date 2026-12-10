import { createCanvas, DOMMatrix, Path2D, ImageData } from '@napi-rs/canvas';
import sharp from 'sharp';

export interface RenderedPdfPage {
  pageNumber: number;
  imageBuffer: Buffer;
  dataUrl: string;
}

const DEFAULT_MAX_PDF_PAGES = 6;
const DEFAULT_PDF_RENDER_SCALE = 2.0;

/**
 * 在加载 pdfjs 之前填充 @napi-rs/canvas 提供的 DOMMatrix / Path2D / ImageData，
 * 避免 pdfjs 尝试加载需要 C++ 编译的旧版 node-canvas 并打 warning。
 */
function ensureCanvasGlobals(): void {
  const g = globalThis as Record<string, unknown>;
  if (!g.DOMMatrix && DOMMatrix) g.DOMMatrix = DOMMatrix;
  if (!g.Path2D && Path2D) g.Path2D = Path2D;
  if (!g.ImageData && ImageData) g.ImageData = ImageData;
}

class NodeCanvasFactory {
  create(width: number, height: number) {
    const safeWidth = Math.max(1, Math.ceil(width));
    const safeHeight = Math.max(1, Math.ceil(height));
    const canvas = createCanvas(safeWidth, safeHeight);
    const context = canvas.getContext('2d');
    return { canvas, context };
  }

  reset(
    canvasAndContext: { canvas: any; context: any },
    width: number,
    height: number,
  ) {
    canvasAndContext.canvas.width = Math.max(1, Math.ceil(width));
    canvasAndContext.canvas.height = Math.max(1, Math.ceil(height));
  }

  destroy(canvasAndContext: { canvas: any; context: any }) {
    canvasAndContext.canvas.width = 0;
    canvasAndContext.canvas.height = 0;
  }
}

/**
 * 把扫描件 / 图片型 PDF 的每一页渲染成高清 JPEG，用于视觉模型或 OCR 识别。
 * 最多处理前 maxPages 页（默认 6 页），防止超大文档撑爆内存与耗时。
 */
export async function renderPdfBufferToImages(
  pdfBuffer: Buffer,
  options: { maxPages?: number; scale?: number } = {},
): Promise<{ totalPages: number; pages: RenderedPdfPage[] }> {
  ensureCanvasGlobals();
  // 用 require 保证在 Jest / CommonJS 运行时无需 --experimental-vm-modules 即可按需加载
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js') as typeof import('pdfjs-dist/legacy/build/pdf.js');
  const maxPages = Math.max(1, options.maxPages ?? DEFAULT_MAX_PDF_PAGES);
  const scale = options.scale ?? DEFAULT_PDF_RENDER_SCALE;

  // Jest VM 中 Node Buffer instanceof VM Uint8Array 可能为 false，用 Uint8Array.from/subarray 确保跨 realm 兼容
  const data = Uint8Array.from(pdfBuffer);

  const loadingTask = pdfjsLib.getDocument({
    data,
    disableWorker: true,
    isEvalSupported: false,
    useSystemFonts: true,
    verbosity: 0,
    canvasFactory: new NodeCanvasFactory(),
  } as any);

  const pdfDocument = await loadingTask.promise;
  try {
    const totalPages = pdfDocument.numPages || 0;
    const targetPages = Math.min(totalPages, maxPages);
    const pages: RenderedPdfPage[] = [];

    for (let pageNo = 1; pageNo <= targetPages; pageNo += 1) {
      const page = await pdfDocument.getPage(pageNo);
      const viewport = page.getViewport({ scale });
      const canvas = createCanvas(
        Math.max(1, Math.ceil(viewport.width)),
        Math.max(1, Math.ceil(viewport.height)),
      );
      const context = canvas.getContext('2d');
      // 铺白底，防止透明 PDF 渲染出黑底看不清文字
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: context as any,
        viewport,
        canvasFactory: new NodeCanvasFactory(),
      } as any).promise;

      const rawPng = canvas.toBuffer('image/png');
      const jpegBuffer = await sharp(rawPng)
        .resize({ width: 1800, withoutEnlargement: true })
        .jpeg({ quality: 88 })
        .toBuffer();

      pages.push({
        pageNumber: pageNo,
        imageBuffer: jpegBuffer,
        dataUrl: `data:image/jpeg;base64,${jpegBuffer.toString('base64')}`,
      });
    }

    return { totalPages, pages };
  } finally {
    await pdfDocument.destroy().catch(() => undefined);
  }
}
