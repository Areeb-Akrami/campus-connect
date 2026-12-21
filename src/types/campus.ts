export type UserRole = 'student' | 'teacher' | 'admin';

export type AccountStatus = 'active' | 'pending_verification' | 'suspended';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  status: AccountStatus;
  rollOrEmployeeId: string;
  departmentId: string;
  semesterLabel?: string;
  classIds: string[];
  avatarUrl?: string;
  createdAt: string;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  branch: string;
  headName: string;
  studentCount: number;
}

export interface AcademicClass {
  id: string;
  departmentId: string;
  code: string;
  section: string;
  semesterNumber: number;
  academicYear: string;
  studentCount: number;
}

export interface Subject {
  id: string;
  code: string;
  title: string;
  departmentId: string;
  semesterNumber: number;
  credits: number;
  teacherId: string;
  teacherName: string;
  classIds: string[];
  description: string;
  modules: string[];
  progressPercent: number;
}

export interface TextbookPassage {
  id: string;
  heading?: string;
  contentType: 'prose' | 'equation' | 'table' | 'definition' | 'diagram';
  text: string;
  diagramUrl?: string;
  diagramCaption?: string;
  tableRows?: string[][];
}

export type TextbookPageType =
  | 'content'
  | 'cover'
  | 'copyright'
  | 'toc'
  | 'preface'
  | 'index'
  | 'bibliography'
  | 'blank'
  | 'chapter_opener';

export interface TextbookPage {
  pdfPage: number;
  printedPage: number | null;
  printedLabel: string | null;
  chapter: string;
  section: string;
  pageType?: TextbookPageType;
  ocrApplied?: boolean;
  passages: TextbookPassage[];
}

export interface DocumentChunk {
  chunkId: string;
  documentId: string;
  pdfPage: number;
  printedPage: number | null;
  printedLabel: string | null;
  chapter: string;
  section: string;
  heading: string;
  contentType: TextbookPassage['contentType'];
  passageId: string;
  text: string;
  diagramUrl?: string;
  embeddingModelVersion: string;
}

export interface IngestionJob {
  id: string;
  documentId: string;
  status: 'queued' | 'processing' | 'ready' | 'partial_failure' | 'failed';
  totalPages: number;
  processedPages: number;
  ocrPages: number;
  failedPages: number[];
  updatedAt: string;
}

export interface ExtractedFigure {
  id: string;
  documentId: string;
  pdfPage: number;
  printedPage: number | null;
  printedLabel: string | null;
  figureNumber?: string;
  caption: string;
  description: string;
  subject?: string;
  chapterContext?: string;
  surroundingText?: string;
  pageType?: TextbookPageType;
  figureType: string;
  keywords: string[];
  imageUrl: string;
  width: number;
  height: number;
  bbox: [number, number, number, number];
  source: 'gemini_vision' | 'layout_crop';
  verifiedStageA?: boolean;
  verifiedStageB?: boolean;
  verificationConfidence?: number;
  verificationReason?: string;
  createdAt: string;
}

export interface RejectedFigureRecord {
  id?: string;
  pdfPage: number;
  caption: string;
  stage: 'page_filter' | 'stage_a' | 'stage_b';
  reason: string;
}

export interface FigurePipelineDiagnostics {
  candidatePagesFound: number;
  candidateFiguresDetected: number;
  figuresRejected: number;
  figuresExtracted: number;
  figuresValidated: number;
  figuresDisplayed: number;
  rejectedDetails?: RejectedFigureRecord[];
}

export interface StudyPackGlossaryItem {
  term: string;
  definition: string;
  pdfPage?: number;
}

export interface StudyPackQuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  pdfPage?: number;
}

export interface DocumentStudyPack {
  notice?: string;
  generatedAt: string;
  modelUsed: string;
  summaryBullets: string[];
  glossary: StudyPackGlossaryItem[];
  quizQuestions: StudyPackQuizQuestion[];
}

export interface AcademicDocument {
  id: string;
  ownerId: string;
  ownerName: string;
  subjectId: string;
  subjectCode: string;
  semesterNumber: number;
  moduleName: string;
  title: string;
  author: string;
  edition: string;
  category: 'textbook' | 'lecture_notes' | 'presentation' | 'reference';
  fileType: 'pdf';
  hasPdfFile?: boolean;
  originalFileName?: string;
  contentHash: string;
  fileSizeLabel: string;
  totalPdfPages: number;
  printedPageOffset: number | null;
  chunkCount?: number;
  sharedClassIds: string[];
  allowDownload: boolean;
  version: number;
  ingestionJob: IngestionJob;
  pages: TextbookPage[];
  figures?: ExtractedFigure[];
  diagramCandidatePages?: number[];
  visuallyProcessedPages?: number[];
  studyPack?: DocumentStudyPack;
  createdAt: string;
}

export type ExamMarks = 2 | 5 | 10;

