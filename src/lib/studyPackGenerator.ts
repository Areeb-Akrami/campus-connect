import { GoogleGenAI, Type } from '@google/genai';
import type {
  DocumentStudyPack,
  StudyPackGlossaryItem,
  StudyPackQuizQuestion,
} from '../types/campus.ts';
import { isNonContentPageType } from './pageClassifier.ts';
import type { TextbookPageType } from '../types/campus.ts';

export interface StudyPackSourcePage {
  pdfPage: number;
  pageType?: TextbookPageType;
  heading?: string;
  text: string;
}

const OCR_PLACEHOLDER_FRAGMENT = 'No embedded text layer was found on this scanned PDF page';
const BLANK_DIVIDER_FRAGMENT = 'Blank or divider page preserved to maintain exact PDF page numbering';

function collectRepresentativeExcerpts(pages: StudyPackSourcePage[], maxChars = 18000): {
  excerptBlock: string;
  usablePages: StudyPackSourcePage[];
} {
  const usable = pages.filter((p) => {
    if (isNonContentPageType(p.pageType)) return false;
    const text = (p.text || '').trim();
    if (text.replace(/\s+/g, '').length < 40) return false;
    if (text.includes(OCR_PLACEHOLDER_FRAGMENT) || text.includes(BLANK_DIVIDER_FRAGMENT)) return false;
    return true;
  });

  if (usable.length === 0) {
    return { excerptBlock: '', usablePages: [] };
  }

  // Sample evenly across the document (up to 16 pages) so long books & short slide decks are well covered
  const targetCount = Math.min(16, usable.length);
  const selected: StudyPackSourcePage[] = [];
  if (usable.length <= targetCount) {
    selected.push(...usable);
  } else {
    const step = (usable.length - 1) / (targetCount - 1);
    const seen = new Set<number>();
    for (let i = 0; i < targetCount; i += 1) {
      const idx = Math.round(i * step);
      if (!seen.has(idx)) {
        seen.add(idx);
        selected.push(usable[idx]);
      }
    }
  }

  const perPageBudget = Math.max(500, Math.floor(maxChars / Math.max(1, selected.length)));
  const blocks: string[] = [];
  let totalLen = 0;

  for (const p of selected) {
    const snippet = p.text.replace(/\s+/g, ' ').trim().slice(0, perPageBudget);
    const block = `[PDF Page ${p.pdfPage}${p.heading ? ` · ${p.heading}` : ''}]\n${snippet}`;
    if (totalLen + block.length > maxChars) break;
    blocks.push(block);
    totalLen += block.length;
  }

  return { excerptBlock: blocks.join('\n\n'), usablePages: usable };
}

function normalizeStudyPackResult(
  raw: {
    summaryBullets?: unknown[];
    glossary?: Array<Record<string, unknown>>;
    quizQuestions?: Array<Record<string, unknown>>;
  },
  modelUsed: string
): DocumentStudyPack | null {
  const summaryBullets = Array.isArray(raw.summaryBullets)
    ? raw.summaryBullets.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 10)
    : [];

  const glossary: StudyPackGlossaryItem[] = Array.isArray(raw.glossary)
    ? raw.glossary
        .map((item) => ({
          term: String(item?.term || '').trim(),
          definition: String(item?.definition || '').trim(),
          pdfPage:
            typeof item?.pdfPage === 'number' && Number.isFinite(item.pdfPage) && item.pdfPage > 0
              ? Math.round(item.pdfPage)
              : undefined,
        }))
        .filter((g) => g.term.length >= 2 && g.definition.length >= 8)
        .slice(0, 12)
    : [];

  const quizQuestions: StudyPackQuizQuestion[] = Array.isArray(raw.quizQuestions)
    ? raw.quizQuestions
        .map((q, idx) => {
          const options = Array.isArray(q?.options)
            ? q.options.map((o) => String(o || '').trim()).filter(Boolean).slice(0, 4)
            : [];
          const rawIdx = Number(q?.correctIndex);
          const correctIndex =
            Number.isFinite(rawIdx) && rawIdx >= 0 && rawIdx < options.length ? Math.round(rawIdx) : 0;
          return {
            id: `quiz-${Date.now().toString(36)}-${idx + 1}`,
            question: String(q?.question || '').trim(),
            options,
            correctIndex,
            explanation: String(q?.explanation || 'Grounded in the uploaded document text.').trim(),
            pdfPage:
              typeof q?.pdfPage === 'number' && Number.isFinite(q.pdfPage) && q.pdfPage > 0
                ? Math.round(q.pdfPage)
                : undefined,
          };
        })
        .filter((q) => q.question.length >= 8 && q.options.length >= 2)
        .slice(0, 6)
    : [];

  if (summaryBullets.length === 0 && glossary.length === 0 && quizQuestions.length === 0) {
    return null;
  }

  return {
    generatedAt: new Date().toISOString(),
    modelUsed,
    summaryBullets,
    glossary,
    quizQuestions,
  };
}

