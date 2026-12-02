/**
 * Unified AI Provider Manager for CampusConnect AI.
 * Orchestrates online (Gemini, Groq) and local (Ollama) AI models with automatic failover,
 * vision-aware multimodal processing, web search tool execution, and clear diagnostic reporting.
 */

import fs from 'fs';
import path from 'path';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type {
  AnswerMode,
  DocumentChunk,
  ExamMarks,
  ExtractedFigure,
} from '../types/campus';
import {
  formatFiguresForPrompt,
  getDocumentFiguresDir,
  injectMissingFiguresIntoAnswer,
  normalizeTextbookFigureTokens,
} from './diagramExtractor';
import { isConversationalQuery, generateConversationalResponse } from './conversationalHelper';
import { cleanQuestionTopic, extractExamMarks, isVtuExamAnswerRequest, isVtuExamPredictionRequest, resolveTopicTitle, synthesizeLocalAnswer } from './aiOrchestrator';

export type AiProviderId = 'ollama' | 'gemini' | 'groq' | 'local_engine';

export interface ProviderHealthReport {
  ollama: {
    available: boolean;
    endpoint: string;
    models: string[];
    defaultTextModel: string;
    defaultVisionModel: string;
    error?: string;
  };
  gemini: {
    available: boolean;
    defaultModel: string;
    error?: string;
  };
  groq: {
    available: boolean;
    model: string;
    error?: string;
  };
  activePriority: AiProviderId[];
}

export interface WebSearchCitation {
  title: string;
  snippet: string;
  url: string;
}

export interface UnifiedGenerationParams {
  docTitle: string;
  query: string;
  mode?: AnswerMode;
  marks?: ExamMarks;
  resolutionSummary?: string;
  evidenceXml?: string;
  chunks: DocumentChunk[];
  figures?: ExtractedFigure[];
  currentPdfPage?: number;
  userScreenshotBase64?: string;
  enableWebSearch?: boolean;
  preferredProvider?: AiProviderId;
}

export interface UnifiedGenerationResult {
  text: string;
  aiSource: AiProviderId;
  modelUsed: string;
  aiNotice?: string;
  isVtuExam: boolean;
  isVtuExamAnswer: boolean;
  examMarks?: ExamMarks;
  figures: ExtractedFigure[];
  webCitations?: WebSearchCitation[];
}

const OLLAMA_ENDPOINT = process.env.OLLAMA_URL || 'http://localhost:11434';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_GROQ_MODEL = 'qwen/qwen3.8-27b';

/**
 * Checks the real-time health and model availability of all local and online providers.
 */
export async function checkProviderHealth(): Promise<ProviderHealthReport> {
  const report: ProviderHealthReport = {
    ollama: {
      available: false,
      endpoint: OLLAMA_ENDPOINT,
      models: [],
      defaultTextModel: 'qwen2.5:7b',
      defaultVisionModel: 'moondream:latest',
    },
    gemini: {
      available: false,
      defaultModel: process.env.GEMINI_GENERATION_MODEL || 'gemini-4-hydrogen',
    },
    groq: {
      available: false,
      model: process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL,
    },
    activePriority: [],
  };

  // 1. Check Ollama
  try {
    const res = await fetch(`${OLLAMA_ENDPOINT}/api/tags`, {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      const data = await res.json() as { models?: Array<{ name: string }> };
      const modelNames = (data.models || []).map((m) => m.name);
      report.ollama.available = true;
      report.ollama.models = modelNames;
      if (modelNames.includes('qwen2.5:7b')) report.ollama.defaultTextModel = 'qwen2.5:7b';
      else if (modelNames.includes('qwen2.5:latest')) report.ollama.defaultTextModel = 'qwen2.5:latest';
      else if (modelNames.includes('qwen2.5:3b')) report.ollama.defaultTextModel = 'qwen2.5:3b';
      else if (modelNames[0]) report.ollama.defaultTextModel = modelNames[0];

      if (modelNames.includes('moondream:latest') || modelNames.includes('moondream')) {
        report.ollama.defaultVisionModel = 'moondream';
      }
    }
  } catch (err: unknown) {
    report.ollama.error = err instanceof Error ? err.message : 'Ollama server offline on localhost:11434';
  }

  // 2. Check Gemini Key
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey && geminiKey !== 'YOUR_GEMINI_API_KEY' && geminiKey.trim().length > 10) {
    report.gemini.available = true;
  } else {
    report.gemini.error = 'GEMINI_API_KEY not configured in .env';
  }

  // 3. Check Groq Key
  const groqKey = process.env.GROQ_API_KEY;
  if (groqKey && groqKey !== 'YOUR_GROQ_API_KEY' && groqKey.trim().length > 10) {
    report.groq.available = true;
  } else {
    report.groq.error = 'GROQ_API_KEY not configured in .env';
  }

  // Determine active priority chain
  if (report.gemini.available) report.activePriority.push('gemini');
  if (report.ollama.available) report.activePriority.push('ollama');
  if (report.groq.available) report.activePriority.push('groq');
  report.activePriority.push('local_engine');

  return report;
}