export type AnswerMode =
  | 'tutor'
  | 'vtu_exam'
  | 'beginner'
  | 'detailed'
  | 'technical'
  | 'examples'
  | 'pros_cons'
  | 'exam_prep'
  | 'diagram';

export interface RagCitation {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  pdfPage: number;
  printedPage: number | null;
  printedLabel: string | null;
  passageId: string;
  heading: string;
  excerpt: string;
  score: number;
}

export interface RagQueryResolution {
  intent: 'exact_pdf_page' | 'exact_printed_page' | 'page_range' | 'chapter' | 'diagram' | 'semantic';
  requestedPdfPage?: number;
  requestedPrintedPage?: number;
  requestedRange?: [number, number];
  requestedChapter?: string;
  pageNotFound?: boolean;
  resolutionSummary: string;
}

export interface PdfHighlight {
  pdfPage: number;
  bbox?: [number,number,number,number];
  querySnippet?: string;
  heading?: string;
  label?: string;
}

export interface ChatMessage {
  attachments?: Array<{ name: string; mimeType: string; sizeBytes: number }>;
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mode?: AnswerMode;
  marks?: ExamMarks;
  citations?: RagCitation[];
  figures?: ExtractedFigure[];
  figureDiagnostics?: FigurePipelineDiagnostics;
  resolution?: RagQueryResolution;
  followUps?: string[];
  aiSource?: 'gemini' | 'groq' | 'ollama' | 'local_engine' | 'conversational_guide';
  modelUsed?: string;
  aiNotice?: string;
  webCitations?: Array<{ title: string; snippet: string; url: string }>;
  userScreenshotBase64?: string;
  createdAt: string;
}

export interface SavedExplanation {
  ownerId?:string;
  id: string;
  documentId: string;
  documentTitle: string;
  pdfPage: number;
  printedLabel: string | null;
  title: string;
  content: string;
  citations: RagCitation[];
  createdAt: string;
}

export interface RubricCriterion {
  criterion: string;
  maxPoints: number;
}

export interface Assignment {
  id: string;
  subjectId: string;
  subjectCode: string;
  classId: string;
  teacherId: string;
  teacherName: string;
  title: string;
  description: string;
  dueDate: string;
  maxMarks: number;
  rubric: RubricCriterion[];
  attachedDocumentId?: string;
}

export interface AssignmentSubmission {
  id: string;
  assignmentId: string;
  studentId: string;
  studentName: string;
  submissionText: string;
  fileName?: string;
  attachmentUrl?: string;
  attachmentMimeType?: string;
  attachmentSizeBytes?: number;
  version: number;
  status: 'submitted' | 'late' | 'graded';
  marksAwarded?: number;
  feedback?: string;
  submittedAt: string;
}

export type AnnouncementPriority = 'low' | 'medium' | 'critical' | 'normal' | 'important' | 'urgent';

export interface PushDeliveryRecord {
  channel: 'web_push_sse' | 'telegram' | 'email_resend' | 'webhook';
  status: 'sent' | 'skipped' | 'failed';
  detail: string;
}

export interface Announcement {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  title: string;
  body: string;
  aiSummary?: string;
  priority: AnnouncementPriority;
  classificationReason?: string;
  pushChannels?: PushDeliveryRecord[];
  targetAudience: string;
  subjectCode?: string;
  publishedAt: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  priority: AnnouncementPriority;
  deepLink: string;
  isRead: boolean;
  createdAt: string;
}

export interface StudySession {
  id: string;
  subjectCode: string;
  topic: string;
  dayLabel: string;
  dateIso: string;
  durationMinutes: number;
  priority: 'high' | 'medium' | 'normal';
  completed: boolean;
  documentId?: string;
  pdfPage?: number;
}

export interface Flashcard {
  id: string;
  subjectCode: string;
  documentId?: string;
  pdfPage?: number;
  front: string;
  back: string;
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
  nextReviewDate: string;
}

export interface KnowledgeNode {
  id: string;
  label: string;
  subjectCode: string;
  chapter: string;
  documentId: string;
  pdfPage: number;
  x: number;
  y: number;
  mastery: 'mastered' | 'in_progress' | 'needs_review';
  summary: string;
}

export interface KnowledgeEdge {
  from: string;
  to: string;
  relation: 'prerequisite' | 'extends' | 'applies_to';
}

export interface DoubtReply {
  id: string;
  authorName: string;
  authorRole: UserRole;
  body: string;
  isVerified: boolean;
  createdAt: string;
}

export interface DoubtPost {
  id: string;
  subjectCode: string;
  authorName: string;
  title: string;
  body: string;
  isResolved: boolean;
  aiSuggestedCitation?: {
    documentId: string;
    documentTitle: string;
    pdfPage: number;
    printedLabel: string | null;
    excerpt: string;
  };
  replies: DoubtReply[];
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  target: string;
  timestamp: string;
}

