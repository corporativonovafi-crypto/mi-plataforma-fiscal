"use client";

import React, { createContext, useContext, useState, ReactNode } from 'react';
import initialFiscalData, { 
  type MonthlyData,
  type SaldoFavor,
  fiscalDataYears as initialFiscalDataYears 
} from '@/lib/fiscal-data';

// Regime options
export const fiscalRegimes = [
    "RESICO",
    "Actividad Empresarial y Profesional (Régimen General)",
    "Plataformas Digitales (Pagos Provisionales)",
    "Plataformas Digitales (Pagos Definitivos)"
];

interface FiscalContextType {
  fiscalData: MonthlyData[];
  updateFiscalData: (updatedData: MonthlyData[]) => void;
  getFiscalDataForYear: (year: string) => MonthlyData[];
  allInvoices: any[]; // Invoice type
  allSaldoFavor: SaldoFavor[];
  addSaldoFavor: (newRecord: Omit<SaldoFavor, 'id' | 'status'>) => void;
  updateSaldoFavor: (updatedRecord: SaldoFavor) => void;
  fiscalDataYears: { value: string; label: string; }[];
  updateRegimeForYear: (year: string, regime: string) => void;
}

const FiscalContext = createContext<FiscalContextType | undefined>(undefined);

// --- ISR Calculation Helpers ---

// RESICO
function getResicoIsrRate(monthlyIncome: number): number {
    // Rates based on the monthly income table for RESICO.
    if (monthlyIncome <= 25000) return 0.01; // 1.0%
    if (monthlyIncome <= 50000) return 0.011; // 1.1%
    if (monthlyIncome <= 83333) return 0.015; // 1.5%
    if (monthlyIncome <= 208333) return 0.02; // 2.0%
    if (monthlyIncome <= 291666) return 0.025; // 2.5%
    return 0.025; // Max rate for RESICO
}

// Régimen General de Actividad Empresarial
function getGeneralRegimeIsr(income: number, deductions: number): number {
    const profit = income - deductions;
    if (profit <= 0) return 0;
    // Simplified progressive table based on 2024 monthly values for individuals
    if (profit <= 833.33) return (profit * 0.0192);
    if (profit <= 7083.33) return ((profit - 833.33) * 0.0640) + 15.96;
    if (profit <= 12441.66) return ((profit - 7083.33) * 0.1088) + 415.76;
    if (profit <= 14466.66) return ((profit - 12441.66) * 0.1600) + 991.61;
    if (profit <= 17316.66) return ((profit - 14466.66) * 0.1792) + 1315.61;
    if (profit <= 34916.66) return ((profit - 17316.66) * 0.2136) + 1832.22;
    if (profit <= 55000.00) return ((profit - 34916.66) * 0.2352) + 5941.13;
    if (profit <= 105000.00) return ((profit - 55000.00) * 0.3000) + 10661.13;
    if (profit <= 140000.00) return ((profit - 105000.00) * 0.3200) + 25661.13;
    if (profit <= 420000.00) return ((profit - 140000.00) * 0.3400) + 36861.13;
    return ((profit - 420000.00) * 0.3500) + 132061.13;
}

// Plataformas Digitales
function getPlatformsIsr(income: number): number {
    // This is a major simplification. Rates vary by activity and income level.
    // Using 2.1% as an example rate for services.
    return income * 0.021;
}


export const FiscalDataProvider = ({ children }: { children: ReactNode }) => {
  const [fiscalData, setFiscalData] = useState<MonthlyData[]>(initialFiscalData);
  const [allSaldoFavor, setAllSaldoFavor] = useState<SaldoFavor[]>(initialFiscalData.flatMap(d => d.saldoFavor));

  const updateFiscalData = (updatedData: MonthlyData[]) => {
    const recalculatedData = updatedData.map(month => {
        let totalIsr = 0;

        if (month.regime.includes("RESICO")) {
            totalIsr = getResicoIsrRate(month.totalIncome) * month.totalIncome;
        } else if (month.regime.includes("Régimen General") || month.regime.includes("Pagos Provisionales")) {
            totalIsr = getGeneralRegimeIsr(month.totalIncome, month.totalDeductions);
        } else if (month.regime.includes("Pagos Definitivos")) {
            totalIsr = getPlatformsIsr(month.totalIncome);
        }
        
        const calculatedIsrAPagar = totalIsr - month.isrRetenido;
        const calculatedIvaAPagar = month.ivaTrasladado - month.ivaAcreditable - month.ivaRetenido;

        return {
            ...month,
            isrAPagar: Math.max(0, calculatedIsrAPagar),
            ivaAPagar: Math.max(0, calculatedIvaAPagar),
        };
    });
    setFiscalData(recalculatedData);
  };
  
   const updateRegimeForYear = (year: string, regime: string) => {
    const updatedWithNewRegime = fiscalData.map(month => {
        if (month.period.startsWith(year)) {
            return { ...month, regime };
        }
        return month;
    });
    // Call updateFiscalData to trigger recalculation with the new regime
    updateFiscalData(updatedWithNewRegime);
  };

  const addSaldoFavor = (newRecord: Omit<SaldoFavor, 'id' | 'status'>) => {
    const recordWithIdAndStatus: SaldoFavor = { 
        ...newRecord, 
        id: new Date().toISOString() + Math.random(),
        status: 'Pendiente' 
    };
    setAllSaldoFavor(prev => [...prev, recordWithIdAndStatus]);
  };

  const updateSaldoFavor = (updatedRecord: SaldoFavor) => {
    setAllSaldoFavor(prev => prev.map(item => item.id === updatedRecord.id ? updatedRecord : item));
  };

  const getFiscalDataForYear = (year: string) => {
    return fiscalData.filter(d => d.period.startsWith(year)).sort((a, b) => new Date(a.period).getTime() - new Date(b.period).getTime());
  };
  
  const allInvoices = fiscalData.flatMap(d => d.invoices);

  const value = {
    fiscalData,
    updateFiscalData,
    getFiscalDataForYear,
    allInvoices,
    allSaldoFavor,
    addSaldoFavor,
    updateSaldoFavor,
    fiscalDataYears: initialFiscalDataYears,
    updateRegimeForYear,
  };

  return (
    <FiscalContext.Provider value={value}>
      {children}
    </FiscalContext.Provider>
  );
};

export const useFiscalData = () => {
  const context = useContext(FiscalContext);
  if (context === undefined) {
    throw new Error('useFiscalData must be used within a FiscalDataProvider');
  }
  return context;
};
