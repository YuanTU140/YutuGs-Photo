import { describe, expect, it } from 'vitest';
import { createNativeSessionTabBinding, nativeSessionIdForTab } from '../src/core/nativeSessionBinding';

describe('stable YGS3 document-tab binding', () => {
  it('derives the same Rust session ID from a stable tab ID', () => {
    const first = createNativeSessionTabBinding('tab-123');
    const second = createNativeSessionTabBinding('tab-123');
    expect(first).toEqual(second);
    expect(first.sessionId).toBe('ygs3-session:tab-123');
  });

  it('keeps different document tabs isolated', () => {
    expect(nativeSessionIdForTab('tab-a')).not.toBe(nativeSessionIdForTab('tab-b'));
  });

  it('rejects an empty tab ID instead of creating an anonymous session', () => {
    expect(() => nativeSessionIdForTab('  ')).toThrow('文档标签 ID 不能为空');
  });
});
