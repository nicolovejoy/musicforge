/**
 * Device library, Phase 3: the words of the one-time notice shown to an account
 * the first time its charts are drawn on the device (spec
 * `docs/superpowers/specs/2026-11-14-device-library-for-everyone-design.md`,
 * section 7). The words are the spec's, whole.
 */
export const DEVICE_RENDER_NOTICE_COPY = {
  title: 'Charts now draw on your device',
  body:
    "MusicForge now keeps Eric's charts on this device and draws them here, so key changes are faster and work with a weak connection. "
    + 'New and changed charts arrive by themselves. If a chart looks wrong or slow, tell us.',
  gotIt: 'Got it',
  feedback: 'Send feedback',
} as const;
