// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import copy from '@/content/signIn.json';
import { SignIn } from './SignIn';

vi.mock('./AuthMethods', () => ({ AuthMethods: () => <div data-testid="auth-methods" /> }));

afterEach(cleanup);

describe('SignIn', () => {
  it('says what the app is, above the sign-in prompt', () => {
    render(<MemoryRouter><SignIn /></MemoryRouter>);
    const what = screen.getByText(copy.what);
    const prompt = screen.getByText(copy.prompt);
    expect(what.compareDocumentPosition(prompt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('auth-methods')).toBeTruthy();
  });

  it('links to the public How it works page', () => {
    render(<MemoryRouter><SignIn /></MemoryRouter>);
    expect(screen.getByRole('link', { name: copy.howItWorks }).getAttribute('href')).toBe('/how-it-works');
  });
});
