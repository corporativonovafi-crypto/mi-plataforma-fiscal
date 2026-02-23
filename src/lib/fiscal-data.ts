export interface MonthlyData {
  period: string; // e.g., "2025-05"
  periodLabel: string; // e.g., "Mayo 2025"
  regime: string;
  totalIncome: number;
  totalDeductions: number;
  ivaTrasladado: number;
  ivaAcreditable: number;
  isrRetenido: number;
  ivaRetenido: number;
  isrAPagar: number;
  ivaAPagar: number;
  invoices: Invoice[];
  saldoFavor: SaldoFavor[];
}

export interface Invoice {
  id: string;
  emitterRfc: string;
  receiverRfc: string;
  date: string; // "YYYY-MM-DD"
  subtotal: number;
  iva: number;
  isrRetained: number;
  ivaRetained: number;
  total: number;
  type: "Ingreso" | "Gasto";
  concept: string;
}

export interface SaldoFavor {
    month: string;
    type: "IVA" | "ISR";
    amount: number;
    status: "Pendiente" | "Recuperado";
}

const fiscalData: MonthlyData[] = [
  {
    period: "2025-12",
    periodLabel: "Diciembre 2025",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 40000.0,
    totalDeductions: 10000.0,
    ivaTrasladado: 6400.0,
    ivaAcreditable: 1600.0,
    isrRetenido: 500.0,
    ivaRetenido: 4266.67,
    isrAPagar: 500.0,
    ivaAPagar: 533.33,
    invoices: [
      {
        id: "A-1048",
        emitterRfc: "XEXX010101000",
        receiverRfc: "XAXX010101000",
        date: "2025-12-10",
        subtotal: 40000.0,
        iva: 6400.0,
        isrRetained: 500.0,
        ivaRetained: 4266.67,
        total: 41633.33,
        type: "Ingreso",
        concept: "Servicios de fin de año",
      },
      {
        id: "S-868",
        emitterRfc: "OTRO123456RFC",
        receiverRfc: "XEXX010101000",
        date: "2025-12-15",
        subtotal: 10000.0,
        iva: 1600.0,
        isrRetained: 0,
        ivaRetained: 0,
        total: 11600.0,
        type: "Gasto",
        concept: "Gastos de cierre de año",
      },
    ],
    saldoFavor: [],
  },
  {
    period: "2025-11",
    periodLabel: "Noviembre 2025",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 35000.0,
    totalDeductions: 7500.0,
    ivaTrasladado: 5600.0,
    ivaAcreditable: 1200.0,
    isrRetenido: 437.5,
    ivaRetenido: 3733.33,
    isrAPagar: 262.5,
    ivaAPagar: 666.67,
    invoices: [],
    saldoFavor: [],
  },
  {
    period: "2025-10",
    periodLabel: "Octubre 2025",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 32000.0,
    totalDeductions: 6000.0,
    ivaTrasladado: 5120.0,
    ivaAcreditable: 960.0,
    isrRetenido: 400.0,
    ivaRetenido: 3413.33,
    isrAPagar: 240.0,
    ivaAPagar: 746.67,
    invoices: [],
    saldoFavor: [],
  },
  {
    period: "2025-09",
    periodLabel: "Septiembre 2025",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 29000.0,
    totalDeductions: 4200.0,
    ivaTrasladado: 4640.0,
    ivaAcreditable: 672.0,
    isrRetenido: 362.5,
    ivaRetenido: 3093.33,
    isrAPagar: 217.5,
    ivaAPagar: 874.67,
    invoices: [],
    saldoFavor: [],
  },
  {
    period: "2025-08",
    periodLabel: "Agosto 2025",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 30000.0,
    totalDeductions: 5500.0,
    ivaTrasladado: 4800.0,
    ivaAcreditable: 880.0,
    isrRetenido: 375.0,
    ivaRetenido: 3200.0,
    isrAPagar: 225.0,
    ivaAPagar: 720.0,
    invoices: [],
    saldoFavor: [],
  },
  {
    period: "2025-07",
    periodLabel: "Julio 2025",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 26500.0,
    totalDeductions: 3800.0,
    ivaTrasladado: 4240.0,
    ivaAcreditable: 608.0,
    isrRetenido: 331.25,
    ivaRetenido: 2826.67,
    isrAPagar: 198.75,
    ivaAPagar: 805.33,
    invoices: [],
    saldoFavor: [],
  },
  {
    period: "2025-06",
    periodLabel: "Junio 2025",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 28000.0,
    totalDeductions: 4000.0,
    ivaTrasladado: 4480.0,
    ivaAcreditable: 640.0,
    isrRetenido: 350.0,
    ivaRetenido: 2986.67,
    isrAPagar: 210.0,
    ivaAPagar: 853.33,
    invoices: [],
    saldoFavor: [],
  },
  {
    period: "2025-05",
    periodLabel: "Mayo 2025",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 15000.0,
    totalDeductions: 1200.0,
    ivaTrasladado: 2400.0,
    ivaAcreditable: 192.0,
    isrRetenido: 187.5,
    ivaRetenido: 1600.0,
    isrAPagar: 0,
    ivaAPagar: 608.0,
    invoices: [
      {
          id: "A-1024",
          emitterRfc: "XEXX010101000",
          receiverRfc: "XAXX010101000",
          date: "2025-05-01",
          subtotal: 10000.0,
          iva: 1600.0,
          isrRetained: 125,
          ivaRetained: 1066.67,
          total: 9533.33,
          type: "Ingreso",
          concept: "Servicios de Consultoría",
      },
      {
          id: "A-1025",
          emitterRfc: "XEXX010101000",
          receiverRfc: "XAXX010101000",
          date: "2025-05-15",
          subtotal: 5000.0,
          iva: 800.0,
          isrRetained: 62.5,
          ivaRetained: 533.33,
          total: 4766.67,
          type: "Ingreso",
          concept: "Venta de producto",
      },
      {
          id: "S-843",
          emitterRfc: "ABCD123456789",
          receiverRfc: "XAXX010101000",
          date: "2025-05-05",
          subtotal: 1200.0,
          iva: 192.0,
          isrRetained: 0,
          ivaRetained: 0,
          total: 1392.0,
          type: "Gasto",
          concept: "Licencia de Software",
      },
    ],
    saldoFavor: [
        {
            month: "Abril 2025",
            type: "IVA",
            amount: 150.0,
            status: "Pendiente",
        }
    ]
  },
  {
    period: "2025-04",
    periodLabel: "Abril 2025",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 12480.0,
    totalDeductions: 1100.0,
    ivaTrasladado: 1996.8,
    ivaAcreditable: 176.0,
    isrRetenido: 156.0,
    ivaRetenido: 1331.2,
    isrAPagar: 0.0,
    ivaAPagar: 489.6,
    invoices: [
        {
            id: "A-1022",
            emitterRfc: "XEXX010101000",
            receiverRfc: "XAXX010101000",
            date: "2025-04-10",
            subtotal: 12480.0,
            iva: 1996.8,
            isrRetained: 156.0,
            ivaRetenido: 1331.2,
            total: 11900.8,
            type: "Ingreso",
            concept: "Desarrollo Web",
        },
        {
            id: "S-842",
            emitterRfc: "EFGH543210ZYX",
            receiverRfc: "XAXX010101000",
            date: "2025-04-15",
            subtotal: 1100.0,
            iva: 176.0,
            isrRetained: 0,
            ivaRetained: 0,
            total: 1276.0,
            type: "Gasto",
            concept: "Servicios de Hosting",
        },
    ],
    saldoFavor: []
  },
  {
    period: "2025-03",
    periodLabel: "Marzo 2025",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 13500.0,
    totalDeductions: 2000.0,
    ivaTrasladado: 2160.0,
    ivaAcreditable: 320.0,
    isrRetenido: 168.75,
    ivaRetenido: 1440.0,
    isrAPagar: 0.0,
    ivaAPagar: 400.0,
    invoices: [],
    saldoFavor: []
  },
  {
    period: "2025-02",
    periodLabel: "Febrero 2025",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 24500.0,
    totalDeductions: 3200.0,
    ivaTrasladado: 3920.0,
    ivaAcreditable: 512.0,
    isrRetenido: 306.25,
    ivaRetenido: 2613.33,
    isrAPagar: 0.0,
    ivaAPagar: 794.67,
    invoices: [],
    saldoFavor: [
      { month: "Febrero 2025", type: "ISR", amount: 61.25, status: "Pendiente" },
    ],
  },
  {
    period: "2025-01",
    periodLabel: "Enero 2025",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 22000.0,
    totalDeductions: 2500.0,
    ivaTrasladado: 3520.0,
    ivaAcreditable: 400.0,
    isrRetenido: 275.0,
    ivaRetenido: 2346.67,
    isrAPagar: 0.0,
    ivaAPagar: 773.33,
    invoices: [],
    saldoFavor: [
      { month: "Enero 2025", type: "ISR", amount: 55, status: "Pendiente" },
    ],
  },
];


export const allInvoices: Invoice[] = fiscalData.flatMap(d => d.invoices);
export const allSaldoFavor: SaldoFavor[] = [
    ...fiscalData.flatMap(d => d.saldoFavor),
    {
        month: "Diciembre 2024",
        type: "IVA",
        amount: 540.0,
        status: "Recuperado",
    },
    {
        month: "Junio 2024",
        type: "ISR",
        amount: 320.0,
        status: "Recuperado",
    }
];

export const getFiscalDataForYear = (year: string) => {
    return fiscalData.filter(d => d.period.startsWith(year)).sort((a, b) => new Date(b.period).getTime() - new Date(a.period).getTime());
};

const years = [...new Set(fiscalData.map(d => d.period.substring(0, 4)))];
export const fiscalDataYears = years.map(y => ({ value: y, label: y })).sort((a,b) => b.value.localeCompare(a.value));


export const lastMovements = [...(fiscalData[0]?.invoices || [])].sort((a,b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0,3);

export default fiscalData;
