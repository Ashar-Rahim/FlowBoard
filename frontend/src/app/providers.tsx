import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { createQueryClient } from '@/api/query-client';
import { ThemeProvider } from '@/components/theme/theme-provider';
import { ConfirmHost } from '@/components/ui/confirm-dialog';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';

export function AppProviders({ children, queryClient }: { children: ReactNode; queryClient?: QueryClient }) {
  const [client] = useState(() => queryClient ?? createQueryClient());
  return (
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <TooltipProvider delayDuration={400} skipDelayDuration={150}>
          {children}
          <Toaster />
          <ConfirmHost />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
