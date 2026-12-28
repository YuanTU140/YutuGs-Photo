import type { NativeDocumentV3Json } from '../core/nativeDocumentV3';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

type NativeYgs3Envelope = {
  magic: 'YGS3';
  schemaVersion: 3;
  checksum: string;
  payload: number[];
};

/** Save a self-contained YGS3 document. NativeAsset.data bytes are included in the payload. */
export async function encodeNativeYgs3(document: NativeDocumentV3Json): Promise<Blob> {
  if (document.magic !== 'YGS3' || document.schema_version !== 3) {
    throw new Error('Cannot save a document that is not YGS3 schema version 3');
  }
  const payload = encoder.encode(JSON.stringify(document));
  const digest = await crypto.subtle.digest('SHA-256', payload);
  const checksum = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
  const envelope: NativeYgs3Envelope = {
    magic: 'YGS3',
    schemaVersion: 3,
    checksum,
    payload: [...payload],
  };
  return new Blob([JSON.stringify(envelope)], { type: 'application/vnd.yutugs.ygs3+json' });
}

/** Decode and integrity-check a YGS3 file before passing it to the native session validator. */
export async function decodeNativeYgs3(blob: Blob): Promise<NativeDocumentV3Json> {
  let envelope: NativeYgs3Envelope;
  try {
    envelope = JSON.parse(await blob.text()) as NativeYgs3Envelope;
  } catch {
    throw new Error('YGS3 文件不是有效的 JSON 容器');
  }
  if (envelope.magic !== 'YGS3' || envelope.schemaVersion !== 3 || !Array.isArray(envelope.payload) || typeof envelope.checksum !== 'string') {
    throw new Error('不支持的 YGS3 文件版本或容器结构');
  }
  if (!envelope.payload.every(value => Number.isInteger(value) && value >= 0 && value <= 255)) {
    throw new Error('YGS3 文件包含无效的二进制载荷');
  }
  const payload = new Uint8Array(envelope.payload);
  const digest = await crypto.subtle.digest('SHA-256', payload);
  const checksum = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
  if (checksum !== envelope.checksum) throw new Error('YGS3 文件完整性校验失败');

  let document: NativeDocumentV3Json;
  try {
    document = JSON.parse(decoder.decode(payload)) as NativeDocumentV3Json;
  } catch {
    throw new Error('YGS3 文档载荷无法解析');
  }
  if (document.magic !== 'YGS3' || document.schema_version !== 3) {
    throw new Error('YGS3 文档载荷的版本标记无效');
  }
  return document;
}
