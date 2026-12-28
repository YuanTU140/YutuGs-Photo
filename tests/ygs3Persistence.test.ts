import { describe, expect, it } from 'vitest';
import { createDocument } from '../src/core/model';
import { ygs2ToNativeDocumentV3 } from '../src/core/nativeDocumentV3';
import { decodeNativeYgs3, encodeNativeYgs3 } from '../src/persistence/ygs3';

describe('YGS3 native file persistence', () => {
  it('round-trips a native document through a checksummed self-contained file', async () => {
    const document = ygs2ToNativeDocumentV3(createDocument('Native roundtrip'));
    const file = await encodeNativeYgs3(document);
    expect(file.type).toBe('application/vnd.yutugs.ygs3+json');
    const decoded = await decodeNativeYgs3(file);
    expect(decoded).toEqual(document);
  });

  it('rejects a modified payload when the SHA-256 checksum no longer matches', async () => {
    const document = ygs2ToNativeDocumentV3(createDocument('Integrity'));
    const file = await encodeNativeYgs3(document);
    const envelope = JSON.parse(await file.text()) as { checksum: string; payload: number[]; magic: string; schemaVersion: number };
    envelope.payload[envelope.payload.length - 1] ^= 1;
    await expect(decodeNativeYgs3(new Blob([JSON.stringify(envelope)]))).rejects.toThrow('完整性校验失败');
  });

  it('rejects wrong schema versions and invalid binary payload values', async () => {
    await expect(decodeNativeYgs3(new Blob([JSON.stringify({
      magic: 'YGS3', schemaVersion: 4, checksum: '', payload: [],
    })]))).rejects.toThrow('不支持的 YGS3');

    await expect(decodeNativeYgs3(new Blob([JSON.stringify({
      magic: 'YGS3', schemaVersion: 3, checksum: '00', payload: [999],
    })]))).rejects.toThrow('无效的二进制载荷');
  });
});
