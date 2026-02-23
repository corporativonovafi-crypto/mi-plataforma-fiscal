import { AppShell } from "@/components/app-shell";
import { FiscalDataProvider } from "@/context/fiscal-context";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <FiscalDataProvider>
      <AppShell>{children}</AppShell>
    </FiscalDataProvider>
  );
}
