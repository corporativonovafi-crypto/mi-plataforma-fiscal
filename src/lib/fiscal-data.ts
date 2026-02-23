export interface MonthlyData {
  period: string; // e.g., "2023-05"
  periodLabel: string; // e.g., "Mayo 2023"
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

const mayo2023Invoices: Invoice[] = [
    {
        id: "A-1024",
        emitterRfc: "XEXX010101000",
        receiverRfc: "XAXX010101000",
        date: "2023-05-01",
        subtotal: 10000.0,
        iva: 1600.0,
        isrRetained: 1000.0,
        ivaRetained: 1066.67,
        total: 9533.33,
        type: "Ingreso",
        concept: "Servicios de Consultoría",
    },
    {
        id: "A-1025",
        emitterRfc: "XEXX010101000",
        receiverRfc: "XAXX010101000",
        date: "2023-05-15",
        subtotal: 5000.0,
        iva: 800.0,
        isrRetained: 500.0,
        ivaRetained: 533.33,
        total: 4766.67,
        type: "Ingreso",
        concept: "Venta de producto",
    },
    {
        id: "S-843",
        emitterRfc: "ABCD123456789",
        receiverRfc: "XAXX010101000",
        date: "2023-05-05",
        subtotal: 1200.0,
        iva: 192.0,
        isrRetained: 0,
        ivaRetained: 0,
        total: 1392.0,
        type: "Gasto",
        concept: "Licencia de Software",
    },
];

const fiscalData: MonthlyData[] = [
  {
    period: "2023-05",
    periodLabel: "Mayo 2023",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 15000.0,
    totalDeductions: 1200.0,
    ivaTrasladado: 2400.0,
    ivaAcreditable: 192.0,
    isrRetenido: 1500.0,
    ivaRetenido: 1600.0,
    isrAPagar: 300.0,
    ivaAPagar: 608.0,
    invoices: mayo2023Invoices,
    saldoFavor: [
        {
            month: "Abril 2023",
            type: "IVA",
            amount: 150.0,
            status: "Pendiente",
        },
        {
            month: "Marzo 2023",
            type: "ISR",
            amount: 200.0,
            status: "Pendiente",
        },
    ]
  },
  {
    period: "2023-04",
    periodLabel: "Abril 2023",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 12480.0,
    totalDeductions: 1100.0,
    ivaTrasladado: 1996.8,
    ivaAcreditable: 176.0,
    isrRetenido: 1248.0,
    ivaRetenido: 1331.2,
    isrAPagar: 250.0,
    ivaAPagar: 489.6,
    invoices: [
        {
            id: "A-1022",
            emitterRfc: "XEXX010101000",
            receiverRfc: "XAXX010101000",
            date: "2023-04-10",
            subtotal: 12480.0,
            iva: 1996.8,
            isrRetenido: 1248.0,
            ivaRetenido: 1331.2,
            total: 11900.8,
            type: "Ingreso",
            concept: "Desarrollo Web",
        },
        {
            id: "S-842",
            emitterRfc: "EFGH543210ZYX",
            receiverRfc: "XAXX010101000",
            date: "2023-04-15",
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
    period: "2023-03",
    periodLabel: "Marzo 2023",
    regime: "RESICO (Simplificado de Confianza)",
    totalIncome: 13500.0,
    totalDeductions: 2000.0,
    ivaTrasladado: 2160.0,
    ivaAcreditable: 320.0,
    isrRetenido: 1350.0,
    ivaRetenido: 1440.0,
    isrAPagar: 270.0,
    ivaAPagar: 400.0,
    invoices: [],
    saldoFavor: []
  }
];

export const allInvoices: Invoice[] = fiscalData.flatMap(d => d.invoices);
export const allSaldoFavor: SaldoFavor[] = [
    ...fiscalData.flatMap(d => d.saldoFavor),
    {
        month: "Diciembre 2022",
        type: "IVA",
        amount: 540.0,
        status: "Recuperado",
    },
    {
        month: "Junio 2022",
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


export const lastMovements = [...fiscalData[0].invoices].sort((a,b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0,3);

export default fiscalData;
