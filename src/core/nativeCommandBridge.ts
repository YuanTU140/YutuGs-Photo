import type { EditorCommand } from './commands';
import { reduceDocument } from './commands';
import { nativeDocumentV3ToYgs2, ygs2ToNativeDocumentV3, type NativeDocumentV3Json } from './nativeDocumentV3';
import type { NativeEditCommandV3 } from './nativeEditorV3';

const matrixTuple = (matrix: readonly number[]): [number, number, number, number, number, number] => [matrix[0], matrix[1], matrix[2], matrix[3], matrix[4], matrix[5]];

const blendModes = new Set([
  'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
  'difference', 'erase', 'pass_through',
]);

/**
 * Translate the first YGS3-authoritative editor operations to native Rust
 * commands. Returning null means the legacy operation is not yet represented
 * losslessly by the YGS3 command protocol and must use the explicit bridge path.
 */
export function toNativeEditCommandsV3(
  command: EditorCommand,
  document: NativeDocumentV3Json,
): NativeEditCommandV3[] | null {
  switch (command.type) {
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
    case 'object.update': {
      const object = document.objects.find(item => item.id === command.id);
      if (!object) throw new Error(`YGS3 对象不存在：${command.id}`);
      const keys = Object.keys(command.patch);
      if (!keys.length) return [];
      if (keys.some(key => key !== 'name' && key !== 'opacity')) return null;
      const result: NativeEditCommandV3[] = [];
      if (command.patch.name !== undefined) result.push({
        command: 'rename_object', object_id: command.id, name: command.patch.name,
      });
      if (command.patch.opacity !== undefined) result.push({
        command: 'set_object_transform',
        object_id: command.id,
        transform: { matrix: matrixTuple(object.transform.matrix), opacity: command.patch.opacity },
      });
      return result;
    }
    case 'object.update.batch': {
      const result: NativeEditCommandV3[] = [];
      for (const item of command.patches) {
        const object = document.objects.find(candidate => candidate.id === item.id);
        if (!object) throw new Error(`YGS3 对象不存在：${item.id}`);
        const keys = Object.keys(item.patch);
        if (keys.some(key => key !== 'name' && key !== 'opacity' && key !== 'transform' && key !== 'visible' && key !== 'locked' && key !== 'layerId')) return null;
        if (item.patch.name !== undefined) result.push({ command: 'rename_object', object_id: item.id, name: item.patch.name });
        if (item.patch.opacity !== undefined || item.patch.transform !== undefined) result.push({
          command: 'set_object_transform',
          object_id: item.id,
          transform: {
            matrix: matrixTuple(item.patch.transform ?? object.transform.matrix),
            opacity: item.patch.opacity ?? object.transform.opacity,
          },
        });
        if (item.patch.visible !== undefined) result.push({ command: 'set_object_visibility', object_id: item.id, visible: item.patch.visible });
        if (item.patch.locked !== undefined) result.push({ command: 'set_object_locked', object_id: item.id, locked: item.patch.locked });
        if (item.patch.layerId !== undefined && item.patch.layerId !== object.layer_id) {
          const targetLayer = document.layers.find(layer => layer.id === item.patch.layerId);
          if (!targetLayer) throw new Error(`YGS3 目标图层不存在：${item.patch.layerId}`);
          result.push({ command: 'move_object_to_layer', object_id: item.id, target_layer_id: targetLayer.id, target_index: targetLayer.object_ids.length });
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
