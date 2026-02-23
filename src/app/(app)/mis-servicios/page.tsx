import { PageHeader } from "@/components/page-header";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Mail, Phone, CheckCircle } from "lucide-react";

export default function MisServiciosPage() {
  return (
    <div>
      <PageHeader
        title="Mis Servicios"
        description="Aquí puedes encontrar información sobre mis servicios de asesoría y contabilidad."
      />
      <div className="grid gap-8 md:grid-cols-3">
        <div className="md:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Asesoría Fiscal y Contable Profesional</CardTitle>
              <CardDescription>
                Simplifica tu contabilidad y maximiza tu tranquilidad fiscal.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <p>
                ¿Cansado de la complejidad de los impuestos? Como contador
                público con experiencia, ofrezco servicios personalizados para
                personas físicas en México. Mi objetivo es que te enfoques en
                tu negocio mientras yo me encargo de tus números.
              </p>
              <h3 className="font-semibold">Servicios Ofrecidos:</h3>
              <ul className="space-y-2 list-inside">
                <li className="flex items-center">
                  <CheckCircle className="h-4 w-4 mr-2 text-green-500" />
                  <span>Declaraciones mensuales y anuales.</span>
                </li>
                <li className="flex items-center">
                  <CheckCircle className="h-4 w-4 mr-2 text-green-500" />
                  <span>Estrategia fiscal para optimizar impuestos.</span>
                </li>
                <li className="flex items-center">
                  <CheckCircle className="h-4 w-4 mr-2 text-green-500" />
                  <span>Contabilidad electrónica y facturación.</span>
                </li>
                <li className="flex items-center">
                  <CheckCircle className="h-4 w-4 mr-2 text-green-500" />
                  <span>
                    Asesoría para la selección del régimen fiscal adecuado.
                  </span>
                </li>
              </ul>
            </CardContent>
          </Card>
        </div>
        <div>
          <Card>
            <CardHeader>
              <CardTitle>Información de Contacto</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center">
                <div className="font-semibold text-lg">Eliezer Doño Andrade</div>
              </div>
              <a
                href="https://wa.me/523329282271"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 hover:text-primary transition-colors"
              >
                <Phone className="h-4 w-4 text-muted-foreground" />
                <span>33 2928 2271</span>
              </a>
              <a
                href="mailto:corporativonovafi@gmail.com"
                className="flex items-center gap-2 hover:text-primary transition-colors"
              >
                <Mail className="h-4 w-4 text-muted-foreground" />
                <span>corporativonovafi@gmail.com</span>
              </a>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
