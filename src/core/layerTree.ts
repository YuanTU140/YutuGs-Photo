import type { Layer } from './model';

export type LayerAncestryState = { visible: boolean; locked: boolean; opacity: number; valid: boolean };

export function getLayerAncestryState(layers: Layer[], layerId: string): LayerAncestryState {
  let current = layers.find(layer => layer.id === layerId);
  let visible = true, locked = false, opacity = 1, depth = 0;
  const visited = new Set<string>();
  while (current) {
    if (visited.has(current.id)) return { visible: false, locked: true, opacity: 0, valid: false };
    visited.add(current.id);
    visible = visible && current.visible;
    locked = locked || current.locked;
    opacity *= Math.max(0, Math.min(1, current.opacity));
    if (!Number.isFinite(opacity)) return { visible: false, locked: true, opacity: 0, valid: false };
    if (!current.parentId) return { visible, locked, opacity, valid: true };
    current = layers.find(layer => layer.id === current!.parentId);
    if (++depth > layers.length) return { visible: false, locked: true, opacity: 0, valid: false };
  }
  return { visible: false, locked: true, opacity: 0, valid: false };
}

export function getEditableLayerTarget(layers: Layer[], artboardLayerIds: string[], selectedLayerId: string | null): Layer | null {
  const candidates = layers.filter(layer => artboardLayerIds.includes(layer.id));
  const editable = (layer: Layer) => (layer.kind === 'vector' || layer.kind === 'pixel')
    && getLayerAncestryState(layers, layer.id).valid
    && getLayerAncestryState(layers, layer.id).visible
    && !getLayerAncestryState(layers, layer.id).locked;
  const selected = candidates.find(layer => layer.id === selectedLayerId);
  if (selected && editable(selected)) return selected;
  return [...candidates].reverse().find(editable) ?? null;
}

export function getLayerDepth(layers: Layer[], layer: Layer): number {
  let depth = 0, current: Layer | undefined = layer;
  const visited = new Set<string>([layer.id]);
  while (current?.parentId) {
    const parent = layers.find(item => item.id === current!.parentId);
    if (!parent || visited.has(parent.id)) return 0;
    visited.add(parent.id);
    depth++;
    current = parent;
  }
  return depth;
}
