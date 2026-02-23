"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { format } from "date-fns";
import { CalendarIcon, PlusCircle } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { useFiscalData } from "@/context/fiscal-context";
import { cn } from "@/lib/utils";

const saldoFavorSchema = z.object({
  filingDate: z.date({
    required_error: "La fecha de presentación es requerida.",
  }),
  declarationNumber: z.string().min(1, "El número de declaración es requerido."),
  period: z.string({
    required_error: "El periodo es requerido.",
  }),
  originalAmount: z.coerce
    .number()
    .positive({ message: "El monto debe ser un número positivo." }),
  type: z.enum(["IVA", "ISR"], {
    required_error: "Seleccione el tipo de impuesto.",
  }),
});

type SaldoFavorFormValues = z.infer<typeof saldoFavorSchema>;

const months = [
  { value: "01", label: "Enero" },
  { value: "02", label: "Febrero" },
  { value: "03", label: "Marzo" },
  { value: "04", label: "Abril" },
  { value: "05", label: "Mayo" },
  { value: "06", label: "Junio" },
  { value: "07", label: "Julio" },
  { value: "08", label: "Agosto" },
  { value: "09", label: "Septiembre" },
  { value: "10", label: "Octubre" },
  { value: "11", label: "Noviembre" },
  { value: "12", label: "Diciembre" },
];

export default function ImpuestosFavorPage() {
  const { allSaldoFavor, addSaldoFavor, fiscalDataYears } = useFiscalData();
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  const form = useForm<SaldoFavorFormValues>({
    resolver: zodResolver(saldoFavorSchema),
    defaultValues: {
      declarationNumber: "",
      filingDate: undefined,
      period: undefined,
      originalAmount: undefined,
      type: undefined,
    },
  });

  const periodOptions = fiscalDataYears.flatMap((year) =>
    months.map((month) => ({
      value: `${year.value}-${month.value}`,
      label: `${month.label} ${year.label}`,
    }))
  );

  function onSubmit(data: SaldoFavorFormValues) {
    addSaldoFavor({
      ...data,
      filingDate: format(data.filingDate, "yyyy-MM-dd"),
    });
    form.reset();
    setIsDialogOpen(false);
  }

  const totalPending = allSaldoFavor
    .filter((item) => item.status === "Pendiente")
    .reduce((sum, item) => sum + (item.originalAmount || 0), 0);

  return (
    <div>
      <div className="flex flex-col md:flex-row md:items-center md:justify-between">
        <PageHeader
          title="Impuestos a Favor"
          description="Consulta y registra tu saldo a favor acumulado y su historial."
        />
        <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
          <DialogTrigger asChild>
            <Button>
              <PlusCircle className="mr-2 h-4 w-4" />
              Agregar Saldo a Favor
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-[425px]">
            <DialogHeader>
              <DialogTitle>Registrar Nuevo Saldo a Favor</DialogTitle>
              <DialogDescription>
                Completa el formulario para añadir un nuevo registro.
              </DialogDescription>
            </DialogHeader>
            <Form {...form}>
              <form
                onSubmit={form.handleSubmit(onSubmit)}
                className="space-y-4 py-4"
              >
                <FormField
                  control={form.control}
                  name="period"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Periodo (Mes / Ejercicio)</FormLabel>
                      <Select
                        onValueChange={field.onChange}
                        defaultValue={field.value}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Selecciona un periodo" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {periodOptions.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="filingDate"
                  render={({ field }) => (
                    <FormItem className="flex flex-col">
                      <FormLabel>Fecha de Presentación</FormLabel>
                      <Popover>
                        <PopoverTrigger asChild>
                          <FormControl>
                            <Button
                              variant={"outline"}
                              className={cn(
                                "w-full pl-3 text-left font-normal",
                                !field.value && "text-muted-foreground"
                              )}
                            >
                              {field.value ? (
                                format(field.value, "PPP")
                              ) : (
                                <span>Selecciona una fecha</span>
                              )}
                              <CalendarIcon className="ml-auto h-4 w-4 opacity-50" />
                            </Button>
                          </FormControl>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0" align="start">
                          <Calendar
                            mode="single"
                            selected={field.value}
                            onSelect={field.onChange}
                            disabled={(date) =>
                              date > new Date() || date < new Date("1900-01-01")
                            }
                            initialFocus
                          />
                        </PopoverContent>
                      </Popover>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="declarationNumber"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Número de Declaración</FormLabel>
                      <FormControl>
                        <Input placeholder="Ej. 123456789" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="originalAmount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Monto Original del Saldo a Favor</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          placeholder="Ej. 1500.00"
                          {...field}
                          value={field.value ?? ""}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="type"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Tipo de Impuesto</FormLabel>
                      <Select
                        onValueChange={field.onChange}
                        defaultValue={field.value}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Selecciona el tipo" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="ISR">
                            ISR (Impuesto Sobre la Renta)
                          </SelectItem>
                          <SelectItem value="IVA">
                            IVA (Impuesto al Valor Agregado)
                          </SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <DialogFooter>
                  <Button type="submit">Guardar Registro</Button>
                </DialogFooter>
              </form>
            </Form>
          </DialogContent>
        </Dialog>
      </div>
      <div className="grid gap-8 mt-6">
        <Card className="max-w-md">
          <CardHeader>
            <CardTitle>Saldo Pendiente de Recuperar</CardTitle>
            <CardDescription>
              Este es el monto total que tienes a favor ante el SAT.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-4xl font-bold text-primary">
              ${(totalPending || 0).toFixed(2)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Historial de Saldos a Favor</CardTitle>
            <CardDescription>
              Detalle de los saldos a favor generados y su estado.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Periodo</TableHead>
                  <TableHead>Fecha de Presentación</TableHead>
                  <TableHead>No. Declaración</TableHead>
                  <TableHead>Tipo de Impuesto</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right">Monto Original</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {allSaldoFavor.length > 0 ? (
                  allSaldoFavor.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="font-medium">
                        {item.period.replace("-", "/")}
                      </TableCell>
                      <TableCell>{item.filingDate}</TableCell>
                      <TableCell>{item.declarationNumber}</TableCell>
                      <TableCell>{item.type}</TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            item.status === "Recuperado"
                              ? "default"
                              : "secondary"
                          }
                          className={
                            item.status === "Recuperado"
                              ? "bg-green-100 text-green-800"
                              : ""
                          }
                        >
                          {item.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        ${(item.originalAmount || 0).toFixed(2)}
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center h-24">
                      No hay saldos a favor registrados.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
