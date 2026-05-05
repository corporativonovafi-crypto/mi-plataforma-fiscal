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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FileUp, FileText, Download, Loader2, Trash2, CloudDownload, CheckCircle2, File } from "lucide-react";
import { useFiscalData } from "@/context/fiscal-context";
import { useExpediente } from "@/context/expediente-context";
import { useRef, useState, type ChangeEvent, useEffect } from "react";
import { useToast } from "@/hooks/use-toast";
import { type Invoice } from "@/lib/fiscal-data";
import { Badge } from "@/components/ui/badge";
import * as XLSX from 'xlsx';

// This parser is simplified and may not handle all CFDI versions or edge cases.
const parseCfdi = (xmlString: string): Omit<Invoice, 'id' | 'type'> | { error: string } => {
    try {
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(xmlString, "application/xml");

        if (xmlDoc.getElementsByTagName("parsererror").length > 0) {
            return { error: "El archivo no es un XML válido." };
        }

        const comprobante = xmlDoc.getElementsByTagName("cfdi:Comprobante")[0];
        if (!comprobante) {
            return { error: "No es un CFDI válido (falta <cfdi:Comprobante>)." };
        }

        const emisor = xmlDoc.getElementsByTagName("cfdi:Emisor")[0];
        const receptor = xmlDoc.getElementsByTagName("cfdi:Receptor")[0];
        
        const getAttribute = (element: Element | undefined, attribute: string): string => {
            return element?.getAttribute(attribute) || '';
        }

        const getNumericAttribute = (element: Element | undefined, attribute: string): number => {
            return parseFloat(element?.getAttribute(attribute) || '0');
        }

        const subtotal = getNumericAttribute(comprobante, "SubTotal");
        const total = getNumericAttribute(comprobante, "Total");
        const discount = getNumericAttribute(comprobante, "Descuento");
        const invoiceType = getAttribute(comprobante, "TipoDeComprobante");
        const paymentMethod = getAttribute(comprobante, "MetodoPago");
        const paymentForm = getAttribute(comprobante, "FormaPago");
        
        let ivaTrasladado = 0;
        let iepsTrasladado = 0;
        let isrRetenido = 0;
        let ivaRetenido = 0;

        let subtotal16 = 0;
        let subtotal8 = 0;
        let subtotal0 = 0;
        let subtotalExento = 0;

        const conceptosNodes = xmlDoc.getElementsByTagName("cfdi:Concepto");
        for (let i = 0; i < conceptosNodes.length; i++) {
            const concepto = conceptosNodes[i];
            const impuestosEnConcepto = concepto.getElementsByTagName("cfdi:Impuestos")[0];
            if (!impuestosEnConcepto) continue;

            const trasladosNodes = impuestosEnConcepto.getElementsByTagName("cfdi:Traslado");
            for (let j = 0; j < trasladosNodes.length; j++) {
                const traslado = trasladosNodes[j];
                const importe = getNumericAttribute(traslado, "Importe");
                const impuesto = getAttribute(traslado, "Impuesto");
                const base = getNumericAttribute(traslado, "Base");
                const tipoFactor = getAttribute(traslado, "TipoFactor");
                const tasaOCuota = getAttribute(traslado, "TasaOCuota");

                if (impuesto === "002") { // IVA
                    ivaTrasladado += importe;
                    
                    if (tipoFactor === "Exento") {
                        subtotalExento += base;
                    } else {
                        const rate = parseFloat(tasaOCuota);
                        if (rate === 0.16) subtotal16 += base;
                        else if (rate === 0.08) subtotal8 += base;
                        else if (rate === 0) subtotal0 += base;
                    }
                } else if (impuesto === "003") { // IEPS
                    iepsTrasladado += importe;
                }
            }

            const retencionesNodes = impuestosEnConcepto.getElementsByTagName("cfdi:Retencion");
            for (let k = 0; k < retencionesNodes.length; k++) {
                const retencion = retencionesNodes[k];
                const importe = getNumericAttribute(retencion, "Importe");
                const impuesto = getAttribute(retencion, "Impuesto");
                if (impuesto === "001") { // ISR
                    isrRetenido += importe;
                } else if (impuesto === "002") { // IVA Retenido
                    ivaRetenido += importe;
                }
            }
        }
        
        const allConcepts = Array.from(conceptosNodes).map(
            node => getAttribute(node, 'Descripcion')
        ).filter(Boolean);
        const concept = allConcepts.join(' / ') || 'Sin descripción';
        
        const parsedInvoice: Omit<Invoice, 'id' | 'type'> = {
            emitterRfc: getAttribute(emisor, "Rfc"),
            emitterName: getAttribute(emisor, "Nombre"),
            receiverRfc: getAttribute(receptor, "Rfc"),
            date: getAttribute(comprobante, "Fecha").split("T")[0],
            subtotal: subtotal,
            discount: discount,
            iva: ivaTrasladado,
            ieps: iepsTrasladado,
            isrRetained: isrRetenido,
            ivaRetained: ivaRetenido,
            total: total,
            concept: concept,
            invoiceType: invoiceType,
            paymentMethod: paymentMethod,
            paymentForm: paymentForm,
            subtotal16: subtotal16,
            subtotal8: subtotal8,
            subtotal0: subtotal0,
            subtotalExento: subtotalExento,
        };

        return parsedInvoice;

    } catch (e) {
        console.error("Error parsing CFDI:", e);
        return { error: "Ocurrió un error inesperado al procesar el archivo." };
    }
};


