"use client";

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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { FileUp, UploadCloud, Download } from "lucide-react";
import { useFiscalData } from "@/context/fiscal-context";

export default function AnalisisXmlPage() {
  const { allInvoices } = useFiscalData();

  const incomeInvoices = allInvoices.filter(
    (invoice) => invoice.type === "Ingreso"
  );
  const expenseInvoices = allInvoices.filter(
    (invoice) => invoice.type === "Gasto"
  );

  return (
    <div>
      <PageHeader
        title="Análisis de XML (CFDI)"
        description="Sube tus facturas en formato XML para extraer y clasificar la información automáticamente."
      />
      <div className="space-y-8">
        <div className="grid gap-8 md:grid-cols-2">
          {/* Income XML Upload */}
          <Card className="text-center">
            <CardHeader>
              <CardTitle>Cargar XML de Ingresos</CardTitle>
              <CardDescription>
                Arrastra tus facturas de ingresos (emitidas).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex justify-center items-center flex-col gap-4 border-2 border-dashed border-muted rounded-lg p-12">
                <UploadCloud className="h-12 w-12 text-muted-foreground" />
                <p className="text-muted-foreground">
                  Soporta múltiples archivos a la vez.
                </p>
                <Button>
                  <FileUp className="mr-2 h-4 w-4" /> Seleccionar Archivos
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Expense XML Upload */}
          <Card className="text-center">
            <CardHeader>
              <CardTitle>Cargar XML de Egresos</CardTitle>
              <CardDescription>
                Arrastra tus facturas de egresos (recibidas).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex justify-center items-center flex-col gap-4 border-2 border-dashed border-muted rounded-lg p-12">
                <UploadCloud className="h-12 w-12 text-muted-foreground" />
                <p className="text-muted-foreground">
                  Soporta múltiples archivos a la vez.
                </p>
                <Button>
                  <FileUp className="mr-2 h-4 w-4" /> Seleccionar Archivos
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="flex flex-row items-start md:items-center justify-between gap-4">
            <div>
              <CardTitle>Facturas Procesadas</CardTitle>
              <CardDescription>
                Resultado del análisis de tus ingresos y egresos.
              </CardDescription>
            </div>
            <Button variant="outline" className="shrink-0">
              <Download className="mr-2 h-4 w-4" />
              Descargar Excel
            </Button>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="ingresos">
              <TabsList>
                <TabsTrigger value="ingresos">Ingresos</TabsTrigger>
                <TabsTrigger value="egresos">Egresos</TabsTrigger>
              </TabsList>
              <TabsContent value="ingresos" className="mt-4">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Fecha</TableHead>
                        <TableHead>RFC Emisor</TableHead>
                        <TableHead>Subtotal</TableHead>
                        <TableHead>IVA Tras.</TableHead>
                        <TableHead>ISR Ret.</TableHead>
                        <TableHead>IVA Ret.</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {incomeInvoices.map((invoice, index) => (
                        <TableRow key={index}>
                          <TableCell>{invoice.date}</TableCell>
                          <TableCell className="font-mono text-xs">
                            {invoice.emitterRfc}
                          </TableCell>
                          <TableCell>
                            ${(invoice.subtotal || 0).toFixed(2)}
                          </TableCell>
                          <TableCell>
                            ${(invoice.iva || 0).toFixed(2)}
                          </TableCell>
                          <TableCell>
                            ${(invoice.isrRetained || 0).toFixed(2)}
                          </TableCell>
                          <TableCell>
                            ${(invoice.ivaRetained || 0).toFixed(2)}
                          </TableCell>
                          <TableCell className="text-right font-medium">
                            ${(invoice.total || 0).toFixed(2)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </TabsContent>
              <TabsContent value="egresos" className="mt-4">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Fecha</TableHead>
                        <TableHead>RFC Emisor</TableHead>
                        <TableHead>Subtotal</TableHead>
                        <TableHead>IVA Tras.</TableHead>
                        <TableHead>ISR Ret.</TableHead>
                        <TableHead>IVA Ret.</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {expenseInvoices.map((invoice, index) => (
                        <TableRow key={index}>
                          <TableCell>{invoice.date}</TableCell>
                          <TableCell className="font-mono text-xs">
                            {invoice.emitterRfc}
                          </TableCell>
                          <TableCell>
                            ${(invoice.subtotal || 0).toFixed(2)}
                          </TableCell>
                          <TableCell>
                            ${(invoice.iva || 0).toFixed(2)}
                          </TableCell>
                          <TableCell>
                            ${(invoice.isrRetained || 0).toFixed(2)}
                          </TableCell>
                          <TableCell>
                            ${(invoice.ivaRetained || 0).toFixed(2)}
                          </TableCell>
                          <TableCell className="text-right font-medium">
                            ${(invoice.total || 0).toFixed(2)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
