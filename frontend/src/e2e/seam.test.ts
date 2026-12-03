// Device library, Phase 3: the seam's profile has already seen the notice
// "Charts now draw on your device", so a spec that forces the render switch
// never meets a dialog it did not expect.
import { describe, it, expect } from 'vitest';
import { e2eProfile } from './seam';
import { deviceRenderNoticeOwed } from '@/components/deviceRenderNoticeLogic';

describe('e2eProfile', () => {
  it('is not owed the device-render notice, even on the switch', () => {
    expect(typeof e2eProfile.deviceRenderNoticeSeenAt).toBe('string');
    expect(deviceRenderNoticeOwed({ switchesConfirmed: true, switchOn: true, deviceLibraryOn: true, profile: e2eProfile, closedThisLoad: false })).toBe(false);
  });
});
