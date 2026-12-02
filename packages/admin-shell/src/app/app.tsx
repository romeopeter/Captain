import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { ConfirmProvider } from '@/components/confirm';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { configureApi } from '@/lib/api';
import { sessionStore } from '@/lib/session';
import { ThemeProvider } from '@/lib/theme';
import { registerBuiltinSlots } from '@/slots/builtin';
import type { createAppRouter } from './router';

registerBuiltinSlots();
configureApi({
  getToken: sessionStore.token,
  // An expired or revoked session: forget it; the shell then sends the user to sign in.
  onUnauthorized: () => sessionStore.set(null),
});

export function App(props: {
  router: ReturnType<typeof createAppRouter>;
  queryClient: QueryClient;
}) {
  return (
    <ThemeProvider>
      <QueryClientProvider client={props.queryClient}>
        <TooltipProvider delayDuration={300}>
          <ConfirmProvider>
            <RouterProvider router={props.router} />
            <Toaster position="bottom-right" />
          </ConfirmProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
