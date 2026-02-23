"use client";

import { PageHeader } from "@/components/page-header";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { useFiscalData } from "@/context/fiscal-context";

export default function ImpuestosFavorPage() {
  const { allSaldoFavor } = useFiscalData();

  const totalPending = allSaldoFavor
    .filter((item) => item.status === "Pendiente")
    .reduce((sum, item) => sum + (item.amount || 0), 0);

  return (
    <div>
      <PageHeader
        title="Impuestos a Favor"
        description="Consulta tu saldo a favor acumulado y su historial."
      />
      <div className="grid gap-8">
        <Card className="max-w-md">
          <CardHeader>
            <CardTitle>Saldo Pendiente de Recuperar</CardTitle>
            <CardDescription>
              Este es el monto total que tienes a favor ante el SAT.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-4xl font-bold text-primary">
              ${totalPending.toFixed(2)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Historial Mensual</CardTitle>
            <CardDescription>
              Detalle de los saldos a favor generados.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Periodo</TableHead>
                  <TableHead>Tipo de Impuesto</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right">Monto</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {allSaldoFavor.map((item, index) => (
                  <TableRow key={index}>
                    <TableCell className="font-medium">{item.month}</TableCell>
                    <TableCell>{item.type}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          item.status === "Recuperado" ? "default" : "secondary"
                        }
                         className={item.status === "Recuperado" ? "bg-green-100 text-green-800" : ""}
                      >
                        {item.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      ${(item.amount || 0).toFixed(2)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
