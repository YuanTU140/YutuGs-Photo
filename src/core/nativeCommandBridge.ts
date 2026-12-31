import type { EditorCommand } from './commands';
import { reduceDocument } from './commands';
import { createDocument } from './model';
import { ygs2ToNativeDocumentV3, paintToV3, type NativeDocumentV3Json } from './nativeDocumentV3';
import type { NativeEditCommandV3 } from './nativeEditorV3';
import type { V3Path, V3PathNode } from './nativeDocumentV3';

const matrixTuple = (matrix: readonly number[]): [number, number, number, number, number, number] => [matrix[0], matrix[1], matrix[2], matrix[3], matrix[4], matrix[5]];

const blendModes = new Set([
  'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
  'difference', 'erase', 'pass_through',
]);


/** Map only edits represented exactly by the YGS3 schema; never approximate a paint or geometry. */
function translateObjectUpdate(
  id: string,
  patch: Record<string, unknown>,
  document: NativeDocumentV3Json,
): NativeEditCommandV3[] | null {
  const supported = new Set([
    'name', 'opacity', 'transform', 'geometry', 'fill', 'stroke', 'strokeWidth',
    'strokeLinecap', 'strokeLinejoin', 'strokeDasharray', 'strokeMiterlimit',
    'gradient', 'strokeGradient',
  ]);
  if (Object.keys(patch).some(key => !supported.has(key))) return null;
  const current = document.objects.find(item => item.id === id);
  if (!current) throw new Error(`YGS3 对象不存在：${id}`);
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
  if (patch.fill !== undefined || patch.gradient !== undefined) {
    const fill = paintToV3(
      (patch.fill as string | null | undefined) ?? null,
      patch.gradient as Parameters<typeof paintToV3>[1],
    );
    result.push({ command: 'set_object_fill', object_id: id, fill });
  }
  if (patch.stroke !== undefined || patch.strokeGradient !== undefined || patch.strokeWidth !== undefined
    || patch.strokeLinecap !== undefined || patch.strokeLinejoin !== undefined
    || patch.strokeDasharray !== undefined || patch.strokeMiterlimit !== undefined) {
    const stroke = {
      ...current.stroke,
      paint: patch.stroke !== undefined || patch.strokeGradient !== undefined
        ? paintToV3((patch.stroke as string | null | undefined) ?? null, patch.strokeGradient as Parameters<typeof paintToV3>[1])
        : current.stroke.paint,
      width: (patch.strokeWidth as number | undefined) ?? current.stroke.width,
      line_cap: (patch.strokeLinecap as string | undefined) ?? current.stroke.line_cap,
      line_join: (patch.strokeLinejoin as string | undefined) ?? current.stroke.line_join,
      dash_array: patch.strokeDasharray !== undefined
        ? (typeof patch.strokeDasharray === 'string' && patch.strokeDasharray.trim()
          ? patch.strokeDasharray.trim().split(/[\\s,]+/).map(Number).filter(Number.isFinite)
          : [])
        : current.stroke.dash_array,
      miter_limit: (patch.strokeMiterlimit as number | undefined) ?? current.stroke.miter_limit,
    };
    if (stroke.dash_array.some(value => value < 0) || stroke.width < 0 || stroke.miter_limit < 0) return null;
    result.push({ command: 'set_object_stroke', object_id: id, stroke });
  }
  if (patch.geometry !== undefined) {
    if (current.geometry.kind === 'text' && patch.geometry && typeof patch.geometry === 'object'
      && 'text' in patch.geometry && typeof (patch.geometry as {text?:unknown}).text === 'string') {
      result.push({ command: 'set_text_content', object_id: id, text: (patch.geometry as {text:string}).text });
    } else if (current.geometry.kind === 'path' && patch.geometry && typeof patch.geometry === 'object') {
      const candidate = patch.geometry as {
        nodes?: unknown;
        segments?: unknown;
        closed?: unknown;
        fillRule?: unknown;
      };
      const currentPath = current.geometry.path;
      if (!Array.isArray(candidate.nodes) || !Array.isArray(candidate.segments)
        || typeof candidate.closed !== 'boolean'
        || !['nonzero', 'evenodd'].includes(String(candidate.fillRule))) return null;
      const nextNodes = candidate.nodes as V3PathNode[];
      for (const node of nextNodes) {
        if (!node || !node.anchor || !['corner', 'smooth', 'symmetric'].includes(node.kind)
          || !Number.isFinite(node.anchor.x) || !Number.isFinite(node.anchor.y)
          || (node.inHandle !== null && (!node.inHandle || !Number.isFinite(node.inHandle.x) || !Number.isFinite(node.inHandle.y)))
          || (node.outHandle !== null && (!node.outHandle || !Number.isFinite(node.outHandle.x) || !Number.isFinite(node.outHandle.y)))) return null;
      }
      const topologyChanged = nextNodes.length !== currentPath.nodes.length
        || JSON.stringify(candidate.segments) !== JSON.stringify(currentPath.segments)
        || candidate.closed !== currentPath.closed
        || candidate.fillRule !== currentPath.fill_rule;
      if (topologyChanged) {
        // Replace only the path geometry inside the Rust session. Rust validates
        // segment indices and the complete document before committing the edit.
        result.push({
          command: 'set_path_geometry',
          object_id: id,
          path: {
            nodes: nextNodes,
            segments: candidate.segments as V3Path['segments'],
            closed: candidate.closed,
            fill_rule: candidate.fillRule as V3Path['fill_rule'],
          },
        });
      } else for (let nodeIndex = 0; nodeIndex < nextNodes.length; nodeIndex += 1) {
        const node = nextNodes[nodeIndex];
        if (!node || !node.anchor || !['corner', 'smooth', 'symmetric'].includes(node.kind)
          || !Number.isFinite(node.anchor.x) || !Number.isFinite(node.anchor.y)
          || (node.inHandle !== null && (!node.inHandle || !Number.isFinite(node.inHandle.x) || !Number.isFinite(node.inHandle.y)))
          || (node.outHandle !== null && (!node.outHandle || !Number.isFinite(node.outHandle.x) || !Number.isFinite(node.outHandle.y)))) {
          return null;
        }
        if (JSON.stringify(node) !== JSON.stringify(currentPath.nodes[nodeIndex])) {
          result.push({ command: 'set_path_node', object_id: id, node_index: nodeIndex, node });
        }
      }
    } else {
      // Rectangle/ellipse resizing and path topology changes require dedicated
      // native commands; refusing is safer than projecting the whole document.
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
      const layer = document.layers.find(item => item.id === command.object.layerId);
      if (!layer) throw new Error(`YGS3 图层不存在：${command.object.layerId}`);
      const seed = createDocument('YGS3 object conversion');
      seed.artboards[0].layerIds = [layer.id];
      seed.layers = [{ ...seed.layers[0], id: layer.id, objectIds: [] }];
      seed.objects = {};
      seed.assets = {};
      const projected = ygs2ToNativeDocumentV3(reduceDocument(seed, command));
      const object = projected.objects.find(item => item.id === command.object.id);
      if (!object) throw new Error('无法为新增对象生成完整的 YGS3 原生数据');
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
      const artboard = document.artboards.find(item => item.id === command.artboardId);
      if (!artboard) throw new Error(`YGS3 画板不存在：${command.artboardId}`);
      // Convert only the new layer through a minimal seed document. Never
      // downgrade the live YGS3 document just to construct one inserted layer.
      const seed = createDocument('YGS3 layer conversion');
      seed.artboards = [{ ...seed.artboards[0], id: command.artboardId, layerIds: [] }];
      seed.layers = [];
      seed.objects = {};
      seed.assets = {};
      const projected = ygs2ToNativeDocumentV3(reduceDocument(seed, command));
      const layer = projected.layers.find(item => item.id === command.layer.id);
      if (!layer) throw new Error('无法为新图层生成完整的 YGS3 原生数据');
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
