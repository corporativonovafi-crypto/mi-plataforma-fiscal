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
import { type MonthlyData } from "@/lib/fiscal-data";
import { Input } from "@/components/ui/input";
import { useFiscalData, fiscalRegimes } from "@/context/fiscal-context";

export default function PapelesTrabajoPage() {
  const {
    fiscalData,
    updateFiscalData,
    fiscalDataYears,
    getFiscalDataForYear,
    updateRegimeForYear,
  } = useFiscalData();

  const [selectedYear, setSelectedYear] = useState(
    fiscalDataYears[0]?.value || new Date().getFullYear().toString()
  );

  const annualData = getFiscalDataForYear(selectedYear);
  const currentRegime = annualData[0]?.regime || fiscalRegimes[0];

  const handleDataChange = (
    rowIndex: number,
    columnKey: keyof MonthlyData,
    value: string
  ) => {
    const periodToUpdate = annualData[rowIndex].period;

    const newFiscalData = fiscalData.map((month) => {
      if (month.period === periodToUpdate) {
        return {
          ...month,
          [columnKey]: parseFloat(value) || 0,
        };
      }
      return month;
    });
    updateFiscalData(newFiscalData);
  };

  const handleRegimeChange = (newRegime: string) => {
    updateRegimeForYear(selectedYear, newRegime);
  };

  const totals = (annualData || []).reduce(
    (acc, month) => {
      acc.totalIncome += month.totalIncome || 0;
      acc.totalDeductions += month.totalDeductions || 0;
      acc.ivaTrasladado += month.ivaTrasladado || 0;
      acc.ivaAcreditable += month.ivaAcreditable || 0;
      acc.isrRetenido += month.isrRetenido || 0;
      acc.ivaRetenido += month.ivaRetenido || 0;
      acc.isrAPagar += month.isrAPagar || 0;
      acc.ivaAPagar += month.ivaAPagar || 0;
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
          description="Resumen anual de tu actividad fiscal, desglosado por mes. Los datos son editables."
        />
        <div className="flex flex-col md:flex-row items-start md:items-center gap-4 mb-6 md:mb-0">
          <div className="flex items-center gap-4">
            <Select value={selectedYear} onValueChange={setSelectedYear}>
              <SelectTrigger className="w-[120px]">
                <SelectValue placeholder="Año" />
              </SelectTrigger>
              <SelectContent>
                {fiscalDataYears.map((year) => (
                  <SelectItem key={year.value} value={year.value}>
                    {year.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={currentRegime} onValueChange={handleRegimeChange}>
              <SelectTrigger className="w-full md:w-[280px]">
                <SelectValue placeholder="Seleccionar régimen" />
              </SelectTrigger>
              <SelectContent>
                {fiscalRegimes.map((regime) => (
                  <SelectItem key={regime} value={regime}>
                    {regime}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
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
            Cifras mensuales de tu actividad fiscal. El régimen para este
            periodo es {currentRegime}.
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
                {(annualData || []).map((data, index) => (
                  <TableRow key={index}>
                    <TableCell className="font-medium">
                      {data.periodLabel.replace(` ${selectedYear}`, "")}
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        value={data.totalIncome}
                        onChange={(e) =>
                          handleDataChange(index, "totalIncome", e.target.value)
                        }
                        className="h-8 w-28 text-right"
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        value={data.totalDeductions}
                        onChange={(e) =>
                          handleDataChange(
                            index,
                            "totalDeductions",
                            e.target.value
                          )
                        }
                        className="h-8 w-28 text-right"
                        disabled={
                          currentRegime === "RESICO" ||
                          currentRegime === "Plataformas Digitales (Pagos Definitivos)"
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        value={data.ivaTrasladado}
                        onChange={(e) =>
                          handleDataChange(
                            index,
                            "ivaTrasladado",
                            e.target.value
                          )
                        }
                        className="h-8 w-28 text-right"
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        value={data.ivaAcreditable}
                        onChange={(e) =>
                          handleDataChange(
                            index,
                            "ivaAcreditable",
                            e.target.value
                          )
                        }
                        className="h-8 w-28 text-right"
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        value={data.isrRetenido}
                        onChange={(e) =>
                          handleDataChange(
                            index,
                            "isrRetenido",
                            e.target.value
                          )
                        }
                        className="h-8 w-28 text-right"
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        value={data.ivaRetenido}
                        onChange={(e) =>
                          handleDataChange(index, "ivaRetenido", e.target.value)
                        }
                        className="h-8 w-28 text-right"
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="h-8 w-28 flex items-center justify-end font-medium pr-3">
                        <span>${(data.isrAPagar || 0).toFixed(2)}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="h-8 w-28 flex items-center justify-end font-medium pr-3">
                        <span>${(data.ivaAPagar || 0).toFixed(2)}</span>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow className="bg-muted/50 hover:bg-muted/50">
                  <TableHead>Total Anual</TableHead>
                  <TableHead className="text-right font-bold">
                    ${(totals.totalIncome || 0).toFixed(2)}
                  </TableHead>
                  <TableHead className="text-right font-bold">
                    ${(totals.totalDeductions || 0).toFixed(2)}
                  </TableHead>
                  <TableHead className="text-right font-bold">
                    ${(totals.ivaTrasladado || 0).toFixed(2)}
                  </TableHead>
                  <TableHead className="text-right font-bold">
                    ${(totals.ivaAcreditable || 0).toFixed(2)}
                  </TableHead>
                  <TableHead className="text-right font-bold">
                    ${(totals.isrRetenido || 0).toFixed(2)}
                  </TableHead>
                  <TableHead className="text-right font-bold">
                    ${(totals.ivaRetenido || 0).toFixed(2)}
                  </TableHead>
                  <TableHead className="text-right font-bold">
                    ${(totals.isrAPagar || 0).toFixed(2)}
                  </TableHead>
                  <TableHead className="text-right font-bold">
                    ${(totals.ivaAPagar || 0).toFixed(2)}
                  </TableHead>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
