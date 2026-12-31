import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { ArrowLeft, Sparkles, ImagePlus, WandSparkles, Eraser, Expand, ScanFace, Settings2, ShieldCheck, AlertCircle, Download, RefreshCw, Cpu, LoaderCircle } from "lucide-react";
import { checkLocalAi, DEFAULT_LOCAL_AI_URL, runLocalAi, type LocalAiHealth, type LocalAiTask } from "./localAiClient";
import "./ai-workspace.css";

type AiTask = LocalAiTask;
type BootstrapStatus = { service: string; stage: string; message: string; error?: string; updatedAt?: string };
const cloudProviders = [
  {id:"openai",url:"https://api.openai.com/v1",model:"gpt-image-2.5-sunburst",protocol:"openai" as const},
  {id:"agnes",url:"https://apihub.agnes-ai.com/v1",model:"agnes-image-2.5-flash",protocol:"agnes" as const},
  {id:"qwen",url:"https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",model:"qwen-image-3.0-pro",protocol:"qwen" as const},
  {id:"siliconflow",url:"https://api.siliconflow.cn/v1",model:"Qwen/Qwen-Image",protocol:"openai" as const},
  {id:"openrouter",url:"https://openrouter.ai/api/v1",model:"bytedance-seed/seedream-4.5",protocol:"openai" as const},
  {id:"custom",url:"",model:"",protocol:"openai" as const},
];

const tasks: { id: AiTask; title: string; detail: string; icon: typeof Sparkles }[] = [
  { id: "repair", title: "图像修复", detail: "根据蒙版修复划痕、污损、破损与老照片缺陷", icon: WandSparkles },
  { id: "remove", title: "智能移除", detail: "移除蒙版区域对象并智能补全背景", icon: Eraser },
  { id: "expand", title: "智能扩展", detail: "向画布外扩展图像与构图", icon: Expand },
  { id: "generate", title: "AI 生图", detail: "根据文字描述生成图像素材", icon: Sparkles },
  { id: "upscale", title: "超清放大", detail: "使用 RealESRGAN 提升分辨率与细节", icon: ScanFace },
];

