import { expect } from 'vitest';

/** The inline style React was given for `el`. happy-dom drops a declaration
 *  holding env() from the element's own style, so the DOM cannot show these
 *  values; React's props on the node still hold what the viewer passed. */
export const styleProp = (el: HTMLElement): Record<string, unknown> | undefined => {
  const key = Object.keys(el).find(k => k.startsWith('__reactProps$'));
  expect(key, 'React props on the node').toBeDefined();
  return (el as unknown as Record<string, { style?: Record<string, unknown> }>)[key!].style;
};
