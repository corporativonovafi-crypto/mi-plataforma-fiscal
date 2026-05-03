"use client";

import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { PlusCircle, Pencil, Trash2, ClipboardList } from "lucide-react";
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
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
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
import { type SaldoFavor, type SaldoFavorApplication } from "@/lib/fiscal-data";
import { useToast } from "@/hooks/use-toast";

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

const applySaldoSchema = z.object({
  periodoAplicacion: z.string().min(1, "El periodo es requerido."),
  montoAplicar: z.coerce
    .number()
    .positive({ message: "El monto debe ser positivo." }),
});

type SaldoFavorFormValues = z.infer<typeof saldoFavorSchema>;
type ApplySaldoFormValues = z.infer<typeof applySaldoSchema>;

export default function ImpuestosFavorPage() {
  const {
    allSaldoFavor,
    addSaldoFavor,
    updateSaldoFavor,
    applyToSaldoFavor,
    deleteSaldoFavor,
    deleteSaldoFavorApplication,
  } = useFiscalData();
  const { toast } = useToast();

  const [isAddEditDialogOpen, setIsAddEditDialogOpen] = useState(false);
  const [isManageDialogOpen, setIsManageDialogOpen] = useState(false);
  
  const [editingRecord, setEditingRecord] = useState<SaldoFavor | null>(null);
  const [managingRecord, setManagingRecord] = useState<SaldoFavor | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<SaldoFavor | null>(null);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);

  const form = useForm<SaldoFavorFormValues>({
    resolver: zodResolver(saldoFavorSchema),
    defaultValues: {
      declarationNumber: "",
      filingDate: "",
      period: "",
      originalAmount: undefined,
    },
  });

  const applyForm = useForm<ApplySaldoFormValues>({
    resolver: zodResolver(applySaldoSchema),
    defaultValues: { periodoAplicacion: "", montoAplicar: undefined },
  });

  useEffect(() => {
    if (!isAddEditDialogOpen) {
      setEditingRecord(null);
      form.reset();
    } else {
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
  }, [editingRecord, isAddEditDialogOpen, form]);

  useEffect(() => {
    if (!isManageDialogOpen) {
      setManagingRecord(null);
      applyForm.reset();
    }
  }, [isManageDialogOpen, applyForm]);

  function onAddEditSubmit(data: SaldoFavorFormValues) {
    if (editingRecord) {
      if (
        editingRecord.applications.length > 0 &&
        data.originalAmount !== editingRecord.originalAmount
      ) {
        form.setError("originalAmount", { type: "manual", message: "No se puede editar el monto si ya tiene aplicaciones." });
        return;
      }
      const appliedAmount = editingRecord.originalAmount - editingRecord.remainingAmount;
      const newRemainingAmount = data.originalAmount - appliedAmount;
      
      if (newRemainingAmount < -0.001) { // Allow for floating point inaccuracies
          form.setError("originalAmount", { type: "manual", message: "El monto original no puede ser menor que el total ya aplicado." });
          return;
      }

      updateSaldoFavor({ ...editingRecord, ...data, remainingAmount: newRemainingAmount });
      toast({ title: "Registro actualizado", description: "El saldo a favor ha sido modificado." });
    } else {
      addSaldoFavor(data);
      toast({ title: "Registro guardado", description: "El nuevo saldo a favor ha sido añadido." });
    }
    
    setIsAddEditDialogOpen(false);
  }

  function onApplySubmit(data: ApplySaldoFormValues) {
    if (!managingRecord) return;

    if (data.montoAplicar > managingRecord.remainingAmount) {
      applyForm.setError("montoAplicar", {
        type: "manual",
        message: "El monto no puede ser mayor al saldo remanente.",
      });
      return;
    }

    applyToSaldoFavor(
      managingRecord.id,
      data.periodoAplicacion,
      data.montoAplicar
    );
    applyForm.reset();
    // Keep dialog open to see the result
  }
  
  const handleDeleteRequest = (record: SaldoFavor) => {
    if (record.applications.length > 0) {
      toast({
        title: "Acción no permitida",
        description: "No se puede borrar un saldo que ya tiene aplicaciones.",
        variant: "destructive",
      });
      return;
    }
    setDeleteTarget(record);
    setIsDeleteConfirmOpen(true);
  };

  const handleConfirmDelete = () => {
    if (deleteTarget) {
      deleteSaldoFavor(deleteTarget.id);
      toast({ title: "Registro eliminado", description: "El saldo a favor ha sido borrado." });
      setIsDeleteConfirmOpen(false);
      setDeleteTarget(null);
    }
  };

  const handleEditClick = (record: SaldoFavor) => {
    setEditingRecord(record);
    setIsAddEditDialogOpen(true);
  };

  const handleManageClick = (record: SaldoFavor) => {
    setManagingRecord(record);
    setIsManageDialogOpen(true);
  };
  
  const handleDeleteApplication = (app: SaldoFavorApplication) => {
      if (managingRecord) {
          deleteSaldoFavorApplication(managingRecord.id, app.id);
          toast({ title: "Aplicación eliminada" });
      }
  };


  const getStatusVariant = (status: SaldoFavor["status"]) => {
    switch (status) {
      case "Recuperado":
        return "default";
      case "Parcialmente Aplicado":
        return "secondary";
      case "Pendiente":
        return "outline";
      default:
        return "secondary";
    }
  };

  const totalPending = allSaldoFavor.reduce(
    (sum, item) => sum + (item.remainingAmount || 0),
    0
  );

  return (
    <div>
      <div className="flex flex-col md:flex-row md:items-center md:justify-between">
        <PageHeader
          title="Impuestos a Favor"
          description="Consulta y registra tu saldo a favor acumulado y su historial."
        />
        <Dialog open={isAddEditDialogOpen} onOpenChange={setIsAddEditDialogOpen}>
          <DialogTrigger asChild>
            <Button onClick={() => setEditingRecord(null)}>
              <PlusCircle className="mr-2 h-4 w-4" />
              Agregar Saldo a Favor
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-md">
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
                onSubmit={form.handleSubmit(onAddEditSubmit)}
                className="space-y-4 py-4"
              >
                <FormField
                  control={form.control} name="period"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Periodo (Mes / Ejercicio)</FormLabel>
                      <FormControl><Input placeholder="Ej. 2025-05" {...field} /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control} name="filingDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Fecha de Presentación</FormLabel>
                      <FormControl><Input type="date" {...field} /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control} name="declarationNumber"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Número de Declaración</FormLabel>
                      <FormControl><Input placeholder="Ej. 123456789" {...field} /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control} name="originalAmount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Monto Original del Saldo a Favor</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          placeholder="Ej. 1500.00"
                          {...field}
                          value={field.value ?? ""}
                          disabled={!!editingRecord && editingRecord.applications.length > 0}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <DialogFooter>
                  <Button type="submit">Guardar Cambios</Button>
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
            <CardDescription>Este es el monto total que tienes a favor ante el SAT.</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-4xl font-bold text-primary">${(totalPending || 0).toFixed(2)}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Historial de Saldos a Favor</CardTitle>
            <CardDescription>Detalle de los saldos a favor generados y su estado de aplicación.</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Periodo Origen</TableHead>
                  <TableHead>No. Declaración</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right">Monto Original</TableHead>
                  <TableHead className="text-right">Monto Remanente</TableHead>
                  <TableHead className="text-center">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {allSaldoFavor.length > 0 ? (
                  allSaldoFavor.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="font-medium">{item.period.replace("-", "/")}</TableCell>
                      <TableCell>{item.declarationNumber}</TableCell>
                      <TableCell>
                        <Badge variant={getStatusVariant(item.status)} className={item.status === "Recuperado" ? "bg-green-100 text-green-800" : ""}>
                          {item.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">${(item.originalAmount || 0).toFixed(2)}</TableCell>
                      <TableCell className="text-right font-medium">${(item.remainingAmount || 0).toFixed(2)}</TableCell>
                      <TableCell className="text-center flex items-center justify-center gap-1">
                        <Button variant="outline" size="sm" onClick={() => handleManageClick(item)}>
                          <ClipboardList className="mr-2 h-4 w-4" /> Gestionar
                        </Button>
                        <TooltipProvider>
                           <Tooltip>
                            <TooltipTrigger asChild>
                               <span tabIndex={0}>
                                  <Button variant="ghost" size="icon" onClick={() => handleDeleteRequest(item)} disabled={item.applications.length > 0}>
                                      <Trash2 className="h-4 w-4" />
                                      <span className="sr-only">Borrar</span>
                                  </Button>
                               </span>
                            </TooltipTrigger>
                            {item.applications.length > 0 && (
                               <TooltipContent><p>No se puede borrar si tiene aplicaciones.</p></TooltipContent>
                            )}
                           </Tooltip>
                        </TooltipProvider>
                        <Button variant="ghost" size="icon" onClick={() => handleEditClick(item)}>
                          <Pencil className="h-4 w-4" />
                          <span className="sr-only">Editar</span>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center h-24">No hay saldos a favor registrados.</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      <Dialog open={isManageDialogOpen} onOpenChange={setIsManageDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Gestionar Saldo a Favor</DialogTitle>
            <DialogDescription>
              Aplica tu saldo o consulta su historial. Saldo remanente:{" "}
              <span className="font-bold text-primary">${(managingRecord?.remainingAmount || 0).toFixed(2)}</span>
            </DialogDescription>
          </DialogHeader>
          {managingRecord && managingRecord.applications.length > 0 && (
            <div className="space-y-2 py-2">
              <h4 className="text-sm font-medium">Aplicaciones Anteriores</h4>
              <div className="max-h-32 overflow-y-auto rounded-md border text-sm">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Periodo</TableHead>
                      <TableHead className="text-right">Monto</TableHead>
                      <TableHead className="text-right">Acción</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {managingRecord.applications.map((app) => (
                      <TableRow key={app.id}>
                        <TableCell>{app.period}</TableCell>
                        <TableCell className="text-right">${app.amount.toFixed(2)}</TableCell>
                        <TableCell className="text-right">
                            <Button variant="ghost" size="icon" className="h-6 w-6 text-muted-foreground hover:text-destructive" onClick={() => handleDeleteApplication(app)}>
                                <Trash2 className="h-3 w-3" />
                            </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
          <Form {...applyForm}>
            <form onSubmit={applyForm.handleSubmit(onApplySubmit)} className="space-y-4 pt-2">
              <fieldset disabled={(managingRecord?.remainingAmount || 0) < 0.01}>
                  <FormField
                    control={applyForm.control} name="periodoAplicacion"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Periodo de Aplicación (Mes / Ejercicio)</FormLabel>
                        <FormControl><Input placeholder="Ej. 2025-07" {...field} /></FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={applyForm.control} name="montoAplicar"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Monto a Aplicar</FormLabel>
                        <FormControl><Input type="number" placeholder="Ej. 500.00" {...field} value={field.value ?? ""} /></FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <DialogFooter className="mt-4">
                    <Button type="submit">Agregar Aplicación</Button>
                  </DialogFooter>
              </fieldset>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
      
      <AlertDialog open={isDeleteConfirmOpen} onOpenChange={setIsDeleteConfirmOpen}>
        <AlertDialogContent>
            <AlertDialogHeader>
                <AlertDialogTitle>¿Estás seguro?</AlertDialogTitle>
                <AlertDialogDescription>
                    Esta acción no se puede deshacer. Se borrará permanentemente el registro de saldo a favor.
                </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
                <AlertDialogCancel onClick={() => setDeleteTarget(null)}>Cancelar</AlertDialogCancel>
                <AlertDialogAction onClick={handleConfirmDelete}>Confirmar</AlertDialogAction>
            </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
