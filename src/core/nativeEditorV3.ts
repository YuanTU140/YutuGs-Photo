import { invoke } from '@tauri-apps/api/core';
import type { NativeDocumentV3Json, V3Color, V3Fill, V3PathNode } from './nativeDocumentV3';

export type NativeEditCommandV3 =
  | { command: 'rename_object'; object_id: string; name: string }
  | { command: 'set_object_visibility'; object_id: string; visible: boolean }
  | { command: 'set_object_locked'; object_id: string; locked: boolean }
  | { command: 'set_object_transform'; object_id: string; transform: NativeDocumentV3Json['objects'][number]['transform'] }
  | { command: 'set_object_fill'; object_id: string; fill: V3Fill | null }
  | { command: 'set_object_stroke'; object_id: string; stroke: NativeDocumentV3Json['objects'][number]['stroke'] }
  | { command: 'set_text_content'; object_id: string; text: string }
  | { command: 'insert_object'; object: NativeDocumentV3Json['objects'][number]; layer_index: number }
  | { command: 'delete_object'; object_id: string }
  | { command: 'set_path_node'; object_id: string; node_index: number; node: V3PathNode }
  | { command: 'set_layer_visibility'; layer_id: string; visible: boolean }
  | { command: 'set_layer_opacity'; layer_id: string; opacity: number }
  | { command: 'rename_layer'; layer_id: string; name: string }
  | { command: 'move_object_to_layer'; object_id: string; target_layer_id: string; target_index: number }
  | { command: 'add_guide'; guide: NonNullable<NativeDocumentV3Json['guides']>[number] }
  | { command: 'move_guide'; guide_id: string; position: number }
  | { command: 'set_guide_locked'; guide_id: string; locked: boolean }
  | { command: 'set_guide_visibility'; guide_id: string; visible: boolean }
  | { command: 'set_guide_color'; guide_id: string; color: V3Color | null }
  | { command: 'delete_guide'; guide_id: string }
  | { command: 'clear_guides' }
  | { command: 'set_document_units'; units: 'px' | 'mm' | 'cm' | 'in' | 'pt'; resolution_dpi: number };

const cloneDocument = (document: NativeDocumentV3Json): NativeDocumentV3Json =>
  JSON.parse(JSON.stringify(document)) as NativeDocumentV3Json;

/**
 * Frontend history/controller for the Rust-owned YGS3 edit engine.
 * The current YGS2 editor remains active during staged migration; this
 * controller is the single bridge that the YGS3 canvas will adopt.
 */
export class NativeDocumentV3Controller {
  private current: NativeDocumentV3Json;
  private undoStack: NativeDocumentV3Json[] = [];
  private redoStack: NativeDocumentV3Json[] = [];
  private pending: Promise<void> = Promise.resolve();

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.pending.then(task);
    this.pending = result.then(() => undefined, () => undefined);
    return result;
  }

  constructor(document: NativeDocumentV3Json) {
    this.current = cloneDocument(document);
  }

  get document(): NativeDocumentV3Json {
    return cloneDocument(this.current);
  }

  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }

  async validate(): Promise<void> {
    await this.pending;
    await invoke<void>('validate_native_document_v3', { document: this.current });
  }

  apply(command: NativeEditCommandV3): Promise<NativeDocumentV3Json> {
    return this.enqueue(async () => {
      const updated = await invoke<NativeDocumentV3Json>('apply_native_document_v3_command', {
        document: this.current,
        command,
      });
      this.undoStack.push(cloneDocument(this.current));
      this.current = cloneDocument(updated);
      this.redoStack = [];
      return this.document;
    });
  }

  undo(): Promise<NativeDocumentV3Json> {
    return this.enqueue(async () => {
      const previous = this.undoStack[this.undoStack.length - 1];
      if (!previous) return this.document;
      await invoke<void>('validate_native_document_v3', { document: previous });
      this.undoStack.pop();
      this.redoStack.push(cloneDocument(this.current));
      this.current = cloneDocument(previous);
      return this.document;
    });
  }

  redo(): Promise<NativeDocumentV3Json> {
    return this.enqueue(async () => {
      const next = this.redoStack[this.redoStack.length - 1];
      if (!next) return this.document;
      await invoke<void>('validate_native_document_v3', { document: next });
      this.redoStack.pop();
      this.undoStack.push(cloneDocument(this.current));
      this.current = cloneDocument(next);
      return this.document;
    });
  }

  replace(document: NativeDocumentV3Json): Promise<NativeDocumentV3Json> {
    return this.enqueue(async () => {
      await invoke<void>('validate_native_document_v3', { document });
      this.current = cloneDocument(document);
      this.undoStack = [];
      this.redoStack = [];
      return this.document;
    });
  }
}
