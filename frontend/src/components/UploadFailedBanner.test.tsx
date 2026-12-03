// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { UploadFailedBanner } from './UploadFailedBanner';
import navCopy from '@/content/nav.json';

afterEach(cleanup);

describe('UploadFailedBanner (#1019)', () => {
  it('draws nothing while show is false', () => {
    const { container } = render(<UploadFailedBanner show={false} onDismiss={vi.fn()} />);
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says the connect never started, and its button dismisses it', () => {
    const onDismiss = vi.fn();
    render(<UploadFailedBanner show onDismiss={onDismiss} />);
    expect(screen.getByRole('alert').textContent).toContain(navCopy.upload.connectFailed);
    fireEvent.click(screen.getByRole('button', { name: navCopy.upload.dismiss }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
