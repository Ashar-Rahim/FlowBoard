import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { LabelColor } from '@/lib/labels';
import { ColorPicker } from './color-picker';
import { TooltipProvider } from './tooltip';

function Harness() {
  const [value, setValue] = useState<LabelColor | null>('green');
  return (
    <TooltipProvider>
      <ColorPicker value={value} onChange={setValue} aria-label="Label colour" />
      <output>{value}</output>
    </TooltipProvider>
  );
}

describe('ColorPicker', () => {
  it('offers all ten palette colours as radios', () => {
    render(<Harness />);
    expect(screen.getByRole('radiogroup', { name: 'Label colour' })).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(10);
    expect(screen.getByRole('radio', { name: 'Green' })).toBeChecked();
  });

  it('selects by click and by arrow key', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('radio', { name: 'Purple' }));
    expect(screen.getByRole('status')).toHaveTextContent('purple');
    // Radix moves focus on the next tick and only selects while the arrow is held,
    // so press, wait, then release — as a real keypress would.
    await userEvent.keyboard('{ArrowRight>}');
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Blue' })).toHaveFocus());
    await userEvent.keyboard('{/ArrowRight}');
    expect(screen.getByRole('status')).toHaveTextContent('blue');
  });
});
