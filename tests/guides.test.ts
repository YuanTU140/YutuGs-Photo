import { describe, expect, it } from 'vitest';
import { reduceDocument } from '../src/core/commands';
import { createDocument } from '../src/core/model';

describe('artboard-scoped guides', () => {
  it('preserves guide scope and owning artboard through add and update', () => {
    const doc = createDocument();
    const board = doc.artboards[0];
    const guide = { id: 'guide-a', axis: 'x' as const, position: 125, artboardId: board.id, scope: 'artboard' as const };
    const added = reduceDocument(doc, { type: 'guide.add', guide });
    expect(added.guides).toEqual([guide]);
    const updated = reduceDocument(added, { type: 'guide.update', id: guide.id, patch: { position: 250, locked: true } });
    expect(updated.guides?.[0]).toMatchObject({ position: 250, locked: true, artboardId: board.id, scope: 'artboard' });
  });

  it('deletes a selected guide and clears all guides without changing artboards', () => {
    const doc = createDocument();
    const board = doc.artboards[0];
    const withGuides = reduceDocument(doc, { type: 'guide.add', guide: { id: 'guide-a', axis: 'x', position: 10, artboardId: board.id, scope: 'artboard' } });
    const deleted = reduceDocument(withGuides, { type: 'guide.delete', id: 'guide-a' });
    expect(deleted.guides).toEqual([]);
    const restored = reduceDocument(deleted, { type: 'guide.add', guide: { id: 'guide-b', axis: 'y', position: 20, scope: 'canvas' } });
    const cleared = reduceDocument(restored, { type: 'guide.clear' });
    expect(cleared.guides).toEqual([]);
    expect(cleared.artboards).toEqual(doc.artboards);
  });
});
