"use client";

import { useState } from "react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CheckCircle2, Loader2, Plus, Trash2, Send } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useFiscalData } from "@/context/fiscal-context";
import {
  usosCFDI,
  regimenesFiscales,
  formasDePago,
  metodosDePago,
  clavesUnidad,
  clavesProductos
} from "@/lib/sat-catalogs";

interface Concepto {
  id: string;
  claveProd: string;
  cantidad: number;
  claveUnidad: string;
  descripcion: string;
  valorUnitario: number;
  ivaRetenido: boolean;
  isrRetenido: boolean;
}

export default function EmisionFacturasPage() {
  const { toast } = useToast();
  const { fiscalData, updateFiscalData } = useFiscalData();

  // Modal State
  const [isSimulating, setIsSimulating] = useState(false);
  const [simulationStep, setSimulationStep] = useState<0 | 1 | 2 | 3>(0);
  // 0: idle, 1: validando, 2: PAC, 3: success

  // Emisor (Read-only for now)
  const emisorRfc = "DEMO123456789";
  const emisorNombre = "MI EMPRESA DEMO SA DE CV";

  // Form State
  const [receptorRfc, setReceptorRfc] = useState("");
  const [receptorNombre, setReceptorNombre] = useState("");
  const [receptorCP, setReceptorCP] = useState("");
  const [regimenReceptor, setRegimenReceptor] = useState("");
  const [usoCfdi, setUsoCfdi] = useState("");
  
  const [formaPago, setFormaPago] = useState("");
  const [metodoPago, setMetodoPago] = useState("");

  const [conceptos, setConceptos] = useState<Concepto[]>([
    {
      id: "1",
      claveProd: "84111506",
      cantidad: 1,
      claveUnidad: "E48",
      descripcion: "Servicios profesionales",
      valorUnitario: 0,
      ivaRetenido: false,
      isrRetenido: false,
    }
  ]);

  const handleAddConcepto = () => {
    setConceptos([
      ...conceptos,
      {
        id: Math.random().toString(),
        claveProd: "01010101",
        cantidad: 1,
        claveUnidad: "H87",
        descripcion: "",
        valorUnitario: 0,
        ivaRetenido: false,
        isrRetenido: false,
      }
    ]);
  };

  const handleEliminarConcepto = (id: string) => {
    if (conceptos.length === 1) return;
    setConceptos(conceptos.filter(c => c.id !== id));
  };

  const updateConcept = (id: string, field: keyof Concepto, value: any) => {
    setConceptos(conceptos.map(c => c.id === id ? { ...c, [field]: value } : c));
  };


  // Cálculos dinámicos
  const subtotal = conceptos.reduce((sum, c) => sum + (c.cantidad * c.valorUnitario), 0);
  const ivaTrasladado = subtotal * 0.16; // Asumimos 16% fijo por simplicidad
  
  const isrRetenido = conceptos.reduce((sum, c) => sum + (c.isrRetenido ? (c.cantidad * c.valorUnitario * 0.0125) : 0), 0); // Asumiendo retención RESICO 1.25%
  const ivaRetenido = conceptos.reduce((sum, c) => sum + (c.ivaRetenido ? (c.cantidad * c.valorUnitario * 0.10666) : 0), 0); // Dos terceras partes del IVA aprox

  const total = subtotal + ivaTrasladado - isrRetenido - ivaRetenido;

  const handleTimbrar = async () => {
    if (!receptorRfc || !receptorNombre || !usoCfdi || !formaPago || !metodoPago) {
      toast({ title: "Datos Incompletos", description: "Llena todos los campos del receptor y método de pago.", variant: "destructive" });
      return;
    }

    if (subtotal <= 0) {
      toast({ title: "Factura en Cero", description: "Los conceptos deben tener un valor mayor a cero.", variant: "destructive" });
      return;
    }

    setIsSimulating(true);
    setSimulationStep(1);
    await new Promise(r => setTimeout(r, 2000));
    setSimulationStep(2);
    await new Promise(r => setTimeout(r, 2500));
    setSimulationStep(3);

    // Inyectar en Papeles de Trabajo (Ingreso en el mes actual)
    const today = new Date();
    const currentPeriod = `${today.getFullYear()}-${(today.getMonth() + 1).toString().padStart(2, '0')}`;
    const dateStr = today.toISOString().split("T")[0];

    const conceptsDesc = conceptos.map(c => c.descripcion).join(' / ');

    const fakeInvoice = {
      id: `sim-emit-${Math.random()}`,
      emitterRfc: emisorRfc,
      emitterName: emisorNombre,
      receiverRfc: receptorRfc.toUpperCase(),
      date: dateStr,
      subtotal,
      discount: 0,
      iva: ivaTrasladado,
      ieps: 0,
      isrRetained: isrRetenido,
      ivaRetained: ivaRetenido,
      total,
      type: "Ingreso" as const,
      concept: conceptsDesc || "Servicios",
      invoiceType: "I",
      paymentMethod: metodoPago.split(' ')[0], // PUE or PPD
    };

    const updatedFiscalData = fiscalData.map(month => {
      if (month.period === currentPeriod) {
        return {
          ...month,
          invoices: [...month.invoices, fakeInvoice],
          totalIncome: month.totalIncome + subtotal,
          ivaTrasladado: month.ivaTrasladado + ivaTrasladado,
          isrRetenido: month.isrRetenido + isrRetenido,
          ivaRetenido: month.ivaRetenido + ivaRetenido,
        };
      }
      return month;
    });

    updateFiscalData(updatedFiscalData);
  };

  const resetForm = () => {
      setIsSimulating(false);
      setSimulationStep(0);
      setReceptorRfc("");
      setReceptorNombre("");
      setReceptorCP("");
      setRegimenReceptor("");
      setUsoCfdi("");
      setFormaPago("");
      setMetodoPago("");
      setConceptos([
        {
          id: "1",
          claveProd: "84111506",
          cantidad: 1,
          claveUnidad: "E48",
          descripcion: "Servicios profesionales",
          valorUnitario: 0,
          ivaRetenido: false,
          isrRetenido: false,
        }
      ]);
  }

  return (
    <div className="space-y-6 pb-20">
      <PageHeader
        title="Emisión de Facturas (CFDI 4.0)"
        description="Genera, previsualiza y timbra facturas directamente conectadas a tu sistema de impuestos."
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Form */}
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>1. Datos del Receptor (Cliente)</CardTitle>
              <CardDescription>Asegúrate de mapear exactamente con la Constancia de Situación Fiscal.</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>RFC del Cliente</Label>
                <Input placeholder="XAXX010101000" value={receptorRfc} onChange={e => setReceptorRfc(e.target.value)} className="uppercase" />
              </div>
              <div className="space-y-2">
                <Label>Nombre o Razón Social</Label>
                <Input placeholder="PÚBLICO EN GENERAL" value={receptorNombre} onChange={e => setReceptorNombre(e.target.value.toUpperCase())} />
              </div>
              <div className="space-y-2">
                <Label>Código Postal Fiscal</Label>
                <Input placeholder="00000" maxLength={5} value={receptorCP} onChange={e => setReceptorCP(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Régimen Fiscal (Receptor)</Label>
                <Select value={regimenReceptor} onValueChange={setRegimenReceptor}>
                  <SelectTrigger><SelectValue placeholder="Selecciona" /></SelectTrigger>
                  <SelectContent>
                    {regimenesFiscales.map(r => <SelectItem key={r.id} value={r.id}>{r.description}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2 md:col-span-2">
                <Label>Uso de CFDI</Label>
                <Select value={usoCfdi} onValueChange={setUsoCfdi}>
                  <SelectTrigger><SelectValue placeholder="Ej. G03 - Gastos en general" /></SelectTrigger>
                  <SelectContent>
                    {usosCFDI.map(u => <SelectItem key={u.id} value={u.id}>{u.description}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>2. Conceptos de Pago</CardTitle>
              <CardDescription>Servicios o productos amparados por esta factura.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="border rounded-md overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="min-w-[150px]">Producto/Servicio</TableHead>
                      <TableHead>Cant.</TableHead>
                      <TableHead className="min-w-[150px]">Descripción</TableHead>
                      <TableHead>Precio Unit.</TableHead>
                      <TableHead className="w-[50px]"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {conceptos.map((concepto) => (
                      <TableRow key={concepto.id}>
                        <TableCell>
                           <Select value={concepto.claveProd} onValueChange={val => updateConcept(concepto.id, 'claveProd', val)}>
                              <SelectTrigger><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {clavesProductos.map(p => <SelectItem key={p.id} value={p.id}>{p.description}</SelectItem>)}
                              </SelectContent>
                           </Select>
                        </TableCell>
                        <TableCell>
                          <Input type="number" min={1} value={concepto.cantidad} onChange={e => updateConcept(concepto.id, 'cantidad', parseFloat(e.target.value) || 0)} />
                        </TableCell>
                        <TableCell>
                          <Input placeholder="Descripción detallada..." value={concepto.descripcion} onChange={e => updateConcept(concepto.id, 'descripcion', e.target.value)} />
                        </TableCell>
                        <TableCell>
                          <Input type="number" step="0.01" value={concepto.valorUnitario || ''} onChange={e => updateConcept(concepto.id, 'valorUnitario', parseFloat(e.target.value) || 0)} />
                        </TableCell>
                        <TableCell>
                          <Button variant="ghost" size="icon" onClick={() => handleEliminarConcepto(concepto.id)} disabled={conceptos.length === 1}>
                             <Trash2 className="h-4 w-4 text-muted-foreground hover:text-red-500" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Button variant="outline" size="sm" onClick={handleAddConcepto}><Plus className="h-4 w-4 mr-2" /> Agregar Concepto</Button>
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Totals & Submission */}
        <div className="space-y-6">
           <Card>
            <CardHeader>
              <CardTitle>3. Método y Forma</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>Método de Pago</Label>
                <Select value={metodoPago} onValueChange={setMetodoPago}>
                  <SelectTrigger><SelectValue placeholder="PUE o PPD" /></SelectTrigger>
                  <SelectContent>
                    {metodosDePago.map(m => <SelectItem key={m.id} value={m.id}>{m.description}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Forma de Pago</Label>
                <Select value={formaPago} onValueChange={setFormaPago}>
                  <SelectTrigger><SelectValue placeholder="Selecciona" /></SelectTrigger>
                  <SelectContent>
                    {formasDePago.map(f => <SelectItem key={f.id} value={f.id}>{f.description}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
           </Card>

           <Card className="border-primary/50 bg-primary/5">
             <CardHeader className="pb-4">
               <CardTitle>Resumen Final</CardTitle>
             </CardHeader>
             <CardContent className="space-y-2">
               <div className="flex justify-between text-sm">
                 <span className="text-muted-foreground">Subtotal:</span>
                 <span className="font-medium">${subtotal.toLocaleString('es-MX', {minimumFractionDigits:2})}</span>
               </div>
               <div className="flex justify-between text-sm">
                 <span className="text-muted-foreground">IVA (16%):</span>
                 <span className="font-medium">${ivaTrasladado.toLocaleString('es-MX', {minimumFractionDigits:2})}</span>
               </div>
               <div className="flex justify-between text-sm text-red-500">
                 <span className="">Retención ISR (Simulado):</span>
                 <span className="font-medium">-${isrRetenido.toLocaleString('es-MX', {minimumFractionDigits:2})}</span>
               </div>
                <div className="flex justify-between text-sm text-red-500">
                 <span className="">Retención IVA (Simulado):</span>
                 <span className="font-medium">-${ivaRetenido.toLocaleString('es-MX', {minimumFractionDigits:2})}</span>
               </div>
               
               <div className="my-2 border-t border-border" />
               <div className="flex justify-between text-lg font-bold">
                 <span>TOTAL:</span>
                 <span className="text-primary">${total.toLocaleString('es-MX', {minimumFractionDigits:2})}</span>
               </div>
             </CardContent>
             <div className="p-4 pt-0">
               <Button className="w-full" size="lg" onClick={handleTimbrar}>
                  <Send className="mr-2 h-4 w-4" /> Timbrar Factura
               </Button>
             </div>
           </Card>
        </div>
      </div>

      <Dialog open={isSimulating} onOpenChange={(open) => { if(!open && simulationStep === 3) resetForm(); }}>
        <DialogContent className="sm:max-w-md [&>button]:hidden">
           <DialogHeader>
               <DialogTitle className="text-center">{simulationStep === 3 ? "Timbrado Exitoso" : "Procesando CFDI..."}</DialogTitle>
           </DialogHeader>
           
           <div className="flex flex-col items-center justify-center py-8 space-y-4">
             {simulationStep === 1 && (
               <>
                 <Loader2 className="h-12 w-12 text-primary animate-spin" />
                 <p className="font-medium mt-4">Validando estructura CFDI 4.0...</p>
                 <p className="text-sm text-muted-foreground text-center">Revisando RFC, Código Postal y concordancia de régimen fiscal.</p>
               </>
             )}
             {simulationStep === 2 && (
               <>
                 <Loader2 className="h-12 w-12 text-blue-500 animate-spin" />
                 <p className="font-medium mt-4">Conectando con PAC...</p>
                 <p className="text-sm text-muted-foreground text-center">Generando Cadena Original y solicitando Sello Digital del SAT.</p>
               </>
             )}
             {simulationStep === 3 && (
               <>
                 <div className="h-16 w-16 rounded-full bg-green-100 flex items-center justify-center animate-in zoom-in">
                   <CheckCircle2 className="h-10 w-10 text-green-600" />
                 </div>
                 <p className="font-bold text-lg text-green-700 mt-4">¡Factura Timbrada con Éxito!</p>
                 <p className="text-sm text-muted-foreground text-center">
                   El folio fiscal (UUID) ha sido asignado. <br/><br/>
                   Esta factura ya se ha auto-registrado en tus "Papeles de Trabajo" como Ingreso del mes actual.
                 </p>
                 <Button className="mt-6 w-full" onClick={resetForm}>Entendido, Nueva Factura</Button>
               </>
             )}
           </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
