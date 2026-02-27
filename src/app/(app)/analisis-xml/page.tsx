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
import { FileUp, FileText, Download, Loader2, Trash2 } from "lucide-react";
import { useFiscalData } from "@/context/fiscal-context";
import { useRef, useState, type ChangeEvent } from "react";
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
        
        let ivaTrasladado = 0;
        let iepsTrasladado = 0;
        let isrRetenido = 0;
        let ivaRetenido = 0;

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
                if (impuesto === "002") { // IVA
                    ivaTrasladado += importe;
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
        };

        return parsedInvoice;

    } catch (e) {
        console.error("Error parsing CFDI:", e);
        return { error: "Ocurrió un error inesperado al procesar el archivo." };
    }
};


export default function AnalisisXmlPage() {
  const { allInvoices, fiscalData, updateFiscalData } = useFiscalData();
  const { toast } = useToast();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTypeRef = useRef<"income" | "expense" | null>(null);
  
  const [selectedFiles, setSelectedFiles] = useState<{ income: File[], expense: File[] }>({ income: [], expense: [] });
  const [isLoading, setIsLoading] = useState(false);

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


    if (newInvoices.length > 0 || selectedFiles.income.length > 0 || selectedFiles.expense.length > 0) {
        const today = new Date();
        let period = `${today.getFullYear()}-${(today.getMonth() + 1).toString().padStart(2, "0")}`;
        const periodExists = fiscalData.some((month) => month.period === period);

        if (!periodExists) {
            period = fiscalData[0]?.period || "2025-01";
            toast({
                title: "Periodo actual no encontrado",
                description: `Añadiendo facturas al periodo por defecto: ${period}.`,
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

  const handleDownloadExcel = () => {
    if (allInvoices.length === 0) {
      toast({
        title: "No hay datos para exportar",
        description: "Primero procesa algunos archivos XML.",
        variant: "destructive",
      });
      return;
    }

    const incomeData = allInvoices.filter(inv => inv.type === 'Ingreso').map(inv => ({
        'Fecha': inv.date,
        'Razón Social Emisor': inv.emitterName,
        'RFC Emisor': inv.emitterRfc,
        'Concepto': inv.concept,
        'Tipo': inv.invoiceType,
        'Método Pago': inv.paymentMethod,
        'Subtotal': inv.subtotal,
        'Descuento': inv.discount,
        'IVA Trasladado': inv.iva,
        'IEPS': inv.ieps,
        'ISR Retenido': inv.isrRetained,
        'IVA Retenido': inv.ivaRetained,
        'Total': inv.total,
        'Diferencia': calculateDifference(inv),
    }));
    const expenseData = allInvoices.filter(inv => inv.type === 'Gasto').map(inv => ({
        'Fecha': inv.date,
        'Razón Social Emisor': inv.emitterName,
        'RFC Emisor': inv.emitterRfc,
        'Concepto': inv.concept,
        'Tipo': inv.invoiceType,
        'Método Pago': inv.paymentMethod,
        'Subtotal': inv.subtotal,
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

    XLSX.writeFile(workbook, "Analisis_Fiscal.xlsx");
  };

  const incomeInvoices = allInvoices.filter(
    (invoice) => invoice.type === "Ingreso"
  );
  const expenseInvoices = allInvoices.filter(
    (invoice) => invoice.type === "Gasto"
  );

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
            <Button variant="outline" className="shrink-0" onClick={handleDownloadExcel}>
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
                        <TableHead>Razón Social Emisor</TableHead>
                        <TableHead>RFC Emisor</TableHead>
                        <TableHead>Concepto</TableHead>
                        <TableHead>Tipo</TableHead>
                        <TableHead>Método Pago</TableHead>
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
