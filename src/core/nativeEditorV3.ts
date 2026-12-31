import { invoke } from '@tauri-apps/api/core';
import type { NativeDocumentV3Json, V3Color, V3Fill, V3Path, V3PathNode, V3PsdLayerMetadata } from './nativeDocumentV3';
import { decodeNativeYgs3, encodeNativeYgs3 } from '../persistence/ygs3';

export type NativeEditCommandV3 =
  | { command: 'rename_object'; object_id: string; name: string }
  | { command: 'set_object_visibility'; object_id: string; visible: boolean }
  | { command: 'set_object_locked'; object_id: string; locked: boolean }
  | { command: 'set_object_transform'; object_id: string; transform: NativeDocumentV3Json['objects'][number]['transform'] }
  | { command: 'set_object_projective_transform'; object_id: string; transform: NativeDocumentV3Json['objects'][number]['projective_transform'] }
  | { command: 'set_object_fill'; object_id: string; fill: V3Fill | null }
  | { command: 'set_object_stroke'; object_id: string; stroke: NativeDocumentV3Json['objects'][number]['stroke'] }
  | { command: 'set_text_content'; object_id: string; text: string }
  | { command: 'insert_object'; object: NativeDocumentV3Json['objects'][number]; layer_index: number }
  | { command: 'delete_object'; object_id: string }
  | { command: 'set_path_node'; object_id: string; node_index: number; node: V3PathNode }
  | { command: 'set_path_geometry'; object_id: string; path: V3Path }
  | { command: 'insert_layer'; layer: NativeDocumentV3Json['layers'][number]; artboard_id: string; layer_index: number }
  | { command: 'delete_layer'; layer_id: string }
  | { command: 'set_layer_visibility'; layer_id: string; visible: boolean }
  | { command: 'set_layer_locked'; layer_id: string; locked: boolean }
  | { command: 'set_layer_opacity'; layer_id: string; opacity: number }
  | { command: 'set_layer_fill_opacity'; layer_id: string; fill_opacity: number | null }
  | { command: 'set_layer_blend_mode'; layer_id: string; blend_mode: string }
  | { command: 'reorder_layer'; layer_id: string; artboard_id: string; target_index: number }
  | { command: 'rename_layer'; layer_id: string; name: string }
  | { command: 'set_layer_psd_metadata'; layer_id: string; metadata: V3PsdLayerMetadata | null }
  | { command: 'set_layer_psd_user_mask'; layer_id: string; mask: NonNullable<V3PsdLayerMetadata['user_mask']> | null }
  | { command: 'set_layer_psd_clipping'; layer_id: string; clipping: boolean; base_layer_id: string | null }
  | { command: 'move_object_to_layer'; object_id: string; target_layer_id: string; target_index: number }
  | { command: 'add_guide'; guide: NonNullable<NativeDocumentV3Json['guides']>[number] }
  | { command: 'move_guide'; guide_id: string; position: number }
  | { command: 'set_guide_locked'; guide_id: string; locked: boolean }
  | { command: 'set_guide_visibility'; guide_id: string; visible: boolean }
  | { command: 'set_guide_color'; guide_id: string; color: V3Color | null }
  | { command: 'delete_guide'; guide_id: string }
  | { command: 'clear_guides' }
  | { command: 'set_document_units'; units: 'px' | 'mm' | 'cm' | 'in' | 'pt'; resolution_dpi: number };

export type NativeSessionSnapshotV3 = {
  sessionId: string;
  document: NativeDocumentV3Json;
  canUndo: boolean;
  canRedo: boolean;
  revision: number;
  isDirty: boolean;
  selection: string[];
};

const cloneDocument = (document: NativeDocumentV3Json): NativeDocumentV3Json =>
  JSON.parse(JSON.stringify(document)) as NativeDocumentV3Json;

/**
 * Client for a persistent Rust EditorSessionV3 owned by the Tauri process.
 * One controller must be created per document tab. The Rust registry is the
 * source of truth for edits and undo/redo; this class only caches snapshots.
 */
