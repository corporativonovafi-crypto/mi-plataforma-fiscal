/**
 * Proveedor de lenguaje del asistente.
 *
 * Sin clave configurada el asistente funciona en modo determinista: interpreta
 * la instrucción y usa las mismas funciones del sistema. Con clave, el modelo
 * sólo decide qué herramienta llamar; los datos que recibe ya vienen filtrados
 * por empresa.
 */

import { decryptSecret } from '../ai.js';


/** Configuración activa de la empresa, o null si no hay clave. */
export async function configuracionIA(db, companyId) {
  const fila = await db.get(
    'SELECT * FROM ai_provider_keys WHERE company_id = ? AND is_active = 1 ORDER BY updated_at DESC LIMIT 1',
    [companyId],
  );
  if (!fila || !fila.key_encrypted) return null;
  try {
    return {
      provider: fila.provider,
      // El modelo lo elige el superadministrador; no hay valor por omisión.
      model: fila.model || null,
      apiKey: decryptSecret(fila.key_encrypted),
      baseUrl: fila.base_url || null,
    };
  } catch {
    return null;
  }
}

/**
 * Llamada al modelo con herramientas. No entrena con los datos: se usan los
 * endpoints de API (no los de consumo masivo) y no se envía nada más que el
 * contexto de la empresa activa.
 */
export async function llamarModelo(config, { system, messages, tools = [] }) {
  if (!config?.apiKey) return { deterministic: true };
  if (!config.model) throw new Error('Falta el modelo: el superadministrador debe elegirlo en la configuración de IA.');

  if (config.provider === 'anthropic') {
    const url = `${config.baseUrl || 'https://api.anthropic.com'}/v1/messages`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: 1024,
        system,
        messages,
        tools,
      }),
    });
    if (!res.ok) throw new Error(`El proveedor respondió ${res.status}`);
    const data = await res.json();
    const texto = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    const tools2 = (data.content || []).filter((c) => c.type === 'tool_use').map((c) => ({ name: c.name, input: c.input }));
    return { texto, tools: tools2, usage: data.usage || {} };
  }

  if (config.provider === 'openai') {
    const url = `${config.baseUrl || 'https://api.openai.com/v1'}/chat/completions`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({ model: config.model, messages: [{ role: 'system', content: system }, ...messages], tools }),
    });
    if (!res.ok) throw new Error(`El proveedor respondió ${res.status}`);
    const data = await res.json();
    const m = data.choices?.[0]?.message || {};
    return {
      texto: m.content || '',
      tools: (m.tool_calls || []).map((t) => ({ name: t.function?.name, input: JSON.parse(t.function?.arguments || '{}') })),
      usage: data.usage || {},
    };
  }

  throw new Error(`Proveedor no soportado: ${config.provider}`);
}
