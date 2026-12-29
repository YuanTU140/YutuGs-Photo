import { initializeCanvas, readPsd } from 'ag-psd';
import { preparePsdTransfer } from './psdTransfer';
import { estimatePsdLayerPixels, MAX_PSD_DECODED_PIXELS } from './psd';

type WorkerRequest = { buffer: ArrayBuffer; totalMemoryLimit: number };

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

initializeCanvas(((width: number, height: number) => {
  return new OffscreenCanvas(width, height);
}) as unknown as (width: number, height: number) => HTMLCanvasElement);


workerScope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  try {
    const { buffer, totalMemoryLimit } = event.data;
    // First inspect layer bounds without allocating their pixel buffers. This
    // rejects oversized documents before the expensive raster decode begins.
    const metadata = readPsd(buffer, {
      skipThumbnail: true,
      skipLinkedFilesData: true,
      skipLayerImageData: true,
      skipCompositeImageData: true,
      totalMemoryLimit: Math.min(totalMemoryLimit, 128 * 1024 * 1024),
    }) as unknown as Record<string, unknown>;
    const metadataWidth = Number(metadata.width ?? 0), metadataHeight = Number(metadata.height ?? 0);
    if (metadataWidth > 0 && metadataHeight > 0 && metadataWidth * metadataHeight > MAX_PSD_DECODED_PIXELS) {
      throw new Error(`PSD 文档画布总像素超过 ${MAX_PSD_DECODED_PIXELS.toLocaleString('zh-CN')} 安全上限；请降低画布尺寸或先在 Photoshop 中拆分文档。为避免软件卡死，本次已在解码前停止导入。`);
    }
    const metadataLayers = Array.isArray(metadata.children) ? metadata.children as Array<Record<string, unknown>> : [];
    estimatePsdLayerPixels(metadataLayers as any);

    const psd = readPsd(buffer, {
      skipThumbnail: true,
      skipLinkedFilesData: true,
      skipLayerImageData: false,
      skipCompositeImageData: true,
      totalMemoryLimit,
    }) as unknown as Record<string, unknown>;

    // Most layered PSDs do not need the merged preview: decoding it creates
    // another full-size image and raises peak memory substantially.
    // Preserve preview-only PSD compatibility with a bounded fallback.
    const children = Array.isArray(psd.children) ? psd.children as Array<Record<string, unknown>> : [];
    const containsLayerCanvas = (layers: Array<Record<string, unknown>>): boolean =>
      layers.some(layer => Boolean(layer.canvas) || (Array.isArray(layer.children) && containsLayerCanvas(layer.children as Array<Record<string, unknown>>)));
    const hasLayerPixels = containsLayerCanvas(children);
    if (!hasLayerPixels && !psd.canvas) {
      const previewOnly = readPsd(buffer, {
        skipThumbnail: true,
        skipLinkedFilesData: true,
        skipLayerImageData: false,
        skipCompositeImageData: false,
        totalMemoryLimit,
      }) as unknown as Record<string, unknown>;
      Object.assign(psd, previewOnly);
      if (previewOnly.canvas) {
        psd.children = [];
        psd.__ygsFlattenedFallback = true;
      }
    }

    const transfer = preparePsdTransfer(psd);
    workerScope.postMessage({ ok: true, psd }, transfer);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/PSD 文档画布总像素超过/i.test(message)) {
      workerScope.postMessage({ ok: false, error: message });
      return;
    }
    if (/exceeded memory limit|预计图层及蒙版解码总像素超过|单个图层边界超过/i.test(message)) {
      try {
        // If full editable layer decoding exceeds the safety budget, still
        // allow the user to open the document as a clearly-marked composite.
        const flattened = readPsd(event.data.buffer, {
          skipThumbnail: true,
          skipLinkedFilesData: true,
          skipLayerImageData: true,
          skipCompositeImageData: false,
          totalMemoryLimit: event.data.totalMemoryLimit,
        }) as unknown as Record<string, unknown>;
        if (flattened.canvas) {
          flattened.children = [];
          flattened.__ygsFlattenedFallback = true;
          const transfer = preparePsdTransfer(flattened);
          workerScope.postMessage({ ok: true, psd: flattened }, transfer);
          return;
        }
      } catch (fallbackError) {
        const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
        workerScope.postMessage({ ok: false, error: `PSD 分层解码超过内存安全预算，合并预览回退也失败：${fallbackMessage}` });
        return;
      }
    }
    workerScope.postMessage({ ok: false, error: message });
  }
};
