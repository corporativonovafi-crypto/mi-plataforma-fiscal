import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Download } from "lucide-react";

export default function PapelesTrabajoPage() {
  return (
    <div>
      <div className="flex flex-col md:flex-row md:items-center md:justify-between">
        <PageHeader
          title="Papeles de Trabajo Mensuales"
          description="Resumen automático de tu actividad fiscal del mes seleccionado."
        />
        <div className="flex items-center gap-4 mb-6 md:mb-0">
          <Select defaultValue="2023-05">
            <SelectTrigger className="w-[180px]">
              <SelectValue placeholder="Seleccionar mes" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="2023-05">Mayo 2023</SelectItem>
              <SelectItem value="2023-04">Abril 2023</SelectItem>
              <SelectItem value="2023-03">Marzo 2023</SelectItem>
            </SelectContent>
          </Select>
          <Button>
            <Download className="mr-2 h-4 w-4" />
            Descargar Excel
          </Button>
        </div>
      </div>

      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Resumen Mensual (Mayo 2023)</CardTitle>
            <CardDescription>
              Régimen: RESICO (Simplificado de Confianza)
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border bg-card p-4">
                <p className="text-sm font-medium text-muted-foreground">
                  Total Ingresos
                </p>
                <p className="text-2xl font-bold">$15,000.00</p>
              </div>
              <div className="rounded-lg border bg-card p-4">
                <p className="text-sm font-medium text-muted-foreground">
                  Total Deducciones
                </p>
                <p className="text-2xl font-bold">$1,200.00</p>
              </div>
              <div className="rounded-lg border bg-card p-4">
                <p className="text-sm font-medium text-muted-foreground">
                  IVA Trasladado
                </p>
                <p className="text-2xl font-bold">$2,400.00</p>
              </div>
              <div className="rounded-lg border bg-card p-4">
                <p className="text-sm font-medium text-muted-foreground">
                  IVA Acreditable
                </p>
                <p className="text-2xl font-bold">$192.00</p>
              </div>
              <div className="rounded-lg border bg-card p-4">
                <p className="text-sm font-medium text-muted-foreground">
                  ISR Retenido
                </p>
                <p className="text-2xl font-bold">$1,500.00</p>
              </div>
              <div className="rounded-lg border bg-card p-4">
                <p className="text-sm font-medium text-muted-foreground">
                  IVA Retenido
                </p>
                <p className="text-2xl font-bold">$1,600.00</p>
              </div>
              <div className="rounded-lg border bg-primary text-primary-foreground p-4">
                <p className="text-sm font-medium">ISR Estimado a Pagar</p>
                <p className="text-2xl font-bold">$300.00</p>
              </div>
              <div className="rounded-lg border bg-primary text-primary-foreground p-4">
                <p className="text-sm font-medium">IVA Estimado a Pagar</p>
                <p className="text-2xl font-bold">$608.00</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
