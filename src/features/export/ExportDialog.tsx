import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import './export-dialog.css';

type ExportFormat = 'psd'|'pdf'|'eps'|'jpg'|'png'|'svg'|'cdr';
type Props = { svg: string; fileName: string; onClose: () => void; onRgbExport: (format: Exclude<ExportFormat,'cdr'>) => Promise<void>|void; onCdrExport: (version:number) => Promise<string|null> };
type ServiceState = 'idle'|'starting'|'online'|'error';
type BuiltinProfile = { id: string; description: string; color_space: string; sha256: string; bytes: number };
const SERVICE = 'http://127.0.0.1:8767';
const DEFAULT_PROFILE = 'generic-cmyk';

const MAX_EXPORT_PIXELS = 100_000_000;

async function rasterizeSvgForPrint(svg:string,dpi:number):Promise<{blob:Blob;effectiveDpi:number;width:number;height:number}> {
  const sourceUrl=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
  try {
    const image=new Image();
    await new Promise<void>((resolve,reject)=>{
      image.onload=()=>resolve();
      image.onerror=()=>reject(new Error('画板 SVG 无法在软件渲染引擎中正确栅格化。'));
      image.src=sourceUrl;
    });
    const requestedScale=dpi/96;
    const requestedWidth=Math.max(1,Math.round(image.naturalWidth*requestedScale));
    const requestedHeight=Math.max(1,Math.round(image.naturalHeight*requestedScale));
    const requestedPixels=requestedWidth*requestedHeight;
    // Keep browser and Pillow peak memory bounded. If the requested resolution exceeds
    // the safe raster budget, preserve the page dimensions and calculate the highest
    // safe DPI instead of aborting the export with a hard 100-million-pixel error.
    const effectiveDpi=requestedPixels>MAX_EXPORT_PIXELS
      ? Math.max(72,Math.floor(dpi*Math.sqrt(MAX_EXPORT_PIXELS/requestedPixels)))
      : dpi;
    const scale=effectiveDpi/96;
    const width=Math.max(1,Math.round(image.naturalWidth*scale));
    const height=Math.max(1,Math.round(image.naturalHeight*scale));
    if(width*height>MAX_EXPORT_PIXELS) throw new Error('当前设备可用内存不足以安全完成该尺寸导出。请降低 DPI 或分批导出画板。');
    const canvas=document.createElement('canvas');
    canvas.width=width; canvas.height=height;
    const context=canvas.getContext('2d');
    if(!context) throw new Error('无法创建导出画布。');
    context.fillStyle='#ffffff';
    context.fillRect(0,0,width,height);
    context.drawImage(image,0,0,width,height);
    const blob=await new Promise<Blob>((resolve,reject)=>{
      canvas.toBlob(result=>result?resolve(result):reject(new Error('画板 PNG 栅格化失败。')),'image/png');
    });
    return {blob,effectiveDpi,width,height};
  } finally { URL.revokeObjectURL(sourceUrl); }
}


