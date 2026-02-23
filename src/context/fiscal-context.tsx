"use client";

import React, { createContext, useContext, useState, ReactNode } from 'react';
import initialFiscalData, { 
  type MonthlyData,
  type SaldoFavor,
  fiscalDataYears as initialFiscalDataYears 
} from '@/lib/fiscal-data';

interface FiscalContextType {
  fiscalData: MonthlyData[];
  updateFiscalData: (updatedData: MonthlyData[]) => void;
  getFiscalDataForYear: (year: string) => MonthlyData[];
  allInvoices: any[]; // Invoice type
  allSaldoFavor: SaldoFavor[];
  addSaldoFavor: (newRecord: Omit<SaldoFavor, 'id' | 'status'>) => void;
  updateSaldoFavor: (updatedRecord: SaldoFavor) => void;
  fiscalDataYears: { value: string; label: string; }[];
}

const FiscalContext = createContext<FiscalContextType | undefined>(undefined);

function getResicoIsrRate(monthlyIncome: number): number {
    if (monthlyIncome <= 25000) return 0.01;
    if (monthlyIncome <= 50000) return 0.011;
    if (monthlyIncome <= 83333.33) return 0.015;
    if (monthlyIncome <= 208333.33) return 0.02;
    // Max income for RESICO is 3.5M annually
    if (monthlyIncome <= 3500000 / 12) return 0.025;
    return 0.025; // or handle as out of regime
}

export const FiscalDataProvider = ({ children }: { children: ReactNode }) => {
  const [fiscalData, setFiscalData] = useState<MonthlyData[]>(initialFiscalData);
  // Separate state for saldos a favor
  const [allSaldoFavor, setAllSaldoFavor] = useState<SaldoFavor[]>(initialFiscalData.flatMap(d => d.saldoFavor));

  const updateFiscalData = (updatedData: MonthlyData[]) => {
    const recalculatedData = updatedData.map(month => {
        // Only calculate if regime is RESICO
        if (month.regime.includes("RESICO")) {
            const totalIsr = month.totalIncome * getResicoIsrRate(month.totalIncome);
            const calculatedIsrAPagar = totalIsr - month.isrRetenido;
            const calculatedIvaAPagar = month.ivaTrasladado - month.ivaAcreditable - month.ivaRetenido;

            return {
                ...month,
                isrAPagar: Math.max(0, calculatedIsrAPagar),
                ivaAPagar: Math.max(0, calculatedIvaAPagar),
            };
        }
        return month;
    });
    setFiscalData(recalculatedData);
  };
  
  const addSaldoFavor = (newRecord: Omit<SaldoFavor, 'id' | 'status'>) => {
    const recordWithIdAndStatus: SaldoFavor = { 
        ...newRecord, 
        id: new Date().toISOString() + Math.random(),
        status: 'Pendiente' 
    };
    // Add to the separate saldos state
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
    allSaldoFavor, // This now comes from its own state
    addSaldoFavor,
    updateSaldoFavor,
    fiscalDataYears: initialFiscalDataYears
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