export interface PlatformSettings {
  generationModel: string;
  embeddingModel: string;
  embeddingDim: number;
  ocrEngine: string;
  chunkMaxTokens: number;
  chunkOverlapTokens: number;
  publicRegistrationRole: 'student';
  requireTeacherVerification: boolean;
}

export type ExamSourceProvider = 'vtu_circle' | 'vtu_sync';

export interface PyqQuestionItem {
  id: string;
  questionNumber: string;
  subPart: string;
  moduleNumber: 1 | 2 | 3 | 4 | 5;
  moduleTitle: string;
  marks: number;
  bloomLevel: 'L1' | 'L2' | 'L3' | 'L4';
  text: string;
  topicTags: string[];
  keywords: string[];
  linkedDocumentId?: string;
  linkedPdfPage?: number;
}

export interface PyqPaper {
  id: string;
  subjectCode: string;
  vtuCode: string;
  subjectTitle: string;
  semester: number;
  scheme: '2022 Scheme' | '2021 Scheme' | '2018 Scheme';
  year: number;
  examSession: string;
  source: 'vtu_circle';
  sourceLabel: 'VTU Circle';
  sourceUrl: string;
  pdfFileName: string;
  totalMarks: number;
  durationMinutes: number;
  fetchedAt: string;
  questions: PyqQuestionItem[];
}

export interface RepeatedQuestionVariant {
  paperId: string;
  year: number;
  examSession: string;
  vtuCode: string;
  questionNumber: string;
  marks: number;
  bloomLevel: 'L1' | 'L2' | 'L3' | 'L4';
  text: string;
}

export interface RepeatedQuestionCluster {
  id: string;
  subjectCode: string;
  moduleNumber: 1 | 2 | 3 | 4 | 5;
  moduleTitle: string;
  canonicalTopic: string;
  representativeQuestion: string;
  yearsAsked: number[];
  frequency: number;
  averageMarks: number;
  maxMarks: number;
  similarityScore: number;
  variants: RepeatedQuestionVariant[];
}

export interface ImportantQuestionInsight {
  id: string;
  subjectCode: string;
  moduleNumber: 1 | 2 | 3 | 4 | 5;
  moduleTitle: string;
  topic: string;
  representativeQuestion: string;
  priorityTier: 'critical' | 'high' | 'moderate';
  priorityScore: number;
  frequency: number;
  yearsAsked: number[];
  averageMarks: number;
  schemeAligned: boolean;
  schemeRubricHint?: string;
  evidenceSummary: string;
  linkedDocumentId?: string;
  linkedPdfPage?: number;
}

export interface EvaluationStep {
  step: string;
  marks: number;
}

export interface EvaluationCriterion {
  id: string;
  questionNumber: string;
  moduleNumber: 1 | 2 | 3 | 4 | 5;
  topic: string;
  totalMarks: number;
  diagramMarks?: number;
  steps: EvaluationStep[];
  keyExpectedPoints: string[];
}

export interface EvaluationSchemeDoc {
  id: string;
  subjectCode: string;
  vtuCode: string;
  subjectTitle: string;
  scheme: '2022 Scheme' | '2021 Scheme' | '2018 Scheme';
  year: number;
  examSession: string;
  source: 'vtu_sync';
  sourceLabel: 'VTU Sync';
  sourceUrl: string;
  pdfFileName: string;
  totalPages: number;
  fetchedAt: string;
  criteria: EvaluationCriterion[];
}

export interface GeneratedQuestionPart {
  label: string;
  text: string;
  marks: number;
  bloomLevel: 'L1' | 'L2' | 'L3' | 'L4';
  expectedKey?: string;
}

export interface GeneratedPaperModuleSection {
  moduleNumber: 1 | 2 | 3 | 4 | 5;
  moduleTitle: string;
  optionA: {
    questionNumber: string;
    parts: GeneratedQuestionPart[];
  };
  optionB?: {
    questionNumber: string;
    parts: GeneratedQuestionPart[];
  };
}

export interface GeneratedPracticePaper {
  id: string;
  subjectCode: string;
  vtuCode: string;
  subjectTitle: string;
  scheme: string;
  paperType: 'vtu_100' | 'ia_50' | 'module_focus';
  title: string;
  totalMarks: number;
  durationMinutes: number;
  includeAnswerKey: boolean;
  createdAt: string;
  aiSource: 'gemini' | 'groq' | 'local_engine';
  modelUsed: string;
  sections: GeneratedPaperModuleSection[];
}

export interface UpcomingExamItem {
  id: string;
  subjectCode: string;
  vtuCode: string;
  subjectTitle: string;
  examDateIso: string;
  targetScore: number;
  notes?: string;
}

export interface ExamPrepTask {
  id: string;
  subjectCode: string;
  vtuCode: string;
  moduleNumber: 1 | 2 | 3 | 4 | 5;
  topic: string;
  dateIso: string;
  dayLabel: string;
  durationMinutes: number;
  priority: 'critical' | 'high' | 'moderate';
  sourceReason: string;
  completed: boolean;
  linkedDocumentId?: string;
  linkedPdfPage?: number;
}

