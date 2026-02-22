"use client";

import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Info } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const invoiceSchema = z.object({
  subtotal: z.coerce.number().min(0, "El subtotal no puede ser negativo."),
  iva: z.coerce.number().min(0),
  applyIsrRetention: z.boolean(),
  isrRetention: z.coerce.number().min(0),
});

type InvoiceFormValues = z.infer<typeof invoiceSchema>;

export default function SimuladorPage() {
  const [total, setTotal] = useState(0);

  const form = useForm<InvoiceFormValues>({
    resolver: zodResolver(invoiceSchema),
    defaultValues: {
      subtotal: 0,
      iva: 16,
      applyIsrRetention: false,
      isrRetention: 1.25,
    },
  });

  const { watch, setValue } = form;
  const values = watch();

  useEffect(() => {
    const sub = values.subtotal || 0;
    const ivaPercentage = values.iva || 0;
    const isrRetentionPercentage = values.applyIsrRetention
      ? values.isrRetention || 0
      : 0;

    const ivaAmount = sub * (ivaPercentage / 100);
    const isrRetentionAmount = sub * (isrRetentionPercentage / 100);

    const calculatedTotal = sub + ivaAmount - isrRetentionAmount;
    setTotal(calculatedTotal);
  }, [values]);

  const onReset = () => {
    form.reset();
  };

  return (
    <TooltipProvider>
      <PageHeader
        title="Simulador de Facturación"
        description="Calcula el total de una factura aplicando impuestos y retenciones."
      />
      <div className="grid gap-8 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Captura de Datos</CardTitle>
          </CardHeader>
          <Form {...form}>
            <form>
              <CardContent className="space-y-6">
                <FormField
                  control={form.control}
                  name="subtotal"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Subtotal</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          placeholder="0.00"
                          {...field}
                          onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="iva"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>IVA (%)</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          placeholder="16"
                          {...field}
                          onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <div className="space-y-4">
                  <FormField
                    control={form.control}
                    name="applyIsrRetention"
                    render={({ field }) => (
                      <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3 shadow-sm">
                        <div className="space-y-0.5">
                          <FormLabel>Aplicar Retención de ISR</FormLabel>
                        </div>
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                  {values.applyIsrRetention && (
                    <FormField
                      control={form.control}
                      name="isrRetention"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Retención ISR (%)</FormLabel>
                          <FormControl>
                            <Input
                              type="number"
                              placeholder="1.25"
                              {...field}
                              onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                </div>
              </CardContent>
              <CardFooter>
                <Button type="button" variant="outline" onClick={onReset}>
                  Limpiar
                </Button>
              </CardFooter>
            </form>
          </Form>
        </Card>
        <Card className="bg-muted/30">
          <CardHeader>
            <CardTitle>Resultado</CardTitle>
            <CardDescription>
              Total de la factura calculado automáticamente.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="flex justify-between">
              <span>Subtotal:</span>
              <span>{`$${values.subtotal.toFixed(2)}`}</span>
            </div>
            <div className="flex justify-between">
              <span>+ IVA ({values.iva}%):</span>
              <span>{`$${(values.subtotal * (values.iva / 100)).toFixed(2)}`}</span>
            </div>
            {values.applyIsrRetention && (
              <div className="flex justify-between">
                <span>- Retención ISR ({values.isrRetention}%):</span>
                <span>{`-$${(
                  values.subtotal *
                  (values.isrRetention / 100)
                ).toFixed(2)}`}</span>
              </div>
            )}
            <div className="h-px bg-border my-2"></div>
            <div className="flex justify-between font-bold text-lg">
              <span>Total:</span>
              <span>{`$${total.toFixed(2)}`}</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </TooltipProvider>
  );
}
