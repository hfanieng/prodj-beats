import assert from 'node:assert/strict';
import test from 'node:test';
import { DjaySectionLabel } from './DjaySectionLabel';

test('djay section labels color all documented types and Trim', () => {
  const sections = [
    'Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Post-Chorus', 'Bridge', 'Buildup',
    'Drop', 'Break', 'Breakdown', 'Groove', 'Instrumental', 'Outro', 'Trim',
  ];
  for (const kind of sections) {
    const { color } = DjaySectionLabel({ kind }).props.style;
    assert.match(color ?? '', /^#[0-9a-f]{6}$/, kind);
  }
});

test('djay section colors distinguish the chorus variants and preserve unfamiliar labels', () => {
  assert.equal(DjaySectionLabel({ kind: 'Pre-Chorus' }).props.style.color, '#f25100');
  assert.equal(DjaySectionLabel({ kind: 'Chorus' }).props.style.color, '#ff3377');
  assert.equal(DjaySectionLabel({ kind: 'Post_Chorus' }).props.style.color, '#d12ab5');
  assert.notEqual(DjaySectionLabel({ kind: 'Break' }).props.style.color,
    DjaySectionLabel({ kind: 'Breakdown' }).props.style.color);
  const unfamiliar = DjaySectionLabel({ kind: 'New Section' }).props;
  assert.equal(unfamiliar.style.color, undefined);
  assert.equal(unfamiliar.children, 'New Section');
});

test('the deck swatch uses the section color for its background only', () => {
  const verse = DjaySectionLabel({ kind: 'Verse', appearance: 'bar' }).props;
  assert.equal(verse.style.backgroundColor, 'color-mix(in srgb, #24e789 25%, var(--color-bg))');
  assert.equal(verse.style.color, undefined);
  assert.equal(verse.children, 'Verse');
  assert.equal(DjaySectionLabel({ kind: null, appearance: 'bar' }).props.style.backgroundColor, undefined);
});
