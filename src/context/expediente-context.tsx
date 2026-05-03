"use client";

import React, { createContext, useContext, useState, ReactNode } from 'react';
import { FileImage, File } from "lucide-react";

export interface Document {
  id: string;
  name: string;
  type: string;
  size: string;
  date: string;
  icon: any; // React.ElementType
}

interface ExpedienteContextType {
  documents: { [key: string]: Document[] }; // key is "YYYY-MM"
  addDocument: (period: string, doc: Omit<Document, "id">) => void;
  deleteDocument: (period: string, docId: string) => void;
}

const ExpedienteContext = createContext<ExpedienteContextType | undefined>(undefined);

export const ExpedienteProvider = ({ children }: { children: ReactNode }) => {
  const [documents, setDocuments] = useState<{ [key: string]: Document[] }>({});

  const addDocument = (period: string, docDetails: Omit<Document, "id">) => {
    const newDoc: Document = {
      ...docDetails,
      id: Math.random().toString(36).substring(7) + Date.now().toString()
    };
    
    setDocuments(prev => ({
      ...prev,
      [period]: [...(prev[period] || []), newDoc]
    }));
  };

  const deleteDocument = (period: string, docId: string) => {
    setDocuments(prev => {
      const updatedDocs = { ...prev };
      if (updatedDocs[period]) {
        updatedDocs[period] = updatedDocs[period].filter(doc => doc.id !== docId);
      }
      return updatedDocs;
    });
  };

  return (
    <ExpedienteContext.Provider value={{ documents, addDocument, deleteDocument }}>
      {children}
    </ExpedienteContext.Provider>
  );
};

export const useExpediente = () => {
  const context = useContext(ExpedienteContext);
  if (context === undefined) {
    throw new Error('useExpediente must be used within an ExpedienteProvider');
  }
  return context;
};