export default function ExportDialog({svg,fileName,onClose,onRgbExport,onCdrExport}:Props) {
  const [format,setFormat] = useState<ExportFormat>('pdf');
  const [mode,setMode] = useState<'RGB'|'CMYK'>('RGB');
  const [cdrVersion,setCdrVersion] = useState(27);
  const [engineState,setEngineState] = useState<ServiceState>('idle');
  const [profile,setProfile] = useState<BuiltinProfile|null>(null);
  const [dpi,setDpi] = useState(300);
  const [quality,setQuality] = useState(92);
  const [intent,setIntent] = useState('relative-colorimetric');
  const [bpc,setBpc] = useState(true);
  const [tac,setTac] = useState(300);
  const [busy,setBusy] = useState(false);
  const [engineRetry,setEngineRetry] = useState(0);
  const [engineStage,setEngineStage] = useState('');
  const [message,setMessage] = useState('RGB 可直接导出。切换到 CMYK 后，软件会自动准备内置色彩引擎和 ICC 配置文件，无需手动选择文件。');

  useEffect(() => {
    if (mode !== 'CMYK') { setEngineState('idle'); setEngineStage(''); return; }
    let active = true;
    const wait = (ms:number) => new Promise(resolve => window.setTimeout(resolve,ms));
    const check = async () => {
      try {
        const response = await fetch(`${SERVICE}/health`,{signal:AbortSignal.timeout(1800)});
        if (!response.ok) return false;
        const health = await response.json() as {ok?:boolean};
        return !!health.ok;
      } catch { return false; }
    };
    void (async () => {
      setEngineState('starting');
      setEngineStage('starting');
      setProfile(null);
      setMessage('正在检查内置 CMYK 色彩引擎。首次初始化可能需要下载并安装本地运行依赖，请保持软件开启；无需手动启动服务。');
      try {
        await invoke('start_local_print_service');
        let ready = false;
        for (let attempt=0;attempt<900 && active;attempt++) {
          if (await check()) { ready=true; break; }
          const raw = await invoke<string|null>('get_local_print_bootstrap_status');
          if (raw) {
            let status: {stage?:string;message?:string;error?:string};
            try {
              status = JSON.parse(raw) as {stage?:string;message?:string;error?:string};
            } catch {
              throw new Error('CMYK 初始化状态文件格式无效。请关闭软件后重试；诊断日志位于 %LOCALAPPDATA%\\YutuGs\\logs。');
            }
            if (status.stage) setEngineStage(status.stage);
            if (status.message) setMessage(status.message);
            if (status.stage === 'failed') {
              const detail = status.error || status.message || '内置 CMYK 色彩引擎初始化失败。';
              throw new Error(`${detail}（可查看 %LOCALAPPDATA%\\YutuGs\\logs 中的初始化日志）`);
            }
          }
          await wait(1000);
        }
        if (!active) return;
        if (!ready) throw new Error('CMYK 色彩引擎初始化超过 15 分钟仍未就绪。请检查初始化状态和本机网络，然后点击“重试”；RGB 导出不受影响。');
        const response = await fetch(`${SERVICE}/v1/profiles/builtin`,{signal:AbortSignal.timeout(10000)});
        if (!response.ok) throw new Error(`内置 ICC 配置文件检查失败：HTTP ${response.status}`);
        const profiles = await response.json() as BuiltinProfile[];
        const selected = profiles.find(item=>item.id===DEFAULT_PROFILE);
        if (!selected || selected.color_space.trim().toUpperCase()!=='CMYK') throw new Error('内置 CMYK ICC 配置文件不存在或校验失败，请重新安装软件。');
        if (!active) return;
        setProfile(selected);
        setEngineState('online');
        setEngineStage('ready');
        setMessage(`内置 ICC 已通过检查：${selected.description}。SHA-256：${selected.sha256}。这是通用兼容配置，不代表特定印厂的设备配置。`);
      } catch(error) {
        if (!active) return;
        setEngineState('error');
        setEngineStage('failed');
        setMessage(error instanceof Error?error.message:String(error));
      }
    })();
    return ()=>{active=false;};
  },[mode,engineRetry]);

  const runExport = async () => {
    if (format === 'cdr') {
      setBusy(true); setMessage('正在将当前 YGS3 文档转换为 CorelDRAW ' + cdrVersion + ' 原生 CDR…');
      try { const savedPath=await onCdrExport(cdrVersion); if(savedPath){setMessage('CDR ' + cdrVersion + ' 已保存：' + savedPath);onClose();}else setMessage('已取消保存，未生成 CDR 文件。'); }
      catch(error) { setMessage(error instanceof Error?error.message:String(error)); }
      finally { setBusy(false); }
      return;
    }
    if (mode === 'RGB') { await onRgbExport(format); onClose(); return; }
    if (format === 'png' || format === 'svg') { setMessage(`${format.toUpperCase()} 标准格式不支持原生 CMYK，请切换 RGB 导出。`); return; }
    if (engineState !== 'online' || !profile) { setMessage('内置 CMYK 色彩引擎尚未准备完成，请稍候。'); return; }
    setBusy(true); setMessage('正在使用内置 ICC 执行色彩转换并生成文件…');
    try {
      const body = new FormData();
      const rasterized=await rasterizeSvgForPrint(svg,dpi);
      body.append('artwork',rasterized.blob,`${fileName}.png`);
      body.append('profile_id',DEFAULT_PROFILE);
      body.append('format',format); body.append('dpi',String(rasterized.effectiveDpi)); body.append('quality',String(quality));
      body.append('intent',intent); body.append('black_point_compensation',String(bpc)); body.append('total_ink_limit',String(tac));
      const response = await fetch(`${SERVICE}/v1/export/cmyk`,{method:'POST',body,signal:AbortSignal.timeout(180000)});
      if (!response.ok) { const error=await response.json().catch(()=>({})); throw new Error(error.detail ?? `导出失败：HTTP ${response.status}`); }
      const blob=await response.blob();
      const bytes=Array.from(new Uint8Array(await blob.arrayBuffer()));
      const savedPath=await invoke<string|null>('save_export_file',{fileName,extension:format,bytes});
      if(!savedPath){setMessage('已取消保存，未生成文件。');return;}
      const tacAfter=response.headers.get('X-YutuGs-TAC-Max-After');
      const dpiNote=rasterized.effectiveDpi<dpi? `；原设定 ${dpi} DPI 超出安全像素预算，已自动调整为 ${rasterized.effectiveDpi} DPI（${rasterized.width.toLocaleString()} × ${rasterized.height.toLocaleString()} px）`: `；输出分辨率 ${rasterized.effectiveDpi} DPI`;
      setMessage(`CMYK ${format.toUpperCase()} 已保存：${savedPath}。内置 ICC：${response.headers.get('X-YutuGs-Output-Profile')??profile.description}；最大总墨量：${tacAfter??'未知'}%${dpiNote}。当前仍为画板栅格化合成输出，不保留可编辑矢量对象或图层。`);
    } catch(error) { setMessage(error instanceof Error?error.message:String(error)); }
    finally { setBusy(false); }
  };

  return <div className="export-dialog-backdrop"><section className="export-dialog" role="dialog" aria-modal="true" aria-label="导出文件设置">
    <header><div><b>导出文件</b><small>原生工程始终保存为 YGS；这里仅生成交付文件</small></div><button onClick={onClose}>关闭</button></header>
    <div className="export-dialog-grid">
      <label>导出格式<select value={format} onChange={e=>setFormat(e.target.value as ExportFormat)}><option value="psd">PSD · Photoshop</option><option value="pdf">PDF · 文档/印刷</option><option value="eps">EPS · PostScript</option><option value="jpg">JPG · JPEG 图像</option><option value="png">PNG · 透明图像</option><option value="svg">SVG · 矢量图形</option><option value="cdr">CDR · CorelDRAW 原生文件</option></select></label>
      <label>色彩模式<select value={mode} disabled={format==='cdr'} onChange={e=>setMode(e.target.value as 'RGB'|'CMYK')}><option value="RGB">RGB · 屏幕/网页</option><option value="CMYK">CMYK · 印刷</option></select></label>
    </div>
    {format==='cdr' ? <><label>CDR 文件版本<select value={cdrVersion} onChange={e=>setCdrVersion(Number(e.target.value))}>{Array.from({length:21},(_,i)=>i+7).map(version=><option key={version} value={version}>CorelDRAW {version}（CDR {version}）</option>)}</select></label><div className="export-note">CDR 将使用 Rust YGS3 原生文档快照和 TraceDraw CDR Writer 输出。遇到尚未支持的渐变、蒙版、复杂组合等属性时会明确报错，不会静默转换成图片或丢弃对象。色彩模式沿用文档中对象的原始颜色定义。</div></> : mode==='CMYK' ? <>
      <div className="export-note">CMYK 导出使用软件内置 ICC 配置文件和 LittleCMS 色彩转换。无需上传 ICC/ICM 文件，也无需手动启动本地服务。当前 CMYK PSD/PDF/EPS/JPG 为画板栅格化合成输出，不保留原生矢量对象或多图层。</div>
      <section className="export-builtin-profile" aria-live="polite">
        <b>内置输出 ICC 配置文件</b>
        <strong>{engineState==='online'&&profile?profile.description:engineState==='error'?'初始化失败':engineStage&&engineStage!=='starting'?`初始化阶段：${engineStage}`:'正在检查配置文件…'}</strong>
        <small>{engineState==='online'&&profile?`色彩空间：${profile.color_space} · 文件大小：${profile.bytes.toLocaleString()} 字节`:engineState==='error'?'请查看下方错误信息，可重试；RGB 导出不受影响。':message}</small>
        {engineState==='error'&&<button type="button" onClick={()=>setEngineRetry(value=>value+1)} disabled={busy}>重试初始化</button>}
      </section>
      <div className="export-dialog-grid"><label>分辨率（DPI）<input type="number" min="72" max="2400" value={dpi} onChange={e=>setDpi(Math.max(72,Math.min(2400,Number(e.target.value)||300)))}/></label><label>JPG 质量（%）<input type="number" min="10" max="100" value={quality} onChange={e=>setQuality(Math.max(10,Math.min(100,Number(e.target.value)||92)))}/></label><label>渲染意图<select value={intent} onChange={e=>setIntent(e.target.value)}><option value="perceptual">感知</option><option value="relative-colorimetric">相对比色</option><option value="saturation">饱和度</option><option value="absolute-colorimetric">绝对比色</option></select></label><label>总墨量上限（%）<input type="number" min="100" max="400" value={tac} onChange={e=>setTac(Math.max(100,Math.min(400,Number(e.target.value)||300)))}/></label></div>
      <label className="export-check"><input type="checkbox" checked={bpc} onChange={e=>setBpc(e.target.checked)}/> 启用黑点补偿</label>
      {(format==='png'||format==='svg')&&<div className="export-warning">{format.toUpperCase()} 不支持标准原生 CMYK，将不能按 CMYK 输出。请切换 RGB，或选择 PSD、PDF、EPS、JPG。</div>}
      <div className="export-warning">内置配置为通用兼容 CMYK，不等同于 Japan Color、FOGRA 或印厂专用 ICC。正式印刷请按印厂要求确认输出条件并打样；不要仅凭屏幕预览判断最终颜色。</div>
    </> : <div className="export-note">RGB 导出使用 sRGB/浏览器标准 RGB 管线。PNG 保留透明背景；JPG、PDF、EPS 使用白色背景。当前 PSD/PDF/EPS 导出为单层或合成图像。</div>}
    <div className="export-message" role="status">{message}</div>
    <footer><button onClick={onClose} disabled={busy}>取消</button><button className="export-primary" onClick={()=>void runExport()} disabled={busy||(format!=='cdr'&&mode==='CMYK'&&(format==='png'||format==='svg'||engineState!=='online'||!profile))}>{busy?'正在导出…':'导出文件'}</button></footer>
  </section></div>;
}
