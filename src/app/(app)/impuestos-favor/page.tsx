"use client";

import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { PlusCircle, Pencil } from "lucide-react";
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
import { useFiscalData } from "@/context/fiscal-context";
import { type SaldoFavor } from "@/lib/fiscal-data";

const saldoFavorSchema = z.object({
  filingDate: z.string().min(1, "La fecha de presentación es requerida."),
  declarationNumber: z
    .string()
    .min(1, "El número de declaración es requerido."),
  period: z.string().min(1, "El periodo es requerido."),
  originalAmount: z.coerce
    .number()
    .positive({ message: "El monto debe ser un número positivo." }),
});

type SaldoFavorFormValues = z.infer<typeof saldoFavorSchema>;

export default function ImpuestosFavorPage() {
  const { allSaldoFavor, addSaldoFavor, updateSaldoFavor } = useFiscalData();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<SaldoFavor | null>(null);

  const form = useForm<SaldoFavorFormValues>({
    resolver: zodResolver(saldoFavorSchema),
    defaultValues: {
      declarationNumber: "",
      filingDate: "",
      period: "",
      originalAmount: undefined,
    },
  });

  useEffect(() => {
    if (isDialogOpen) {
      if (editingRecord) {
        form.reset({
          filingDate: editingRecord.filingDate,
          declarationNumber: editingRecord.declarationNumber,
          period: editingRecord.period,
          originalAmount: editingRecord.originalAmount,
        });
      } else {
        form.reset({
          declarationNumber: "",
          filingDate: "",
          period: "",
          originalAmount: undefined,
        });
      }
    }
  }, [editingRecord, isDialogOpen, form]);

  function onSubmit(data: SaldoFavorFormValues) {
    if (editingRecord) {
      updateSaldoFavor({ ...editingRecord, ...data });
    } else {
      addSaldoFavor(data);
    }
    form.reset();
    setEditingRecord(null);
    setIsDialogOpen(false);
  }

  const handleEditClick = (record: SaldoFavor) => {
    setEditingRecord(record);
    setIsDialogOpen(true);
  };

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
            <Button onClick={() => setEditingRecord(null)}>
              <PlusCircle className="mr-2 h-4 w-4" />
              Agregar Saldo a Favor
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-[425px]">
            <DialogHeader>
              <DialogTitle>
                {editingRecord ? "Editar" : "Registrar Nuevo"} Saldo a Favor
              </DialogTitle>
              <DialogDescription>
                Completa el formulario para{" "}
                {editingRecord ? "actualizar" : "añadir"} un nuevo registro.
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
                      <FormControl>
                        <Input placeholder="Ej. 2025-05" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="filingDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Fecha de Presentación</FormLabel>
                      <FormControl>
                        <Input placeholder="Ej. 2025-06-15" {...field} />
                      </FormControl>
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
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right">Monto Original</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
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
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleEditClick(item)}
                        >
                          <Pencil className="h-4 w-4" />
                          <span className="sr-only">Editar</span>
                        </Button>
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