export interface SourceSyncRecord {
  source: ExamSourceProvider;
  sourceLabel: 'VTU Circle' | 'VTU Sync';
  contentType: 'Previous Year Question Papers (PYQs)' | 'Schemes of Evaluation';
  allowedHosts: string[];
  baseUrl: string;
  status: 'synced' | 'syncing' | 'error';
  lastSyncedAt: string;
  itemsCount: number;
  lastSyncMessage: string;
  liveFetchAttempted: boolean;
  liveFetchSucceeded: boolean;
}

export interface ExamSyncHistoryEntry {
  id: string;
  source: ExamSourceProvider;
  sourceLabel: 'VTU Circle' | 'VTU Sync';
  actorName: string;
  subjectFilter: string;
  status: 'synced' | 'partial' | 'error';
  itemsSynced: number;
  message: string;
  timestamp: string;
}

export type CatalogDownloadStatus = 'pending' | 'downloaded' | 'verified' | 'failed' | 'non_pdf';

export type ExamCatalogSyncMode = 'full' | 'incremental' | 'retry_failed' | 'rebuild_index';

export interface CatalogSchemeSummary {
  id: string;
  subjectCode: string;
  subjectName: string;
  scheme: string;
  year: number | null;
  examSession: string;
  fileName: string;
  downloadStatus: CatalogDownloadStatus;
  pageCount?: number;
  sourceLabel: 'VTU Sync';
  sourcePageUrl: string;
}

export interface CatalogPyqRecord {
  id: string;
  externalId: string;
  source: 'vtu_circle';
  sourceLabel: 'VTU Circle';
  sourcePageUrl: string;
  originalPdfUrl: string;
  resolvedDownloadUrl: string | null;
  paperTitle: string;
  subjectCode: string;
  normalizedCode: string;
  subjectName: string;
  branch: string;
  semester: number | null;
  scheme: string;
  year: number | null;
  examSession: string;
  paperType: string;
  paperTypeLabel: string;
  sourceType: 'pdf' | 'youtube' | 'other';
  downloadStatus: CatalogDownloadStatus;
  failureReason?: string;
  sha256?: string;
  cachedPdfFile?: string;
  fileSizeBytes?: number;
  pageCount?: number;
  matchedSchemeId?: string | null;
  matchedScheme?: CatalogSchemeSummary | null;
  discoveredAt: string;
  downloadedAt?: string;
  verifiedAt?: string;
  indexedAt?: string;
}

export interface CatalogSchemeRecord {
  id: string;
  externalId: string;
  source: 'vtu_sync';
  sourceLabel: 'VTU Sync';
  sourcePageUrl: string;
  originalPdfUrl: string;
  resolvedDownloadUrl: string | null;
  fileName: string;
  contextLabel: string;
  subjectCode: string;
  normalizedCode: string;
  subjectName: string;
  branch: string;
  semester: number | null;
  scheme: string;
  year: number | null;
  examSession: string;
  downloadStatus: CatalogDownloadStatus;
  failureReason?: string;
  sha256?: string;
  cachedPdfFile?: string;
  fileSizeBytes?: number;
  pageCount?: number;
  discoveredAt: string;
  downloadedAt?: string;
  verifiedAt?: string;
  indexedAt?: string;
}

export interface SourcePipelineStats {
  source: ExamSourceProvider;
  sourceLabel: 'VTU Circle' | 'VTU Sync';
  sourceUrl: string;
  sourcePagesDiscovered: number;
  subjectsDiscovered: number;
  documentsDiscovered: number;
  pdfsDownloaded: number;
  pdfsVerified: number;
  pdfsIndexed: number;
  failedDownloads: number;
  pendingProcessing: number;
  nonPdfSkipped: number;
  uniqueStoredFiles: number;
  lastSuccessfulSyncAt: string | null;
  syncInProgress: boolean;
  activeJobMode: ExamCatalogSyncMode | null;
  activeJobProcessed: number;
  activeJobTotal: number;
  lastMessage: string;
}

export interface CatalogFacets {
  branches: string[];
  semesters: number[];
  schemes: string[];
  years: number[];
  sessions: string[];
  paperTypes: Array<{ value: string; label: string }>;
}

export interface PaginatedCatalogResponse<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  facets: CatalogFacets;
  stats: SourcePipelineStats;
}

// ---------- Unified Subject-Wise Exam Intelligence Engine Types ----------

export type SubjectPaperOrigin = 'vtu_circle' | 'student_upload';

export type SubjectPaperProcessingStatus =
  | 'pending'
  | 'analyzed'
  | 'scanned_unreadable'
  | 'subject_mismatch'
  | 'download_failed'
  | 'extraction_failed';