export class NativeDocumentV3Controller {
  private current: NativeSessionSnapshotV3;
  private pending: Promise<void> = Promise.resolve();
  private closed = false;

  private constructor(snapshot: NativeSessionSnapshotV3) {
    this.current = { ...snapshot, document: cloneDocument(snapshot.document) };
  }

  /** Attach to a Rust session created by an import command, without creating a duplicate session. */
  static fromSnapshot(snapshot: NativeSessionSnapshotV3): NativeDocumentV3Controller {
    if (!snapshot.sessionId?.trim()) throw new Error('YGS3 snapshot session ID cannot be empty');
    return new NativeDocumentV3Controller(snapshot);
  }

  static async open(sessionId: string, document: NativeDocumentV3Json): Promise<NativeDocumentV3Controller> {
    if (!sessionId.trim()) throw new Error('YGS3 session ID cannot be empty');
    const snapshot = await invoke<NativeSessionSnapshotV3>('create_native_document_v3_session', {
      sessionId,
      document,
    });
    return new NativeDocumentV3Controller(snapshot);
  }

  /** Open a checksummed .ygs3 file as a new independent tab session. */
  static async openFile(sessionId: string, file: Blob): Promise<NativeDocumentV3Controller> {
    const document = await decodeNativeYgs3(file);
    return NativeDocumentV3Controller.open(sessionId, document);
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error('YGS3 session is closed'));
    const result = this.pending.then(task);
    this.pending = result.then(() => undefined, () => undefined);
    return result;
  }

  private accept(snapshot: NativeSessionSnapshotV3): NativeDocumentV3Json {
    if (snapshot.sessionId !== this.current.sessionId) {
      throw new Error('Rust returned a snapshot for a different YGS3 session');
    }
    this.current = { ...snapshot, document: cloneDocument(snapshot.document) };
    return this.document;
  }

  get sessionId(): string { return this.current.sessionId; }
  get document(): NativeDocumentV3Json { return cloneDocument(this.current.document); }
  get canUndo(): boolean { return this.current.canUndo; }
  get canRedo(): boolean { return this.current.canRedo; }
  get revision(): number { return this.current.revision; }
  get isDirty(): boolean { return this.current.isDirty; }
  get snapshot(): NativeSessionSnapshotV3 { return { ...this.current, document: this.document }; }

  validate(): Promise<void> {
    return this.enqueue(async () => {
      const snapshot = await invoke<NativeSessionSnapshotV3>('snapshot_native_document_v3_session', {
        sessionId: this.sessionId,
      });
      this.accept(snapshot);
    });
  }

  /** Let Rust validate and own the selected object IDs for this document tab. */
  selectObjects(objectIds: string[]): Promise<NativeSessionSnapshotV3> {
    return this.enqueue(async () => {
      const snapshot = await invoke<NativeSessionSnapshotV3>('select_native_document_v3_session_objects', {
        sessionId: this.sessionId,
        objectIds,
      });
      this.accept(snapshot);
      return this.snapshot;
    });
  }

  apply(command: NativeEditCommandV3): Promise<NativeDocumentV3Json> {
    return this.applyBatch([command]).then(snapshot => snapshot.document);
  }

  /** Submit related edits atomically; Rust records the entire batch as one undo step. */
  applyBatch(commands: NativeEditCommandV3[]): Promise<NativeSessionSnapshotV3> {
    if (!commands.length) return Promise.reject(new Error('YGS3 command batch cannot be empty'));
    return this.enqueue(async () => {
      const snapshot = await invoke<NativeSessionSnapshotV3>('apply_native_document_v3_session_commands', {
        sessionId: this.sessionId,
        commands,
      });
      this.accept(snapshot);
      return this.snapshot;
    });
  }

  undo(): Promise<NativeDocumentV3Json> {
    return this.enqueue(async () => {
      const snapshot = await invoke<NativeSessionSnapshotV3>('undo_native_document_v3_session', {
        sessionId: this.sessionId,
      });
      return this.accept(snapshot);
    });
  }

  redo(): Promise<NativeDocumentV3Json> {
    return this.enqueue(async () => {
      const snapshot = await invoke<NativeSessionSnapshotV3>('redo_native_document_v3_session', {
        sessionId: this.sessionId,
      });
      return this.accept(snapshot);
    });
  }

  /** Mark the current Rust revision as saved only after the file has been written successfully. */
  markSaved(): Promise<NativeSessionSnapshotV3> {
    return this.enqueue(async () => {
      const snapshot = await invoke<NativeSessionSnapshotV3>('mark_native_document_v3_session_saved', {
        sessionId: this.sessionId,
      });
      this.accept(snapshot);
      return this.snapshot;
    });
  }

  /** Replace after opening a saved file; Rust validates it and clears stale history. */
  replace(document: NativeDocumentV3Json): Promise<NativeDocumentV3Json> {
    return this.enqueue(async () => {
      const snapshot = await invoke<NativeSessionSnapshotV3>('replace_native_document_v3_session_document', {
        sessionId: this.sessionId,
        document,
      });
      return this.accept(snapshot);
    });
  }

  /** Pull the authoritative state before save or when a tab becomes active. */
  refresh(): Promise<NativeSessionSnapshotV3> {
    return this.enqueue(async () => {
      const snapshot = await invoke<NativeSessionSnapshotV3>('snapshot_native_document_v3_session', {
        sessionId: this.sessionId,
      });
      this.accept(snapshot);
      return { ...this.current, document: this.document };
    });
  }

  /** Save the authoritative Rust snapshot, including embedded native asset bytes. */
  async saveBlob(): Promise<Blob> {
    const snapshot = await this.refresh();
    return encodeNativeYgs3(snapshot.document);
  }

  /** Close only this tab's Rust session; other open document sessions remain intact. */
  close(): Promise<void> {
    return this.enqueue(async () => {
      await invoke<boolean>('close_native_document_v3_session', { sessionId: this.sessionId });
      this.closed = true;
    });
  }
}


