export type LocalAiTask = "repair" | "remove" | "expand" | "generate" | "upscale";
export const DEFAULT_LOCAL_AI_URL = "http://127.0.0.1:8766";
export type LocalAiHealth = { ok: boolean; service: string; device: string; cuda_available: boolean; loaded_models: string[]; operations: LocalAiTask[] };

export async function checkLocalAi(baseUrl = DEFAULT_LOCAL_AI_URL): Promise<LocalAiHealth> {
  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/health`, { signal: AbortSignal.timeout(2500) });
  if (!response.ok) throw new Error(`本地 AI 服务返回 HTTP ${response.status}`);
  return response.json() as Promise<LocalAiHealth>;
}

export async function runLocalAi(task: LocalAiTask, data: { image?: File | null; mask?: File | null; prompt?: string; negativePrompt?: string; strength?: number; steps?: number; guidance?: number; scale?: number; width?: number; height?: number }, baseUrl = DEFAULT_LOCAL_AI_URL, onProgress?: (value: number) => void): Promise<Blob> {
  const form = new FormData();
  if (data.image) form.append("image", data.image);
  if (data.mask) form.append("mask", data.mask);
  form.append("prompt", data.prompt ?? "");
  form.append("negative_prompt", data.negativePrompt ?? "");
  form.append("strength", String(data.strength ?? 0.85));
  form.append("steps", String(data.steps ?? 30));
  form.append("guidance", String(data.guidance ?? 7));
  form.append("scale", String(data.scale ?? 4));
  form.append("width", String(data.width ?? 1024));
  form.append("height", String(data.height ?? 1024));
  onProgress?.(5);
  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/v1/tasks/${task}`, { method: "POST", body: form });
  if (!response.ok) {
    let message = `AI 任务失败：HTTP ${response.status}`;
    try { const body = await response.json(); message = body.detail || message; } catch { /* keep HTTP fallback */ }
    throw new Error(message);
  }
  const blob = await response.blob();
  if (!blob.type.includes("image/")) throw new Error("本地 AI 服务未返回有效图像");
  onProgress?.(100);
  return blob;
}


export async function runCloudAi(task: LocalAiTask, data: { image?: File | null; mask?: File | null; prompt?: string; negativePrompt?: string; steps?: number; scale?: number; width?: number; height?: number }, config: { baseUrl: string; model: string; apiKey: string }, onProgress?: (value: number) => void): Promise<Blob> {
  const base = config.baseUrl.trim().replace(/\\/$/, "");
  const root = base.endsWith("/v1") ? base : `${base}/v1`;
  const headers = { Authorization: `Bearer ${config.apiKey.trim()}` };
  onProgress?.(8);
  let response: Response;
  if (task === "generate") {
    response = await fetch(`${root}/images/generations`, {
      method: "POST", headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ model: config.model, prompt: data.prompt || "", size: `${data.width || 1024}x${data.height || 1024}`, n: 1 })
    });
  } else {
    if (!data.image) throw new Error("网络 AI 图像编辑任务需要原始图像。");
    const form = new FormData();
    form.append("model", config.model);
    const taskPrompt = data.prompt?.trim() || ({
      repair: "Restore the damaged image while preserving its original composition and details.",
      remove: "Remove the masked object and seamlessly reconstruct the background.",
      expand: "Extend the image naturally beyond its current borders.",
      upscale: `Upscale and enhance fine details by ${data.scale || 4}x while preserving the original appearance.`,
      generate: ""
    }[task]);
    form.append("prompt", data.negativePrompt?.trim() ? `${taskPrompt} Avoid: ${data.negativePrompt}` : taskPrompt);
    form.append("image", data.image, data.image.name || "input.png");
    if (data.mask && (task === "repair" || task === "remove")) form.append("mask", data.mask, data.mask.name || "mask.png");
    form.append("size", `${data.width || 1024}x${data.height || 1024}`);
    response = await fetch(`${root}/images/edits`, { method: "POST", headers, body: form });
  }
  if (!response.ok) {
    let detail = `网络 AI 请求失败：HTTP ${response.status}`;
    try { const payload = await response.json(); detail = payload.error?.message || payload.message || detail; } catch { /* use HTTP status */ }
    throw new Error(detail);
  }
  onProgress?.(72);
  const payload = await response.json() as { data?: Array<{ b64_json?: string; url?: string }> };
  const item = payload.data?.[0];
  if (item?.b64_json) {
    const binary = atob(item.b64_json);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    onProgress?.(100);
    return new Blob([bytes], { type: "image/png" });
  }
  if (item?.url) {
    const imageResponse = await fetch(item.url);
    if (!imageResponse.ok) throw new Error("模型已返回图片地址，但浏览器无法读取图片；请使用支持返回 b64_json 的服务商接口。");
    onProgress?.(100);
    return await imageResponse.blob();
  }
  throw new Error("网络 AI 服务未返回可用图像数据。请确认模型支持 Images API，并检查模型 ID。");
}