function buildFallbackStudyPack(title: string, usablePages: StudyPackSourcePage[]): DocumentStudyPack {
  const summaryBullets: string[] = [];
  const glossary: StudyPackGlossaryItem[] = [];
  const quizQuestions: StudyPackQuizQuestion[] = [];
  const seenTerms = new Set<string>();

  for (const page of usablePages.slice(0, 8)) {
    const clean = page.text.replace(/\s+/g, ' ').trim();
    const firstSentence = clean.split(/(?<=[.!?])\s+/)[0] || clean.slice(0, 180);
    if (firstSentence.length >= 20) {
      summaryBullets.push(`${firstSentence.slice(0, 210)} [p.${page.pdfPage}]`);
    }

    // Extract "Term: Definition" patterns when present in notes/textbooks
    for (const match of page.text.matchAll(/^([A-Z][A-Za-z0-9\s/-]{2,42}):\s+([^\n]{15,180})/gm)) {
      const term = match[1].trim();
      const def = match[2].trim();
      const key = term.toLowerCase();
      if (!seenTerms.has(key) && glossary.length < 8) {
        seenTerms.add(key);
        glossary.push({ term, definition: def, pdfPage: page.pdfPage });
      }
    }
  }

  if (summaryBullets.length === 0) {
    summaryBullets.push(`Indexed "${title}" across ${usablePages.length || 1} content page(s).`);
  }

  if (glossary.length > 0) {
    const first = glossary[0];
    quizQuestions.push({
      id: `quiz-fallback-1`,
      question: `Which description best defines "${first.term}" as covered in "${title}"?`,
      options: [
        first.definition,
        'An unrelated hardware peripheral interface.',
        'A deprecated compiler flag not used in this syllabus.',
        'None of the concepts discussed in this chapter.',
      ],
      correctIndex: 0,
      explanation: `Covered on PDF Page ${first.pdfPage ?? 1}: ${first.definition}`,
      pdfPage: first.pdfPage,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    modelUsed: 'local-rule-engine',
    summaryBullets: summaryBullets.slice(0, 8),
    glossary,
    quizQuestions,
  };
}

/**
 * Automatically generates a 1-page bulleted summary, key terminology glossary,
 * and practice quiz from an uploaded PDF textbook, lecture notes, or PPTX slide deck.
 */
export async function generateDocumentStudyPack(params: {
  title: string;
  pages: StudyPackSourcePage[];
  geminiClient: GoogleGenAI | null;
}): Promise<DocumentStudyPack> {
  const { excerptBlock, usablePages } = collectRepresentativeExcerpts(params.pages);
  if (!excerptBlock || usablePages.length === 0) {
    return buildFallbackStudyPack(params.title, usablePages);
  }

  const prompt = `You are an academic study-pack generator for university engineering students.
Analyze the following excerpts from "${params.title}" and produce a structured JSON study pack:
1. summaryBullets: 6 to 8 crisp, high-yield 1-page revision bullet points covering the core concepts (include page numbers like [p.X] at the end of bullets when clear from the excerpt).
2. glossary: 8 to 10 key technical terms found in the document, each with { term, definition, pdfPage }.
3. quizQuestions: 5 multiple-choice practice questions grounded strictly in the excerpts, each with { question, options (array of 4 concise choices), correctIndex (0-3), explanation, pdfPage }.

Excerpts:
${excerptBlock}`;

  // 1. Primary: Gemini 3.1 Flash-Lite -> Gemini 4 Hydrogen
  if (params.geminiClient) {
    for (const geminiModel of ['gemini-3.1-flash-lite', 'gemini-4-hydrogen']) {
      try {
        const resp = await Promise.race([
          params.geminiClient.models.generateContent({
            model: geminiModel,
            contents: prompt,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  summaryBullets: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  glossary: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        term: { type: Type.STRING },
                        definition: { type: Type.STRING },
                        pdfPage: { type: Type.INTEGER },
                      },
                      required: ['term', 'definition'],
                    },
                  },
                  quizQuestions: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        question: { type: Type.STRING },
                        options: { type: Type.ARRAY, items: { type: Type.STRING } },
                        correctIndex: { type: Type.INTEGER },
                        explanation: { type: Type.STRING },
                        pdfPage: { type: Type.INTEGER },
                      },
                      required: ['question', 'options', 'correctIndex', 'explanation'],
                    },
                  },
                },
                required: ['summaryBullets', 'glossary', 'quizQuestions'],
              },
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Study pack generation timed out')), 25000)
          ),
        ]);

        const rawText = (resp.text || '').trim();
        if (rawText) {
          const parsed = JSON.parse(rawText);
          const normalized = normalizeStudyPackResult(parsed, geminiModel);
          if (normalized) return normalized;
        }
      } catch (err) {
        console.warn(`Gemini Study Pack (${geminiModel}) warning:`, err instanceof Error ? err.message : err);
      }
    }
  }

  // 2. Secondary: Local Ollama JSON fallback if online
  try {
    const ollamaUrl = process.env.OLLAMA_URL || 'http://localhost:11434';
    const tagsRes = await fetch(`${ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(2000) });
    if (tagsRes.ok) {
      const tagsData = (await tagsRes.json()) as { models?: Array<{ name: string }> };
      const names = (tagsData.models || []).map((m) => m.name);
      const model =
        names.find((n) => n === 'qwen2.5:7b') ||
        names.find((n) => n === 'qwen2.5:latest') ||
        names[0];
      if (model) {
        const chatRes = await fetch(`${ollamaUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            stream: false,
            format: 'json',
            messages: [
              {
                role: 'system',
                content:
                  'Return strictly valid JSON with keys summaryBullets (string[]), glossary ({term,definition,pdfPage}[]), quizQuestions ({question,options,correctIndex,explanation,pdfPage}[]).',
              },
              { role: 'user', content: prompt.slice(0, 10000) },
            ],
          }),
          signal: AbortSignal.timeout(35000),
        });
        if (chatRes.ok) {
          const data = (await chatRes.json()) as { message?: { content?: string } };
          const parsed = JSON.parse(String(data.message?.content || '{}'));
          const normalized = normalizeStudyPackResult(parsed, `ollama:${model}`);
          if (normalized) return normalized;
        }
      }
    }
  } catch {
    // Fall back to deterministic generator below
  }

  return buildFallbackStudyPack(params.title, usablePages);
}
