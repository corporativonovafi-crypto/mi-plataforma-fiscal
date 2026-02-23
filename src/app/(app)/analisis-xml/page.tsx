import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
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
import { FileUp, UploadCloud, Download } from "lucide-react";
import { allInvoices } from "@/lib/fiscal-data";

export default function AnalisisXmlPage() {
  return (
    <div>
      <PageHeader
        title="Análisis de XML (CFDI)"
        description="Sube tus facturas en formato XML para extraer y clasificar la información automáticamente."
      />
      <div className="grid gap-8">
        <Card className="text-center">
          <CardHeader>
            <CardTitle>Cargar Archivos XML</CardTitle>
            <CardDescription>
              Arrastra y suelta tus archivos aquí o haz clic para seleccionar.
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

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
                <CardTitle>Facturas Procesadas</CardTitle>
                <CardDescription>Este es el resultado del análisis de tus archivos XML.</CardDescription>
            </div>
            <Button variant="outline">
                <Download className="mr-2 h-4 w-4" />
                Descargar Excel
            </Button>
          </CardHeader>
          <CardContent>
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
                {allInvoices.map((invoice, index) => (
                  <TableRow key={index}>
                    <TableCell>{invoice.date}</TableCell>
                    <TableCell className="font-mono text-xs">{invoice.emitterRfc}</TableCell>
                    <TableCell>${(invoice.subtotal || 0).toFixed(2)}</TableCell>
                    <TableCell>${(invoice.iva || 0).toFixed(2)}</TableCell>
                    <TableCell>${(invoice.isrRetained || 0).toFixed(2)}</TableCell>
                    <TableCell>${(invoice.ivaRetained || 0).toFixed(2)}</TableCell>
                    <TableCell className="text-right font-medium">
                      ${(invoice.total || 0).toFixed(2)}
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
