import { describe, expect, it } from 'vitest';
import { createDocument } from '../src/core/model';
import { getEditableLayerTarget, getLayerAncestryState, getLayerDepth } from '../src/core/layerTree';

describe('layer hierarchy and active drawing target', () => {
  function fixture() {
    const doc = createDocument('layers', 100, 100);
    const board = doc.artboards[0];
    const root = doc.layers[0];
    root.id = 'group-root';
    root.name = 'PSD Group';
    root.kind = 'group';
    const child = { ...root, id: 'pixel-child', name: 'Pixel Layer', kind: 'pixel' as const, parentId: root.id, objectIds: [] };
    const sibling = { ...child, id: 'vector-sibling', name: 'Vector Layer', kind: 'vector' as const, parentId: null };
    doc.layers = [root, child, sibling];
    board.layerIds = [root.id, child.id, sibling.id];
    return { doc, board, root, child, sibling };
  }

  it('routes new artwork to the selected editable layer instead of always using the first layer', () => {
    const { doc, board, child } = fixture();
    expect(getEditableLayerTarget(doc.layers, board.layerIds, child.id)?.id).toBe(child.id);
  });

  it('does not create objects directly inside groups or adjustment layers', () => {
    const { doc, board, sibling, root } = fixture();
    expect(getEditableLayerTarget(doc.layers, board.layerIds, root.id)?.id).toBe(sibling.id);
    sibling.kind = 'adjustment';
    root.locked = true;
    expect(getEditableLayerTarget(doc.layers, board.layerIds, root.id)).toBeNull();
  });

  it('inherits hidden and locked state from parent groups', () => {
    const { doc, child, root } = fixture();
    root.visible = false;
    expect(getLayerAncestryState(doc.layers, child.id).visible).toBe(false);
    root.visible = true;
    root.locked = true;
    expect(getLayerAncestryState(doc.layers, child.id).locked).toBe(true);
    expect(getEditableLayerTarget(doc.layers, doc.artboards[0].layerIds, child.id)?.id).toBe('vector-sibling');
  });

  it('calculates nested indentation and rejects cyclic ancestry', () => {
    const { doc, root, child } = fixture();
    expect(getLayerDepth(doc.layers, child)).toBe(1);
    child.parentId = child.id;
    expect(getLayerAncestryState(doc.layers, child.id).valid).toBe(false);
    expect(getLayerDepth(doc.layers, child)).toBe(0);
    root.parentId = child.id;
  });
});
