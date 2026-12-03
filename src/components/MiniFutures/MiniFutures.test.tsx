import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MiniFuturesLink } from '.';

const NVDA_URL = 'https://www.nordnet.fi/etp/warrantit/minifutuurit/lista?freeTextSearch=nvidia&currency=EUR';

describe('MiniFuturesLink', () => {
  it('links to the EUR mini futures search in a new tab', () => {
    render(<MiniFuturesLink code="NVDA" name="NVIDIA Corporation" />);
    const link = screen.getByRole('link', { name: 'NVDA mini futures on Nordnet (opens in a new tab)' });
    expect(link).toHaveAttribute('href', NVDA_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveTextContent('Mini futures');
  });

  it('renders an icon link when compact', () => {
    render(<MiniFuturesLink code="NVDA" name="NVIDIA Corporation" compact />);
    const link = screen.getByRole('link', { name: 'NVDA mini futures on Nordnet (opens in a new tab)' });
    expect(link).toHaveAttribute('href', NVDA_URL);
    expect(link).toHaveTextContent('');
  });
});
