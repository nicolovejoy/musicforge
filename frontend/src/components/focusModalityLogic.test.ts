// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { isButtonLike, spaceActivatesFocusedControl } from './focusModalityLogic';

function el(tag: string, role?: string): Element {
  const element = document.createElement(tag);
  if (role) element.setAttribute('role', role);
  return element;
}

describe('isButtonLike', () => {
  it('button and role=button → true', () => {
    expect(isButtonLike(el('button'))).toBe(true);
    expect(isButtonLike(el('div', 'button'))).toBe(true);
  });
  it('anything else, or nothing → false', () => {
    expect(isButtonLike(el('div'))).toBe(false);
    expect(isButtonLike(el('input'))).toBe(false);
    expect(isButtonLike(null)).toBe(false);
  });
});

// #309 C1: whether Space belongs to the focused toolbar button (native
// activation) or to the viewer (metronome). Decided by how focus ARRIVED, not
// by :focus-visible — Chromium makes a mouse-clicked button match
// :focus-visible the moment any key is pressed, Space included.
describe('spaceActivatesFocusedControl', () => {
  it('a button focused by the keyboard (Tab) → Space is the button\'s', () => {
    expect(spaceActivatesFocusedControl('keyboard', el('button'))).toBe(true);
  });
  it('a button left focused by a mouse click or tap → Space stays the metronome\'s', () => {
    expect(spaceActivatesFocusedControl('pointer', el('button'))).toBe(false);
  });
  it('unknown arrival (focused before the viewer was listening) → the metronome\'s', () => {
    expect(spaceActivatesFocusedControl(null, el('button'))).toBe(false);
  });
  it('keyboard focus on something that is not a button → the metronome\'s', () => {
    expect(spaceActivatesFocusedControl('keyboard', el('div'))).toBe(false);
    expect(spaceActivatesFocusedControl('keyboard', null)).toBe(false);
  });
});

// The pedal key sink holds focus on a touch device whatever the modality; it
// is an input, not button-like, so Space is never "its" activation.
describe('spaceActivatesFocusedControl and the pedal sink', () => {
  it('a focused pedal sink never takes Space, whatever the modality', () => {
    const sink = document.createElement('input');
    sink.setAttribute('data-pedal-sink', '');
    expect(spaceActivatesFocusedControl('keyboard', sink)).toBe(false);
    expect(spaceActivatesFocusedControl('pointer', sink)).toBe(false);
    expect(spaceActivatesFocusedControl(null, sink)).toBe(false);
  });
});
