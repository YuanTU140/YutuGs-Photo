/** Stable identity bridge between a React document tab and its Rust-owned YGS3 session. */
export type NativeSessionTabBinding = {
  tabId: string;
  sessionId: string;
};

/**
 * A tab ID is generated once when the tab is created and remains unchanged
 * while switching tabs. Deriving the session ID from it makes the association
 * deterministic across rerenders without relying on the currently active tab.
 */
export function nativeSessionIdForTab(tabId: string): string {
  const stableTabId = tabId.trim();
  if (!stableTabId) throw new Error('文档标签 ID 不能为空');
  return `ygs3-session:${stableTabId}`;
}

export function createNativeSessionTabBinding(tabId: string): NativeSessionTabBinding {
  return { tabId, sessionId: nativeSessionIdForTab(tabId) };
}
