import Image from "next/image";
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
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { FileUp, File, MoreVertical, Download, Trash2, FileImage } from "lucide-react";
import { placeholderImages } from "@/lib/placeholder-images.json";

const documents = [
  {
    name: "Declaracion_Anual_2022.pdf",
    type: "Declaración",
    size: "1.2 MB",
    date: "2023-04-15",
    icon: File,
  },
  {
    name: "Estado_Cuenta_Marzo.pdf",
    type: "Estado de cuenta",
    size: "800 KB",
    date: "2023-04-05",
    icon: File,
  },
  {
    name: "Opinion_Cumplimiento.pdf",
    type: "Opinión de cumplimiento",
    size: "350 KB",
    date: "2023-05-01",
    icon: File,
  },
  {
    name: "recibo-luz-abril.jpg",
    type: "Comprobante",
    size: "2.1 MB",
    date: "2023-05-02",
    icon: FileImage,
  },
];

export default function ExpedienteDigitalPage() {
  return (
    <div>
      <div className="flex flex-col md:flex-row md:items-center md:justify-between">
        <PageHeader
          title="Expediente Digital"
          description="Organiza y almacena de forma segura tus documentos importantes."
        />
        <Button className="mb-6 md:mb-0">
          <FileUp className="mr-2 h-4 w-4" /> Subir Archivo
        </Button>
      </div>

      <Card>
        <CardHeader>
          <Tabs defaultValue="2023">
            <TabsList>
              <TabsTrigger value="2023">2023</TabsTrigger>
              <TabsTrigger value="2022">2022</TabsTrigger>
              <TabsTrigger value="2021">2021</TabsTrigger>
            </TabsList>
            <TabsContent value="2023">
              <Tabs defaultValue="all">
                <TabsList className="mt-4">
                  <TabsTrigger value="all">Todos</TabsTrigger>
                  <TabsTrigger value="declaraciones">Declaraciones</TabsTrigger>
                  <TabsTrigger value="estados-cuenta">
                    Estados de Cuenta
                  </TabsTrigger>
                  <TabsTrigger value="otros">Otros</TabsTrigger>
                </TabsList>
              </Tabs>
            </TabsContent>
          </Tabs>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {documents.map((doc, index) => (
              <Card key={index} className="flex flex-col">
                <CardHeader className="flex-row items-start gap-4 space-y-0 p-4">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted">
                    <doc.icon className="h-6 w-6 text-muted-foreground" />
                  </div>
                  <div className="flex-1">
                    <p className="font-medium leading-tight truncate">{doc.name}</p>
                    <p className="text-sm text-muted-foreground">{doc.type}</p>
                  </div>
                </CardHeader>
                <CardFooter className="flex justify-between items-center text-xs text-muted-foreground p-4 pt-0 mt-auto">
                  <span>{doc.size}</span>
                  <span>{doc.date}</span>
                  <div className="flex gap-1">
                     <Button variant="ghost" size="icon" className="h-6 w-6">
                        <Download className="h-4 w-4" />
                     </Button>
                     <Button variant="ghost" size="icon" className="h-6 w-6 hover:bg-destructive/10 hover:text-destructive">
                        <Trash2 className="h-4 w-4" />
                     </Button>
                  </div>
                </CardFooter>
              </Card>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