/** Frontend owner for one Rust session per open document tab. */
export class NativeDocumentV3SessionManager {
  private readonly sessions = new Map<string, NativeDocumentV3Controller>();

  async openTab(tabId: string, document: NativeDocumentV3Json): Promise<NativeDocumentV3Controller> {
    if (this.sessions.has(tabId)) throw new Error(`YGS3 tab session already exists: ${tabId}`);
    const controller = await NativeDocumentV3Controller.open(tabId, document);
    this.sessions.set(tabId, controller);
    return controller;
  }

  /** Adopt a session already created by a native import command. */
  adoptTab(tabId: string, snapshot: NativeSessionSnapshotV3): NativeDocumentV3Controller {
    if (this.sessions.has(tabId)) throw new Error(`YGS3 tab session already exists: ${tabId}`);
    if (snapshot.sessionId !== tabId) throw new Error('Imported YGS3 session ID does not match its document tab');
    const controller = NativeDocumentV3Controller.fromSnapshot(snapshot);
    this.sessions.set(tabId, controller);
    return controller;
  }

  async openFileTab(tabId: string, file: Blob): Promise<NativeDocumentV3Controller> {
    if (this.sessions.has(tabId)) throw new Error(`YGS3 tab session already exists: ${tabId}`);
    const controller = await NativeDocumentV3Controller.openFile(tabId, file);
    this.sessions.set(tabId, controller);
    return controller;
  }

  get(tabId: string): NativeDocumentV3Controller | undefined {
    return this.sessions.get(tabId);
  }

  async saveTab(tabId: string): Promise<Blob> {
    const controller = this.sessions.get(tabId);
    if (!controller) throw new Error(`YGS3 tab session not found: ${tabId}`);
    return controller.saveBlob();
  }

  async closeTab(tabId: string): Promise<boolean> {
    const controller = this.sessions.get(tabId);
    if (!controller) return false;
    await controller.close();
    this.sessions.delete(tabId);
    return true;
  }

  async closeAll(): Promise<void> {
    const entries = [...this.sessions.entries()];
    await Promise.all(entries.map(async ([tabId, controller]) => {
      await controller.close();
      this.sessions.delete(tabId);
    }));
  }

  get size(): number { return this.sessions.size; }
}
