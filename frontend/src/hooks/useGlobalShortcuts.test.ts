import { describe, it, expect } from 'vitest';
import { getShortcutAction } from './useGlobalShortcuts';

describe('getShortcutAction', () => {
  const div = { tagName: 'DIV' } as Element;
  const input = { tagName: 'INPUT' } as Element;
  const textarea = { tagName: 'TEXTAREA' } as Element;

  // #981: Cmd-C copies, Cmd-F finds, Cmd-S saves; a held modifier is the
  // browser's combination, never ours. The hook passes hasCommandModifier(e).
  it('#981: returns null for every shortcut key while Cmd, Ctrl or Alt is held', () => {
    for (const key of ['f', 'c', 's']) {
      expect(getShortcutAction(key, div, '/browse', true)).toBeNull();
    }
  });

  it('#981: still fires without a modifier when the flag is passed false', () => {
    expect(getShortcutAction('c', div, '/browse', false)).toBe('compose');
  });

  it('f -> find when not in input', () => {
    expect(getShortcutAction('f', div)).toBe('find');
  });

  it('c -> compose when not in input', () => {
    expect(getShortcutAction('c', div)).toBe('compose');
  });

  it('s -> spin when not in input', () => {
    expect(getShortcutAction('s', div)).toBe('spin');
  });

  it('blocks all shortcuts in input', () => {
    expect(getShortcutAction('f', input)).toBeNull();
    expect(getShortcutAction('c', input)).toBeNull();
    expect(getShortcutAction('s', input)).toBeNull();
  });

  it('blocks all shortcuts in textarea', () => {
    expect(getShortcutAction('f', textarea)).toBeNull();
    expect(getShortcutAction('c', textarea)).toBeNull();
    expect(getShortcutAction('s', textarea)).toBeNull();
  });

  it('an input carrying data-pedal-sink is not text entry: shortcuts fire as with nothing focused', () => {
    const sink = { tagName: 'INPUT', hasAttribute: (name: string) => name === 'data-pedal-sink' } as unknown as Element;
    expect(getShortcutAction('f', sink)).toBe('find');
    expect(getShortcutAction('c', sink)).toBe('compose');
    expect(getShortcutAction('s', sink)).toBe('spin');
    expect(getShortcutAction('f', input)).toBeNull();
  });

  it('ignores unbound keys', () => {
    expect(getShortcutAction('a', div)).toBeNull();
    expect(getShortcutAction('k', div)).toBeNull();
    expect(getShortcutAction('/', div)).toBeNull();
  });

  it('works with null active element', () => {
    expect(getShortcutAction('f', null)).toBe('find');
    expect(getShortcutAction('c', null)).toBe('compose');
    expect(getShortcutAction('s', null)).toBe('spin');
  });

  it('blocks all shortcuts on /songforge route', () => {
    expect(getShortcutAction('f', div, '/songforge')).toBeNull();
    expect(getShortcutAction('c', div, '/songforge')).toBeNull();
    expect(getShortcutAction('s', div, '/songforge')).toBeNull();
  });

  it('blocks shortcuts on /songforge sub-paths', () => {
    expect(getShortcutAction('f', div, '/songforge/edit')).toBeNull();
  });

  it('allows shortcuts on other routes', () => {
    expect(getShortcutAction('f', div, '/browse')).toBe('find');
    expect(getShortcutAction('c', div, '/browse')).toBe('compose');
  });
});