export interface SubjectCatalogEntry {
  subjectCode: string;
  normalizedCode: string;
  subjectName: string;
  branch: string;
  semester: number | null;
  schemes: string[];
  pyqCount: number;
  uploadedCount: number;
  schemeCount: number;
  analysisVersion: number;
  lastAnalyzedAt: string | null;
  extractedQuestionCount: number;
}

export interface ExtractedExamQuestion {
  id: string;
  paperId: string;
  subjectCode: string;
  paperTitle: string;
  year: number | null;
  examSession: string;
  scheme: string;
  paperOrigin: SubjectPaperOrigin;
  questionNumber: string;
  subPart: string;
  moduleNumber: 1 | 2 | 3 | 4 | 5 | null;
  marks: number | null;
  bloomLevel: string | null;
  courseOutcome: string | null;
  text: string;
  normalizedText: string;
  concepts: string[];
  questionPattern: string;
}

export interface SubjectPaperRecord {
  id: string;
  subjectCode: string;
  normalizedCode: string;
  subjectName: string;
  paperTitle: string;
  year: number | null;
  examSession: string;
  scheme: string;
  paperType: string;
  paperTypeLabel: string;
  origin: SubjectPaperOrigin;
  sourceLabel: 'VTU Circle' | 'Student Upload';
  sourcePageUrl?: string;
  uploadedBy?: string;
  uploadedAt?: string;
  sha256?: string;
  fileSizeBytes?: number;
  pageCount?: number;
  pdfUrl: string;
  downloadFileName: string;
  processingStatus: SubjectPaperProcessingStatus;
  processingNote?: string;
  detectedSubjectCode?: string | null;
  detectedSubjectTitle?: string | null;
  extractedQuestionCount: number;
  extractedAt?: string;
}

export interface SubjectMatchedScheme {
  id: string;
  subjectCode: string;
  subjectName: string;
  fileName: string;
  scheme: string;
  year: number | null;
  examSession: string;
  downloadStatus: CatalogDownloadStatus;
  pageCount?: number;
  sha256?: string;
  pdfUrl: string;
  downloadFileName: string;
  sourcePageUrl: string;
  isScannedPdf: boolean;
  extractedRubricCount: number;
  rubricSnippets: string[];
}

export type RepeatedMatchType = 'exact' | 'semantic' | 'rephrased' | 'same_concept';

export interface SubjectRepeatedOccurrence {
  questionId: string;
  paperId: string;
  paperTitle: string;
  paperOrigin: SubjectPaperOrigin;
  year: number | null;
  examSession: string;
  scheme: string;
  questionNumber: string;
  marks: number | null;
  moduleNumber: 1 | 2 | 3 | 4 | 5 | null;
  bloomLevel: string | null;
  text: string;
}

export interface SubjectRepeatedCluster {
  id: string;
  canonicalTopic: string;
  matchType: RepeatedMatchType;
  matchTypeLabel: string;
  moduleNumber: 1 | 2 | 3 | 4 | 5 | null;
  frequency: number;
  distinctPapers: number;
  distinctYears: number[];
  averageMarks: number | null;
  maxMarks: number | null;
  similarityScore: number;
  representativeQuestion: string;
  occurrences: SubjectRepeatedOccurrence[];
}

export type ImportantPriorityTier = 'very_high' | 'high' | 'medium' | 'additional_practice';

export interface SubjectImportantQuestion {
  id: string;
  priorityTier: ImportantPriorityTier;
  priorityLabel: 'Very High Priority' | 'High Priority' | 'Medium Priority' | 'Additional Practice';
  priorityScore: number;
  topic: string;
  representativeQuestion: string;
  moduleNumber: 1 | 2 | 3 | 4 | 5 | null;
  averageMarks: number | null;
  frequency: number;
  yearsAsked: number[];
  sessionsAsked: string[];
  whyImportant: string;
  historicalEvidence: string;
  aiPredictionNote: string;
  schemeReference: string | null;
  relatedQuestions: SubjectRepeatedOccurrence[];
}

export interface SubjectQuestionAnalytics {
  totalPapersAvailable: number;
  totalPapersAnalyzed: number;
  totalPapersFailed: number;
  totalQuestionsExtracted: number;
  uniqueYears: number[];
  uniqueSessions: string[];
  moduleDistribution: Array<{
    moduleNumber: 1 | 2 | 3 | 4 | 5 | 0;
    label: string;
    questionCount: number;
    totalMarks: number;
    averageMarks: number | null;
    sharePercent: number;
  }>;
  yearTrends: Array<{
    year: number;
    paperCount: number;
    questionCount: number;
    totalMarks: number;
  }>;
  sessionComparison: Array<{
    session: string;
    year: number | null;
    paperCount: number;
    questionCount: number;
    totalMarks: number;
    topModules: string[];
  }>;
  topConcepts: Array<{
    concept: string;
    questionCount: number;
    paperCount: number;
    totalMarks: number;
    modules: number[];
  }>;
  repeatedTopics: Array<{
    topic: string;
    frequency: number;
    distinctPapers: number;
    averageMarks: number | null;
    moduleNumber: number | null;
  }>;
  questionPatterns: Array<{
    pattern: string;
    count: number;
    sharePercent: number;
  }>;
  underrepresentedTopics: Array<{
    topic: string;
    moduleNumber: number | null;
    appearances: number;
    lastSeenSession: string;
  }>;
  marksDistribution: Array<{
    marks: number;
    count: number;
    sharePercent: number;
  }>;
  bloomDistribution: Array<{
    level: string;
    difficultyLabel: string;
    count: number;
    sharePercent: number;
  }>;
  difficultySupported: boolean;
}

