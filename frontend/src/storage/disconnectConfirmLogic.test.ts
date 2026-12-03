import { describe, expect, it } from 'vitest';
import { disconnectConfirmBody } from './disconnectConfirmLogic';

describe('disconnectConfirmBody', () => {
  it('shows a neutral message while the count is loading', () => {
    expect(disconnectConfirmBody(null)).toBe(
      'You will lose visibility to your charts stored on Google Drive until you reconnect.'
    );
  });

  it('reassures when there is nothing stored', () => {
    expect(disconnectConfirmBody(0)).toBe(
      'You have no charts stored on Google Drive yet, so nothing will disappear from your catalog.'
    );
  });

  it('singularizes for exactly one', () => {
    expect(disconnectConfirmBody(1)).toBe(
      'You will lose visibility to 1 song you have stored on Google Drive until you reconnect. Nothing is deleted — your files stay in Drive.'
    );
  });

  it('pluralizes for more than one', () => {
    expect(disconnectConfirmBody(3)).toBe(
      'You will lose visibility to 3 songs you have stored on Google Drive until you reconnect. Nothing is deleted — your files stay in Drive.'
    );
  });
});
