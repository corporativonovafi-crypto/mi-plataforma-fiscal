"use client";

import { useState, useRef, ChangeEvent } from "react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
} from "@/components/ui/card";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { FileUp, File, Trash2, Download, FileImage, UploadCloud } from "lucide-react";

interface Document {
  name: string;
  type: string;
  size: string;
  date: string;
  icon: React.ElementType;
}

const years = ["2030", "2029", "2028", "2027", "2026", "2025"];

export default function ExpedienteDigitalPage() {
  const [documents, setDocuments] = useState<Document[]>([]);
  const [selectedYear, setSelectedYear] = useState(years[0]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;

    const newDocuments: Document[] = Array.from(files).map(file => {
      const sizeInMB = (file.size / (1024 * 1024)).toFixed(2);
      return {
        name: file.name,
        type: file.type.startsWith("image/") ? "Imagen" : "Documento",
        size: `${sizeInMB} MB`,
        date: new Date().toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' }),
        icon: file.type.startsWith("image/") ? FileImage : File,
      };
    });

    setDocuments(prev => [...prev, ...newDocuments]);
    
    if(e.target) {
        e.target.value = "";
    }
  };

  const handleUploadClick = () => {
    fileInputRef.current?.click();
  };

  const handleDelete = (docName: string) => {
    setDocuments(docs => docs.filter(doc => doc.name !== docName));
  }

  const handleDownload = (docName: string) => {
    alert(`Descargando ${docName}... (funcionalidad no implementada)`);
  }

  const getYearFromDateString = (dateStr: string) => {
    const parts = dateStr.split('/');
    return parts[2];
  }
  
  const filteredDocuments = documents.filter(doc => getYearFromDateString(doc.date) === selectedYear);

  return (
    <div>
      <div className="flex flex-col md:flex-row md:items-center md:justify-between">
        <PageHeader
          title="Expediente Digital"
          description="Organiza y almacena de forma segura tus documentos importantes."
        />
        <input
            type="file"
            multiple
            ref={fileInputRef}
            onChange={handleFileChange}
            className="hidden"
            accept="image/*,.pdf,.doc,.docx,.xml,.xls,.xlsx"
        />
        <Button className="mb-6 md:mb-0" onClick={handleUploadClick}>
          <FileUp className="mr-2 h-4 w-4" /> Subir Archivo
        </Button>
      </div>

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
          {filteredDocuments.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {filteredDocuments.map((doc, index) => (
                <Card key={index} className="flex flex-col">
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
                       <Button variant="ghost" size="icon" className="h-6 w-6 hover:bg-destructive/10 hover:text-destructive" onClick={() => handleDelete(doc.name)}>
                          <Trash2 className="h-4 w-4" />
                       </Button>
                    </div>
                  </CardFooter>
                </Card>
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-muted-foreground/30 p-20 text-center">
              <UploadCloud className="h-12 w-12 text-muted-foreground" />
              <h3 className="mt-4 text-lg font-semibold">No hay documentos para {selectedYear}</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                Empieza subiendo tu primer archivo para este año.
              </p>
              <Button className="mt-6" onClick={handleUploadClick}>
                  <FileUp className="mr-2 h-4 w-4" /> Subir Archivo
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
