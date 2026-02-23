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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableFooter,
} from "@/components/ui/table";
import { Download } from "lucide-react";
import { getFiscalDataForYear, fiscalDataYears } from "@/lib/fiscal-data";

export default function PapelesTrabajoPage() {
  const [selectedYear, setSelectedYear] = useState(
    fiscalDataYears[0]?.value || new Date().getFullYear().toString()
  );
  const annualData = getFiscalDataForYear(selectedYear);

  const totals = annualData.reduce(
    (acc, month) => {
      acc.totalIncome += month.totalIncome;
      acc.totalDeductions += month.totalDeductions;
      acc.ivaTrasladado += month.ivaTrasladado;
      acc.ivaAcreditable += month.ivaAcreditable;
      acc.isrRetenido += month.isrRetenido;
      acc.ivaRetenido += month.ivaRetenido;
      acc.isrAPagar += month.isrAPagar;
      acc.ivaAPagar += month.ivaAPagar;
      return acc;
    },
    {
      totalIncome: 0,
      totalDeductions: 0,
      ivaTrasladado: 0,
      ivaAcreditable: 0,
      isrRetenido: 0,
      ivaRetenido: 0,
      isrAPagar: 0,
      ivaAPagar: 0,
    }
  );

  return (
    <div>
      <div className="flex flex-col md:flex-row md:items-center md:justify-between">
        <PageHeader
          title="Papeles de Trabajo Anuales"
          description="Resumen anual de tu actividad fiscal, desglosado por mes."
        />
        <div className="flex items-center gap-4 mb-6 md:mb-0">
          <Select value={selectedYear} onValueChange={setSelectedYear}>
            <SelectTrigger className="w-[180px]">
              <SelectValue placeholder="Seleccionar año" />
            </SelectTrigger>
            <SelectContent>
              {fiscalDataYears.map((year) => (
                <SelectItem key={year.value} value={year.value}>
                  {year.label}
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

      <Card>
        <CardHeader>
          <CardTitle>Resumen Anual ({selectedYear})</CardTitle>
          <CardDescription>
            Cifras mensuales de tu actividad fiscal. El régimen para este periodo es {annualData[0]?.regime || 'No definido'}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Mes</TableHead>
                  <TableHead className="text-right">Ingresos</TableHead>
                  <TableHead className="text-right">Deducciones</TableHead>
                  <TableHead className="text-right">IVA Trasladado</TableHead>
                  <TableHead className="text-right">IVA Acreditable</TableHead>
                  <TableHead className="text-right">ISR Retenido</TableHead>
                  <TableHead className="text-right">IVA Retenido</TableHead>
                  <TableHead className="text-right">ISR a Pagar</TableHead>
                  <TableHead className="text-right">IVA a Pagar</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {annualData.map((data, index) => (
                  <TableRow key={index}>
                    <TableCell className="font-medium">{data.periodLabel.replace(` ${selectedYear}`, '')}</TableCell>
                    <TableCell className="text-right">${(data.totalIncome || 0).toFixed(2)}</TableCell>
                    <TableCell className="text-right">${(data.totalDeductions || 0).toFixed(2)}</TableCell>
                    <TableCell className="text-right">${(data.ivaTrasladado || 0).toFixed(2)}</TableCell>
                    <TableCell className="text-right">${(data.ivaAcreditable || 0).toFixed(2)}</TableCell>
                    <TableCell className="text-right">${(data.isrRetenido || 0).toFixed(2)}</TableCell>
                    <TableCell className="text-right">${(data.ivaRetenido || 0).toFixed(2)}</TableCell>
                    <TableCell className="text-right">${(data.isrAPagar || 0).toFixed(2)}</TableCell>
                    <TableCell className="text-right">${(data.ivaAPagar || 0).toFixed(2)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow className="bg-muted/50 hover:bg-muted/50">
                  <TableHead>Total Anual</TableHead>
                  <TableHead className="text-right font-bold">${(totals.totalIncome || 0).toFixed(2)}</TableHead>
                  <TableHead className="text-right font-bold">${(totals.totalDeductions || 0).toFixed(2)}</TableHead>
                  <TableHead className="text-right font-bold">${(totals.ivaTrasladado || 0).toFixed(2)}</TableHead>
                  <TableHead className="text-right font-bold">${(totals.ivaAcreditable || 0).toFixed(2)}</TableHead>
                  <TableHead className="text-right font-bold">${(totals.isrRetenido || 0).toFixed(2)}</TableHead>
                  <TableHead className="text-right font-bold">${(totals.ivaRetenido || 0).toFixed(2)}</TableHead>
                  <TableHead className="text-right font-bold">${(totals.isrAPagar || 0).toFixed(2)}</TableHead>
                  <TableHead className="text-right font-bold">${(totals.ivaAPagar || 0).toFixed(2)}</TableHead>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
