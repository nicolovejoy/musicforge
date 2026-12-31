// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { isTextEntryElement, capturesArrowKeys, isPedalSink, PEDAL_SINK_ATTR } from './textEntry';

function input(sink = false): HTMLInputElement {
  const el = document.createElement('input');
  if (sink) el.setAttribute(PEDAL_SINK_ATTR, '');
  return el;
}

describe('PEDAL_SINK_ATTR', () => {
  it('is data-pedal-sink', () => {
    expect(PEDAL_SINK_ATTR).toBe('data-pedal-sink');
  });
});

describe('isPedalSink', () => {
  it('true for an element carrying the attribute', () => {
    expect(isPedalSink(input(true))).toBe(true);
  });
  it('false for a plain input, another element, or null', () => {
    expect(isPedalSink(input())).toBe(false);
    expect(isPedalSink(document.createElement('div'))).toBe(false);
    expect(isPedalSink(null)).toBe(false);
  });
});

describe('isTextEntryElement', () => {
  it('an input is text entry', () => {
    expect(isTextEntryElement(input())).toBe(true);
  });
  it('a textarea is text entry', () => {
    expect(isTextEntryElement(document.createElement('textarea'))).toBe(true);
  });
  it('an input carrying the pedal-sink attribute is not', () => {
    expect(isTextEntryElement(input(true))).toBe(false);
  });
  it('null is not', () => {
    expect(isTextEntryElement(null)).toBe(false);
  });
});

describe('capturesArrowKeys', () => {
  it('true for an input and a select', () => {
    expect(capturesArrowKeys(input())).toBe(true);
    expect(capturesArrowKeys(document.createElement('select'))).toBe(true);
  });
  it('false for the pedal sink', () => {
    expect(capturesArrowKeys(input(true))).toBe(false);
  });
});