export default function AiWorkspace({ onBack, onApply, onModeChange }: { onBack: () => void; onApply?: (image: Blob) => void; onModeChange?: (mode: "local" | "cloud") => void }) {
  const [task, setTask] = useState<AiTask>("generate");
  const [deployment, setDeployment] = useState<"local" | "cloud" | null>(null);
  const [cloudProvider, setCloudProvider] = useState("openai");
  const [cloudProtocol, setCloudProtocol] = useState<"openai" | "qwen" | "agnes">("openai");
  const [cloudBaseUrl, setCloudBaseUrl] = useState("https://api.openai.com/v1");
  const [cloudModel, setCloudModel] = useState("gpt-image-1");
  const [cloudApiKey, setCloudApiKey] = useState("");
  const [cloudKeyStatus, setCloudKeyStatus] = useState("正在读取本机已保存的 API Key…");
  const [cloudStatus, setCloudStatus] = useState("");
  const [prompt, setPrompt] = useState("为农业肥料包装设计生成高品质、真实自然的田园背景，预留清晰的文字排版空间");
  const [negativePrompt, setNegativePrompt] = useState("模糊，低质量，文字，水印，畸形");
  const [reference, setReference] = useState<File | null>(null);
  const [mask, setMask] = useState<File | null>(null);
  const [serviceOpen, setServiceOpen] = useState(false);
  const [serviceUrl, setServiceUrl] = useState(DEFAULT_LOCAL_AI_URL);
  const [health, setHealth] = useState<LocalAiHealth | null>(null);
  const [serviceError, setServiceError] = useState("");
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatus | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [resultUrl, setResultUrl] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [resultName, setResultName] = useState("yutugs-ai-result.png");
  const [steps, setSteps] = useState("30");
  const [scale, setScale] = useState("4");
  const [width, setWidth] = useState("1024");
  const [height, setHeight] = useState("1024");
  const fileRef = useRef<HTMLInputElement>(null);
  const maskRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let active = true;
    setCloudApiKey("");
    setCloudKeyStatus("正在读取本机已保存的 API Key…");
    invoke<string | null>("load_cloud_ai_api_key", { provider: cloudProvider })
      .then(key => { if (active) { setCloudApiKey(key || ""); setCloudKeyStatus(key ? "已从本机安全存储载入" : "尚未保存此服务商的 API Key"); } })
      .catch(error => { if (active) setCloudKeyStatus(`读取本机 API Key 失败：${String(error)}`); });
    return () => { active = false; };
  }, [cloudProvider]);

  const activeTask = tasks.find((item) => item.id === task)!;
  const needsImage = task !== "generate";
  const needsMask = (task === "repair" || task === "remove") && !(deployment === "cloud" && (cloudProtocol === "qwen" || cloudProtocol === "agnes" || cloudProvider === "openrouter"));

  async function refreshHealth() {
    if (deployment !== "local") { setHealth(null); return; }
    try { const status = await checkLocalAi(serviceUrl); setHealth(status); setServiceError(""); }
    catch (error) {
      setHealth(null);
      const message = error instanceof Error ? error.message : "无法连接本地 AI 服务";
      setServiceError(/fetch|network|failed to connect/i.test(message)
        ? "本地 AI 服务尚未就绪，软件正在后台自动准备 Python 环境和模型依赖。首次初始化需要保持网络连接，请稍候。"
        : message);
    }
  }
  useEffect(() => {
    void refreshHealth();
    const timer = window.setInterval(() => void refreshHealth(), 5000);
    return () => window.clearInterval(timer);
  }, [serviceUrl, deployment]);
  useEffect(() => {
    if (deployment !== "local") return;
    let active = true;
    const readStatus = async () => {
      try {
        const raw = await invoke<string | null>("get_local_ai_bootstrap_status");
        if (!active || !raw) return;
        const parsed = JSON.parse(raw) as BootstrapStatus;
        setBootstrapStatus(parsed);
        if (parsed.stage === "failed" && parsed.error) setServiceError(parsed.error);
      } catch (error) {
        if (!active) return;
        const message = error instanceof Error ? error.message : String(error);
        setServiceError(`读取本地 AI 初始化状态失败：${message}`);
      }
    };
    void readStatus();
    const timer = window.setInterval(() => void readStatus(), 2000);
    return () => { active = false; window.clearInterval(timer); };
  }, [deployment]);
  useEffect(() => () => { if (resultUrl) URL.revokeObjectURL(resultUrl); }, [resultUrl]);

  async function execute() {
    if (needsImage && !reference) { setServiceError("请先选择要处理的原始图像。"); return; }
    if (needsMask && !mask) { setServiceError("此任务需要蒙版图像：白色区域表示需要 AI 重绘的范围，黑色区域表示保留。"); return; }
    setRunning(true); setProgress(0); setServiceError("");
    try {
      if (!deployment) throw new Error("请先选择 AI 部署方式。");
      let blob: Blob;
      if (deployment === "local") {
        await invoke("start_local_ai_service");
        let ready = false;
        for (let attempt = 0; attempt < 120; attempt++) {
          try { await checkLocalAi(serviceUrl); ready = true; break; }
          catch { setProgress(Math.min(35, Math.round((attempt / 120) * 35))); await new Promise(resolve => window.setTimeout(resolve, 1000)); }
        }
        if (!ready) throw new Error("本地 AI 服务启动超时。请检查 %LOCALAPPDATA%\\YutuGs\\logs\\local-ai-service.log。");
        blob = await runLocalAi(task, { image: reference, mask, prompt, negativePrompt, steps: Number(steps), scale: Number(scale), width: Number(width), height: Number(height) }, serviceUrl, setProgress);
      } else {
        await invoke("save_cloud_ai_api_key", { provider: cloudProvider, apiKey: cloudApiKey });
        const bytes = await invoke<number[]>("request_cloud_ai_image", {
          baseUrl: cloudBaseUrl, apiKey: cloudApiKey, model: cloudModel, provider: cloudProtocol, task, prompt, negativePrompt,
          width: Number(width), height: Number(height), scale: Number(scale),
          imageBytes: reference ? Array.from(new Uint8Array(await reference.arrayBuffer())) : [],
          imageName: reference?.name || "input.png",
          maskBytes: mask ? Array.from(new Uint8Array(await mask.arrayBuffer())) : [],
          maskName: mask?.name || "mask.png"
        });
        blob = new Blob([new Uint8Array(bytes)], { type: "image/png" });
        setProgress(100);
      }
      setResultBlob(blob);
      const nextUrl = URL.createObjectURL(blob);
      setResultUrl(old => { if (old) URL.revokeObjectURL(old); return nextUrl; });
      setResultName(`yutugs-${task}-${Date.now()}.png`);
    } catch (error) { setServiceError(error instanceof Error ? error.message : "AI 任务执行失败"); }
    finally { setRunning(false); if (deployment === "local") void refreshHealth(); }
  }

  return <main className="ai-studio">
    <header className="ai-topbar" data-tauri-drag-region onMouseDown={event=>{if(event.button!==0||(event.target as HTMLElement).closest("button,input,select,a,textarea"))return;void getCurrentWindow().startDragging().catch(()=>undefined);}}><div className="ai-brand"><span className="ai-brand-mark"><Sparkles size={19}/></span><div><b>YutuGs <span>AI 智能工作台</span></b><small>独立本地 AI 创作与图像编辑工作区</small></div></div>
      <div className="ai-top-actions"><span className={`ai-status ${health ? "connected" : ""}`}><i/> {health ? `本地模型服务已连接 · ${health.device.toUpperCase()}` : "本地模型服务未连接"}</span><button className="ai-back" onClick={onBack}><ArrowLeft size={15}/> 返回专业设计工作区</button></div>
    </header>
    <div className="ai-layout"><aside className="ai-sidebar"><div className="ai-section-title">AI 编辑工具</div>
      {tasks.map(({ id, title, detail, icon: Icon }) => <button key={id} className={`ai-task ${task === id ? "selected" : ""}`} onClick={() => { setTask(id); setServiceError(""); }}><span><Icon size={18}/></span><div><b>{title}</b><small>{detail}</small></div></button>)}
      <div className="ai-sidebar-foot"><ShieldCheck size={15}/> 默认本机推理；若修改服务地址，图像会发送到该地址</div>
    </aside>
    <section className="ai-main"><div className="ai-heading"><div><div className="ai-eyebrow">YUTUGS AI ENGINE</div><h1>{activeTask.title}</h1><p>{activeTask.detail}。请先手动选择本地部署或网络 API 部署。</p></div><div className="ai-deployment-switch"><button className={deployment === "local" ? "active" : ""} onClick={() => {setDeployment("local");onModeChange?.("local");setServiceError("");setCloudStatus("");void invoke("start_local_ai_service").catch(error=>setServiceError(String(error)));}}>本地部署</button><button className={deployment === "cloud" ? "active" : ""} onClick={() => {setDeployment("cloud");onModeChange?.("cloud");setHealth(null);setServiceError("");}}>网络 AI API Key 部署</button><button className="ai-settings" onClick={() => setServiceOpen(v => !v)}><Settings2 size={16}/> 部署设置</button></div></div>
      <div className="ai-work-grid"><section className="ai-card ai-input-card"><div className="ai-card-title">任务参数</div>
        {needsImage && <button className="ai-upload" onClick={() => fileRef.current?.click()}><ImagePlus size={22}/><b>{reference ? reference.name : "选择原始图像"}</b><small>PNG、JPG、WEBP · 默认发送到本机 AI 服务；修改服务地址后将发送到该地址</small></button>}
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => setReference(e.target.files?.[0] || null)}/>
        {needsMask && <button className="ai-upload" onClick={() => maskRef.current?.click()}><ImagePlus size={22}/><b>{mask ? mask.name : "选择蒙版图像（必需）"}</b><small>白色区域重绘，黑色区域保留；蒙版尺寸应与原图一致</small></button>}
        <input ref={maskRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => setMask(e.target.files?.[0] || null)}/>
        <label className="ai-label">提示词 / 编辑要求</label><textarea className="ai-prompt" value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="描述你希望 AI 完成的内容、风格、构图和细节…"/>
        <label className="ai-label">负面提示词</label><textarea className="ai-prompt" rows={2} value={negativePrompt} onChange={e => setNegativePrompt(e.target.value)}/>
        <div className="ai-parameter-row"><label>推理步数</label><select value={steps} onChange={e => setSteps(e.target.value)}><option value="20">20 · 快速</option><option value="30">30 · 平衡</option><option value="40">40 · 精细</option><option value="50">50 · 高质量</option></select></div>
        {task === "upscale" && <div className="ai-parameter-row"><label>放大倍率</label><select value={scale} onChange={e => setScale(e.target.value)}><option value="2">2 倍</option><option value="4">4 倍</option></select></div>}
        {(task === "generate" || task === "expand") && <><div className="ai-parameter-row"><label>输出宽度</label><input type="number" min="512" max="2048" step="64" value={width} onChange={e => setWidth(e.target.value)}/></div><div className="ai-parameter-row"><label>输出高度</label><input type="number" min="512" max="2048" step="64" value={height} onChange={e => setHeight(e.target.value)}/></div></>}
        <button className="ai-run" disabled={running || !deployment || (deployment === "local" && !health) || (deployment === "cloud" && (!cloudApiKey.trim() || !cloudModel.trim() || !cloudBaseUrl.trim()))} onClick={() => void execute()}>{running ? <LoaderCircle size={17} className="ai-spin"/> : <Sparkles size={17}/>} {running ? `${deployment === "cloud" ? "网络 AI" : "本机"}处理中 ${progress}%` : `开始 AI ${activeTask.title}`}</button>
        {running && <div className="ai-progress"><span style={{ width: `${progress}%` }}/></div>}
        {deployment === null && <div className="ai-disabled-note"><AlertCircle size={15}/><span>请选择部署方式后再执行任务；软件不会自动替你选择。</span></div>}{deployment === "local" && !health && <div className={`ai-disabled-note ${bootstrapStatus?.stage === "failed" ? "ai-error-note" : ""}`}><AlertCircle size={15}/><span>{bootstrapStatus?.stage === "failed" ? `初始化失败：${bootstrapStatus.error || "未知错误"}。日志：%LOCALAPPDATA%\\YutuGs\\logs\\local-ai-service.log` : bootstrapStatus?.message || serviceError || "本地 AI 服务尚未连接。首次启动将准备 Python 环境和模型依赖，请保持网络连接。"}</span></div>}{deployment === "cloud" && <div className="ai-disabled-note"><ShieldCheck size={15}/><span>网络部署：图像与提示词将发送至所配置的第三方 AI 服务。API Key 会保存在本机受保护存储中，关闭工作台后仍可继续使用。</span></div>}{serviceError && <div className="ai-disabled-note ai-error-note"><AlertCircle size={15}/><span>{serviceError}</span></div>}
      </section>
      <section className="ai-card ai-preview-card"><div className="ai-card-title">结果预览</div><div className={`ai-preview ${resultUrl ? "has-result" : ""}`}>{resultUrl ? <img src={resultUrl} alt="AI 处理结果"/> : <><div className="ai-preview-icon"><Sparkles size={34}/></div><b>AI 结果将在这里显示</b><span>执行本地模型任务后显示真实结果</span></>}</div>
        {resultUrl && <div className="ai-result-actions"><a href={resultUrl} download={resultName}><Download size={15}/> 导出 PNG</a>{onApply && <button onClick={() => resultBlob && onApply(resultBlob)}>添加到当前文档为新图层</button>}<button onClick={() => { URL.revokeObjectURL(resultUrl); setResultUrl(""); setResultBlob(null); }}>清除预览</button></div>}
        <div className="ai-result-meta"><Cpu size={14}/> {deployment === "cloud" ? `网络模型：${cloudModel} · ${cloudStatus || "尚未测试"}` : health ? `运行设备：${health.device} · 已加载模型：${health.loaded_models.length}` : deployment === "local" ? "等待本地模型服务" : "尚未选择部署方式"}</div>
      </section></div>
      {serviceOpen && <section className="ai-card ai-service-card"><div className="ai-card-title">AI 部署设置</div><div className="ai-deploy-settings"><section><h3>本地部署</h3><label className="ai-label">本地服务地址</label><input value={serviceUrl} onChange={e => setServiceUrl(e.target.value)} placeholder="http://127.0.0.1:8766"/><button onClick={() => {setDeployment("local");onModeChange?.("local");void invoke("start_local_ai_service").then(()=>refreshHealth()).catch(e=>setServiceError(String(e)));}}><RefreshCw size={14}/> 启动并测试本地服务</button><p>模型下载和推理均在本机执行。首次启动会自动准备 Python 环境及依赖。</p><div className="ai-provider-state">状态：<b>{health ? `已连接（${health.device}）` : bootstrapStatus?.message || "尚未连接"}</b></div></section><section><h3>网络 API Key 部署</h3><label className="ai-label">模型服务商</label><select value={cloudProvider} onChange={e=>{const id=e.target.value;setCloudProvider(id);const preset=cloudProviders.find(item=>item.id===id);if(preset){setCloudBaseUrl(preset.url);setCloudModel(preset.model);setCloudProtocol(preset.protocol);setCloudStatus("");}}}><option value="openai">OpenAI（国际）</option><option value="agnes">Agnes AI（国际）</option><option value="qwen">阿里云百炼 · 通义万相（国内）</option><option value="siliconflow">硅基流动 SiliconFlow（国内）</option><option value="openrouter">OpenRouter（国际聚合）</option><option value="custom">自定义 OpenAI 兼容服务</option></select><label className="ai-label">API 基础地址（可修改）</label><input value={cloudBaseUrl} onChange={e=>setCloudBaseUrl(e.target.value)} placeholder="https://api.openai.com/v1"/><label className="ai-label">图像模型 ID</label><input value={cloudModel} onChange={e=>setCloudModel(e.target.value)} placeholder="gpt-image-1"/><label className="ai-label">API Key（本机加密保存）</label><input type="password" autoComplete="off" value={cloudApiKey} onChange={e=>setCloudApiKey(e.target.value)} onBlur={()=>{if(cloudApiKey.trim())void invoke("save_cloud_ai_api_key",{provider:cloudProvider,apiKey:cloudApiKey}).then(()=>setCloudKeyStatus("已加密保存到本机")).catch(error=>setCloudKeyStatus(`保存 API Key 失败：${String(error)}`));}} placeholder="输入服务商提供的 API Key"/><small>{cloudKeyStatus}</small><button onClick={async()=>{setDeployment("cloud");onModeChange?.("cloud");setCloudStatus("正在保存密钥并测试连接");try{await invoke("save_cloud_ai_api_key",{provider:cloudProvider,apiKey:cloudApiKey});setCloudKeyStatus("已加密保存到本机");const response=await invoke<string>("test_cloud_ai_connection",{baseUrl:cloudBaseUrl,apiKey:cloudApiKey});setCloudStatus(response || "API 连接正常");}catch(e){setCloudStatus(`测试失败：${e instanceof Error?e.message:String(e)}`);}}} disabled={!cloudApiKey.trim() || !cloudBaseUrl.trim()}><RefreshCw size={14}/> 保存并测试 API 连接</button><p>支持 OpenAI Images 兼容接口及 Agnes AI 图像模型。Agnes AI 默认模型为 agnes-image-2.5-flash，通过官方 OpenAI 兼容图像接口生成；图生图通过 image 参数提交参考图。Agnes 当前接入不支持蒙版编辑。通义万相使用专用图像生成协议。API Key 使用 Windows DPAPI 加密后保存在当前 Windows 用户的本机应用数据目录，不写入配置文件或 EXE；关闭并重新打开工作台后会自动载入。</p></section></div></section>}
    </section></div>
    <footer className="ai-footer"><span>YUTUGS PHOTO · 本地 AI</span><span>本地模型服务 · 请确认服务地址可信</span><span>{health ? "服务在线" : "服务离线"}</span></footer>
  </main>;
}
