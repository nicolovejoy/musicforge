// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ConsentGate } from './ConsentGate';

afterEach(cleanup);

function renderGate(props: {
  need: 'first' | 'renew';
  initialEmailOptIn?: boolean;
  onAgree?: (answer: { heardAbout?: { choice: string; detail: string }; emailOptIn?: boolean }) => void;
  onSignOut?: () => void;
  signedInAs?: string | null;
}) {
  const onAgree = props.onAgree ?? vi.fn();
  render(
    <MemoryRouter>
      <ConsentGate
        need={props.need}
        initialEmailOptIn={props.initialEmailOptIn ?? false}
        onAgree={onAgree}
        onSignOut={props.onSignOut ?? vi.fn()}
        signedInAs={props.signedInAs}
      />
    </MemoryRouter>,
  );
  return onAgree;
}

const button = () => screen.getByRole('button', { name: 'Agree and continue' }) as HTMLButtonElement;

describe('ConsentGate, first sign-in (#580)', () => {
  it('shows the heading, the terms link, four radios in order and a disabled button', () => {
    renderGate({ need: 'first' });
    expect(screen.getByRole('heading', { level: 1, name: 'Before you play' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Read the terms and privacy notes' }).getAttribute('href')).toBe('/terms');
    const group = screen.getByRole('radiogroup', { name: 'How did you hear about MusicForge?' });
    expect(group).toBeTruthy();
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual([
      'A friend',
      'SAM Camp',
      'A website',
      'A web search',
    ]);
    expect(button().disabled).toBe(true);
  });

  it('choosing SAM Camp enables the button and shows no text box', () => {
    renderGate({ need: 'first' });
    fireEvent.click(screen.getByRole('radio', { name: 'SAM Camp' }));
    expect(button().disabled).toBe(false);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('A friend and A website show their labelled detail boxes', () => {
    renderGate({ need: 'first' });
    fireEvent.click(screen.getByRole('radio', { name: 'A friend' }));
    expect(screen.getByRole('textbox', { name: 'Who? (optional)' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'A website' }));
    expect(screen.getByRole('textbox', { name: 'Which site? (optional)' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Who? (optional)' })).toBeNull();
  });

  it('the email checkbox follows initialEmailOptIn', () => {
    renderGate({ need: 'first', initialEmailOptIn: false });
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    cleanup();
    renderGate({ need: 'first', initialEmailOptIn: true });
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  });

  it('sends the trimmed detail and the ticked email choice', () => {
    const onAgree = renderGate({ need: 'first' });
    fireEvent.click(screen.getByRole('radio', { name: 'A friend' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Who? (optional)' }), { target: { value: ' Pat ' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(button());
    expect(onAgree).toHaveBeenCalledTimes(1);
    expect(onAgree).toHaveBeenCalledWith({ heardAbout: { choice: 'friend', detail: 'Pat' }, emailOptIn: true });
  });

  it('switching to a choice with no box drops the typed detail', () => {
    const onAgree = renderGate({ need: 'first' });
    fireEvent.click(screen.getByRole('radio', { name: 'A friend' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Who? (optional)' }), { target: { value: 'Pat' } });
    fireEvent.click(screen.getByRole('radio', { name: 'A web search' }));
    fireEvent.click(button());
    expect(onAgree).toHaveBeenCalledWith({ heardAbout: { choice: 'web-search', detail: '' }, emailOptIn: false });
  });

  it('switching between two choices with a box clears the typed detail', () => {
    const onAgree = renderGate({ need: 'first' });
    fireEvent.click(screen.getByRole('radio', { name: 'A friend' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Who? (optional)' }), { target: { value: 'Pat' } });
    fireEvent.click(screen.getByRole('radio', { name: 'A website' }));
    expect((screen.getByRole('textbox', { name: 'Which site? (optional)' }) as HTMLInputElement).value).toBe('');
    fireEvent.click(button());
    expect(onAgree).toHaveBeenCalledWith({ heardAbout: { choice: 'website', detail: '' }, emailOptIn: false });
  });

  it('a double click calls onAgree once', () => {
    const onAgree = renderGate({ need: 'first' });
    fireEvent.click(screen.getByRole('radio', { name: 'SAM Camp' }));
    fireEvent.click(button());
    fireEvent.click(button());
    expect(onAgree).toHaveBeenCalledTimes(1);
  });
});

describe('ConsentGate, terms changed (#580)', () => {
  it('has no question or checkbox, and a click agrees with an empty answer', () => {
    const onAgree = renderGate({ need: 'renew' });
    expect(screen.getByRole('heading', { level: 1, name: 'Our terms changed' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Read the terms and privacy notes' }).getAttribute('href')).toBe('/terms');
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(button().disabled).toBe(false);
    fireEvent.click(button());
    expect(onAgree).toHaveBeenCalledTimes(1);
    expect(onAgree).toHaveBeenCalledWith({});
  });
});

describe('ConsentGate, sign out (#580)', () => {
  const signOutButton = () => screen.getByRole('button', { name: 'Sign out' }) as HTMLButtonElement;

  for (const need of ['first', 'renew'] as const) {
    it(`${need}: a Sign out button that is not a submit, and a click signs out without agreeing`, () => {
      const onSignOut = vi.fn();
      const onAgree = vi.fn();
      renderGate({ need, onSignOut, onAgree });
      expect(signOutButton().type).toBe('button');
      fireEvent.click(signOutButton());
      expect(onSignOut).toHaveBeenCalledTimes(1);
      expect(onAgree).not.toHaveBeenCalled();
    });
  }

  it('shows who is signed in when the email is given', () => {
    renderGate({ need: 'first', signedInAs: 'pat@example.com' });
    expect(screen.getByText('Signed in as pat@example.com.')).toBeTruthy();
  });

  it('shows an address with replacement-pattern characters literally', () => {
    renderGate({ need: 'first', signedInAs: 'a$$b$&c@example.com' });
    expect(screen.getByText('Signed in as a$$b$&c@example.com.')).toBeTruthy();
  });

  it('shows no signed-in sentence, only the button, when the email is null or missing', () => {
    renderGate({ need: 'renew', signedInAs: null });
    expect(screen.queryByText(/Signed in as/)).toBeNull();
    expect(signOutButton()).toBeTruthy();
    cleanup();
    renderGate({ need: 'first' });
    expect(screen.queryByText(/Signed in as/)).toBeNull();
    expect(signOutButton()).toBeTruthy();
  });
});
