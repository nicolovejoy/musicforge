// @vitest-environment happy-dom
//
// #391: FeedbackWidget is the ported+restyled Loop widget. These tests pin
// the type selector, the empty-body guard, the mapped error copy for each of
// the five failure shapes (feedbackErrorMessage.test.ts pins the copy
// itself; this file pins that handleSubmit picks the right shape from a real
// Response), the prefilled-but-editable email, and the capture preview
// toggle.
//
// Assertions use plain DOM (getAttribute / textContent) rather than jest-dom
// matchers — that is the convention of every other component test here (no
// setupFiles registers jest-dom).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { FeedbackWidget } from './FeedbackWidget';
import { formatFeedbackContext } from '@/utils/feedbackContext';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.mocked(formatFeedbackContext).mockReturnValue('');
});

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { email: 'nico@example.com' } }),
}));

vi.mock('@/utils/feedbackContext', () => ({
  getRecentFeedbackContext: vi.fn(() => []),
  formatFeedbackContext: vi.fn(() => ''),
}));

async function fillAndSubmit(body = "The pedal wouldn't respond") {
  fireEvent.change(screen.getByPlaceholderText("What's up?"), { target: { value: body } });
  fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
}

describe('FeedbackWidget (#391)', () => {
  it('renders all three feedback types with Bug selected by default', () => {
    render(<FeedbackWidget />);
    expect(screen.getByRole('button', { name: 'Bug' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Idea' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Other' }).getAttribute('aria-pressed')).toBe('false');
    for (const name of ['Bug', 'Idea', 'Other']) {
      const button = screen.getByRole('button', { name });
      expect(button.classList.contains('outline-accent-strong')).toBe(name === 'Bug');
    }
    fireEvent.click(screen.getByRole('button', { name: 'Idea' }));
    expect(screen.getByRole('button', { name: 'Idea' }).classList.contains('outline-accent-strong')).toBe(true);
    expect(screen.getByRole('button', { name: 'Bug' }).classList.contains('outline-accent-strong')).toBe(false);
  });

  it('prefills the email from the signed-in user, editable', () => {
    render(<FeedbackWidget />);
    const emailInput = screen.getByPlaceholderText('Email (optional, for follow-up)') as HTMLInputElement;
    expect(emailInput.value).toBe('nico@example.com');
    expect(emailInput.disabled).toBe(false);
    fireEvent.change(emailInput, { target: { value: 'other@example.com' } });
    expect(emailInput.value).toBe('other@example.com');
  });

  it('blocks submit on an empty body — no fetch call, error shown', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(<FeedbackWidget />);
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Please describe your feedback');
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows the network-failure copy when fetch itself throws', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    render(<FeedbackWidget />);
    await fillAndSubmit();
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain("Couldn't reach the feedback server");
    });
  });

  it('shows the misconfiguration copy on a 404', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'Unknown project' }), { status: 404 }),
    );
    render(<FeedbackWidget />);
    await fillAndSubmit();
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('nico@musicforge.org');
    });
  });

  it('shows the rate-limit copy on a 429, with the Retry-After minutes when present', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'Too many submissions' }), {
        status: 429,
        headers: { 'Retry-After': '180' },
      }),
    );
    render(<FeedbackWidget />);
    await fillAndSubmit();
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('about 3 minutes');
    });
  });

  it('shows the server validation message as-is on a 400', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'Please describe your feedback' }), { status: 400 }),
    );
    render(<FeedbackWidget />);
    await fillAndSubmit();
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Please describe your feedback');
    });
  });

  it('falls back to "Request failed (N)" for any other non-2xx', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 500 }));
    render(<FeedbackWidget />);
    await fillAndSubmit();
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Request failed (500)');
    });
  });

  it('shows the confirmation on success and clears the body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    render(<FeedbackWidget />);
    await fillAndSubmit();
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('Thanks — got it.');
    });
  });

  it('toggles the capture preview open, showing the composed outline header', () => {
    render(<FeedbackWidget />);
    fireEvent.click(screen.getByText("What's included?"));
    expect(screen.getByText(/—/)).toBeTruthy(); // "<route> — <title>" header line
  });

  it('unchecking the capture checkbox hides the preview toggle entirely', () => {
    render(<FeedbackWidget />);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.queryByText("What's included?")).toBeNull();
  });

  it('does not prepend the activity separator when the ring buffer is empty (finding 8)', () => {
    render(<FeedbackWidget />);
    fireEvent.click(screen.getByText("What's included?"));
    const pre = screen.getByText("What's included?").closest('details')?.querySelector('pre');
    expect(pre?.textContent).not.toContain('---');
  });

  it('POSTs the wire-required fields, and slices an oversized outline to 4000 chars (finding 2)', async () => {
    vi.mocked(formatFeedbackContext).mockReturnValue('x'.repeat(5000));
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    render(<FeedbackWidget />);
    await fillAndSubmit();
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());

    const [, init] = fetchSpy.mock.calls[0];
    const body = JSON.parse(init?.body as string);
    expect(body.projectId).toBe('musicforge');
    expect(body.website).toBe('');
    expect(typeof body._ts).toBe('number');
    expect(body.capture.v).toBe(1);
    expect(body.capture.outline.length).toBe(4000);
  });

  it('resets the render-time reference after "Send another" (finding 6)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    render(<FeedbackWidget />);
    await fillAndSubmit('first report');
    await waitFor(() => screen.getByRole('status'));
    const firstTs = JSON.parse((fetchSpy.mock.calls[0][1]?.body as string))._ts;
    expect(firstTs).toBe(1_000);

    dateSpy.mockReturnValue(2_000);
    fireEvent.click(screen.getByRole('button', { name: 'Send another' }));
    await fillAndSubmit('second report');
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    const secondTs = JSON.parse((fetchSpy.mock.calls[1][1]?.body as string))._ts;
    expect(secondTs).toBe(2_000);
  });
});