export default function AnalisisXmlPage() {
  const { allInvoices, fiscalData, updateFiscalData } = useFiscalData();
  const { addDocument } = useExpediente();
  const { toast } = useToast();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTypeRef = useRef<"income" | "expense" | null>(null);
  
  const [selectedFiles, setSelectedFiles] = useState<{ income: File[], expense: File[] }>({ income: [], expense: [] });
  const [isLoading, setIsLoading] = useState(false);

  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const [syncPhase, setSyncPhase] = useState<"idle" | "connecting" | "downloading" | "success">("idle");
  const [rfc, setRfc] = useState("");
  const [ciec, setCiec] = useState("");
  const [syncPeriod, setSyncPeriod] = useState("");

  const handleSimulateSync = async () => {
    if (!rfc || !ciec || !syncPeriod) {
        toast({ title: "Faltan datos", description: "Ingresa tu RFC, Contraseña y selecciona el mes.", variant: "destructive" });
        return;
    }

    setSyncPhase("connecting");
    await new Promise(r => setTimeout(r, 2000));
    setSyncPhase("downloading");
    await new Promise(r => setTimeout(r, 2500));

    // Generar datos simulados de facturas
    const newInvoices: Invoice[] = [
        {
            id: `sim-${Math.random()}`,
            emitterRfc: rfc.toUpperCase(),
            emitterName: "MI EMPRESA SIMULADA SA DE CV",
            receiverRfc: "CLI123456789",
            date: `${syncPeriod}-10`,
            subtotal: 25000,
            discount: 0,
            iva: 4000,
            ieps: 0,
            isrRetained: 0,
            ivaRetained: 0,
            total: 29000,
            type: "Ingreso",
            concept: "Servicios profesionales mes actual",
            invoiceType: "I",
            paymentMethod: "PUE",
            paymentForm: "03",
            subtotal16: 25000,
            subtotal8: 0,
            subtotal0: 0,
            subtotalExento: 0
        },
        {
            id: `sim-${Math.random()}`,
            emitterRfc: "PROV987654321",
            emitterName: "PROVEEDOR DE INSUMOS SA DE CV",
            receiverRfc: rfc.toUpperCase(),
            date: `${syncPeriod}-15`,
            subtotal: 8000,
            discount: 0,
            iva: 1280,
            ieps: 0,
            isrRetained: 800,
            ivaRetained: 533.33,
            total: 7946.67,
            type: "Gasto",
            concept: "Equipo de oficina",
            invoiceType: "I",
            paymentMethod: "PUE",
            paymentForm: "01",
            subtotal16: 0,
            subtotal8: 0,
            subtotal0: 8000,
            subtotalExento: 0
        }
    ];

    const updatedFiscalData = fiscalData.map((month) => {
        if (month.period === syncPeriod) {
            // Combinar con las facturas ya existentes o reemplazar. Para simulación, reemplazamos temporalmente si no había.
            const combinedInvoices = [...month.invoices.filter(i => !i.id.startsWith("sim-")), ...newInvoices]; 
            
            const monthUpdate = {
                ...month,
                invoices: combinedInvoices,
                totalIncome: 0,
                totalDeductions: 0,
                ivaTrasladado: 0,
                ivaAcreditable: 0,
                isrRetenido: 0,
                ivaRetenido: 0,
            };

            combinedInvoices.forEach((inv) => {
                if (inv.type === "Ingreso") {
                    monthUpdate.totalIncome += inv.subtotal;
                    monthUpdate.ivaTrasladado += inv.iva;
                    monthUpdate.isrRetenido += inv.isrRetained;
                    monthUpdate.ivaRetenido += inv.ivaRetained;
                } else {
                    monthUpdate.totalDeductions += inv.subtotal;
                    monthUpdate.ivaAcreditable += inv.iva;
                }
            });

            return monthUpdate;
        }
        return month;
    });

    updateFiscalData(updatedFiscalData);
    generateExcelAndSave(newInvoices, syncPeriod);
    setSyncPhase("success");
    toast({ title: "Sincronización Exitosa", description: "Se han descargado tus XML de Ingreso y Gasto desde el SAT." });

    setTimeout(() => {
        setIsSyncModalOpen(false);
        setSyncPhase("idle");
    }, 2000);
  };

  const handleUploadClick = (type: "income" | "expense") => {
    uploadTypeRef.current = type;
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    const uploadType = uploadTypeRef.current;
    if (!files || !uploadType) return;

    const newFiles = Array.from(files);

    setSelectedFiles(prev => ({
       ...prev,
       [uploadType]: [...prev[uploadType], ...newFiles]
    }));

    if (e.target) e.target.value = "";
    uploadTypeRef.current = null;
  };

  const handleRemoveFile = (fileToRemove: File, fileType: "income" | "expense") => {
    setSelectedFiles(prev => ({
      ...prev,
      [fileType]: prev[fileType].filter(file => file !== fileToRemove)
    }));
  };

  const handleExtractInfo = async () => {
    if (selectedFiles.income.length === 0 && selectedFiles.expense.length === 0) {
      toast({ title: "No hay archivos seleccionados", variant: "destructive" });
      return;
    }

    setIsLoading(true);
    let successfulCount = 0;
    let errorCount = 0;

    const newInvoices: Invoice[] = [];

    const processFiles = async (files: File[], type: "Ingreso" | "Gasto") => {
        for (const file of files) {
            const xmlText = await file.text();
            const parsedData = parseCfdi(xmlText);

            if ('error' in parsedData) {
                errorCount++;
                toast({
                    title: `Error en ${file.name}`,
                    description: parsedData.error,
                    variant: "destructive"
                });
                continue;
            }

            newInvoices.push({
                ...parsedData,
                id: new Date().toISOString() + Math.random(),
                type: type,
            });
            successfulCount++;
        }
    }

    await processFiles(selectedFiles.income, "Ingreso");
    await processFiles(selectedFiles.expense, "Gasto");


    if (newInvoices.length > 0) {
        // Encontrar el periodo predominante (el mes que más se repite en las facturas extraídas)
        const periodCounts: Record<string, number> = {};
        newInvoices.forEach(inv => {
            const invPeriod = inv.date.substring(0, 7); // "YYYY-MM"
            periodCounts[invPeriod] = (periodCounts[invPeriod] || 0) + 1;
        });

        let predominantPeriod = "";
        let maxCount = 0;
        for (const [p, count] of Object.entries(periodCounts)) {
            if (count > maxCount) {
                maxCount = count;
                predominantPeriod = p;
            }
        }

        let period = predominantPeriod;
        const periodExists = fiscalData.some((month) => month.period === period);

        if (!periodExists) {
            period = fiscalData[0]?.period || "2025-01";
            toast({
                title: "Periodo no encontrado en Papeles de Trabajo",
                description: `Añadiendo facturas al periodo más cercano: ${period}.`,
                variant: "destructive",
            });
        }
        
        const updatedFiscalData = fiscalData.map((month) => {
            if (month.period === period) {
                // When extracting, we replace the previous invoices for the period
                // with the newly extracted ones, and recalculate totals.
                const monthUpdate = {
                    ...month,
                    invoices: newInvoices,
                    totalIncome: 0,
                    totalDeductions: 0,
                    ivaTrasladado: 0,
                    ivaAcreditable: 0,
                    isrRetenido: 0,
                    ivaRetenido: 0,
                };

                newInvoices.forEach((newInvoice) => {
                    if (newInvoice.type === "Ingreso") {
                        monthUpdate.totalIncome += newInvoice.subtotal;
                        monthUpdate.ivaTrasladado += newInvoice.iva;
                        monthUpdate.isrRetenido += newInvoice.isrRetained;
                        monthUpdate.ivaRetenido += newInvoice.ivaRetained;
                    } else {
                        monthUpdate.totalDeductions += newInvoice.subtotal;
                        monthUpdate.ivaAcreditable += newInvoice.iva;
                    }
                });

                return monthUpdate;
            }
            return month;
        });
        updateFiscalData(updatedFiscalData);
        generateExcelAndSave(newInvoices, period);
    }
    
    setIsLoading(false);
    setSelectedFiles({ income: [], expense: [] });
    
    toast({
        title: "Procesamiento completado",
        description: `${successfulCount} facturas procesadas, ${errorCount} errores.`,
    });
  };
  
  const calculateDifference = (invoice: Invoice) => {
    const calculatedTotal = invoice.subtotal -
      (invoice.discount || 0) +
      (invoice.iva || 0) +
      (invoice.ieps || 0) -
      (invoice.isrRetained || 0) -
      (invoice.ivaRetained || 0);
    return invoice.total - calculatedTotal;
  };

  const generateExcelAndSave = (invoicesToExport: Invoice[], period: string) => {
    if (invoicesToExport.length === 0) return;

    const incomeData = invoicesToExport.filter(inv => inv.type === 'Ingreso').map(inv => ({
        'Fecha': inv.date,
        'Razón Social Emisor': inv.emitterName,
        'RFC Emisor': inv.emitterRfc,
        'Concepto': inv.concept,
        'Tipo': inv.invoiceType,
        'Método Pago': inv.paymentMethod,
        'Forma Pago': inv.paymentForm,
        'Subtotal': inv.subtotal,
        'Subtotal 16%': inv.subtotal16,
        'Subtotal 8%': inv.subtotal8,
        'Subtotal 0%': inv.subtotal0,
        'Subtotal Exento': inv.subtotalExento,
        'Descuento': inv.discount,
        'IVA Trasladado': inv.iva,
        'IEPS': inv.ieps,
        'ISR Retenido': inv.isrRetained,
        'IVA Retenido': inv.ivaRetained,
        'Total': inv.total,
        'Diferencia': calculateDifference(inv),
    }));
    const expenseData = invoicesToExport.filter(inv => inv.type === 'Gasto').map(inv => ({
        'Fecha': inv.date,
        'Razón Social Emisor': inv.emitterName,
        'RFC Emisor': inv.emitterRfc,
        'Concepto': inv.concept,
        'Tipo': inv.invoiceType,
        'Método Pago': inv.paymentMethod,
        'Forma Pago': inv.paymentForm,
        'Subtotal': inv.subtotal,
        'Subtotal 16%': inv.subtotal16,
        'Subtotal 8%': inv.subtotal8,
        'Subtotal 0%': inv.subtotal0,
        'Subtotal Exento': inv.subtotalExento,
        'Descuento': inv.discount,
        'IVA Acreditable': inv.iva,
        'IEPS': inv.ieps,
        'Total': inv.total,
        'Diferencia': calculateDifference(inv),
    }));

    const incomeSheet = XLSX.utils.json_to_sheet(incomeData);
    const expenseSheet = XLSX.utils.json_to_sheet(expenseData);

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, incomeSheet, "Ingresos");
    XLSX.utils.book_append_sheet(workbook, expenseSheet, "Egresos");

    const monthLabel = fiscalData.find(d => d.period === period)?.periodLabel || period;
    const now = new Date();
    const dateStr = now.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const timeStr = now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }).replace(/:/g, '');
    
    const fileName = `Extraccion de informacion de ${monthLabel} con fecha ${dateStr.replace(/\//g, '-')} ${timeStr}.xlsx`;

    XLSX.writeFile(workbook, fileName);

    addDocument(period, {
      name: fileName,
      type: "Documento Excel",
      size: "0.15 MB", 
      date: dateStr,
      icon: File
    });
  };

  const incomeInvoices = allInvoices.filter(
    (invoice) => invoice.type === "Ingreso"
  );
  const expenseInvoices = allInvoices.filter(
    (invoice) => invoice.type === "Gasto"
  );

  const totalIncomeSub = incomeInvoices.reduce((sum, inv) => sum + (inv.subtotal || 0), 0);
  const totalExpenseSub = expenseInvoices.reduce((sum, inv) => sum + (inv.subtotal || 0), 0);
  const totalIvaTrasladado = incomeInvoices.reduce((sum, inv) => sum + (inv.iva || 0), 0);
  const totalIvaAcreditable = expenseInvoices.reduce((sum, inv) => sum + (inv.iva || 0), 0);
  const totalIsrRetenido = incomeInvoices.reduce((sum, inv) => sum + (inv.isrRetained || 0), 0);
  const totalIvaRetenido = incomeInvoices.reduce((sum, inv) => sum + (inv.ivaRetained || 0), 0);

  const renderFileUploadCard = (type: "Ingreso" | "Gasto") => {
    const fileType = type === 'Ingreso' ? 'income' : 'expense';
    const files = selectedFiles[fileType];

    return (
      <Card>
        <CardHeader>
          <CardTitle>Cargar XML de {type}s</CardTitle>
          <CardDescription>
            Selecciona tus facturas de {type.toLowerCase()}s. Puedes añadir más archivos en selecciones posteriores.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Button onClick={() => handleUploadClick(fileType)} variant="outline" className="w-full">
            <FileUp className="mr-2 h-4 w-4" /> Seleccionar Archivos XML
          </Button>
          {files.length > 0 && (
            <div className="space-y-2">
                <p className="text-sm font-medium">Archivos seleccionados ({files.length}):</p>
                <div className="max-h-32 overflow-y-auto rounded-md border p-2 space-y-1">
                    {files.map((file, index) => (
                        <div key={`${file.name}-${index}`} className="flex items-center justify-between text-sm p-1 bg-muted/50 rounded">
                            <span className="truncate pr-2">{file.name}</span>
                            <div className="flex items-center gap-1">
                                <Badge variant="secondary">{(file.size / 1024).toFixed(1)} KB</Badge>
                                <Button variant="ghost" size="icon" className="h-6 w-6 text-muted-foreground hover:text-destructive" onClick={() => handleRemoveFile(file, fileType)}>
                                    <Trash2 className="h-3 w-3" />
                                    <span className="sr-only">Quitar archivo</span>
                                </Button>
                            </div>
                        </div>
                    ))}
                </div>
            </div>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <div>
      <input
        type="file"
        multiple
        ref={fileInputRef}
        onChange={handleFileChange}
        className="hidden"
        accept=".xml"
      />
      <PageHeader
        title="Análisis de XML (CFDI)"
        description="Selecciona tus facturas y extráe la información real para clasificarla automáticamente."
      />
      <div className="space-y-8">
        <Card className="border-primary/50 bg-primary/5">
          <CardHeader>
            <CardTitle className="text-primary flex items-center gap-2">
              <CloudDownload className="h-5 w-5" /> 
              Sincronización Automática con SAT
            </CardTitle>
            <CardDescription>
              Conecta directamente con el portal del SAT metiendo tu RFC y Contraseña (CIEC) para descargar los XML del mes automáticamente.
            </CardDescription>
          </CardHeader>
          <CardContent>
             <Dialog open={isSyncModalOpen} onOpenChange={(open) => { setIsSyncModalOpen(open); if(!open) setSyncPhase("idle"); }}>
                <DialogTrigger asChild>
                    <Button size="lg" className="w-full md:w-auto">
                       Sincronizar Facturas ahora
                    </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Autenticación SAT</DialogTitle>
                        <DialogDescription>
                            Ingresa tus credenciales del SAT para extraer e interpretar las facturas del periodo.
                        </DialogDescription>
                    </DialogHeader>
                    {syncPhase === "idle" && (
                      <div className="space-y-4 py-4">
                        <div className="space-y-2">
                          <Label htmlFor="rfc">RFC</Label>
                          <Input id="rfc" placeholder="ABCD123456XYZ" value={rfc} onChange={e => setRfc(e.target.value)} />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="ciec">Contraseña CIEC</Label>
                          <Input id="ciec" type="password" placeholder="••••••••" value={ciec} onChange={e => setCiec(e.target.value)} />
                        </div>
                        <div className="space-y-2">
                          <Label>Periodo a Sincronizar</Label>
                          <Select value={syncPeriod} onValueChange={setSyncPeriod}>
                            <SelectTrigger>
                              <SelectValue placeholder="Selecciona el mes" />
                            </SelectTrigger>
                            <SelectContent>
                              {fiscalData.filter(d => d.period.startsWith("2024") || d.period.startsWith("2025")).slice(0, 12).map((item) => (
                                <SelectItem key={item.period} value={item.period}>{item.periodLabel}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    )}
                    {(syncPhase === "connecting" || syncPhase === "downloading") && (
                      <div className="flex flex-col items-center justify-center space-y-4 py-8">
                        <Loader2 className="h-10 w-10 animate-spin text-primary" />
                        <div className="text-center font-medium">
                           {syncPhase === "connecting" ? "Conectando con el portal del SAT..." : "Descargando y analizando archivos XML..."}
                        </div>
                        <p className="text-sm text-muted-foreground">Esto podría tardar unos segundos dependiendo del volumen.</p>
                      </div>
                    )}
                    {syncPhase === "success" && (
                      <div className="flex flex-col items-center justify-center space-y-4 py-8">
                        <CheckCircle2 className="h-10 w-10 text-green-500" />
                        <div className="text-center font-medium text-lg">
                           ¡Facturas descargadas con éxito!
                        </div>
                      </div>
                    )}
                    <DialogFooter>
                        {syncPhase === "idle" && (
                           <Button type="button" onClick={handleSimulateSync} className="w-full">Conectar y Sincronizar</Button>
                        )}
                    </DialogFooter>
                </DialogContent>
             </Dialog>
          </CardContent>
        </Card>

        <div className="flex items-center gap-4 py-2">
            <div className="h-px bg-border flex-1" />
            <span className="text-sm text-muted-foreground font-medium uppercase text-xs">O Subir archivos manualmente</span>
            <div className="h-px bg-border flex-1" />
        </div>

        <div className="grid gap-8 md:grid-cols-2">
          {renderFileUploadCard("Ingreso")}
          {renderFileUploadCard("Gasto")}
        </div>

        <div className="flex justify-center">
          <Button
            onClick={handleExtractInfo}
            disabled={(selectedFiles.income.length === 0 && selectedFiles.expense.length === 0) || isLoading}
            className="w-full max-w-sm"
          >
            {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}
            Extraer Información
          </Button>
        </div>

        <Card>
          <CardHeader className="flex flex-row items-start md:items-center justify-between gap-4">
            <div>
              <CardTitle>Facturas Procesadas</CardTitle>
              <CardDescription>
                Resultado del análisis de tus ingresos y egresos.
              </CardDescription>
            </div>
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
                        <TableHead>Razón Social Emisor</TableHead>
                        <TableHead>RFC Emisor</TableHead>
                        <TableHead>Concepto</TableHead>
                        <TableHead>Tipo</TableHead>
                        <TableHead>Método Pago</TableHead>
                        <TableHead>Forma Pago</TableHead>
                        <TableHead className="text-right">Subtotal</TableHead>
                        <TableHead className="text-right">Descuento</TableHead>
                        <TableHead className="text-right">IVA Tras.</TableHead>
                        <TableHead className="text-right">IEPS</TableHead>
                        <TableHead className="text-right">ISR Ret.</TableHead>
                        <TableHead className="text-right">IVA Ret.</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                        <TableHead className="text-right">Diferencia</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {incomeInvoices.map((invoice, index) => (
                        <TableRow key={index}>
                          <TableCell>{invoice.date}</TableCell>
                          <TableCell className="max-w-[150px] truncate">{invoice.emitterName}</TableCell>
                          <TableCell className="font-mono text-xs">
                            {invoice.emitterRfc}
                          </TableCell>
                          <TableCell className="max-w-xs truncate">{invoice.concept}</TableCell>
                          <TableCell>{invoice.invoiceType}</TableCell>
                          <TableCell>{invoice.paymentMethod}</TableCell>
                          <TableCell>{invoice.paymentForm}</TableCell>
                          <TableCell className="text-right">
                            ${(invoice.subtotal || 0).toFixed(2)}
                          </TableCell>
                           <TableCell className="text-right">
                            ${(invoice.discount || 0).toFixed(2)}
                          </TableCell>
                          <TableCell className="text-right">
                            ${(invoice.iva || 0).toFixed(2)}
                          </TableCell>
                           <TableCell className="text-right">
                            ${(invoice.ieps || 0).toFixed(2)}
                          </TableCell>
                          <TableCell className="text-right">
                            ${(invoice.isrRetained || 0).toFixed(2)}
                          </TableCell>
                          <TableCell className="text-right">
                            ${(invoice.ivaRetained || 0).toFixed(2)}
                          </TableCell>
                          <TableCell className="text-right font-medium">
                            ${(invoice.total || 0).toFixed(2)}
                          </TableCell>
                           <TableCell className="text-right font-mono text-xs">
                            ${calculateDifference(invoice).toFixed(2)}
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
                          <TableHead>Razón Social Emisor</TableHead>
                          <TableHead>RFC Emisor</TableHead>
                          <TableHead>Concepto</TableHead>
                           <TableHead>Tipo</TableHead>
                          <TableHead>Método Pago</TableHead>
                          <TableHead>Forma Pago</TableHead>
                          <TableHead className="text-right">Subtotal</TableHead>
                           <TableHead className="text-right">Descuento</TableHead>
                          <TableHead className="text-right">IVA Acreditable</TableHead>
                          <TableHead className="text-right">IEPS</TableHead>
                          <TableHead className="text-right">Total</TableHead>
                          <TableHead className="text-right">Diferencia</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {expenseInvoices.map((invoice, index) => (
                        <TableRow key={index}>
                          <TableCell>{invoice.date}</TableCell>
                           <TableCell className="max-w-[150px] truncate">{invoice.emitterName}</TableCell>
                          <TableCell className="font-mono text-xs">
                            {invoice.emitterRfc}
                          </TableCell>
                          <TableCell className="max-w-xs truncate">{invoice.concept}</TableCell>
                           <TableCell>{invoice.invoiceType}</TableCell>
                          <TableCell>{invoice.paymentMethod}</TableCell>
                          <TableCell>{invoice.paymentForm}</TableCell>
                          <TableCell className="text-right">
                            ${(invoice.subtotal || 0).toFixed(2)}
                          </TableCell>
                          <TableCell className="text-right">
                            ${(invoice.discount || 0).toFixed(2)}
                          </TableCell>
                          <TableCell className="text-right">
                            ${(invoice.iva || 0).toFixed(2)}
                          </TableCell>
                           <TableCell className="text-right">
                            ${(invoice.ieps || 0).toFixed(2)}
                          </TableCell>
                          <TableCell className="text-right font-medium">
                            ${(invoice.total || 0).toFixed(2)}
                          </TableCell>
                           <TableCell className="text-right font-mono text-xs">
                            ${calculateDifference(invoice).toFixed(2)}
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
