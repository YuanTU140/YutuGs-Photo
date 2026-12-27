import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

import { createDocument } from '../src/core/model';
import { ygs2ToNativeDocumentV3 } from '../src/core/nativeDocumentV3';
import { NativeDocumentV3Controller } from '../src/core/nativeEditorV3';

describe('NativeDocumentV3Controller', () => {
  beforeEach(() => invokeMock.mockReset());

  it('commits Rust-validated edits and maintains undo/redo snapshots', async () => {
    invokeMock.mockImplementation(async (command: string, args: { document?: ReturnType<typeof ygs2ToNativeDocumentV3> }) => {
      if (command === 'apply_native_document_v3_command') {
        return { ...args.document!, name: 'Edited by Rust' };
      }
      return undefined;
    });

    const initial = ygs2ToNativeDocumentV3(createDocument('Before'));
    const controller = new NativeDocumentV3Controller(initial);
    const updated = await controller.apply({
      command: 'set_layer_visibility',
      layer_id: initial.layers[0].id,
      visible: false,
    });

    expect(updated.name).toBe('Edited by Rust');
    expect(controller.canUndo).toBe(true);
    expect(controller.canRedo).toBe(false);

    const undone = await controller.undo();
    expect(undone.name).toBe('Before');
    expect(controller.canUndo).toBe(false);
    expect(controller.canRedo).toBe(true);

    const redone = await controller.redo();
    expect(redone.name).toBe('Edited by Rust');
    expect(controller.canUndo).toBe(true);
    expect(controller.canRedo).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith('validate_native_document_v3', { document: initial });
  });

  it('does not change history when the native edit command fails', async () => {
    invokeMock.mockRejectedValueOnce(new Error('native validation failed'));
    const controller = new NativeDocumentV3Controller(ygs2ToNativeDocumentV3(createDocument('Stable')));

    await expect(controller.apply({
      command: 'set_layer_visibility',
      layer_id: 'missing-layer',
      visible: false,
    })).rejects.toThrow('native validation failed');

    expect(controller.document.name).toBe('Stable');
    expect(controller.canUndo).toBe(false);
    expect(controller.canRedo).toBe(false);
  });

  it('serializes concurrent edits so later commands see the latest document', async () => {
    invokeMock.mockImplementation(async (command: string, args: { document?: ReturnType<typeof ygs2ToNativeDocumentV3>; command?: { name?: string } }) => {
      if (command === 'apply_native_document_v3_command') {
        return { ...args.document!, name: args.command?.name ?? 'Unnamed' };
      }
      return undefined;
    });
    const controller = new NativeDocumentV3Controller(ygs2ToNativeDocumentV3(createDocument('Start')));
    await Promise.all([
      controller.apply({ command: 'rename_object', object_id: 'shape', name: 'First' }),
      controller.apply({ command: 'rename_object', object_id: 'shape', name: 'Second' }),
    ]);
    expect(controller.document.name).toBe('Second');
    expect(invokeMock.mock.calls[1][1].document.name).toBe('First');
    expect((await controller.undo()).name).toBe('First');
  });

  it('validates replacement documents before clearing history', async () => {
    invokeMock.mockResolvedValue(undefined);
    const controller = new NativeDocumentV3Controller(ygs2ToNativeDocumentV3(createDocument('Original')));
    const replacement = ygs2ToNativeDocumentV3(createDocument('Replacement'));
    const result = await controller.replace(replacement);
    expect(result.name).toBe('Replacement');
    expect(controller.canUndo).toBe(false);
    expect(controller.canRedo).toBe(false);
  });
});
