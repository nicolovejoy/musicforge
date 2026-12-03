// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { Badge } from './Badge';

afterEach(cleanup);

describe('Badge', () => {
  it('renders its content', () => {
    render(<Badge>Gm</Badge>);
    expect(screen.getByText('Gm')).toBeTruthy();
  });

  it('is square by default — only the key chip is a pill', () => {
    // Three mock authors independently squared everything but the key
    // chip; DECISIONS.md kept that as a rule of the system.
    render(<Badge>Barstock</Badge>);
    const cls = screen.getByText('Barstock').className;
    expect(cls).toContain('rounded-mcm');
    expect(cls).not.toContain('rounded-full');
  });

  it('takes the pill shape for the key chip', () => {
    render(<Badge shape="pill">C</Badge>);
    expect(screen.getByText('C').className).toContain('rounded-full');
  });

  it('draws its edge as a hairline, not a fill', () => {
    render(<Badge>PDF</Badge>);
    const cls = screen.getByText('PDF').className;
    expect(cls).toContain('border');
    expect(cls).not.toContain('bg-accent');
  });

  it('takes a tone for the one reserved mark', () => {
    render(<Badge tone="accent">Live</Badge>);
    const cls = screen.getByText('Live').className;
    expect(cls).toContain('text-accent');
    expect(cls).toContain('border-accent-line');
  });
});
