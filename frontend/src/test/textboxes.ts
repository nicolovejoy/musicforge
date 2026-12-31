import { screen } from '@testing-library/react';
import { PEDAL_SINK_ATTR } from '@/utils/textEntry';

/** The text boxes on screen, not counting a viewer's hidden pedal key sink
 *  (PedalKeySink.tsx), which is always one and is not what these tests ask about. */
export const textboxes = (): HTMLElement[] =>
  screen.queryAllByRole('textbox').filter(el => !el.hasAttribute(PEDAL_SINK_ATTR));
