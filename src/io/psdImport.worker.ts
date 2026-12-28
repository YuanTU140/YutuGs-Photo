import { initializeCanvas, readPsd } from 'ag-psd';

type WorkerRequest = { buffer: ArrayBuffer; totalMemoryLimit: number };
type WorkerLayer = {
  canvas?: unknown;
  children?: WorkerLayer[];
  __ygsBitmap?: ImageBitmap;
  [key: string]: unknown;
};

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

initializeCanvas(((width: number, height: number) => {
  return new OffscreenCanvas(width, height);
}) as unknown as (width: number, height: number) => HTMLCanvasElement);

function transferCanvas(owner: Record<string, unknown>, transfer: Transferable[]): void {
  const canvas = owner.canvas as (OffscreenCanvas & { transferToImageBitmap?: () => ImageBitmap }) | undefined;
  if (canvas && typeof canvas.transferToImageBitmap === 'function') {
    const bitmap = canvas.transferToImageBitmap();
    owner.__ygsBitmap = bitmap;
    transfer.push(bitmap);
  }
  delete owner.canvas;
}

workerScope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  try {
    const { buffer, totalMemoryLimit } = event.data;
    const psd = readPsd(buffer, {
      skipThumbnail: true,
      skipLinkedFilesData: true,
      skipLayerImageData: false,
      skipCompositeImageData: false,
      totalMemoryLimit,
    }) as unknown as Record<string, unknown>;

    const transfer: Transferable[] = [];
    transferCanvas(psd, transfer);
    const visit = (items: WorkerLayer[] | undefined): void => {
      for (const layer of items ?? []) {
        transferCanvas(layer as Record<string, unknown>, transfer);
        visit(layer.children);
      }
    };
    visit(psd.children as WorkerLayer[] | undefined);
    workerScope.postMessage({ ok: true, psd }, transfer);
  } catch (error) {
    workerScope.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
