"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  SidebarProvider,
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarInset,
  SidebarTrigger,
  SidebarFooter,
} from "@/components/ui/sidebar";
import { Logo } from "@/components/logo";
import {
  LayoutDashboard,
  FileText,
  Book,
  FolderArchive,
  Calculator,
  BarChart2,
  PiggyBank,
  Bot,
  Briefcase,
  User,
  Settings,
} from "lucide-react";
import { UserNav } from "./user-nav";
import { Button } from "./ui/button";

const navItems = [
  {
    href: "/dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    tooltip: "Dashboard",
  },
  {
    href: "/analisis-xml",
    label: "Análisis de XML",
    icon: FileText,
    tooltip: "Análisis de XML",
  },
  {
    href: "/papeles-trabajo",
    label: "Papeles de trabajo",
    icon: Book,
    tooltip: "Papeles de trabajo",
  },
  {
    href: "/expediente-digital",
    label: "Expediente digital",
    icon: FolderArchive,
    tooltip: "Expediente digital",
  },
  {
    href: "/simulador",
    label: "Simulador",
    icon: Calculator,
    tooltip: "Simulador de facturación",
  },
  {
    href: "/estado-resultados",
    label: "Estado de resultados",
    icon: BarChart2,
    tooltip: "Estado de resultados",
  },
  {
    href: "/impuestos-favor",
    label: "Impuestos a favor",
    icon: PiggyBank,
    tooltip: "Impuestos a favor",
  },
  {
    href: "/asistente-fiscal",
    label: "Asistente Fiscal",
    icon: Bot,
    tooltip: "Asistente Fiscal",
  },
  {
    href: "/mis-servicios",
    label: "Mis Servicios",
    icon: Briefcase,
    tooltip: "Mis Servicios",
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <SidebarProvider>
      <Sidebar
        variant="sidebar"
        collapsible="icon"
        className="border-r border-sidebar-border"
      >
        <SidebarHeader className="p-4">
          <Logo />
        </SidebarHeader>
        <SidebarContent>
          <SidebarMenu>
            {navItems.map((item) => (
              <SidebarMenuItem key={item.href}>
                <Button
                  variant={pathname.startsWith(item.href) ? "secondary" : "ghost"}
                  className="w-full justify-start"
                  asChild
                >
                  <Link href={item.href}>
                    <item.icon className="mr-2 h-4 w-4" />
                    {item.label}
                  </Link>
                </Button>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarContent>
        <SidebarFooter className="p-2">
            <Button variant="ghost" className="w-full justify-start" asChild>
                <Link href="#">
                    <Settings className="mr-2 h-4 w-4"/>
                    Configuración
                </Link>
            </Button>
            <Button variant="ghost" className="w-full justify-start" asChild>
                <Link href="#">
                    <User className="mr-2 h-4 w-4"/>
                    Perfil
                </Link>
            </Button>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset>
        <header className="flex h-14 items-center gap-4 border-b bg-card px-4 lg:h-[60px] lg:px-6 sticky top-0 z-30">
          <SidebarTrigger className="md:hidden" />
          <div className="w-full flex-1">
            {/* Can add search or breadcrumbs here */}
          </div>
          <UserNav />
        </header>
        <main className="flex-1 p-4 sm:p-6">{children}</main>
      </SidebarInset>
    </SidebarProvider>
  );
}
