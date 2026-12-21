import type { SubjectUploadedResource } from '../types/campus';

export const STOP_WORDS = new Set([
  'draw','each','sketch','labelled','labeled','show','every','list','points','evaluation','scheme',
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as', 'into',
  'about', 'along', 'and', 'or', 'but', 'if', 'then', 'than', 'that', 'this',
  'these', 'those', 'it', 'its', 'they', 'their', 'them', 'we', 'our', 'you',
  'your', 'can', 'could', 'should', 'would', 'will', 'shall', 'may', 'might',
  'do', 'does', 'did', 'have', 'has', 'had', 'what', 'which', 'who', 'whom',
  'how', 'why', 'when', 'where', 'explain', 'describe', 'discuss', 'illustrate',
  'outline', 'define', 'write', 'short', 'note', 'notes', 'answer', 'marks',
  'mark', 'vtu', 'exam', 'give', 'tell', 'me', 'using', 'based', 'detail',
  'detailed', 'brief', 'briefly', 'neat', 'diagram', 'various', 'different',
]);

export const GENERIC_ACADEMIC_WORDS = new Set([
  'model', 'models', 'system', 'systems', 'process', 'processes', 'method', 'methods',
  'technique', 'techniques', 'concept', 'concepts', 'principle', 'principles',
  'approach', 'type', 'types', 'phase', 'phases', 'stage', 'stages', 'step', 'steps',
  'activity', 'activities', 'feature', 'features', 'characteristic', 'characteristics',
  'pros', 'cons', 'advantage', 'advantages', 'disadvantage', 'disadvantages',
  'layer', 'layers', 'framework', 'management', 'engineering', 'development', 'software',
]);

export function isGenericKeyword(kw: string): boolean {
  const parts = kw.split(/\s+/).filter(Boolean);
  return parts.length > 0 && parts.every((p) => GENERIC_ACADEMIC_WORDS.has(p));
}

export function normalizeChatbotSubjectCode(code: string): string {
  return String(code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .trim();
}

export function resourceBelongsToSubject(
  resourceSubjectCode: string,
  activeSubjectCode: string
): boolean {
  const resNorm = normalizeChatbotSubjectCode(resourceSubjectCode);
  const activeNorm = normalizeChatbotSubjectCode(activeSubjectCode);
  if (!resNorm || !activeNorm) return false;
  return resNorm === activeNorm;
}

export function resourceVisibleToUser(
  resource: Pick<SubjectUploadedResource, 'visibility' | 'ownerId'>,
  viewerId?: string | null,
  viewerRole?: string | null
): boolean {
  if (resource.visibility === 'official') return true;
  if (viewerRole === 'admin') return true;
  if (!viewerId) return false;
  return resource.ownerId === viewerId;
}

export function resourceIsReady(
  resource: Pick<SubjectUploadedResource, 'processingStatus'>
): boolean {
  return !resource.processingStatus || resource.processingStatus === 'ready';
}

export function extractDomainKeywords(text: string): string[] {
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];

  const tokens = cleaned
    .split(/[\s-]+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  const unique = new Set<string>(tokens);
  for (let i = 0; i < tokens.length - 1; i += 1) {
    unique.add(`${tokens[i]} ${tokens[i + 1]}`);
  }
  return Array.from(unique);
}

export function computeLightweightTextEmbedding(text: string, dims = 64): number[] {
  const vec = new Array<number>(dims).fill(0);
  const keywords = extractDomainKeywords(text);
  if (keywords.length === 0) return vec;

  for (const token of keywords) {
    let h = 2166136261;
    for (let i = 0; i < token.length; i += 1) {
      h ^= token.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % dims;
    const sign = (h & 1) === 0 ? 1 : -1;
    const weight = token.includes(' ') ? 1.6 : isGenericKeyword(token) ? 0.35 : 1.0;
    vec[idx] += sign * weight;
  }

  let normSq = 0;
  for (let i = 0; i < dims; i += 1) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let i = 0; i < dims; i += 1) {
      vec[i] = Math.round((vec[i] / norm) * 10000) / 10000;
    }
  }
  return vec;
}

export function cosineSimilarity(a?: number[], b?: number[]): number {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
