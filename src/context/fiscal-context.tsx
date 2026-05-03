"use client";

import React, { createContext, useContext, useState, ReactNode } from 'react';
import initialFiscalData, { 
  type MonthlyData,
  type SaldoFavor,
  type SaldoFavorApplication,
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
  addSaldoFavor: (newRecord: Omit<SaldoFavor, 'id' | 'status' | 'remainingAmount' | 'applications'>) => void;
  updateSaldoFavor: (updatedRecord: SaldoFavor) => void;
  applyToSaldoFavor: (saldoFavorId: string, period: string, amount: number) => void;
  fiscalDataYears: { value: string; label: string; }[];
  updateRegimeForYear: (year: string, regime: string) => void;
  deleteSaldoFavor: (id: string) => void;
  deleteSaldoFavorApplication: (saldoId: string, appId: string) => void;
}

const FiscalContext = createContext<FiscalContextType | undefined>(undefined);

// --- ISR Calculation Helpers ---

// RESICO
function getResicoIsrRate(monthlyIncome: number): number {
    // Rates based on the monthly income table for RESICO.
    if (monthlyIncome <= 25000) return 0.01;
    if (monthlyIncome <= 50000) return 0.011;
    if (monthlyIncome <= 83333) return 0.015;
    if (monthlyIncome <= 208333) return 0.02;
    return 0.025;
}

// Régimen General de Actividad Empresarial
function getGeneralRegimeIsr(income: number, deductions: number): number {
    const profit = income - deductions;
    if (profit <= 0) return 0;
    
    // Updated progressive table based on user-provided 2026 monthly values
    if (profit <= 844.59) return (profit - 0.01) * 0.0192;
    if (profit <= 7168.51) return ((profit - 844.60) * 0.0640) + 16.22;
    if (profit <= 12598.02) return ((profit - 7168.52) * 0.1088) + 420.95;
    if (profit <= 14644.64) return ((profit - 12598.03) * 0.1600) + 1011.85;
    if (profit <= 17533.64) return ((profit - 14644.65) * 0.1792) + 1338.31;
    if (profit <= 35362.83) return ((profit - 17533.65) * 0.2136) + 1856.32;
    if (profit <= 55736.68) return ((profit - 35362.84) * 0.2352) + 5662.66;
    if (profit <= 106314.90) return ((profit - 55736.69) * 0.3000) + 10454.43;
    if (profit <= 141753.20) return ((profit - 106314.91) * 0.3200) + 25627.90;
    if (profit <= 425259.60) return ((profit - 141753.21) * 0.3400) + 36968.16;
    return ((profit - 425259.61) * 0.3500) + 133360.33;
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

  const addSaldoFavor = (newRecord: Omit<SaldoFavor, 'id' | 'status' | 'remainingAmount' | 'applications'>) => {
    const recordWithDefaults: SaldoFavor = { 
        ...newRecord, 
        id: new Date().toISOString() + Math.random(),
        status: 'Pendiente',
        remainingAmount: newRecord.originalAmount,
        applications: [],
    };
    setAllSaldoFavor(prev => [...prev, recordWithDefaults]);
  };

  const updateSaldoFavor = (updatedRecord: SaldoFavor) => {
    setAllSaldoFavor(prev => prev.map(item => item.id === updatedRecord.id ? updatedRecord : item));
  };
  
  const applyToSaldoFavor = (saldoFavorId: string, period: string, amount: number) => {
    setAllSaldoFavor(prev => prev.map(item => {
        if (item.id === saldoFavorId) {
            if (amount > item.remainingAmount) return item; // Safeguard

            const newRemainingAmount = item.remainingAmount - amount;

            const newApplication: SaldoFavorApplication = {
                id: new Date().toISOString() + Math.random(),
                period,
                amount,
            };

            let newStatus: SaldoFavor['status'] = 'Parcialmente Aplicado';
            if (newRemainingAmount <= 0.001) { // Floating point safety
                newStatus = 'Recuperado';
            }

            return {
                ...item,
                remainingAmount: newRemainingAmount,
                applications: [...item.applications, newApplication],
                status: newStatus,
            };
        }
        return item;
    }));
  };

  const deleteSaldoFavor = (id: string) => {
    setAllSaldoFavor(prev => prev.filter(item => item.id !== id));
  };

  const deleteSaldoFavorApplication = (saldoId: string, appId: string) => {
    setAllSaldoFavor(prev => prev.map(item => {
        if (item.id === saldoId) {
            const applicationToRemove = item.applications.find(app => app.id === appId);
            if (!applicationToRemove) return item;

            const newApplications = item.applications.filter(app => app.id !== appId);
            const newRemainingAmount = item.remainingAmount + applicationToRemove.amount;
            
            let newStatus: SaldoFavor['status'] = 'Parcialmente Aplicado';
            if (newApplications.length === 0) {
                newStatus = 'Pendiente';
            }
            
            const finalRemainingAmount = Math.min(newRemainingAmount, item.originalAmount);

            return {
                ...item,
                remainingAmount: finalRemainingAmount,
                applications: newApplications,
                status: newStatus,
            };
        }
        return item;
    }));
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
    applyToSaldoFavor,
    deleteSaldoFavor,
    deleteSaldoFavorApplication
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
