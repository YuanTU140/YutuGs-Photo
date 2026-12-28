import { useEffect, useMemo, useState } from 'react';
import {
  applyCurvesRgba, applyLevelsRgba, featherAlphaRgba, featherSelectionMask, blendRgbaWithSelectionMask, resampleRgba,
  type CurvePoint, type LevelsChannel, type ResamplingMethod, type RgbaPixels,
} from '../../core/rasterEffects';

export type RasterAdjustmentSettings =
  | { kind: 'levels'; channel: LevelsChannel; black: number; white: number; gamma: number }
  | { kind: 'curves'; channel: LevelsChannel; points: readonly CurvePoint[] }
  | { kind: 'feather'; radius: number }
  | { kind: 'resize'; width: number; height: number; method: ResamplingMethod };

type Props = {
  mode: RasterAdjustmentSettings['kind'];
  sourceUrl: string;
  sourceWidth: number;
  sourceHeight: number;
  selectionMask?: Uint8Array;
  selectionFeatherRadius?: number;
  onApply: (settings: RasterAdjustmentSettings) => void;
  onClose: () => void;
};

const CHANNELS: Array<{ value: LevelsChannel; label: string }> = [
  { value: 'rgb', label: 'RGB 复合通道' },
  { value: 'red', label: '红色通道' },
  { value: 'green', label: '绿色通道' },
  { value: 'blue', label: '蓝色通道' },
];

function processPreview(image: RgbaPixels, settings: RasterAdjustmentSettings, selectionMask?: Uint8Array, selectionFeatherRadius = 0): RgbaPixels {
  if (settings.kind === 'levels') return applyLevelsRgba(image, settings);
  if (settings.kind === 'curves') {
    return applyCurvesRgba(image, settings.channel === 'rgb'
      ? { rgb: settings.points }
      : { [settings.channel]: settings.points });
  }
  if (settings.kind === 'feather') {
    if (!selectionMask) return featherAlphaRgba(image, settings.radius);
    const mask = featherSelectionMask(selectionMask, image.width, image.height, settings.radius);
    const data = new Uint8ClampedArray(image.data);
    for (let i = 0; i < mask.length; i++) data[i * 4 + 3] = Math.round(data[i * 4 + 3] * mask[i] / 255);
    return { ...image, data };
  }
  if (settings.kind === 'resize') return resampleRgba(image, settings.width, settings.height, settings.method);
  const processed = settings.kind === 'levels' ? applyLevelsRgba(image, settings) : applyCurvesRgba(image, settings.channel === 'rgb' ? { rgb: settings.points } : { [settings.channel]: settings.points });
  if (!selectionMask) return processed;
  const mask = featherSelectionMask(selectionMask, image.width, image.height, selectionFeatherRadius);
  return { ...processed, data: blendRgbaWithSelectionMask(image.data, processed.data, mask) };
}