/**
 * Searches online academic repositories (Wikipedia API & academic search)
 * when online research is requested or syllabus comparison is required.
 */
export async function searchOnlineKnowledge(query: string): Promise<WebSearchCitation[]> {
  const cleanQ = cleanQuestionTopic(query);
  if (!cleanQ || cleanQ.length < 3) return [];

  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQ)}&utf8=&format=json`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'CampusConnectAcademicAssistant/2.0' },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return [];
    const data = await res.json() as {
      query?: { search?: Array<{ title: string; snippet: string; pageid: number }> };
    };

    const items = data.query?.search || [];
    return items.slice(0, 3).map((item) => ({
      title: item.title,
      snippet: item.snippet.replace(/<[^>]+>/g, '').trim(),
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/\s+/g, '_'))}`,
    }));
  } catch {
    return [];
  }
}

/**
 * Visual inspection of diagram images with local Ollama Vision model (moondream)
 */
export async function inspectDiagramWithOllamaVision(params: {
  imageBuffer: Buffer;
  mimeType?: string;
  prompt: string;
}): Promise<string> {
  const b64 = params.imageBuffer.toString('base64');
  try {
    const res = await fetch(`${OLLAMA_ENDPOINT}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'moondream',
        prompt: params.prompt,
        images: [b64],
        stream: false,
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`Ollama Vision HTTP ${res.status}`);
    const data = await res.json() as { response?: string };
    return String(data.response || '').trim();
  } catch (err) {
    console.warn('Ollama vision inspection error:', err);
    return '';
  }
}

/**
 * Executes chat inference against local Ollama model.
 */
async function callOllamaChat(params: {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  imagesBase64?: string[];
  timeoutMs?: number;
}): Promise<string> {
  const messages: Array<{ role: string; content: string; images?: string[] }> = [
    { role: 'system', content: params.systemPrompt },
    {
      role: 'user',
      content: params.userPrompt,
      ...(params.imagesBase64 && params.imagesBase64.length > 0 ? { images: params.imagesBase64 } : {}),
    },
  ];

  const res = await fetch(`${OLLAMA_ENDPOINT}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: params.model,
      messages,
      stream: false,
      options: {
        temperature: 0.25,
        num_ctx: 8192,
      },
    }),
    signal: AbortSignal.timeout(params.timeoutMs || 45000),
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`Ollama chat error HTTP ${res.status}: ${errorText}`);
  }

  const data = await res.json() as { message?: { content?: string } };
  return String(data.message?.content || '').trim();
}

function sanitizeFigureTokensInOutput(text: string, figures: ExtractedFigure[]): string {
  const validIds = new Set(figures.map((f) => f.id));
  const validBareIds = new Set(figures.map((f) => f.id.replace(/\.png$/i, '')));

  // Remove any hallucinated single-bracket [TEXTBOOK_FIGURE:...] or ungrounded double-bracket tokens
  let cleaned = text.replace(
    /```(?:plaintext|text|diagram)?\s*\n\s*\[{1,2}\s*TEXTBOOK_FIGURE:\s*([a-zA-Z0-9._-]+)\s*\]{1,2}\s*\n\s*```/gi,
    (_m, id: string) => {
      const bare = id.replace(/\.png$/i, '');
      return validIds.has(id) || validBareIds.has(bare) ? `[[TEXTBOOK_FIGURE:${bare}]]` : '';
    }
  );

  cleaned = cleaned.replace(
    /\[{1,2}\s*TEXTBOOK_FIGURE:\s*([a-zA-Z0-9._-]+)\s*\]{1,2}/gi,
    (_m, id: string) => {
      const bare = id.replace(/\.png$/i, '');
      return validIds.has(id) || validBareIds.has(bare) ? `[[TEXTBOOK_FIGURE:${bare}]]` : '';
    }
  );

  return normalizeTextbookFigureTokens(injectMissingFiguresIntoAnswer(cleaned, figures));
}

/**
 * Master Unified Generation Function:
 * Tries Gemini -> Ollama (Local) -> Groq -> Local Rule-based Synthesis.
 */
