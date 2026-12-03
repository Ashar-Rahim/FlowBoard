import { useEffect, useRef } from 'react';
import { useTheme } from '@/components/theme/theme-provider';
import { useAuthStore } from '@/stores/auth';

/**
 * Apply the signed-in user's saved appearance: density and reduced motion as attributes on
 * <html> (CSS does the rest), and their saved theme once per sign-in, so a new device
 * looks like the last one. Choosing a theme later on this device wins until you sign in again.
 */
export function usePreferences() {
  const user = useAuthStore((s) => s.user);
  const { setTheme } = useTheme();
  const adopted = useRef<string | null>(null);
  const prefs = user?.preferences;

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.density = prefs?.density === 'compact' ? 'compact' : 'comfortable';
    root.classList.toggle('reduce-motion', !!prefs?.reduce_motion);
    return () => {
      delete root.dataset.density;
      root.classList.remove('reduce-motion');
    };
  }, [prefs?.density, prefs?.reduce_motion]);

  useEffect(() => {
    if (!user || adopted.current === user.id) return;
    adopted.current = user.id;
    if (prefs?.theme) setTheme(prefs.theme);
  }, [user, prefs?.theme, setTheme]);
}
