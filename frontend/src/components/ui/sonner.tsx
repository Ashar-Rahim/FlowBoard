import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Toaster as Sonner } from 'sonner';
import { useTheme } from '@/components/theme/theme-provider';

export { toast } from 'sonner';

// Sonner reads these CSS variables; point them at our tokens.
const tokenStyle = {
  '--normal-bg': 'rgb(var(--surface-raised))',
  '--normal-border': 'rgb(var(--border))',
  '--normal-text': 'rgb(var(--text-primary))',
  '--border-radius': '12px',
} as CSSProperties;

export function Toaster() {
  const { resolvedTheme } = useTheme();
  return (
    <Sonner
      theme={resolvedTheme}
      position="bottom-right"
      gap={8}
      style={tokenStyle}
      className="z-toast"
      icons={{
        success: <CheckCircle2 className="size-4 text-success-text" />,
        error: <XCircle className="size-4 text-danger-text" />,
        warning: <AlertTriangle className="size-4 text-warning-text" />,
        info: <Info className="size-4 text-info-text" />,
      }}
      toastOptions={{
        classNames: {
          toast: 'font-sans !text-base !shadow-lg !gap-2.5',
          title: '!font-medium',
          description: '!text-secondary !text-sm',
          actionButton: '!bg-brand-600 !text-on-brand !rounded-sm !font-medium',
          cancelButton: '!bg-subtle !text-secondary !rounded-sm',
          closeButton: '!bg-surface-raised !border-border !text-muted hover:!text-primary',
        },
      }}
    />
  );
}
