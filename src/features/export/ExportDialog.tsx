import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import './export-dialog.css';

type ExportFormat = 'psd'|'pdf'|'eps'|'jpg'|'png'|'svg';
type Props = { svg: string; fileName: string; onClose: () => void; onRgbExport: (format: ExportFormat) => Promise<void>|void };
type ProfileInfo = { description: string; color_space: string; manufacturer: string; model: string; sha256: string; bytes: number };
type ServiceState = 'checking'|'online'|'offline'|'starting'|'error';
const SERVICE = 'http://127.0.0.1:8767';

export default function ExportDialog({svg,fileName,onClose,onRgbExport}:Props) {
  const [format,setFormat] = useState<ExportFormat>('pdf');
  const [mode,setMode] = useState<'RGB'|'CMYK'>('RGB');
  const [profile,setProfile] = useState<File|null>(null);
  const [profileInfo,setProfileInfo] = useState<ProfileInfo|null>(null);
  const [profileError,setProfileError] = useState('');
  const [serviceState,setServiceState] = useState<ServiceState>('checking');
  const [dpi,setDpi] = useState(300);
  const [quality,setQuality] = useState(92);
  const [intent,setIntent] = useState('relative-colorimetric');
  const [bpc,setBpc] = useState(true);
  const [tac,setTac] = useState(300);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('RGB 可直接导出；CMYK 导出需要有效的印厂 ICC 配置文件。');

  const checkService = async () => {
    try {
      const response = await fetch(`${SERVICE}/health`, { method: 'GET', signal: AbortSignal.timeout(1800) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const health = await response.json() as { ok?: boolean; engine?: string };
      if (!health.ok) throw new Error('印前服务健康检查未通过');
      setServiceState('online');
      return true;
    } catch {
      setServiceState('offline');
      return false;
    }
  };

  useEffect(() => {
    if (mode !== 'CMYK') return;
    let active = true;
    const refresh = async () => {
      try {
        const response = await fetch(`${SERVICE}/health`, { signal: AbortSignal.timeout(1800) });
        const health = response.ok ? await response.json() as { ok?: boolean } : null;
        if (active) setServiceState(health?.ok ? 'online' : 'offline');
      } catch { if (active) setServiceState('offline'); }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [mode]);

  useEffect(() => {
    if (!profile || serviceState !== 'online' || mode !== 'CMYK') return;
    let active = true;
    setProfileInfo(null);
    setProfileError('');
    void (async () => {
      try {
        const body = new FormData();
        body.append('profile', profile, profile.name);
        const response = await fetch(`${SERVICE}/v1/profiles/inspect`, { method: 'POST', body, signal: AbortSignal.timeout(10000) });
        const data = await response.json().catch(() => ({})) as ProfileInfo & { detail?: string };
        if (!response.ok) throw new Error(data.detail || `ICC 检查失败：HTTP ${response.status}`);
        if (data.color_space.trim().toUpperCase() !== 'CMYK') throw new Error(`所选配置文件色彩空间为 ${data.color_space}，不是 CMYK 输出配置文件。`);
        if (active) { setProfileInfo(data); setProfileError(''); }
      } catch (error) {
        if (active) { setProfileInfo(null); setProfileError(error instanceof Error ? error.message : String(error)); }
      }
    })();
    return () => { active = false; };
  }, [profile, serviceState, mode]);

  const startPrintService = async () => {
    setServiceState('starting');
    setMessage('正在启动本地印前服务。首次启动需要准备独立 Python 环境并安装色彩处理依赖，请耐心等待。');
    try {
      await invoke('start_local_print_service');
      for (let attempt = 0; attempt < 300; attempt++) {
        await new Promise(resolve => window.setTimeout(resolve, 1000));
        if (await checkService()) { setMessage('本地印前服务已连接。现在可以验证 ICC 配置文件。'); return; }
      }
      throw new Error('服务启动时间超过 300 秒。请检查 Windows 网络连接及本地服务日志。');
    } catch (error) {
      setServiceState('error');
      setMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const runExport = async () => {
    if (mode === 'RGB') { await onRgbExport(format); onClose(); return; }
    if (format === 'png' || format === 'svg') { setMessage(`${format.toUpperCase()} 标准格式不支持原生 CMYK。请选择 RGB 导出。`); return; }
    if (serviceState !== 'online') { setMessage('本地印前服务尚未连接，请先启动服务并等待状态变为已连接。'); return; }
    if (!profile || !profileInfo) { setMessage(profileError || '请先选择并通过验证的 CMYK ICC/ICM 配置文件。'); return; }
    setBusy(true); setMessage('正在执行 ICC 色彩转换并生成 CMYK 文件…');
    try {
      const body = new FormData();
      body.append('artwork',new Blob([svg],{type:'image/svg+xml'}),`${fileName}.svg`);
      body.append('output_profile',profile,profile.name);
      body.append('format',format); body.append('dpi',String(dpi)); body.append('quality',String(quality));
      body.append('intent',intent); body.append('black_point_compensation',String(bpc)); body.append('total_ink_limit',String(tac));
      const response = await fetch(`${SERVICE}/v1/export/cmyk`,{method:'POST',body});
      if (!response.ok) { const error=await response.json().catch(()=>({})); throw new Error(error.detail ?? `导出失败：HTTP ${response.status}`); }
      const blob=await response.blob(); const url=URL.createObjectURL(blob); const anchor=document.createElement('a');
      anchor.href=url; anchor.download=`${fileName}.${format}`; anchor.click(); window.setTimeout(()=>URL.revokeObjectURL(url),1500);
      const tacAfter=response.headers.get('X-YutuGs-TAC-Max-After');
      setMessage(`CMYK ${format.toUpperCase()} 已导出。输出 ICC：${response.headers.get('X-YutuGs-Output-Profile')??profile.name}；最大总墨量：${tacAfter??'未知'}%。注意：当前文件为画板栅格化合成输出，不保留可编辑矢量对象或图层。`);
    } catch(error) { setMessage(error instanceof Error?error.message:String(error)); }
    finally { setBusy(false); }
  };

  const statusText = serviceState === 'online' ? '已连接' : serviceState === 'starting' ? '正在启动' : serviceState === 'checking' ? '正在检查' : serviceState === 'error' ? '启动失败' : '未连接';
  return <div className="export-dialog-backdrop"><section className="export-dialog" role="dialog" aria-modal="true" aria-label="导出文件设置">
    <header><div><b>导出文件</b><small>原生工程始终保存为 YGS；这里仅生成交付文件</small></div><button onClick={onClose}>关闭</button></header>
    <div className="export-dialog-grid">
      <label>导出格式<select value={format} onChange={e=>setFormat(e.target.value as ExportFormat)}><option value="psd">PSD · Photoshop</option><option value="pdf">PDF · 文档/印刷</option><option value="eps">EPS · PostScript</option><option value="jpg">JPG · JPEG 图像</option><option value="png">PNG · 透明图像</option><option value="svg">SVG · 矢量图形</option></select></label>
      <label>色彩模式<select value={mode} onChange={e=>setMode(e.target.value as 'RGB'|'CMYK')}><option value="RGB">RGB · 屏幕/网页</option><option value="CMYK">CMYK · 印刷</option></select></label>
    </div>
    {mode==='CMYK' ? <>
      <div className="export-note">CMYK 导出会先将当前画板栅格化，再通过 LittleCMS 和指定 ICC 转换。当前 CMYK PSD/PDF/EPS/JPG 为合成图像输出，不保留原生矢量对象或多图层。</div>
      <section className="export-service-status" aria-live="polite"><div><b>本地印前服务：{statusText}</b><small>服务地址：127.0.0.1:8767</small></div><button type="button" onClick={()=>void startPrintService()} disabled={serviceState==='starting'||serviceState==='online'}>{serviceState==='starting'?'正在启动…':serviceState==='online'?'服务已连接':'启动印前服务'}</button></section>
      <label className="export-profile">输出 CMYK ICC/ICM 配置文件<input type="file" accept=".icc,.icm,application/vnd.iccprofile" onChange={e=>{setProfile(e.target.files?.[0]??null);setProfileInfo(null);setProfileError('');}}/>{profile&&<small>已选择：{profile.name}</small>}{profileInfo&&<small className="export-profile-valid">已验证：{profileInfo.description} · {profileInfo.color_space} · {profileInfo.manufacturer||'厂商信息未提供'} · SHA-256 {profileInfo.sha256}</small>}{profileError&&<small className="export-profile-error">{profileError}</small>}{profile&&serviceState!=='online'&&!profileError&&<small>服务连接后将自动验证配置文件。</small>}</label>
      <div className="export-dialog-grid"><label>分辨率（DPI）<input type="number" min="72" max="2400" value={dpi} onChange={e=>setDpi(Math.max(72,Math.min(2400,Number(e.target.value)||300)))}/></label><label>JPG 质量（%）<input type="number" min="10" max="100" value={quality} onChange={e=>setQuality(Math.max(10,Math.min(100,Number(e.target.value)||92)))}/></label><label>渲染意图<select value={intent} onChange={e=>setIntent(e.target.value)}><option value="perceptual">感知</option><option value="relative-colorimetric">相对比色</option><option value="saturation">饱和度</option><option value="absolute-colorimetric">绝对比色</option></select></label><label>总墨量上限（%）<input type="number" min="100" max="400" value={tac} onChange={e=>setTac(Math.max(100,Math.min(400,Number(e.target.value)||300)))}/></label></div>
      <label className="export-check"><input type="checkbox" checked={bpc} onChange={e=>setBpc(e.target.checked)}/> 启用黑点补偿</label>
      {(format==='png'||format==='svg')&&<div className="export-warning">{format.toUpperCase()} 不支持标准原生 CMYK，将不能按 CMYK 输出。请切换 RGB，或选择 PSD、PDF、EPS、JPG。</div>}
      <div className="export-note">必须使用印厂提供且与设备、纸张和油墨匹配的 ICC 配置文件。软件不会自动套用虚构的通用 CMYK 配置。</div>
    </> : <div className="export-note">RGB 导出使用 sRGB/浏览器标准 RGB 管线。PNG 保留透明背景；JPG、PDF、EPS 使用白色背景。当前 PSD/PDF/EPS 导出为单层或合成图像。</div>}
    <div className="export-message" role="status">{message}</div>
    <footer><button onClick={onClose} disabled={busy}>取消</button><button className="export-primary" onClick={()=>void runExport()} disabled={busy||(mode==='CMYK'&&(format==='png'||format==='svg'||serviceState!=='online'||!profileInfo))}>{busy?'正在导出…':'导出文件'}</button></footer>
  </section></div>;
}
