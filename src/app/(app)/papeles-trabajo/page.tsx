"use client";

import { useState } from "react";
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
import { getFiscalDataForPeriod, fiscalDataPeriods } from "@/lib/fiscal-data";

export default function PapelesTrabajoPage() {
  const [selectedPeriod, setSelectedPeriod] = useState(
    fiscalDataPeriods[0].value
  );
  const data = getFiscalDataForPeriod(selectedPeriod);

  if (!data) {
    return <div>No hay datos para el período seleccionado.</div>;
  }

  return (
    <div>
      <div className="flex flex-col md:flex-row md:items-center md:justify-between">
        <PageHeader
          title="Papeles de Trabajo Mensuales"
          description="Resumen automático de tu actividad fiscal del mes seleccionado."
        />
        <div className="flex items-center gap-4 mb-6 md:mb-0">
          <Select value={selectedPeriod} onValueChange={setSelectedPeriod}>
            <SelectTrigger className="w-[180px]">
              <SelectValue placeholder="Seleccionar mes" />
            </SelectTrigger>
            <SelectContent>
              {fiscalDataPeriods.map((period) => (
                <SelectItem key={period.value} value={period.value}>
                  {period.label}
                </SelectItem>
              ))}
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
            <CardTitle>Resumen Mensual ({data.periodLabel})</CardTitle>
            <CardDescription>Régimen: {data.regime}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border bg-card p-4">
                <p className="text-sm font-medium text-muted-foreground">
                  Total Ingresos
                </p>
                <p className="text-2xl font-bold">
                  ${data.totalIncome.toFixed(2)}
                </p>
              </div>
              <div className="rounded-lg border bg-card p-4">
                <p className="text-sm font-medium text-muted-foreground">
                  Total Deducciones
                </p>
                <p className="text-2xl font-bold">
                  ${data.totalDeductions.toFixed(2)}
                </p>
              </div>
              <div className="rounded-lg border bg-card p-4">
                <p className="text-sm font-medium text-muted-foreground">
                  IVA Trasladado
                </p>
                <p className="text-2xl font-bold">
                  ${data.ivaTrasladado.toFixed(2)}
                </p>
              </div>
              <div className="rounded-lg border bg-card p-4">
                <p className="text-sm font-medium text-muted-foreground">
                  IVA Acreditable
                </p>
                <p className="text-2xl font-bold">
                  ${data.ivaAcreditable.toFixed(2)}
                </p>
              </div>
              <div className="rounded-lg border bg-card p-4">
                <p className="text-sm font-medium text-muted-foreground">
                  ISR Retenido
                </p>
                <p className="text-2xl font-bold">
                  ${data.isrRetenido.toFixed(2)}
                </p>
              </div>
              <div className="rounded-lg border bg-card p-4">
                <p className="text-sm font-medium text-muted-foreground">
                  IVA Retenido
                </p>
                <p className="text-2xl font-bold">
                  ${data.ivaRetenido.toFixed(2)}
                </p>
              </div>
              <div className="rounded-lg border bg-primary text-primary-foreground p-4">
                <p className="text-sm font-medium">ISR Estimado a Pagar</p>
                <p className="text-2xl font-bold">${data.isrAPagar.toFixed(2)}</p>
              </div>
              <div className="rounded-lg border bg-primary text-primary-foreground p-4">
                <p className="text-sm font-medium">IVA Estimado a Pagar</p>
                <p className="text-2xl font-bold">${data.ivaAPagar.toFixed(2)}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
