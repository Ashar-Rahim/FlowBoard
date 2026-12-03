import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { THEME_STORAGE_KEY, ThemeProvider } from './theme-provider';
import { ThemeSwitcher } from './theme-switcher';

function setup() {
  return render(
    <ThemeProvider>
      <TooltipProvider>
        <ThemeSwitcher />
      </TooltipProvider>
    </ThemeProvider>,
  );
}

describe('ThemeProvider', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = '';
  });

  it('defaults to system and resolves to light when the OS prefers light', () => {
    setup();
    expect(screen.getByRole('radio', { name: 'System' })).toBeChecked();
    expect(document.documentElement).toHaveClass('light');
  });

  it('applies and persists an explicit choice', async () => {
    setup();
    await userEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement).toHaveClass('dark');
    expect(document.documentElement).not.toHaveClass('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('restores the stored theme on mount', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    setup();
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
    expect(document.documentElement).toHaveClass('dark');
  });
});
