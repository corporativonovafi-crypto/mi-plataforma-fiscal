import { AppShell } from "@/components/app-shell";
import { FiscalDataProvider } from "@/context/fiscal-context";
import { ExpedienteProvider } from "@/context/expediente-context";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <FiscalDataProvider>
      <ExpedienteProvider>
        <AppShell>{children}</AppShell>
      </ExpedienteProvider>
    </FiscalDataProvider>
  );
}
