import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

import { createDocument } from '../src/core/model';
import { ygs2ToNativeDocumentV3 } from '../src/core/nativeDocumentV3';
import { NativeDocumentV3Controller, type NativeSessionSnapshotV3 } from '../src/core/nativeEditorV3';
import { decodeNativeYgs3, encodeNativeYgs3 } from '../src/persistence/ygs3';

describe('persistent Rust YGS3 session controller', () => {
  beforeEach(() => invokeMock.mockReset());

  it('delegates open, apply, undo, redo, refresh and close to one Rust session ID', async () => {
    const document = ygs2ToNativeDocumentV3(createDocument('Session test'));
    const snapshot = (canUndo = false, canRedo = false): NativeSessionSnapshotV3 => ({
      sessionId: 'tab-1',
      document,
      canUndo,
      canRedo,
    });
    invokeMock
      .mockResolvedValueOnce(snapshot())
      .mockResolvedValueOnce(snapshot(true))
      .mockResolvedValueOnce(snapshot(false, true))
      .mockResolvedValueOnce(snapshot(true))
      .mockResolvedValueOnce(snapshot(true))
      .mockResolvedValueOnce(true);

    const controller = await NativeDocumentV3Controller.open('tab-1', document);
    expect(controller.sessionId).toBe('tab-1');
    expect(controller.canUndo).toBe(false);

    await controller.apply({
      command: 'rename_layer',
      layer_id: document.layers[0].id,
      name: 'Edited layer',
    });
    expect(controller.canUndo).toBe(true);

    await controller.undo();
    expect(controller.canRedo).toBe(true);

    await controller.redo();
    expect(controller.canRedo).toBe(false);

    const refreshed = await controller.refresh();
    expect(refreshed.sessionId).toBe('tab-1');

    await controller.close();
    expect(invokeMock.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      'create_native_document_v3_session',
      'apply_native_document_v3_session_command',
      'undo_native_document_v3_session',
      'redo_native_document_v3_session',
      'snapshot_native_document_v3_session',
      'close_native_document_v3_session',
    ]);
    await expect(controller.refresh()).rejects.toThrow('YGS3 session is closed');
  });

  it('replaces the opened document through Rust and clears the session history', async () => {
    const original = ygs2ToNativeDocumentV3(createDocument('Original'));
    const replacement = ygs2ToNativeDocumentV3(createDocument('Replacement'));
    const initial: NativeSessionSnapshotV3 = { sessionId: 'tab-2', document: original, canUndo: true, canRedo: false };
    const replaced: NativeSessionSnapshotV3 = { sessionId: 'tab-2', document: replacement, canUndo: false, canRedo: false };
    invokeMock.mockResolvedValueOnce(initial).mockResolvedValueOnce(replaced);

    const controller = await NativeDocumentV3Controller.open('tab-2', original);
    const result = await controller.replace(replacement);
    expect(result.name).toBe('Replacement');
    expect(controller.canUndo).toBe(false);
    expect(invokeMock.mock.calls[1][0]).toBe('replace_native_document_v3_session_document');
  });

  it('rejects empty session IDs before invoking Tauri', async () => {
    const document = ygs2ToNativeDocumentV3(createDocument('Invalid session'));
    await expect(NativeDocumentV3Controller.open('  ', document)).rejects.toThrow('session ID');
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('opens and saves the authoritative YGS3 Rust snapshot as a native file', async () => {
    const document = ygs2ToNativeDocumentV3(createDocument('File session'));
    const snapshot: NativeSessionSnapshotV3 = {
      sessionId: 'file-tab',
      document,
      canUndo: false,
      canRedo: false,
    };
    invokeMock.mockResolvedValueOnce(snapshot).mockResolvedValueOnce(snapshot);

    const sourceFile = await encodeNativeYgs3(document);
    const controller = await NativeDocumentV3Controller.openFile('file-tab', sourceFile);
    const saved = await controller.saveBlob();
    expect(await decodeNativeYgs3(saved)).toEqual(document);
    expect(invokeMock.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      'create_native_document_v3_session',
      'snapshot_native_document_v3_session',
    ]);
  });
});
