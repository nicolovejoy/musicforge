// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { useState } from 'react';
import { BrowserRouter, useLocation, useNavigate } from 'react-router-dom';
import { DRIVE_OAUTH_ERROR_MESSAGE, useDriveOAuthResult } from './useDriveOAuthResult';

function Probe() {
  const {
    error, dismiss, pendingSettingsReturn, consumeSettingsReturn, pendingUploadAfterConnect, consumeUploadAfterConnect,
  } = useDriveOAuthResult();
  const location = useLocation();
  const navigate = useNavigate();
  const [showDelayedSettings, setShowDelayedSettings] = useState(false);
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <output data-testid="location">{location.pathname}{location.search}{location.hash}</output>
      <button onClick={() => navigate('/songforge')}>SongForge</button>
      <button onClick={dismiss}>Dismiss</button>
      <button onClick={() => setShowDelayedSettings(true)}>Mount Settings</button>
      <output data-testid="pending-upload">{String(pendingUploadAfterConnect)}</output>
      <button onClick={consumeUploadAfterConnect}>Upload consumed</button>
      {showDelayedSettings && (
        <>
          <output data-testid="pending-settings-return">{String(pendingSettingsReturn)}</output>
          <button onClick={consumeSettingsReturn}>Library opened</button>
        </>
      )}
    </>
  );
}

function renderProbe() {
  return render(<BrowserRouter><Probe /></BrowserRouter>);
}

describe('useDriveOAuthResult', () => {
  beforeEach(() => window.history.replaceState({ preserved: true }, '', '/browse'));
  afterEach(() => cleanup());

  it('consumes an error on any route and preserves router state, other params, and hash', async () => {
    window.history.replaceState({ usr: { preserved: true }, key: 'callback' }, '', '/browse?tab=storage&drive=error&driveCreate=1#section');
    renderProbe();

    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/browse?tab=storage#section'));
    expect(screen.getByRole('alert').textContent).toBe(DRIVE_OAUTH_ERROR_MESSAGE);
    expect(window.history.state.usr).toEqual({ preserved: true });
  });

  it('consumes a successful result without leaving an error behind', async () => {
    window.history.replaceState({}, '', '/songforge?drive=connected&draft=1#editor');
    renderProbe();

    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/songforge?draft=1#editor'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the callback error visible after navigating to another route', async () => {
    window.history.replaceState({}, '', '/browse?drive=error');
    renderProbe();
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'SongForge' }));
    expect(screen.getByRole('alert').textContent).toBe(DRIVE_OAUTH_ERROR_MESSAGE);
    expect(window.location.pathname).toBe('/songforge');
  });

  it('leaves unrelated drive values untouched', () => {
    window.history.replaceState({}, '', '/settings?drive=pending&tab=account');
    renderProbe();
    expect(window.location.search).toBe('?drive=pending&tab=account');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('removes the retired driveCreate resume parameter while preserving other state', async () => {
    window.history.replaceState({ usr: { preserved: true } }, '', '/songforge?driveCreate=1&tab=drafts#editor');
    renderProbe();

    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/songforge?tab=drafts#editor'));
    expect(window.history.state.usr).toEqual({ preserved: true });
  });

  it('removes the retired driveCreate parameter even without a callback result', async () => {
    window.history.replaceState({}, '', '/songforge?driveCreate=1&tab=drafts#editor');
    renderProbe();

    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/songforge?tab=drafts#editor'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lets the common alert be dismissed', async () => {
    window.history.replaceState({}, '', '/browse?drive=error');
    renderProbe();
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('retains a Settings handoff until a delayed Settings mount consumes it', async () => {
    window.history.replaceState({}, '', '/settings?drive=error');
    renderProbe();
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/settings'));

    fireEvent.click(screen.getByRole('button', { name: 'Mount Settings' }));
    expect(screen.getByTestId('pending-settings-return').textContent).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Library opened' }));
    expect(screen.getByTestId('pending-settings-return').textContent).toBe('false');
  });

  it('a successful return sent by Upload a PDF strips the intent and reports it once', async () => {
    window.history.replaceState({}, '', '/?drive=connected&afterConnect=upload-pdf&x=1#h');
    renderProbe();

    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/?x=1#h'));
    expect(screen.getByTestId('pending-upload').textContent).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Upload consumed' }));
    expect(screen.getByTestId('pending-upload').textContent).toBe('false');
  });

  it('a cancelled return strips the intent and reports nothing but the error', async () => {
    window.history.replaceState({}, '', '/?drive=error&afterConnect=upload-pdf');
    renderProbe();

    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/'));
    expect(screen.getByRole('alert').textContent).toBe(DRIVE_OAUTH_ERROR_MESSAGE);
    expect(screen.getByTestId('pending-upload').textContent).toBe('false');
  });

  it('an intent with no callback result is stripped and ignored', async () => {
    window.history.replaceState({}, '', '/?afterConnect=upload-pdf');
    renderProbe();

    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('pending-upload').textContent).toBe('false');
  });
});
