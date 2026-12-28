import { useEffect, useState } from 'react';
import type { YgsDocument } from '../../core/model';
import { getDocumentPixelBounds, type DocumentImageSizeOptions } from '../../core/documentImageSize';

type Props = { document: YgsDocument; onApply: (options: DocumentImageSizeOptions) => void; onClose: () => void };

export default function DocumentImageSizeDialog({ document, onApply, onClose }: Props) {
  const bounds = getDocumentPixelBounds(document);
  const [width, setWidth] = useState(Math.max(1, Math.round(bounds.width)));
  const [height, setHeight] = useState(Math.max(1, Math.round(bounds.height)));
  const [resolutionDpi, setResolutionDpi] = useState(document.resolutionDpi || 300);
  const [resample, setResample] = useState(true);
  useEffect(() => {
    setWidth(Math.max(1, Math.round(bounds.width)));
    setHeight(Math.max(1, Math.round(bounds.height)));
    setResolutionDpi(document.resolutionDpi || 300);
  }, [document.id, bounds.width, bounds.height, document.resolutionDpi]);
  const valid = Number.isInteger(resolutionDpi) && resolutionDpi >= 1 && resolutionDpi <= 9600 &&
    (!resample || (Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && width * height <= 100_000_000));
  const physicalWidth = (resample ? width : bounds.width) / resolutionDpi * 25.4;
  const physicalHeight = (resample ? height : bounds.height) / resolutionDpi * 25.4;
  return <div className="modal-backdrop raster-adjustment-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="raster-adjustment-dialog document-image-size-dialog" role="dialog" aria-modal="true" aria-label="文档图像大小">
      <header><div><b>文档图像大小</b><small>统一调整多画板文档像素尺寸与输出分辨率</small></div><button type="button" onClick={onClose} aria-label="关闭">×</button></header>
      <div className="document-image-size-content">
        <div className="document-image-size-preview"><b>当前文档范围</b><strong>{Math.round(bounds.width)} × {Math.round(bounds.height)} px</strong><span>{document.artboards.length} 个画板</span><div className="document-image-size-physical"><span>物理尺寸估算</span><b>{physicalWidth.toFixed(2)} × {physicalHeight.toFixed(2)} mm</b></div></div>
        <div className="raster-adjustment-controls">
          <label className="document-resample-toggle"><input type="checkbox" checked={resample} onChange={event => setResample(event.target.checked)}/> 重新采样图像</label>
          <small>{resample ? '开启：按新像素尺寸等比例/非等比例缩放所有画板及其对象。' : '关闭：保持所有像素几何不变，只修改 PPI；物理输出尺寸随分辨率变化。'}</small>
          <label>像素宽度<input type="number" min="1" max="100000" disabled={!resample} value={width} onChange={event => setWidth(Number(event.target.value))}/></label>
          <label>像素高度<input type="number" min="1" max="100000" disabled={!resample} value={height} onChange={event => setHeight(Number(event.target.value))}/></label>
          <label>分辨率（PPI）<input type="number" min="1" max="9600" value={resolutionDpi} onChange={event => setResolutionDpi(Number(event.target.value))}/></label>
          {!valid && <small className="raster-adjustment-error">请输入有效尺寸和 1–9600 PPI 的分辨率；重采样尺寸总像素不得超过 1 亿。</small>}
          <p>重采样会同时缩放画板位置、画板尺寸、对象变换、参考线及画板间距，并作为一次可撤销的文档操作提交。此操作不会重新编码每张嵌入位图的源文件像素；位图显示尺寸由对象变换统一缩放。</p>
        </div>
      </div>
      <footer><button type="button" onClick={onClose}>取消</button><button type="button" className="primary-action" disabled={!valid} onClick={() => onApply({ width, height, resolutionDpi, resample })}>应用文档尺寸</button></footer>
    </section>
  </div>;
}
