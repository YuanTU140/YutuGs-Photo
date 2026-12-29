export type PsdWorkerDocument = Record<string, any> & {
  width: number;
  height: number;
  children?: Array<Record<string, any>>;
  __ygsBitmap?: ImageBitmap;
};

export const MAX_PSD_FILE_BYTES = 512 * 1024 * 1024;
export const PSD_DECODE_MEMORY_LIMIT = 512 * 1024 * 1024;

export async function readPsdInWorker(file: File): Promise<PsdWorkerDocument> {
  if (file.size > MAX_PSD_FILE_BYTES) {
    throw new Error('PSD 文件超过 512 MB 导入安全上限；请先在 Photoshop 中拆分图层或降低文档尺寸。');
  }
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') {
    throw new Error('当前运行环境不支持 PSD 后台解析（Web Worker / OffscreenCanvas）。请更新 Windows WebView2 运行环境。');
  }

  const buffer = await file.arrayBuffer();
  return new Promise<PsdWorkerDocument>((resolve, reject) => {
    const worker = new Worker(new URL('./psdImport.worker.ts', import.meta.url), { type: 'module' });
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      callback();
    };
    worker.onmessage = (event: MessageEvent<{ ok: boolean; psd?: PsdWorkerDocument; error?: string }>) => {
      if (!event.data.ok || !event.data.psd) {
        const message = event.data.error || 'PSD 后台解析失败';
        const friendly = /exceeded memory limit/i.test(message)
          ? 'PSD 解码所需内存超过 512 MB 安全预算。请在 Photoshop 中合并隐藏/无用图层、降低图像尺寸或拆分文档后重试；软件已阻止继续分配内存。'
          : message;
        finish(() => reject(new Error(friendly)));
        return;
      }
      finish(() => resolve(event.data.psd!));
    };
    worker.onerror = event => finish(() => reject(new Error(event.message || 'PSD 后台解析线程异常')));
    try {
      worker.postMessage({ buffer, totalMemoryLimit: PSD_DECODE_MEMORY_LIMIT }, [buffer]);
    } catch (error) {
      finish(() => reject(error instanceof Error ? error : new Error(String(error))));
    }
  });
}

export function bitmapToCanvas(bitmap: ImageBitmap): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap.close();
    throw new Error('无法创建 PSD 图层画布');
  }
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas;
}


/** Releases any decoded layer bitmaps that were not consumed by the importer. */
export function releasePsdBitmaps(document: PsdWorkerDocument): void {
  const release = (owner: Record<string, any>): void => {
    const bitmap = owner.__ygsBitmap;
    if (bitmap && typeof bitmap.close === 'function') bitmap.close();
    delete owner.__ygsBitmap;
    if (Array.isArray(owner.children)) {
      for (const child of owner.children) {
        if (child && typeof child === 'object') release(child as Record<string, any>);
      }
    }
  };
  release(document);
}
