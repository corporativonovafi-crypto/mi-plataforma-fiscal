"use client";

import { useState } from "react";
import { PageHeader } from "@/components/page-header";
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
import { DollarSign, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { getFiscalDataForPeriod, fiscalDataPeriods } from "@/lib/fiscal-data";
import fiscalData from "@/lib/fiscal-data";


export default function EstadoResultadosPage() {
    const [selectedPeriod, setSelectedPeriod] = useState(fiscalDataPeriods[0].value);
    const data = getFiscalDataForPeriod(selectedPeriod);
    
    const currentIndex = fiscalData.findIndex(p => p.period === selectedPeriod);
    const previousPeriodData = fiscalData[currentIndex + 1];

    if (!data) {
        return <div>No hay datos para el período seleccionado.</div>;
    }

    const estimatedTax = data.isrAPagar + data.ivaAPagar;
    const netProfit = data.totalIncome - data.totalDeductions - estimatedTax;

    const incomeChange = previousPeriodData ? ((data.totalIncome - previousPeriodData.totalIncome) / previousPeriodData.totalIncome) * 100 : 0;
    const expensesChange = previousPeriodData ? ((data.totalDeductions - previousPeriodData.totalDeductions) / previousPeriodData.totalDeductions) * 100 : 0;

  return (
    <div>
      <div className="flex flex-col md:flex-row md:items-center md:justify-between">
        <PageHeader
          title="Estado de Resultados"
          description="Visualiza la utilidad de tu negocio de forma sencilla."
        />
        <div className="flex items-center gap-4 mb-6 md:mb-0">
          <Select value={selectedPeriod} onValueChange={setSelectedPeriod}>
            <SelectTrigger className="w-[180px]">
              <SelectValue placeholder="Seleccionar mes" />
            </SelectTrigger>
            <SelectContent>
              {fiscalDataPeriods.map((period) => (
                <SelectItem key={period.value} value={period.value}>{period.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Resultados de {data.periodLabel}</CardTitle>
          <CardDescription>Fórmula: Ingresos - Gastos - Impuestos = Utilidad Neta</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                        <CardTitle className="text-sm font-medium">Ingresos del Mes</CardTitle>
                        <TrendingUp className="h-4 w-4 text-green-500" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">${data.totalIncome.toFixed(2)}</div>
                        <p className="text-xs text-muted-foreground">{incomeChange >= 0 ? '+' : ''}{incomeChange.toFixed(1)}% desde el mes pasado</p>
                    </CardContent>
                </Card>
                 <Card>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                        <CardTitle className="text-sm font-medium">Gastos del Mes</CardTitle>
                        <TrendingDown className="h-4 w-4 text-red-500" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">-${data.totalDeductions.toFixed(2)}</div>
                        <p className="text-xs text-muted-foreground">{expensesChange >= 0 ? '+' : ''}{expensesChange.toFixed(1)}% desde el mes pasado</p>
                    </CardContent>
                </Card>
                 <Card>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                        <CardTitle className="text-sm font-medium">Impuestos Estimados</CardTitle>
                        <DollarSign className="h-4 w-4 text-muted-foreground" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">-${estimatedTax.toFixed(2)}</div>
                        <p className="text-xs text-muted-foreground">ISR + IVA del periodo</p>
                    </CardContent>
                </Card>
                 <Card className="bg-primary text-primary-foreground">
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                        <CardTitle className="text-sm font-medium">Utilidad Neta</CardTitle>
                        <Wallet className="h-4 w-4 text-primary-foreground" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">${netProfit.toFixed(2)}</div>
                        <p className="text-xs text-primary-foreground/80">Ganancia final del mes</p>
                    </CardContent>
                </Card>
            </div>
        </CardContent>
      </Card>
    </div>
  );
}
