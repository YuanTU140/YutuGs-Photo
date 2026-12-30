import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

import { createDocument } from '../src/core/model';
import { ygs2ToNativeDocumentV3 } from '../src/core/nativeDocumentV3';
import { NativeDocumentV3Controller, NativeDocumentV3SessionManager, type NativeSessionSnapshotV3 } from '../src/core/nativeEditorV3';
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
      revision: canUndo ? 1 : 0,
      isDirty: canUndo,
      selection: [],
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
      'apply_native_document_v3_session_commands',
      'undo_native_document_v3_session',
      'redo_native_document_v3_session',
      'snapshot_native_document_v3_session',
      'close_native_document_v3_session',
    ]);
    await expect(controller.refresh()).rejects.toThrow('YGS3 session is closed');
  });

  it('submits command batches through Rust and exposes the returned revision metadata', async () => {
    const document = ygs2ToNativeDocumentV3(createDocument('Batch session'));
    const initial: NativeSessionSnapshotV3 = { sessionId: 'batch-tab', document, canUndo: false, canRedo: false, revision: 0, isDirty: false, selection: [] };
    const updated: NativeSessionSnapshotV3 = { sessionId: 'batch-tab', document, canUndo: true, canRedo: false, revision: 1, isDirty: true, selection: [] };
    invokeMock.mockResolvedValueOnce(initial).mockResolvedValueOnce(updated);
    const controller = await NativeDocumentV3Controller.open('batch-tab', document);
    const result = await controller.applyBatch([
      { command: 'rename_layer', layer_id: document.layers[0].id, name: 'Atomic batch' },
    ]);
    expect(result.revision).toBe(1);
    expect(result.isDirty).toBe(true);
    expect(controller.snapshot.canUndo).toBe(true);
    expect(invokeMock.mock.calls[1][0]).toBe('apply_native_document_v3_session_commands');
    expect(invokeMock.mock.calls[1][1]).toMatchObject({ sessionId: 'batch-tab', commands: [{ command: 'rename_layer' }] });
  });

  it('delegates object selection to Rust and returns the canonical selected IDs', async () => {
    const document = ygs2ToNativeDocumentV3(createDocument('Selection session'));
    const initial: NativeSessionSnapshotV3 = { sessionId: 'select-tab', document, canUndo: false, canRedo: false, revision: 0, isDirty: false, selection: [] };
    const selected: NativeSessionSnapshotV3 = { ...initial, selection: ['object-1'] };
    invokeMock.mockResolvedValueOnce(initial).mockResolvedValueOnce(selected);
    const controller = await NativeDocumentV3Controller.open('select-tab', document);
    const result = await controller.selectObjects(['object-1']);
    expect(result.selection).toEqual(['object-1']);
    expect(invokeMock.mock.calls[1][0]).toBe('select_native_document_v3_session_objects');
  });

  it('replaces the opened document through Rust and clears the session history', async () => {
    const original = ygs2ToNativeDocumentV3(createDocument('Original'));
    const replacement = ygs2ToNativeDocumentV3(createDocument('Replacement'));
    const initial: NativeSessionSnapshotV3 = { sessionId: 'tab-2', document: original, canUndo: true, canRedo: false, revision: 1, isDirty: true, selection: [] };
    const replaced: NativeSessionSnapshotV3 = { sessionId: 'tab-2', document: replacement, canUndo: false, canRedo: false, revision: 0, isDirty: false, selection: [] };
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
      revision: 0,
      isDirty: false,
      selection: [],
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

  it('keeps separate controllers for multiple tabs and closes only the requested tab', async () => {
    const docA = ygs2ToNativeDocumentV3(createDocument('Tab A'));
    const docB = ygs2ToNativeDocumentV3(createDocument('Tab B'));
    const snapshot = (sessionId: string, document: typeof docA): NativeSessionSnapshotV3 => ({
      sessionId, document, canUndo: false, canRedo: false, revision: 0, isDirty: false, selection: [],
    });
    invokeMock
      .mockResolvedValueOnce(snapshot('tab-a', docA))
      .mockResolvedValueOnce(snapshot('tab-b', docB))
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true);

    const manager = new NativeDocumentV3SessionManager();
    const tabA = await manager.openTab('tab-a', docA);
    const tabB = await manager.openTab('tab-b', docB);
    expect(manager.size).toBe(2);
    expect(manager.get('tab-a')).toBe(tabA);
    expect(manager.get('tab-b')).toBe(tabB);

    expect(await manager.closeTab('tab-a')).toBe(true);
    expect(manager.size).toBe(1);
    expect(manager.get('tab-b')).toBe(tabB);
    await manager.closeAll();
    expect(manager.size).toBe(0);
  });
});
