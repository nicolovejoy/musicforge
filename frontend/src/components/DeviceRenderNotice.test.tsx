// @vitest-environment happy-dom
// Device library, Phase 3: the one-time notice's dialog. It decides nothing:
// who is owed it and when it is held back are App's, through
// deviceRenderNoticeLogic.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { DeviceRenderNotice } from './DeviceRenderNotice';
import { DEVICE_RENDER_NOTICE_COPY } from './deviceRenderNoticeCopy';

afterEach(cleanup);

describe('DeviceRenderNotice', () => {
  it('is a dialog named by its title, with the body from the copy file', () => {
    render(<DeviceRenderNotice onGotIt={() => {}} onFeedback={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: 'Charts now draw on your device' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByText(DEVICE_RENDER_NOTICE_COPY.body)).toBeTruthy();
  });

  it('"Got it" calls onGotIt and nothing else', () => {
    const onGotIt = vi.fn();
    const onFeedback = vi.fn();
    render(<DeviceRenderNotice onGotIt={onGotIt} onFeedback={onFeedback} />);
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(onGotIt).toHaveBeenCalledTimes(1);
    expect(onFeedback).not.toHaveBeenCalled();
  });

  it('"Send feedback" calls onFeedback and nothing else', () => {
    const onGotIt = vi.fn();
    const onFeedback = vi.fn();
    render(<DeviceRenderNotice onGotIt={onGotIt} onFeedback={onFeedback} />);
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    expect(onFeedback).toHaveBeenCalledTimes(1);
    expect(onGotIt).not.toHaveBeenCalled();
  });

  it('has exactly the two buttons, and opens with focus on "Got it"', () => {
    render(<DeviceRenderNotice onGotIt={() => {}} onFeedback={() => {}} />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Send feedback', 'Got it']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Got it' }));
  });
});
