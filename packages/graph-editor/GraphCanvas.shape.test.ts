import { describe, expect, test } from 'bun:test';
import { shapeForKind } from './GraphCanvas';

describe('shapeForKind', () => {
  test('maps system and process kinds to expected shapes', () => {
    expect(shapeForKind('service')).toBe('rect');
    expect(shapeForKind('queue')).toBe('rect');
    expect(shapeForKind('boundary')).toBe('rect');
    expect(shapeForKind('process')).toBe('rect');
    expect(shapeForKind('store')).toBe('cylinder');
    expect(shapeForKind('external')).toBe('stadium');
    expect(shapeForKind('terminator')).toBe('stadium');
    expect(shapeForKind('decision')).toBe('diamond');
    expect(shapeForKind('document')).toBe('rect');
    expect(shapeForKind('manual')).toBe('rect');
    expect(shapeForKind('custom:foo')).toBe('rect');
    expect(shapeForKind('unknown')).toBe('rect');
  });
});
