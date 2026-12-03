// @vitest-environment happy-dom
// Task 5 (2026-08-29 groove-sync-telemetry plan): pins app_open firing
// exactly once per authenticated app mount, not on every re-render.
import { render } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('@/services/usageBeacon', () => ({
  sendTelemetry: vi.fn(),
}));

import { sendTelemetry } from '@/services/usageBeacon';
import { AppOpenBeacon } from './AppOpenBeacon';

describe('AppOpenBeacon', () => {
  beforeEach(() => vi.clearAllMocks());

  it('emits app_open once when the authenticated shell mounts', () => {
    const { rerender } = render(<AppOpenBeacon />);
    rerender(<AppOpenBeacon />);
    const calls = (sendTelemetry as ReturnType<typeof vi.fn>).mock.calls
      .filter(c => c[0] === 'app_open');
    expect(calls).toHaveLength(1);
  });
});