export interface SubjectAnalysisVersionEntry {
  version: number;
  analyzedAt: string;
  totalPapersAvailable: number;
  analyzedPaperCount: number;
  failedPaperCount: number;
  extractedQuestionCount: number;
  repeatedClusterCount: number;
  importantQuestionCount: number;
  sourcePaperIds: string[];
  failedPaperIds: string[];
  triggerReason: string;
  changesSummary: string;
}

export type SubjectGeneratedPaperMode =
  | 'model'
  | 'predicted'
  | 'module_wise'
  | 'custom'
  | 'important_revision';

export interface SubjectGeneratedQuestionPart {
  label: string;
  text: string;
  marks: number;
  bloomLevel: string;
  historicalBasis: string;
  isPredicted: boolean;
  expectedKey?: string;
}

export interface SubjectGeneratedPaperSection {
  moduleNumber: 1 | 2 | 3 | 4 | 5;
  moduleTitle: string;
  optionA: {
    questionNumber: string;
    parts: SubjectGeneratedQuestionPart[];
  };
  optionB?: {
    questionNumber: string;
    parts: SubjectGeneratedQuestionPart[];
  };
}

export interface SubjectGeneratedPaper {
  id: string;
  subjectCode: string;
  subjectName: string;
  scheme: string;
  mode: SubjectGeneratedPaperMode;
  modeLabel: string;
  title: string;
  totalMarks: number;
  durationMinutes: number;
  includeAnswerKey: boolean;
  createdAt: string;
  analysisVersion: number;
  sourcePaperCount: number;
  sourceQuestionCount: number;
  schemeIntegrated: boolean;
  schemeValidationNote: string;
  groundingSummary: string;
  aiSource: 'gemini' | 'dataset_engine';
  modelUsed: string;
  sections: SubjectGeneratedPaperSection[];
}

export interface SubjectAnalysisProgress {
  inProgress: boolean;
  stage: string;
  processedPapers: number;
  totalPapers: number;
  currentPaperLabel?: string;
}

export interface SubjectAnalysisDataset {
  subjectCode: string;
  normalizedCode: string;
  subjectName: string;
  branch: string;
  semester: number | null;
  primaryScheme: string;
  currentVersion: number;
  lastAnalyzedAt: string | null;
  status: 'not_analyzed' | 'analyzing' | 'ready' | 'partial';
  progress: SubjectAnalysisProgress;
  papers: SubjectPaperRecord[];
  schemes: SubjectMatchedScheme[];
  extractedQuestions: ExtractedExamQuestion[];
  repeatedClusters: SubjectRepeatedCluster[];
  importantQuestions: SubjectImportantQuestion[];
  analytics: SubjectQuestionAnalytics;
  versionHistory: SubjectAnalysisVersionEntry[];
  generatedPapers: SubjectGeneratedPaper[];
}

// ---------- Subject AI Chatbot & Exact Original Diagram Types ----------

export type SubjectChatbotAnswerMode =
  | 'combined'
  | 'scheme_only'
  | 'textbook_only'
  | 'notes_only'
  | 'quick_revision'
  | 'detailed_learning';

export type SubjectResourceKind = 'textbook' | 'lecture_notes';

export interface SubjectExtractedDiagram {
  id: string;
  subjectCode: string;
  title: string;
  caption: string;
  sourceKind: 'scheme' | 'textbook' | 'lecture_notes';
  sourceTitle: string;
  sourceSession?: string;
  chapter?: string;
  pdfPage: number;
  printedPage?: number | null;
  slideNumber?: number | null;
  imageUrl: string;
  width: number;
  height: number;
  isFullPageFallback: boolean;
  extractionNote: string;
  sourcePdfUrl?: string;
  downloadFileName?: string;
  sourceLabel: 'VTU Sync' | 'Prescribed Textbook' | 'Student Textbook' | 'Lecturer Notes' | 'Slides';
  questionNumber?: string;
  keywords: string[];
  topicTags: string[];
  displayRole?: string;
  modelAuthor?: string;
  phaseNames?: string[];
  conflictsWithPrimary?: boolean;
}

