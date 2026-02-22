import { PageHeader } from "@/components/page-header";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Info, AlertTriangle, FileUp } from "lucide-react";

export default function DashboardPage() {
  return (
    <TooltipProvider>
      <div className="flex flex-col gap-8">
        <PageHeader
          title="Dashboard"
          description="Bienvenido a tu centro de control fiscal."
        />

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">
                <Tooltip>
                  <TooltipTrigger className="cursor-help">
                    <span className="flex items-center gap-1 border-b border-dashed border-muted-foreground">
                      Impuesto estimado del mes
                      <Info className="h-3 w-3 text-muted-foreground" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p className="max-w-xs">
                      Cálculo aproximado de tus impuestos (ISR) basado en tus
                      ingresos y gastos del mes.
                    </p>
                  </TooltipContent>
                </Tooltip>
              </CardTitle>
              <span className="text-muted-foreground">MXN</span>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">$1,250.50</div>
              <p className="text-xs text-muted-foreground">
                Basado en el mes actual
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">
                <Tooltip>
                  <TooltipTrigger className="cursor-help">
                    <span className="flex items-center gap-1 border-b border-dashed border-muted-foreground">
                      Utilidad del mes
                      <Info className="h-3 w-3 text-muted-foreground" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p className="max-w-xs">
                      Ingresos - Gastos - Impuestos = Utilidad Neta.
                    </p>
                  </TooltipContent>
                </Tooltip>
              </CardTitle>
              <span className="text-muted-foreground">MXN</span>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">$8,340.00</div>
              <p className="text-xs text-muted-foreground">
                +15.2% vs el mes pasado
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">
                <Tooltip>
                  <TooltipTrigger className="cursor-help">
                    <span className="flex items-center gap-1 border-b border-dashed border-muted-foreground">
                      Saldo a favor
                      <Info className="h-3 w-3 text-muted-foreground" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p className="max-w-xs">
                      Saldo acumulado de impuestos a tu favor, pendiente de
                      recuperar.
                    </p>
                  </TooltipContent>
                </Tooltip>
              </CardTitle>
              <span className="text-muted-foreground">MXN</span>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">$350.00</div>
              <p className="text-xs text-muted-foreground">
                Acumulado del año fiscal
              </p>
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Alertas Importantes</CardTitle>
              <CardDescription>
                Mantente al día con tus obligaciones fiscales.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <Alert>
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>Declaración Mensual</AlertTitle>
                  <AlertDescription>
                    La fecha límite para tu declaración de Mayo es en 5 días.
                  </AlertDescription>
                </Alert>
                <Alert variant="destructive">
                  <FileUp className="h-4 w-4" />
                  <AlertTitle>CFDI de Ingresos sin Cargar</AlertTitle>
                  <AlertDescription>
                    Detectamos que no has subido facturas de ingresos este mes.
                  </AlertDescription>
                </Alert>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Últimos Movimientos</CardTitle>
              <CardDescription>
                Resumen de tus últimas facturas procesadas.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Concepto</TableHead>
                    <TableHead>Tipo</TableHead>
                    <TableHead className="text-right">Monto</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow>
                    <TableCell>
                      <div className="font-medium">Servicios de Consultoría</div>
                      <div className="text-sm text-muted-foreground">
                        Factura #A-1024
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-green-600 border-green-200 bg-green-50">Ingreso</Badge>
                    </TableCell>
                    <TableCell className="text-right">$2,500.00</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>
                      <div className="font-medium">Licencia de Software</div>
                       <div className="text-sm text-muted-foreground">
                        Factura #S-843
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-red-600 border-red-200 bg-red-50">Gasto</Badge>
                    </TableCell>
                    <TableCell className="text-right">-$150.00</TableCell>
                  </TableRow>
                   <TableRow>
                    <TableCell>
                      <div className="font-medium">Venta de producto</div>
                       <div className="text-sm text-muted-foreground">
                        Factura #A-1025
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-green-600 border-green-200 bg-green-50">Ingreso</Badge>
                    </TableCell>
                    <TableCell className="text-right">$750.00</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      </div>
    </TooltipProvider>
  );
}
