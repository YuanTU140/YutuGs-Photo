import type { EditorCommand } from './commands';
import { reduceDocument } from './commands';
import { nativeDocumentV3ToYgs2, ygs2ToNativeDocumentV3, type NativeDocumentV3Json } from './nativeDocumentV3';
import type { NativeEditCommandV3 } from './nativeEditorV3';

const matrixTuple = (matrix: readonly number[]): [number, number, number, number, number, number] => [matrix[0], matrix[1], matrix[2], matrix[3], matrix[4], matrix[5]];

const blendModes = new Set([
  'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
  'difference', 'erase', 'pass_through',
]);

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Map only edits represented exactly by the YGS3 schema; never approximate a paint or geometry. */
function translateObjectUpdate(
  id: string,
  patch: Record<string, unknown>,
  document: NativeDocumentV3Json,
): NativeEditCommandV3[] | null {
  const current = document.objects.find(item => item.id === id);
  if (!current) throw new Error(`YGS3 对象不存在：${id}`);
  const supported = new Set(['name', 'opacity', 'transform', 'geometry', 'fill', 'stroke', 'strokeWidth']);
  if (Object.keys(patch).some(key => !supported.has(key))) return null;

  const result: NativeEditCommandV3[] = [];
  if (patch.name !== undefined) {
    if (typeof patch.name !== 'string' || !patch.name.trim()) return null;
    result.push({ command: 'rename_object', object_id: id, name: patch.name });
  }
  if (patch.opacity !== undefined || patch.transform !== undefined) {
    const transform = (patch.transform as [number, number, number, number, number, number] | undefined) ?? current.transform.matrix;
    const opacity = (patch.opacity as number | undefined) ?? current.transform.opacity;
    result.push({ command: 'set_object_transform', object_id: id, transform: { matrix: matrixTuple(transform), opacity } });
  }

  // Reuse the canonical YGS2<->YGS3 converter for paint and geometry encoding.
  // This is a projection of the edit only; it is never committed as a document reset.
  const legacy = nativeDocumentV3ToYgs2(document);
  const legacyObject = legacy.objects[id];
  if (!legacyObject || legacyObject.kind === 'image') return Object.keys(patch).every(key => key === 'name' || key === 'opacity' || key === 'transform') ? result : null;
  const nextLegacy = reduceDocument(legacy, { type: 'object.update', id, patch: patch as never });
  const projected = ygs2ToNativeDocumentV3(nextLegacy);
  const next = projected.objects.find(item => item.id === id);
  if (!next) throw new Error(`YGS3 更新后的对象丢失：${id}`);

  if (patch.fill !== undefined && !same(current.fill, next.fill)) {
    result.push({ command: 'set_object_fill', object_id: id, fill: next.fill });
  }
  if ((patch.stroke !== undefined || patch.strokeWidth !== undefined) && !same(current.stroke, next.stroke)) {
    result.push({ command: 'set_object_stroke', object_id: id, stroke: next.stroke });
  }
  if (patch.geometry !== undefined && !same(current.geometry, next.geometry)) {
    if (current.geometry.kind === 'text' && next.geometry.kind === 'text'
      && current.geometry.data.font_family === next.geometry.data.font_family
      && current.geometry.data.font_size === next.geometry.data.font_size
      && current.geometry.data.x === next.geometry.data.x
      && current.geometry.data.y === next.geometry.data.y
      && current.geometry.data.font_weight === next.geometry.data.font_weight
      && current.geometry.data.font_style === next.geometry.data.font_style
      && current.geometry.data.letter_spacing === next.geometry.data.letter_spacing
      && current.geometry.data.line_height === next.geometry.data.line_height
      && current.geometry.data.text_path_id === next.geometry.data.text_path_id
      && current.geometry.data.outlined === next.geometry.data.outlined) {
      result.push({ command: 'set_text_content', object_id: id, text: next.geometry.data.text });
    } else if (current.geometry.kind === 'path' && next.geometry.kind === 'path'
      && current.geometry.path.closed === next.geometry.path.closed
      && current.geometry.path.fill_rule === next.geometry.path.fill_rule
      && same(current.geometry.path.segments, next.geometry.path.segments)
      && current.geometry.path.nodes.length === next.geometry.path.nodes.length) {
      const changed = next.geometry.path.nodes
        .map((node, index) => ({ node, index }))
        .filter(item => !same(item.node, current.geometry.kind === 'path' ? current.geometry.path.nodes[item.index] : null));
      if (changed.length !== 1) return null;
      result.push({ command: 'set_path_node', object_id: id, node_index: changed[0].index, node: changed[0].node });
    } else {
      return null;
    }
  }
  return result;
}

