import { PageHeader } from "@/components/page-header";
import { ChatSection } from "./chat-section";

export default function AsistenteFiscalPage() {
  return (
    <div className="flex flex-col h-[calc(100vh-100px)]">
      <PageHeader
        title="Asistente Fiscal Básico"
        description="Resuelve tus dudas sobre impuestos y tu régimen fiscal en lenguaje simple."
      />
      <div className="flex-1 overflow-hidden">
        <ChatSection />
      </div>
    </div>
  );
}