export default function RasterAdjustmentDialog({ mode, sourceUrl, sourceWidth, sourceHeight, selectionMask, selectionFeatherRadius = 0, onApply, onClose }: Props) {
  const [channel, setChannel] = useState<LevelsChannel>('rgb');
  const [black, setBlack] = useState(0);
  const [white, setWhite] = useState(255);
  const [gamma, setGamma] = useState(1);
  const [curvePoints, setCurvePoints] = useState<CurvePoint[]>([[0, 0], [128, 128], [255, 255]]);
  const [draggedPoint, setDraggedPoint] = useState<number | null>(null);
  const [radius, setRadius] = useState(8);
  const [width, setWidth] = useState(sourceWidth);
  const [height, setHeight] = useState(sourceHeight);
  const [method, setMethod] = useState<ResamplingMethod>('bicubic');
  const [previewUrl, setPreviewUrl] = useState(sourceUrl);
  const [previewError, setPreviewError] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [histogram, setHistogram] = useState<number[]>(Array.from({ length: 64 }, () => 0));

  const settings = useMemo<RasterAdjustmentSettings>(() => {
    if (mode === 'levels') return { kind: mode, channel, black, white, gamma };
    if (mode === 'curves') return { kind: mode, channel, points: curvePoints };
    if (mode === 'feather') return { kind: mode, radius };
    return { kind: mode, width, height, method };
  }, [mode, channel, black, white, gamma, curvePoints, radius, width, height, method]);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setPreviewing(true);
      setPreviewError('');
      try {
        const bitmap = await createImageBitmap(await (await fetch(sourceUrl)).blob());
        if (cancelled) { bitmap.close(); return; }
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('无法创建图像预览上下文。');
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        const bins = Array.from({ length: 64 }, () => 0);
        for (let i = 0; i < pixels.data.length; i += 4) {
          const luminance = pixels.data[i] * 0.2126 + pixels.data[i + 1] * 0.7152 + pixels.data[i + 2] * 0.0722;
          bins[Math.min(63, Math.floor(luminance / 4))] += 1;
        }
        const peak = Math.max(1, ...bins);
        if (!cancelled) setHistogram(bins.map(value => value / peak));
        const result = processPreview({ width: canvas.width, height: canvas.height, data: pixels.data }, settings, selectionMask, selectionFeatherRadius);
        canvas.width = result.width;
        canvas.height = result.height;
        const output = canvas.getContext('2d');
        if (!output) throw new Error('无法生成调整预览。');
        output.putImageData(new ImageData(result.data, result.width, result.height), 0, 0);
        const nextUrl = canvas.toDataURL('image/png');
        if (!cancelled) setPreviewUrl(nextUrl);
      } catch (error) {
        if (!cancelled) setPreviewError(error instanceof Error ? error.message : String(error));
      } finally {
        if (!cancelled) setPreviewing(false);
      }
    }, 140);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [sourceUrl, settings, selectionMask, selectionFeatherRadius]);

  const title = mode === 'levels' ? '色阶' : mode === 'curves' ? '曲线' : mode === 'feather' ? '羽化' : '图像大小 / 重采样';
  const valid = mode !== 'levels' || (black < white && gamma >= 0.01 && gamma <= 10);
  const dimensionsValid = mode !== 'resize' || (Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && width * height <= 40_000_000);

  return <div className="modal-backdrop raster-adjustment-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="raster-adjustment-dialog" role="dialog" aria-modal="true" aria-label={title}>
      <header><div><b>{title}</b><small>实时预览 · 可取消 · 应用后可撤销</small></div><button type="button" onClick={onClose} aria-label="关闭">×</button></header>
      <div className="raster-adjustment-body">
        <div className="raster-adjustment-preview">
          <div className="raster-adjustment-preview-image"><img src={previewUrl} alt="调整实时预览" /></div>
          <small>{sourceWidth} × {sourceHeight} px{mode === 'resize' ? ` → ${width} × ${height} px` : ''}</small>
          {previewing && <small>正在更新预览…</small>}
          {previewError && <small className="raster-adjustment-error">{previewError}</small>}
        </div>
        <div className="raster-adjustment-controls">
          {mode === 'levels' && <>
            <label>调整通道<select value={channel} onChange={event => setChannel(event.target.value as LevelsChannel)}>{CHANNELS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
            <label>输入黑场 <output>{black}</output><input type="range" min="0" max={Math.max(0, white - 1)} value={black} onChange={event => setBlack(Number(event.target.value))} /></label>
            <label>输入白场 <output>{white}</output><input type="range" min={Math.min(255, black + 1)} max="255" value={white} onChange={event => setWhite(Number(event.target.value))} /></label>
            <label>中间调 Gamma <output>{gamma.toFixed(2)}</output><input type="range" min="0.1" max="3" step="0.01" value={gamma} onChange={event => setGamma(Number(event.target.value))} /></label>
            <div className="raster-adjustment-histogram"><span>0</span><div className="raster-adjustment-histogram-bars">{Array.from({ length: 64 }, (_, index) => <i key={index} style={{ height: `${Math.max(2, histogram[index] * 100)}%` }} />)}</div><span>255</span></div>
          </>}
          {mode === 'curves' && <>
            <label>调整通道<select value={channel} onChange={event => setChannel(event.target.value as LevelsChannel)}>{CHANNELS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
            <div className="raster-curve-editor"><svg viewBox="0 0 256 256" role="img" aria-label="曲线编辑图" onPointerDown={event => {
              const rect = event.currentTarget.getBoundingClientRect();
              const x = Math.max(0, Math.min(255, (event.clientX - rect.left) / rect.width * 255));
              const y = Math.max(0, Math.min(255, 255 - (event.clientY - rect.top) / rect.height * 255));
              let index = curvePoints.findIndex((point, i) => i > 0 && i < curvePoints.length - 1 && Math.hypot(point[0] - x, point[1] - y) < 18);
              if (index < 0) { if (curvePoints.length >= 16) return; const next = [...curvePoints, [x, y] as CurvePoint].sort((a, b) => a[0] - b[0]); index = next.findIndex(point => point[0] === x && point[1] === y); setCurvePoints(next); }
              setDraggedPoint(index); event.currentTarget.setPointerCapture(event.pointerId);
            }} onPointerMove={event => {
              if (draggedPoint === null || draggedPoint === 0 || draggedPoint === curvePoints.length - 1) return;
              const rect = event.currentTarget.getBoundingClientRect();
              const rawX = Math.max(0, Math.min(255, (event.clientX - rect.left) / rect.width * 255));
              const y = Math.max(0, Math.min(255, 255 - (event.clientY - rect.top) / rect.height * 255));
              const x = Math.max(curvePoints[draggedPoint - 1][0] + 1, Math.min(curvePoints[draggedPoint + 1][0] - 1, rawX));
              setCurvePoints(points => points.map((point, index) => index === draggedPoint ? [x, y] : point));
            }} onPointerUp={() => setDraggedPoint(null)} onPointerCancel={() => setDraggedPoint(null)}>
              <path d="M0 64H256 M0 128H256 M0 192H256 M64 0V256 M128 0V256 M192 0V256" className="curve-grid"/>
              <path d={curvePoints.map((point, index) => (index ? "L " : "M ") + point[0] + " " + (255 - point[1])).join(" ")} className="curve-line"/>
              {curvePoints.map((point, index) => <circle key={index} cx={point[0]} cy={255 - point[1]} r={index === draggedPoint ? 7 : 5} className={index === draggedPoint ? "curve-point active" : "curve-point"}/>)}
            </svg></div>
            <div className="raster-curve-actions"><small>点击曲线添加控制点；拖动节点调整曲线。最多 16 个控制点。</small><button type="button" onClick={() => setCurvePoints([[0, 0], [128, 128], [255, 255]])}>重置曲线</button></div>
          </>}
          {mode === 'feather' && <>
            <label>透明边缘羽化半径 <output>{radius} px</output><input type="range" min="0" max="128" value={radius} onChange={event => setRadius(Number(event.target.value))} /></label>
            <p>{selectionMask ? '当前对矩形/椭圆选框生成的像素选区蒙版进行羽化；应用后保留选区，后续位图调整仅作用于选区范围。' : '未建立像素选区时，对位图已有 Alpha 轮廓及画布边界进行羽化。'}</p>
          </>}
          {mode === 'resize' && <>
            <label>像素宽度<input type="number" min="1" max="100000" value={width} onChange={event => setWidth(Number(event.target.value))} /></label>
            <label>像素高度<input type="number" min="1" max="100000" value={height} onChange={event => setHeight(Number(event.target.value))} /></label>
            <label>重采样算法<select value={method} onChange={event => setMethod(event.target.value as ResamplingMethod)}><option value="bicubic">两次立方（平滑）</option><option value="bilinear">双线性（柔和）</option><option value="nearest">最近邻（像素风）</option></select></label>
            {!dimensionsValid && <small className="raster-adjustment-error">尺寸必须为正整数，且总像素不能超过 4000 万。</small>}
          </>}
        </div>
      </div>
      <footer><button type="button" onClick={onClose}>取消</button><button type="button" className="primary-action" disabled={!valid || !dimensionsValid} onClick={() => onApply(settings)}>应用调整</button></footer>
    </section>
  </div>;
}
