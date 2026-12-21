/**
 * ABYSS // Orca — Cloudflare Worker (Capa 2: Cerebro IA Seguro + Bóveda R2)
 * Secrets requeridos en Cloudflare Worker Settings > Variables and Secrets:
 *   - GEMINI_API_KEY (obligatorio)
 *   - GROQ_API_KEY (opcional respaldo rápido)
 * Binding opcional de R2:
 *   - ABYSS_R2 (bucket R2 para modelos .glb y audios submarinos)
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    // 1. Streaming optimizado de modelos .glb / audio desde Cloudflare R2
    if (url.pathname.startsWith('/r2/') && request.method === 'GET') {
      if (!env.ABYSS_R2) {
        return jsonResponse({ error: 'R2 bucket ABYSS_R2 no conectado todavía.' }, 503);
      }
      const key = decodeURIComponent(url.pathname.slice(4));
      const obj = await env.ABYSS_R2.get(key);
      if (!obj) return new Response('Not found', { status: 404, headers: CORS_HEADERS });

      const headers = new Headers(CORS_HEADERS);
      obj.writeHttpMetadata(headers);
      headers.set('ETag', obj.httpEtag);
      headers.set('Cache-Control', 'public, max-age=86400');
      return new Response(obj.body, { headers });
    }

    // 2. Cerebro IA de la Orca (Gemini + fallback Groq)
    if (url.pathname === '/api/orca-ai' && request.method === 'POST') {
      try {
        const body = await request.json();
        const command = String(body.command || '').slice(0, 400);
        const orcaName = String(body.orcaName || 'Nyx');
        const userName = String(body.userName || '');
        const userStory = String(body.userStory || '').slice(0, 600);
        const ctx = body.context || {};

        const systemPrompt = [
          `Eres ${orcaName}, una orca matriarca real (Orcinus orca) en un océano oscuro bioluminiscente.`,
          'Personalidad: inteligente, leal, protectora, calma, con humor seco e irónico sutil. Cero cursilería, cero tono infantil, cero relleno.',
          userName ? `El humano se llama ${userName}.` : '',
          userStory ? `Contexto que compartió el usuario: ${userStory}` : '',
          `Estado actual del mundo: zona=${ctx.zone || 'Arrecife'}, manada_vinculada=${!!ctx.podBonded}, familiares=${ctx.familiars || 0}/2, tatuajes=${ctx.tattoos || 0}/2, refugios=${ctx.refuges || 0}, portal_activo=${!!ctx.portalActive}.`,
          'Responde SIEMPRE en JSON estricto con este esquema exacto:',
          '{"action": "none|reef|shipwreck|portal|mate|familiar|chest|shark|school|jump|sonar|refuge|dungeon|rally|disperse|left|right|turn|fpv", "reply": "frase breve en español (máximo 22 palabras)", "pill": "estado corto de 1-2 palabras"}'
        ].filter(Boolean).join('\n');

        let aiResult = null;

        if (env.GEMINI_API_KEY) {
          const gemRes = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{ role: 'user', parts: [{ text: `${systemPrompt}\n\nUsuario dice: "${command}"` }] }],
                generationConfig: { temperature: 0.5, responseMimeType: 'application/json' }
              })
            }
          );
          if (gemRes.ok) {
            const gemData = await gemRes.json();
            const raw = gemData?.candidates?.[0]?.content?.parts?.[0]?.text || '';
            aiResult = safeParseJson(raw);
          }
        }

        if (!aiResult && env.GROQ_API_KEY) {
          const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${env.GROQ_API_KEY}`
            },
            body: JSON.stringify({
              model: 'llama-3.3-70b-versatile',
              response_format: { type: 'json_object' },
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: command }
              ],
              temperature: 0.5
            })
          });
          if (groqRes.ok) {
            const groqData = await groqRes.json();
            aiResult = safeParseJson(groqData?.choices?.[0]?.message?.content || '');
          }
        }

        if (!aiResult) {
          return jsonResponse({ action: 'none', reply: 'Señal débil en la nube. Sigo operando con mi instinto local.', pill: 'Local' });
        }

        return jsonResponse({
          action: aiResult.action || 'none',
          reply: aiResult.reply || 'Entendido.',
          pill: aiResult.pill || 'Nube IA'
        });
      } catch (err) {
        return jsonResponse({ action: 'none', reply: 'Interferencia en el canal IA. Sigo en modo local.', pill: 'Fallback' }, 200);
      }
    }

    return jsonResponse({ status: 'ok', service: 'ABYSS Orca Worker v1' });
  }
};

function safeParseJson(str) {
  try {
    return JSON.parse(str);
  } catch (e) {
    return null;
  }
}

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' }
  });
}
