import { invoke } from '@tauri-apps/api/core';

export interface NativeEngineInfo {
  version: string;
  document_model: string;
  capabilities: string[];
}

export function getNativeEngineInfo(): Promise<NativeEngineInfo> {
  return invoke<NativeEngineInfo>('get_native_engine_info');
}

export function validateNativeDocument(document: unknown): Promise<void> {
  return invoke<void>('validate_native_document', { document });
}