export interface SubjectSchemeQuestionEntry {
  id: string;
  schemeDocId: string;
  sha256: string;
  subjectCode: string;
  examSession: string;
  scheme: string;
  fileName: string;
  pdfUrl: string;
  downloadFileName: string;
  questionNumber: string;
  moduleNumber: 1 | 2 | 3 | 4 | 5 | null;
  questionText: string;
  totalMarks: number;
  marksBreakdown: string;
  officialPoints: string[];
  schemeModificationNote?: string;
  pdfPage: number;
  keywords: string[];
  diagram?: SubjectExtractedDiagram;
}

export interface SubjectResourcePageChunk {
  id: string;
  resourceId: string;
  resourceKind: SubjectResourceKind;
  resourceTitle: string;
  chapter: string;
  section: string;
  pdfPage: number;
  printedPage: number | null;
  slideNumber: number | null;
  text: string;
  tables?: string[];
  embedding?: number[];
}

export type SubjectResourceVisibility = 'official' | 'student_private';

export type SubjectResourceProcessingStatus =
  | 'uploading'
  | 'uploaded'
  | 'extracting'
  | 'indexing'
  | 'ready'
  | 'failed';

export type SubjectAnswerFormatType =
  | 'scheme_aligned'
  | 'scheme_only_no_textbook'
  | 'textbook_vtu'
  | 'notes_based'
  | 'insufficient_sources';

export interface SubjectFigureCatalogEntry {
  figureNumber: string;
  label: string;
  caption: string;
  pdfPage: number;
  printedPage?: number | null;
  chapter?: string;
  section?: string;
  yRatio?: number;
  keywords: string[];
}

export interface SubjectUploadedResource {
  id: string;
  subjectCode: string;
  normalizedCode: string;
  kind: SubjectResourceKind;
  visibility: SubjectResourceVisibility;
  ownerId: string;
  title: string;
  author: string;
  originalFileName: string;
  fileType: 'pdf' | 'pptx' | 'ppt';
  sha256: string;
  fileSizeBytes: number;
  pageCount: number;
  uploadedBy: string;
  uploadedByRole: UserRole;
  uploadedAt: string;
  processingStatus?: SubjectResourceProcessingStatus;
  processingStageLabel?: string;
  processingProgress?: number;
  processedPages?: number;
  totalPages?: number;
  extractedTablesCount?: number;
  embeddingsCount?: number;
  processingError?: string;
  processingUpdatedAt?: string;
  pdfUrl?: string;
  downloadFileName: string;
  pages: SubjectResourcePageChunk[];
  diagrams: SubjectExtractedDiagram[];
  figureCatalog?: SubjectFigureCatalogEntry[];
  studyPack?: DocumentStudyPack;
}

export interface SubjectResourceSummaryItem {
  id: string;
  title: string;
  author: string;
  visibility: SubjectResourceVisibility;
  ownerId: string;
  canManage: boolean;
  fileType: 'pdf' | 'pptx' | 'ppt';
  pageCount: number;
  diagramsCount: number;
  uploadedBy: string;
  uploadedAt: string;
  processingStatus: SubjectResourceProcessingStatus;
  processingStageLabel?: string;
  processingProgress?: number;
  processedPages?: number;
  totalPages?: number;
  extractedTablesCount?: number;
  embeddingsCount?: number;
  processingError?: string;
  processingUpdatedAt?: string;
  pdfUrl?: string;
  downloadFileName: string;
  studyPack?: DocumentStudyPack;
}

export interface SubjectResourceInventory {
  subjectCode: string;
  normalizedCode: string;
  subjectName: string;
  branch: string;
  semester: number | null;
  primaryScheme: string;
  counts: {
    schemes: number;
    schemeEntriesIndexed: number;
    pyqs: number;
    officialTextbooks: number;
    studentTextbooks: number;
    textbooks: number;
    lectureNotes: number;
    originalDiagrams: number;
  };
  schemes: Array<{
    id: string;
    examSession: string;
    scheme: string;
    fileName: string;
    pageCount: number;
    indexedQuestions: number;
    diagramsCount: number;
    pdfUrl: string;
    downloadFileName: string;
  }>;
  officialTextbooks: SubjectResourceSummaryItem[];
  studentTextbooks: SubjectResourceSummaryItem[];
  textbooks: SubjectResourceSummaryItem[];
  lectureNotes: SubjectResourceSummaryItem[];
  suggestedPrompts: string[];
}

export interface SubjectChatCitation {
  id: string;
  index: number;
  sourceKind: 'scheme' | 'pyq' | 'textbook' | 'lecture_notes' | 'diagram';
  sourceLabel:
    | 'VTU Sync'
    | 'VTU Circle'
    | 'Prescribed Textbook'
    | 'Student Textbook'
    | 'Lecturer Notes'
    | 'Slides'
    | 'Student Upload';
  title: string;
  subtitle: string;
  pdfPage?: number;
  printedPage?: number | null;
  slideNumber?: number | null;
  section?: string;
  excerpt: string;
  pdfUrl?: string;
  downloadFileName?: string;
}

