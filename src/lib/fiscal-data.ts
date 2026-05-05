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
  emitterName: string;
  receiverRfc: string;
  date: string; // "YYYY-MM-DD"
  subtotal: number;
  discount: number;
  iva: number;
  ieps: number;
  isrRetained: number;
  ivaRetained: number;
  total: number;
  type: "Ingreso" | "Gasto";
  concept: string;
  invoiceType: string;
  paymentMethod: string;
  paymentForm: string;
  subtotal16: number;
  subtotal8: number;
  subtotal0: number;
  subtotalExento: number;
}

export interface SaldoFavorApplication {
  id: string;
  period: string; // e.g., "2025-07"
  amount: number;
}

export interface SaldoFavor {
    id: string;
    filingDate: string;
    declarationNumber: string;
    period: string; // The period the credit was generated, e.g., "2025-05"
    originalAmount: number;
    remainingAmount: number;
    status: "Pendiente" | "Parcialmente Aplicado" | "Recuperado";
    applications: SaldoFavorApplication[];
}


const monthLabels: { [key: string]: string } = {
    '01': 'Enero', '02': 'Febrero', '03': 'Marzo', '04': 'Abril', 
    '05': 'Mayo', '06': 'Junio', '07': 'Julio', '08': 'Agosto', 
    '09': 'Septiembre', '10': 'Octubre', '11': 'Noviembre', '12': 'Diciembre'
};


const generateYearlyData = (year: number): MonthlyData[] => {
    const data: MonthlyData[] = [];
    for (let i = 1; i <= 12; i++) {
        const month = i.toString().padStart(2, '0');
        const period = `${year}-${month}`;
        const periodLabel = `${monthLabels[month]} ${year}`;
        data.push({
            period,
            periodLabel,
            regime: "RESICO",
            totalIncome: 0,
            totalDeductions: 0,
            ivaTrasladado: 0,
            ivaAcreditable: 0,
            isrRetenido: 0,
            ivaRetenido: 0,
            isrAPagar: 0,
            ivaAPagar: 0,
            invoices: [],
            saldoFavor: [],
        });
    }
    return data;
}

const yearsToGenerate = [2025, 2026, 2027, 2028, 2029, 2030];
const fiscalData: MonthlyData[] = yearsToGenerate.flatMap(year => generateYearlyData(year));

export const allInvoices: Invoice[] = fiscalData.flatMap(d => d.invoices);
export const allSaldoFavor: SaldoFavor[] = fiscalData.flatMap(d => d.saldoFavor);

export const getFiscalDataForYear = (year: string) => {
    return fiscalData.filter(d => d.period.startsWith(year)).sort((a, b) => new Date(a.period).getTime() - new Date(b.period).getTime());
};

const years = [...new Set(fiscalData.map(d => d.period.substring(0, 4)))];
export const fiscalDataYears = years.map(y => ({ value: y, label: y })).sort((a,b) => b.value.localeCompare(a.value));


export const lastMovements = [...(fiscalData[0]?.invoices || [])].sort((a,b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0,3);

export default fiscalData;
