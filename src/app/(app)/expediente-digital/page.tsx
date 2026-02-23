"use client";

import { useState, useRef, ChangeEvent } from "react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardFooter,
} from "@/components/ui/card";
import {
  Tabs,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { FileUp, File, Trash2, Download, FileImage } from "lucide-react";

interface Document {
  name: string;
  type: string;
  size: string;
  date: string;
  icon: React.ElementType;
}

const years = ["2030", "2029", "2028", "2027", "2026", "2025"];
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

export default function ExpedienteDigitalPage() {
  const [documents, setDocuments] = useState<{ [key: string]: Document[] }>({});
  const [selectedYear, setSelectedYear] = useState(years[0]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [monthToUpload, setMonthToUpload] = useState<string | null>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || !monthToUpload) return;

    const key = `${selectedYear}-${monthToUpload}`;

    const newDocuments: Document[] = Array.from(files).map(file => {
      const sizeInMB = (file.size / (1024 * 1024)).toFixed(2);
      return {
        name: file.name,
        type: file.type.startsWith("image/") ? "Imagen" : "Documento",
        size: `${sizeInMB} MB`,
        date: new Date().toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' }),
        icon: file.type.startsWith("image/") ? FileImage : File,
      };
    });

    setDocuments(prev => ({
        ...prev,
        [key]: [...(prev[key] || []), ...newDocuments]
    }));
    
    setMonthToUpload(null);
    if(e.target) {
        e.target.value = "";
    }
  };

  const handleUploadClick = (month: string) => {
    setMonthToUpload(month);
    fileInputRef.current?.click();
  };

  const handleDelete = (key: string, docName: string) => {
    setDocuments(prev => {
        const updatedDocs = { ...prev };
        updatedDocs[key] = updatedDocs[key].filter(doc => doc.name !== docName);
        return updatedDocs;
    });
  }

  const handleDownload = (docName: string) => {
    alert(`Descargando ${docName}... (funcionalidad no implementada)`);
  }

  return (
    <div>
      <PageHeader
        title="Expediente Digital Mensual"
        description="Organiza tus documentos importantes mes a mes por cada año."
      />
      <input
          type="file"
          multiple
          ref={fileInputRef}
          onChange={handleFileChange}
          className="hidden"
          accept="image/*,.pdf,.doc,.docx,.xml,.xls,.xlsx"
      />

      <Card>
        <CardHeader>
          <Tabs defaultValue={selectedYear} onValueChange={setSelectedYear}>
            <TabsList>
              {years.map(year => (
                  <TabsTrigger key={year} value={year}>{year}</TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </CardHeader>
        <CardContent>
            <Accordion type="multiple" className="w-full space-y-2">
                {months.map(month => {
                    const key = `${selectedYear}-${month.value}`;
                    const monthDocuments = documents[key] || [];

                    return (
                        <AccordionItem value={month.value} key={month.value} className="border-b-0 rounded-lg bg-card">
                            <div className="border rounded-lg px-4">
                                <AccordionTrigger>
                                    <div className="flex justify-between items-center w-full">
                                        <span className="font-medium">{month.label} {selectedYear}</span>
                                        <Badge variant={monthDocuments.length > 0 ? "default" : "secondary"}>{monthDocuments.length} archivos</Badge>
                                    </div>
                                </AccordionTrigger>
                                <AccordionContent className="pt-4">
                                    {monthDocuments.length > 0 ? (
                                        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 mb-6">
                                            {monthDocuments.map((doc, index) => (
                                                <Card key={index} className="flex flex-col border-border">
                                                    <CardHeader className="flex-row items-start gap-4 space-y-0 p-4">
                                                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted">
                                                        <doc.icon className="h-6 w-6 text-muted-foreground" />
                                                    </div>
                                                    <div className="flex-1 min-w-0">
                                                        <p className="font-medium leading-tight truncate">{doc.name}</p>
                                                        <p className="text-sm text-muted-foreground">{doc.type}</p>
                                                    </div>
                                                    </CardHeader>
                                                    <CardFooter className="flex justify-between items-center text-xs text-muted-foreground p-4 pt-0 mt-auto">
                                                    <span>{doc.size}</span>
                                                    <span>{doc.date}</span>
                                                    <div className="flex gap-1">
                                                        <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => handleDownload(doc.name)}>
                                                            <Download className="h-4 w-4" />
                                                        </Button>
                                                        <Button variant="ghost" size="icon" className="h-6 w-6 hover:bg-destructive/10 hover:text-destructive" onClick={() => handleDelete(key, doc.name)}>
                                                            <Trash2 className="h-4 w-4" />
                                                        </Button>
                                                    </div>
                                                    </CardFooter>
                                                </Card>
                                            ))}
                                        </div>
                                    ) : (
                                        <p className="text-sm text-muted-foreground mb-4">No hay documentos para este mes.</p>
                                    )}
                                    <Button onClick={() => handleUploadClick(month.value)}>
                                        <FileUp className="mr-2 h-4 w-4" /> Subir Archivo para {month.label}
                                    </Button>
                                </AccordionContent>
                            </div>
                        </AccordionItem>
                    )
                })}
            </Accordion>
        </CardContent>
      </Card>
    </div>
  );
}
