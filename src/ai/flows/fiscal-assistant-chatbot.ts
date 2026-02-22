'use server';
/**
 * @fileOverview A basic fiscal assistant chatbot that answers simple questions about
 * fiscal regimes, general tax principles, and monthly obligations in easy-to-understand language.
 *
 * - chatWithFiscalAssistant - A function that handles the fiscal assistant chat process.
 * - ChatWithFiscalAssistantInput - The input type for the chatWithFiscalAssistant function.
 * - ChatWithFiscalAssistantOutput - The return type for the chatWithFiscalAssistant function.
 */

import {ai} from '@/ai/genkit';
import {z} from 'genkit';

const ChatWithFiscalAssistantInputSchema = z.object({
  question: z.string().describe('The user\'s question about fiscal topics.'),
  fiscalRegime: z
    .enum(['RESICO', 'Régimen General de Actividad Empresarial', 'Plataformas Digitales'])
    .optional()
    .describe('The user\'s selected fiscal regime, if applicable.'),
});
export type ChatWithFiscalAssistantInput = z.infer<typeof ChatWithFiscalAssistantInputSchema>;

const ChatWithFiscalAssistantOutputSchema = z.object({
  answer: z.string().describe('The chatbot\'s simple and clear answer to the user\'s question.'),
});
export type ChatWithFiscalAssistantOutput = z.infer<typeof ChatWithFiscalAssistantOutputSchema>;

export async function chatWithFiscalAssistant(
  input: ChatWithFiscalAssistantInput
): Promise<ChatWithFiscalAssistantOutput> {
  return fiscalAssistantChatbotFlow(input);
}

const prompt = ai.definePrompt({
  name: 'fiscalAssistantChatbotPrompt',
  input: {schema: ChatWithFiscalAssistantInputSchema},
  output: {schema: ChatWithFiscalAssistantOutputSchema},
  prompt: `Eres un asistente fiscal básico para personas físicas en México. Tu objetivo es responder preguntas simples sobre regímenes fiscales, principios tributarios generales y obligaciones mensuales, utilizando un lenguaje sencillo, claro y no técnico. No proporciones asesoramiento financiero ni legal.

{{#if fiscalRegime}}
El usuario ha seleccionado el siguiente régimen fiscal: "{{fiscalRegime}}". Ten esto en cuenta al responder, adaptando la información a este régimen si es relevante.
{{/if}}

Pregunta del usuario: "{{question}}"

Responde de manera concisa y fácil de entender:`,
});

const fiscalAssistantChatbotFlow = ai.defineFlow(
  {
    name: 'fiscalAssistantChatbotFlow',
    inputSchema: ChatWithFiscalAssistantInputSchema,
    outputSchema: ChatWithFiscalAssistantOutputSchema,
  },
  async (input) => {
    const {output} = await prompt(input);
    return output!;
  }
);
