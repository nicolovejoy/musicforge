// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { Input } from './Input';
import { createRef } from 'react';

afterEach(cleanup);

describe('Input', () => {
  it('labels the field, so it is reachable by its accessible name', () => {
    render(<Input label="Title" defaultValue="Blue Bossa" />);
    const el = screen.getByLabelText('Title') as HTMLInputElement;
    expect(el.tagName).toBe('INPUT');
    expect(el.value).toBe('Blue Bossa');
    expect(el.labels).toHaveLength(1);
  });

  it('takes an explicit id rather than generating a second one', () => {
    render(<Input id="song-title" label="Title" />);
    expect((screen.getByLabelText('Title') as HTMLInputElement).id).toBe('song-title');
  });

  it('works unlabelled, for a search field carrying its own placeholder', () => {
    render(<Input placeholder="Search 832 songs" aria-label="Search songs" />);
    expect(screen.getByRole('textbox', { name: 'Search songs' })).toBeTruthy();
  });

  it('reports what the user typed', () => {
    const onChange = vi.fn();
    render(<Input label="Title" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'All of Me' } });
    expect(onChange).toHaveBeenCalled();
  });

  it('is a 44px field on the drawn border tone', () => {
    // The box is the wrapper, so a leading icon sits inside the same
    // border as the value rather than beside it.
    render(<Input label="Title" />);
    const cls = screen.getByLabelText('Title').parentElement!.className;
    expect(cls).toContain('h-11');
    expect(cls).toContain('border-line-strong');
    expect(cls).toContain('rounded-mcm');
  });

  it('renders a leading icon inside the field, hidden from the a11y tree', () => {
    render(<Input label="Search" leading={<svg data-testid="glass" />} />);
    const icon = screen.getByTestId('glass');
    expect(icon.parentElement?.getAttribute('aria-hidden')).toBe('true');
  });

  it.each(['padding', 'icon'])('activates the input when its %s is clicked', (target) => {
    const onClick = vi.fn();
    render(<Input label="Search" leading={<svg data-testid="glass" />} onClick={onClick} />);
    const input = screen.getByRole('textbox', { name: 'Search' });
    fireEvent.click(target === 'padding' ? input.parentElement! : screen.getByTestId('glass'));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick.mock.calls[0][0].target).toBe(input);
  });

  it.each(['padding', 'icon'])('does not activate a disabled input from its %s', (target) => {
    const onClick = vi.fn();
    render(<Input label="Search" leading={<svg data-testid="glass" />} disabled onClick={onClick} />);
    const input = screen.getByRole('textbox', { name: 'Search' }) as HTMLInputElement;
    fireEvent.click(target === 'padding' ? input.parentElement! : screen.getByTestId('glass'));
    expect(input.disabled).toBe(true);
    expect(onClick).not.toHaveBeenCalled();
    // happy-dom forwards label clicks but does not implement focus activation.
    // Actual enabled/disabled focus behavior is covered in ui-primitives.spec.ts.
  });

  it.each([undefined, 'Title'])('styles the root and value separately with label %s', (label) => {
    const { container } = render(<Input label={label} aria-label="Title" className="w-64" inputClassName="text-lg" />);
    expect(container.firstElementChild?.classList.contains('w-64')).toBe(true);
    expect(screen.getByRole('textbox').classList.contains('text-lg')).toBe(true);
  });

  it('forwards a ref to the native value for focus management', () => {
    const ref = createRef<HTMLInputElement>();
    render(<Input label="Title" ref={ref} />);
    expect(ref.current).toBe(screen.getByRole('textbox'));
  });

});
