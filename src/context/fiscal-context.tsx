"use client";

import React, { createContext, useContext, useState, ReactNode } from 'react';
import initialFiscalData, { 
  type MonthlyData, 
  allInvoices as initialAllInvoices, 
  allSaldoFavor as initialAllSaldoFavor, 
  fiscalDataYears as initialFiscalDataYears 
} from '@/lib/fiscal-data';

interface FiscalContextType {
  fiscalData: MonthlyData[];
  updateFiscalData: (updatedData: MonthlyData[]) => void;
  getFiscalDataForYear: (year: string) => MonthlyData[];
  allInvoices: any[]; // Invoice type
  allSaldoFavor: any[]; // SaldoFavor type
  fiscalDataYears: { value: string; label: string; }[];
}

const FiscalContext = createContext<FiscalContextType | undefined>(undefined);

export const FiscalDataProvider = ({ children }: { children: ReactNode }) => {
  const [fiscalData, setFiscalData] = useState<MonthlyData[]>(initialFiscalData);

  const updateFiscalData = (updatedData: MonthlyData[]) => {
    setFiscalData(updatedData);
  };
  
  const getFiscalDataForYear = (year: string) => {
    return fiscalData.filter(d => d.period.startsWith(year)).sort((a, b) => new Date(b.period).getTime() - new Date(a.period).getTime());
  };
  
  const allInvoices = fiscalData.flatMap(d => d.invoices);
  const allSaldoFavor = [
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

  const value = {
    fiscalData,
    updateFiscalData,
    getFiscalDataForYear,
    allInvoices,
    allSaldoFavor,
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