export async function generateUnifiedAnswer(
  params: UnifiedGenerationParams
): Promise<UnifiedGenerationResult> {
  const figures = params.figures || [];
  const mode = params.mode || 'vtu_exam';
  const resolvedMarks = extractExamMarks(params.query, params.marks);
  const isVtuExamAnswer = isVtuExamAnswerRequest(params.query, mode, resolvedMarks);
  const isVtuExam = isVtuExamAnswer ? false : isVtuExamPredictionRequest(params.query, mode);
  const examMarks = resolvedMarks ?? (isVtuExamAnswer ? 10 : undefined);

  // Check if live web search should be incorporated
  let webCitations: WebSearchCitation[] = [];
  const wantsWeb = Boolean(
    params.enableWebSearch ||
    /\b(web\s+search|search\s+online|latest|recent|documentation|standard|ieee|rfc)\b/i.test(params.query)
  );
  if (wantsWeb) {
    webCitations = await searchOnlineKnowledge(params.query);
  }

  // Check health and available providers
  const health = await checkProviderHealth();

  // Prepare images for multimodal vision models
  const imageBase64List: string[] = [];
  for (const fig of figures.slice(0, 3)) {
    const figPath = path.join(getDocumentFiguresDir(fig.documentId), `${fig.id}.png`);
    if (fs.existsSync(figPath)) {
      imageBase64List.push(fs.readFileSync(figPath).toString('base64'));
    }
  }
  if (params.userScreenshotBase64) {
    imageBase64List.unshift(params.userScreenshotBase64);
  }

  // Build academic system instruction & user prompt
  const webBlock = webCitations.length > 0
    ? `\n\n<online_web_research>\n${webCitations.map((c, i) => `[Web Source ${i+1}]: ${c.title} (${c.url})\nSummary: ${c.snippet}`).join('\n\n')}\n</online_web_research>\n`
    : '';

  const systemInstruction = [
    'You are CampusConnect Superintelligence AI, a distinguished VTU professor and computer science examiner.',
    'Follow these non-negotiable academic standards:',
    '1. Structure answers with crisp numbered sections: Introduction, Neat Labelled Diagram Walkthrough, Core Principle, Operational Mechanism, Technical Comparison Table (where appropriate), and an Important Exam Tip.',
    figures.length > 0
      ? '2. Original textbook figures ARE provided in <original_textbook_figures>. Reference their exact tokens inline on their own line: [[TEXTBOOK_FIGURE:<id>]], followed immediately by a technical explanation of labels and connections. Never wrap [[TEXTBOOK_FIGURE:...]] in code blocks.'
      : '2. No extracted textbook figures were matched for this query. Do NOT output or invent any [TEXTBOOK_FIGURE:...] or [[TEXTBOOK_FIGURE:...]] placeholder tokens. Instead, include a clean ```diagram``` ASCII/box walkthrough.',
    '3. Ground explanations strictly in verified evidence. Never hallucinate page numbers or claim unavailable diagrams.',
    '4. When referencing external web sources, clearly cite them as [Web: Title] distinct from textbook [PDF p.X] references.',
  ].join('\n');

  const userPrompt = [
    `Student Question: "${params.query}"`,
    `Reference Textbook: "${params.docTitle}"`,
    `Current Page: ${params.currentPdfPage || 1}`,
    `Requested Format: ${isVtuExamAnswer ? `VTU ${examMarks}-Mark Complete Examination Answer` : mode.replace('_', ' ')}`,
    params.evidenceXml ? `\n<textbook_evidence>\n${params.evidenceXml}\n</textbook_evidence>` : '',
    figures.length > 0 ? `\n<original_textbook_figures>\n${formatFiguresForPrompt(figures)}\n</original_textbook_figures>` : '',
    webBlock,
  ].join('\n');

  // Provider execution order
  const providerChain: AiProviderId[] = [];
  if (
    params.preferredProvider &&
    params.preferredProvider !== 'local_engine' &&
    health[params.preferredProvider as 'ollama' | 'gemini' | 'groq']?.available
  ) {
    providerChain.push(params.preferredProvider);
  }
  for (const p of health.activePriority) {
    if (!providerChain.includes(p)) providerChain.push(p);
  }

  const errors: Record<string, string> = {};

  for (const provider of providerChain) {
    // --- 1. GEMINI PROVIDER ---
    if (provider === 'gemini' && health.gemini.available) {
      const geminiModels = Array.from(
        new Set([health.gemini.defaultModel, 'gemini-3.1-flash-lite'])
      );
      for (const model of geminiModels) {
        try {
          const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
          const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
          for (const b64 of imageBase64List.slice(0, 3)) {
            parts.push({ inlineData: { mimeType: 'image/png', data: b64 } });
          }
          parts.push({ text: userPrompt });

          const resp = await Promise.race([
            client.models.generateContent({
              model,
              contents: { parts },
              config: { systemInstruction },
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`Gemini ${model} timed out after 14s`)), 14000)
            ),
          ]);

          const text = (resp.text || '').trim();
          if (text) {
            return {
              text: sanitizeFigureTokensInOutput(text, figures),
              aiSource: 'gemini',
              modelUsed: model,
              isVtuExam,
              isVtuExamAnswer,
              examMarks,
              figures,
              webCitations,
            };
          }
        } catch (err: unknown) {
          errors.gemini = err instanceof Error ? err.message : String(err);
        }
      }
    }

    // --- 2. OLLAMA PROVIDER (Local GPU/CPU Inference) ---
    if (provider === 'ollama' && health.ollama.available) {
      try {
        let diagramVisualContext = '';
        if (imageBase64List.length > 0 && health.ollama.defaultVisionModel === 'moondream') {
          try {
            const buf = Buffer.from(imageBase64List[0], 'base64');
            const visualNotes = await inspectDiagramWithOllamaVision({
              imageBuffer: buf,
              prompt: 'Describe this technical textbook diagram: identify all labels, arrows, blocks, lines, and components in detail.',
            });
            if (visualNotes) {
              diagramVisualContext = `\n\n<diagram_visual_inspection>\n${visualNotes}\n</diagram_visual_inspection>\n`;
            }
          } catch {
            // Ignore visual inspection failure
          }
        }

        const chosenModel = health.ollama.defaultTextModel || 'qwen2.5:7b';
        const finalUserPrompt = userPrompt + diagramVisualContext;

        const text = await callOllamaChat({
          model: chosenModel,
          systemPrompt: systemInstruction,
          userPrompt: finalUserPrompt,
          timeoutMs: 65000,
        });

        if (text) {
          const failoverNote = errors.gemini
            ? `Answered via local Ollama (${chosenModel}) with visual reasoning after online Gemini was unavailable.`
            : `Answered via local Ollama (${chosenModel}).`;
          return {
            text: sanitizeFigureTokensInOutput(text, figures),
            aiSource: 'ollama',
            modelUsed: chosenModel,
            aiNotice: failoverNote,
            isVtuExam,
            isVtuExamAnswer,
            examMarks,
            figures,
            webCitations,
          };
        }
      } catch (err: unknown) {
        errors.ollama = err instanceof Error ? err.message : String(err);
      }
    }

    // --- 3. GROQ PROVIDER ---
    if (provider === 'groq' && health.groq.available) {
      try {
        const res = await fetch(GROQ_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${process.env.GROQ_API_KEY}`,
          },
          body: JSON.stringify({
            model: health.groq.model,
            messages: [
              { role: 'system', content: systemInstruction },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.3,
            max_tokens: 3000,
          }),
          signal: AbortSignal.timeout(25000),
        });

        if (res.ok) {
          const data = await res.json() as { choices?: Array<{ message?: { content?: string } }> };
          const text = (data.choices?.[0]?.message?.content || '').trim();
          if (text) {
            return {
              text: sanitizeFigureTokensInOutput(text, figures),
              aiSource: 'groq',
              modelUsed: health.groq.model,
              aiNotice: 'Answered via secondary AI provider Groq.',
              isVtuExam,
              isVtuExamAnswer,
              examMarks,
              figures,
              webCitations,
            };
          }
        }
      } catch (err: unknown) {
        errors.groq = err instanceof Error ? err.message : String(err);
      }
    }
  }

  // --- 4. TIER 4: Local Rule-Based Synthesis Engine ---
  const synthesized = synthesizeLocalAnswer({
    docTitle: params.docTitle,
    query: params.query,
    mode,
    chunks: params.chunks,
    figures,
    isVtuExam,
    isVtuExamAnswer,
    examMarks,
  });

  return {
    text: sanitizeFigureTokensInOutput(synthesized, figures),
    aiSource: 'local_engine',
    modelUsed: 'local-rule-engine',
    aiNotice: Object.keys(errors).length > 0
      ? `Local rule synthesis engine active. All AI providers failed or were unconfigured (${Object.entries(errors).map(([k, v]) => `${k}: ${v}`).join('; ')}).`
      : undefined,
    isVtuExam,
    isVtuExamAnswer,
    examMarks,
    figures,
    webCitations,
  };
}