export interface SubjectChatComparisonRow {
  aspect: string;
  left: string;
  right: string;
}

export interface SubjectChatAnswerSection {
  id: string;
  kind:
    | 'scheme_rubric'
    | 'scheme_expanded_points'
    | 'textbook_definition'
    | 'textbook_classification'
    | 'textbook_construction'
    | 'textbook_explanation'
    | 'textbook_comparison'
    | 'textbook_advantages_disadvantages'
    | 'textbook_applications'
    | 'textbook_examples'
    | 'textbook_conclusion'
    | 'lecturer_notes'
    | 'notice';
  heading: string;
  sourceTag?: string;
  marksAllocation?: string;
  comparisonHeaders?: [string, string];
  comparisonRows?: SubjectChatComparisonRow[];
  bullets: Array<{
    lead?: string;
    text: string;
    expansion?: string;
    expansionSource?: string;
  }>;
}

export type SubjectSchemeBucketCategory = 'diagram' | 'description' | 'pros' | 'cons' | 'other';

export interface SubjectSchemeBucketExcerpt {
  citationIndex: number;
  sourceLabel: string;
  sourceTitle: string;
  pdfPage: number;
  printedPage?: number | null;
  slideNumber?: number | null;
  section?: string;
  text: string;
  score: number;
}

export interface SubjectSchemePointBucket {
  id: string;
  label: string;
  category: SubjectSchemeBucketCategory;
  allocatedMarks: number | null;
  schemePoints: string[];
  missingFromScheme: boolean;
  retrievedExcerpts: SubjectSchemeBucketExcerpt[];
}

export interface SubjectChatCoverageVerification {
  decomposedSubtopics: string[];
  coveredSubtopics: string[];
  missingSubtopics: string[];
  siblingContaminationRemoved: number;
  referencedFigures: string[];
  secondPassTriggered: boolean;
}

export interface SubjectChatAnswerPayload {
  subjectCode: string;
  subjectName: string;
  mode: SubjectChatbotAnswerMode;
  modeLabel: string;
  answerFormatType: SubjectAnswerFormatType;
  answerFormatLabel: string;
  targetMarks: number;
  questionHeading: string;
  matchedScheme: {
    questionNumber: string;
    questionText?: string;
    examSession: string;
    scheme: string;
    totalMarks: number;
    marksBreakdown: string;
    pdfPage: number;
    fileName: string;
    pdfUrl: string;
    downloadFileName: string;
    officialPoints: string[];
    schemeModificationNote?: string;
  } | null;
  secondarySchemeMatches: Array<{
    questionNumber: string;
    examSession: string;
    totalMarks: number;
    pdfPage: number;
    pdfUrl: string;
    downloadFileName: string;
  }>;
  composedAnswer?: string;
  primaryDiagram?: SubjectExtractedDiagram;
  schemeBuckets?: SubjectSchemePointBucket[];
  sections: SubjectChatAnswerSection[];
  diagrams: SubjectExtractedDiagram[];
  extraDiagrams?: SubjectExtractedDiagram[];
  diagramFallbackNotice?: string;
  statusNotice?: string;
  citations: SubjectChatCitation[];
  followUpSuggestions: string[];
  plainTextSummary: string;
  aiSource: 'gemini' | 'ollama' | 'groq' | 'grounded_engine';
  modelUsed: string;
  createdAt: string;
  coverageVerification?: SubjectChatCoverageVerification;
}

export interface SubjectChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mode?: SubjectChatbotAnswerMode;
  requestedMarks?: number | null;
  answer?: SubjectChatAnswerPayload;
  userScreenshotBase64?: string;
  aiSource?: string;
  modelUsed?: string;
  createdAt: string;
}

export interface ExamIntelligenceState {
  pyqPapers: PyqPaper[];
  evaluationSchemes: EvaluationSchemeDoc[];
  generatedPapers: GeneratedPracticePaper[];
  upcomingExams: UpcomingExamItem[];
  prepPlanTasks: ExamPrepTask[];
  syncSources: {
    vtu_circle: SourceSyncRecord;
    vtu_sync: SourceSyncRecord;
  };
  syncHistory: ExamSyncHistoryEntry[];
}

export interface CampusStateSnapshot {
  users: UserProfile[];
  departments: Department[];
  classes: AcademicClass[];
  subjects: Subject[];
  documents: AcademicDocument[];
  assignments: Assignment[];
  submissions: AssignmentSubmission[];
  announcements: Announcement[];
  notifications: NotificationItem[];
  studySessions: StudySession[];
  flashcards: Flashcard[];
  savedExplanations: SavedExplanation[];
  knowledgeNodes: KnowledgeNode[];
  knowledgeEdges: KnowledgeEdge[];
  doubts: DoubtPost[];
  auditLogs: AuditLogEntry[];
  settings: PlatformSettings;
  examIntelligence: ExamIntelligenceState;
}
