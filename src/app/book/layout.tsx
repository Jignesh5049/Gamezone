import { CustomerPortalProvider } from '@/context/customer-portal-context';
import { PortalShell } from '@/components/portal/portal-shell';

export default function BookLayout({ children }: { children: React.ReactNode }) {
  return (
    <CustomerPortalProvider>
      <PortalShell>{children}</PortalShell>
    </CustomerPortalProvider>
  );
}