/**
 * Translate editor operations to Rust-native commands. Returning null means
 * the operation is not represented losslessly by the YGS3 command protocol.
 */
export function toNativeEditCommandsV3(
  command: EditorCommand,
  document: NativeDocumentV3Json,
): NativeEditCommandV3[] | null {
  switch (command.type) {
    case 'object.add': {
      const legacy = nativeDocumentV3ToYgs2(document);
      const nextLegacy = reduceDocument(legacy, command);
      const projected = ygs2ToNativeDocumentV3(nextLegacy);
      const object = projected.objects.find(item => item.id === command.object.id);
      const layer = document.layers.find(item => item.id === command.object.layerId);
      if (!object || !layer) throw new Error('无法为新增对象生成完整的 YGS3 原生数据');
      return [{ command: 'insert_object', object, layer_index: layer.object_ids.length }];
    }
    case 'object.transform': {
      const object = document.objects.find(item => item.id === command.id);
      if (!object) throw new Error(`YGS3 对象不存在：${command.id}`);
      return [{
        command: 'set_object_transform',
        object_id: command.id,
        transform: { matrix: matrixTuple(command.matrix), opacity: object.transform.opacity },
      }];
    }
    case 'object.transform.batch':
      return command.transforms.map(item => {
        const object = document.objects.find(candidate => candidate.id === item.id);
        if (!object) throw new Error(`YGS3 对象不存在：${item.id}`);
        return {
          command: 'set_object_transform' as const,
          object_id: item.id,
          transform: { matrix: matrixTuple(item.matrix), opacity: object.transform.opacity },
        };
      });
    case 'object.projective.batch':
      return command.transforms.map(item => {
        if (!document.objects.some(object => object.id === item.id)) throw new Error(`YGS3 对象不存在：${item.id}`);
        return {
          command: 'set_object_projective_transform' as const,
          object_id: item.id,
          transform: [...item.matrix] as [number, number, number, number, number, number, number, number, number],
        };
      });
    case 'object.delete':
      return command.ids.map(object_id => ({ command: 'delete_object', object_id }));
    case 'object.reorder': {
      const object = document.objects.find(item => item.id === command.id);
      if (!object) throw new Error(`YGS3 对象不存在：${command.id}`);
      const layer = document.layers.find(item => item.id === object.layer_id);
      if (!layer) throw new Error(`YGS3 图层不存在：${object.layer_id}`);
      const index = layer.object_ids.indexOf(object.id);
      const target = index + (command.direction === 'up' ? 1 : -1);
      if (index < 0) throw new Error(`YGS3 图层索引缺少对象：${command.id}`);
      if (target < 0 || target >= layer.object_ids.length) return [];
      return [{
        command: 'move_object_to_layer',
        object_id: object.id,
        target_layer_id: layer.id,
        target_index: target,
      }];
    }
    case 'object.update':
      return translateObjectUpdate(command.id, command.patch as Record<string, unknown>, document);
    case 'object.update.batch': {
      const result: NativeEditCommandV3[] = [];
      for (const item of command.patches) {
        const patch = item.patch as Record<string, unknown>;
        const allowedBatchOnly = new Set(['visible', 'locked', 'layerId']);
        if (Object.keys(patch).some(key => !allowedBatchOnly.has(key)
          && !['name', 'opacity', 'transform', 'geometry', 'fill', 'stroke', 'strokeWidth'].includes(key))) return null;
        const translated = translateObjectUpdate(item.id,
          Object.fromEntries(Object.entries(patch).filter(([key]) => !allowedBatchOnly.has(key))),
          document);
        if (translated === null) return null;
        result.push(...translated);
        if (patch.visible !== undefined) result.push({ command: 'set_object_visibility', object_id: item.id, visible: patch.visible as boolean });
        if (patch.locked !== undefined) result.push({ command: 'set_object_locked', object_id: item.id, locked: patch.locked as boolean });
        if (patch.layerId !== undefined) {
          const object = document.objects.find(candidate => candidate.id === item.id);
          const targetLayer = document.layers.find(layer => layer.id === patch.layerId);
          if (!object || !targetLayer) throw new Error(`YGS3 对象或目标图层不存在：${item.id}`);
          if (patch.layerId !== object.layer_id) result.push({
            command: 'move_object_to_layer', object_id: item.id,
            target_layer_id: targetLayer.id, target_index: targetLayer.object_ids.length,
          });
        }
      }
      return result;
    }
    case 'layer.add': {
      const legacy = nativeDocumentV3ToYgs2(document);
      const nextLegacy = reduceDocument(legacy, command);
      const projected = ygs2ToNativeDocumentV3(nextLegacy);
      const layer = projected.layers.find(item => item.id === command.layer.id);
      const artboard = document.artboards.find(item => item.id === command.artboardId);
      if (!layer || !artboard) throw new Error('无法为新图层生成完整的 YGS3 原生数据');
      return [{ command: 'insert_layer', layer, artboard_id: command.artboardId, layer_index: artboard.layer_ids.length }];
    }
    case 'layer.delete':
      if (!document.layers.some(item => item.id === command.id)) throw new Error(`YGS3 图层不存在：${command.id}`);
      return [{ command: 'delete_layer', layer_id: command.id }];
    case 'layer.update': {
      const layer = document.layers.find(item => item.id === command.id);
      if (!layer) throw new Error(`YGS3 图层不存在：${command.id}`);
      const keys = Object.keys(command.patch);
      if (keys.some(key => !['name', 'visible', 'locked', 'opacity', 'blendMode', 'fillOpacity'].includes(key))) return null;
      const result: NativeEditCommandV3[] = [];
      if (command.patch.name !== undefined) result.push({ command: 'rename_layer', layer_id: command.id, name: command.patch.name });
      if (command.patch.visible !== undefined) result.push({ command: 'set_layer_visibility', layer_id: command.id, visible: command.patch.visible });
      if (command.patch.locked !== undefined) result.push({ command: 'set_layer_locked', layer_id: command.id, locked: command.patch.locked });
      if (command.patch.opacity !== undefined) result.push({ command: 'set_layer_opacity', layer_id: command.id, opacity: command.patch.opacity });
      if (command.patch.fillOpacity !== undefined) result.push({ command: 'set_layer_fill_opacity', layer_id: command.id, fill_opacity: command.patch.fillOpacity });
      if (command.patch.blendMode !== undefined) {
        const mode = command.patch.blendMode === 'pass through' ? 'pass_through' : command.patch.blendMode;
        if (!blendModes.has(mode)) return null;
        result.push({ command: 'set_layer_blend_mode', layer_id: command.id, blend_mode: mode });
      }
      return result;
    }
    case 'layer.reorder':
      if (!document.layers.some(item => item.id === command.id)) throw new Error(`YGS3 图层不存在：${command.id}`);
      return [{
        command: 'reorder_layer',
        layer_id: command.id,
        artboard_id: command.artboardId,
        target_index: command.toIndex,
      }];
    default:
      return null;
  }
}
