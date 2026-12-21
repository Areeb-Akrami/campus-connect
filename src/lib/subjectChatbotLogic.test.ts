import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  ExtractedExamQuestion,
  SubjectExtractedDiagram,
  SubjectSchemeQuestionEntry,
  SubjectUploadedResource,
} from '../types/campus';
import {
  bucketSchemePoints,
  buildBucketPassageCorpus,
  buildGroundedSubjectAnswer,
  composeDeterministicSchemeAnswer,
  computeLightweightTextEmbedding,
  cosineSimilarity,
  findExpansionForSchemePoint,
  matchSchemeEntries,
  parseStudentQuery,
  resourceBelongsToSubject,
  resourceIsReady,
  resourceVisibleToUser,
  retrieveBucketPassages,
  selectRelevantOriginalDiagrams,
  validateSchemeCoverage,
} from './subjectChatbotLogic';
import { parseApiResponseText } from './subjectTextbookUploadClient';

const WATERFALL_SCHEME_DIAGRAM: SubjectExtractedDiagram = {
  id: 'diag-bcs501-waterfall-scheme',
  subjectCode: 'BCS501',
  title: 'The Waterfall Model',
  caption: 'fig 1: The Waterfall Model',
  sourceKind: 'scheme',
  sourceTitle: 'VTU Scheme of Evaluation — BCS501 (Dec 2025 - Jan 2026)',
  sourceSession: 'Dec 2025 - Jan 2026',
  pdfPage: 4,
  imageUrl: '/api/exam-intelligence/chatbot-assets/596f857c/q2b_waterfall_model.png',
  width: 800,
  height: 290,
  isFullPageFallback: false,
  extractionNote: 'Exact original diagram cropped from VTU Scheme of Evaluation PDF Page 4.',
  sourcePdfUrl: '/api/exam-intelligence/pdf/scheme/vs-bcs501-2025',
  downloadFileName: 'BCS501_Scheme_Dec2025.pdf',
  sourceLabel: 'VTU Sync',
  questionNumber: 'Q2(b)',
  keywords: ['waterfall', 'waterfall model', 'communication', 'planning', 'modeling', 'construction', 'deployment'],
  topicTags: ['waterfall model', 'waterfall'],
};

const CLEANROOM_TEXTBOOK_DIAGRAM: SubjectExtractedDiagram = {
  id: 'diag-bcs501-cleanroom-tb',
  subjectCode: 'BCS501',
  title: 'Figure 21.1 Cleanroom Process',
  caption: 'Figure 21.1 Cleanroom Software Engineering Process',
  sourceKind: 'textbook',
  sourceTitle: "Software Engineering: A Practitioner's Approach (Pressman)",
  chapter: 'Chapter 21: Formal Modeling',
  pdfPage: 5,
  printedPage: 612,
  imageUrl: '/api/exam-intelligence/chatbot-assets/tb501/fig_p5.png',
  width: 780,
  height: 310,
  isFullPageFallback: false,
  extractionNote: 'Exact original diagram extracted from Prescribed Textbook PDF Page 5.',
  sourcePdfUrl: '/api/exam-intelligence/subject/BCS501/resources/res-tb-bcs501/pdf',
  downloadFileName: 'Pressman_SE.pdf',
  sourceLabel: 'Prescribed Textbook',
  keywords: ['cleanroom', 'cleanroom software engineering', 'box structure', 'statistical quality control'],
  topicTags: ['cleanroom', 'cleanroom software engineering'],
};

const SAMPLE_SCHEME_ENTRIES: SubjectSchemeQuestionEntry[] = [
  {
    id: 'sch-bcs501-q2b',
    schemeDocId: 'vs-bcs501-2025',
    sha256: '596f857c',
    subjectCode: 'BCS501',
    examSession: 'Dec 2025 - Jan 2026',
    scheme: '2022 Scheme',
    fileName: 'sch_bcs501.pdf',
    pdfUrl: '/api/exam-intelligence/pdf/scheme/vs-bcs501-2025',
    downloadFileName: 'BCS501_Scheme_Dec2025.pdf',
    questionNumber: 'Q2(b)',
    moduleNumber: 1,
    questionText: 'Explain the waterfall model along with its pros and cons.',
    totalMarks: 8,
    marksBreakdown: '4 + 2 + 2 (Description: 4 Marks, Pros and Cons: 4 Marks)',
    officialPoints: [
      'Waterfall Model phases: Communication → Planning → Modeling → Construction → Deployment.',
      'Real projects rarely follow the sequential flow that the model proposes.',
      'It is often difficult for the customer to state all requirements explicitly.',
      'The customer must have patience.',
    ],
    pdfPage: 4,
    keywords: ['waterfall', 'waterfall model', 'pros', 'cons', 'sequential', 'requirements', 'patience'],
    diagram: WATERFALL_SCHEME_DIAGRAM,
  },
  {
    id: 'sch-bcs501-q2c',
    schemeDocId: 'vs-bcs501-2025',
    sha256: '596f857c',
    subjectCode: 'BCS501',
    examSession: 'Dec 2025 - Jan 2026',
    scheme: '2022 Scheme',
    fileName: 'sch_bcs501.pdf',
    pdfUrl: '/api/exam-intelligence/pdf/scheme/vs-bcs501-2025',
    downloadFileName: 'BCS501_Scheme_Dec2025.pdf',
    questionNumber: 'Q2(c)',
    moduleNumber: 1,
    questionText: 'Explain specialized process models.',
    totalMarks: 6,
    marksBreakdown: '3 × 2 (Description: 3 × 2 = 6 Marks)',
    officialPoints: [
      'Component-based development (2 Marks).',
      'The formal methods model (2 Marks).',
      'Aspect-oriented software development (2 Marks).',
    ],
    pdfPage: 4,
    keywords: ['specialized process models', 'component based development', 'formal methods', 'aspect oriented'],
  },
];

const OFFICIAL_TEXTBOOK: SubjectUploadedResource = {
  id: 'res-tb-bcs501',
  subjectCode: 'BCS501',
  normalizedCode: 'BCS501',
  kind: 'textbook',
  visibility: 'official',
  ownerId: 'usr-teacher-1',
  title: "Software Engineering: A Practitioner's Approach (Pressman)",
  author: 'Roger S. Pressman',
  originalFileName: 'Pressman_SE.pdf',
  fileType: 'pdf',
  sha256: 'tb501',
  fileSizeBytes: 250000,
  pageCount: 5,
  uploadedBy: 'Prof. Ananya Rao',
  uploadedByRole: 'teacher',
  uploadedAt: '2026-11-20T00:00:00.000Z',
  pdfUrl: '/api/exam-intelligence/subject/BCS501/resources/res-tb-bcs501/pdf',
  downloadFileName: 'Pressman_SE.pdf',
  pages: [
    {
      id: 'tb-p1',
      resourceId: 'res-tb-bcs501',
      resourceKind: 'textbook',
      resourceTitle: "Software Engineering: A Practitioner's Approach (Pressman)",
      chapter: 'Chapter 2: Process Models',
      section: '2.3.1 The Waterfall Model',
      pdfPage: 1,
      printedPage: 39,
      slideNumber: null,
      text: 'The waterfall model suggests a systematic, sequential approach through Communication, Planning, Modeling, Construction, and Deployment. Real projects rarely follow the sequential flow that the model proposes because iterations inevitably occur and cause confusion as the team proceeds. It is often difficult for the customer to state all requirements explicitly at the beginning, creating uncertainty. The customer must have patience because a working version of the program will not be available until late in the project time span.',
    },
    {
      id: 'tb-p2',
      resourceId: 'res-tb-bcs501',
      resourceKind: 'textbook',
      resourceTitle: "Software Engineering: A Practitioner's Approach (Pressman)",
      chapter: 'Chapter 2: Process Models',
      section: '2.4 Specialized Process Models',
      pdfPage: 2,
      printedPage: 48,
      slideNumber: null,
      text: 'Component-based development incorporates many characteristics of the spiral model and constructs applications from prepackaged software components called classes to reduce development cycle time and cost. The formal methods model encompasses a set of activities that leads to formal mathematical specification of computer software, enabling rigorous verification of ambiguity and inconsistency. Aspect-oriented software development defines crosscutting concerns such as security, logging, and fault tolerance as localized aspects separate from core business logic.',
    },
    {
      id: 'tb-p5',
      resourceId: 'res-tb-bcs501',
      resourceKind: 'textbook',
      resourceTitle: "Software Engineering: A Practitioner's Approach (Pressman)",
      chapter: 'Chapter 21: Formal Modeling',
      section: '21.3 Cleanroom Software Engineering',
      pdfPage: 5,
      printedPage: 612,
      slideNumber: null,
      text: 'Cleanroom software engineering is a disciplined engineering approach that emphasizes mathematical correctness verification and statistical quality control rather than traditional defect removal testing. Box structure specification models system behavior using black box, state box, and clear box views. For example, Cleanroom teams conduct formal correctness proofs during design reviews before compiling a single line of code. Statistical usage testing models customer operational profiles to certify software reliability before delivery.',
    },
  ],
  diagrams: [CLEANROOM_TEXTBOOK_DIAGRAM],
};

const STUDENT_PRIVATE_TEXTBOOK: SubjectUploadedResource = {
  id: 'res-stu-tb-1',
  subjectCode: 'BCS501',
  normalizedCode: 'BCS501',
  kind: 'textbook',
  visibility: 'student_private',
  ownerId: 'usr-student-1',
  title: 'Sommerville Software Engineering (Personal Copy)',
  author: 'Ian Sommerville',
  originalFileName: 'Sommerville_SE.pdf',
  fileType: 'pdf',
  sha256: 'stutb1',
  fileSizeBytes: 180000,
  pageCount: 2,
  uploadedBy: 'Aarav Sharma',
  uploadedByRole: 'student',
  uploadedAt: '2026-11-21T00:00:00.000Z',
  pdfUrl: '/api/exam-intelligence/subject/BCS501/resources/res-stu-tb-1/pdf',
  downloadFileName: 'Sommerville_SE.pdf',
  pages: [
    {
      id: 'stu-p1',
      resourceId: 'res-stu-tb-1',
      resourceKind: 'textbook',
      resourceTitle: 'Sommerville Software Engineering (Personal Copy)',
      chapter: 'Chapter 3: Dependability',
      section: '3.2 Dependability Properties',
      pdfPage: 1,
      printedPage: 55,
      slideNumber: null,
      text: 'Dependability is the trustworthiness of a software system that allows reliance to be justifiably placed on the service it delivers. The four principal dependability properties are availability, reliability, safety, and security. For example, an insulin pump control system prioritizes safety above continuous availability.',
    },
  ],
  diagrams: [],
};

const SAMPLE_PYQS: ExtractedExamQuestion[] = [];

test('strict subject isolation and student private ownership work accurately', () => {
  assert.equal(resourceBelongsToSubject('BCS501', 'BCS501'), true);
  assert.equal(resourceBelongsToSubject('BCS502', 'BCS501'), false);

  assert.equal(resourceVisibleToUser(OFFICIAL_TEXTBOOK, 'usr-student-2', 'student'), true);
  assert.equal(resourceVisibleToUser(STUDENT_PRIVATE_TEXTBOOK, 'usr-student-1', 'student'), true);
  assert.equal(resourceVisibleToUser(STUDENT_PRIVATE_TEXTBOOK, 'usr-student-2', 'student'), false);
  assert.equal(resourceVisibleToUser(STUDENT_PRIVATE_TEXTBOOK, 'usr-admin-1', 'admin'), true);
});

test('CASE A: matching scheme follows actual scheme structure, expands official points inline, and omits clutter sections', () => {
  const answer = buildGroundedSubjectAnswer({
    subjectCode: 'BCS501',
    subjectName: 'Software Engineering and Project Management',
    query: 'Explain the Waterfall Model along with its pros and cons for 8 marks.',
    mode: 'combined',
    viewerId: 'usr-student-1',
    viewerRole: 'student',
    schemeEntries: SAMPLE_SCHEME_ENTRIES,
    uploadedResources: [OFFICIAL_TEXTBOOK],
    pyqQuestions: SAMPLE_PYQS,
    allDiagrams: [WATERFALL_SCHEME_DIAGRAM, CLEANROOM_TEXTBOOK_DIAGRAM],
  });

  assert.equal(answer.answerFormatType, 'scheme_aligned');
  assert.equal(answer.matchedScheme?.questionNumber, 'Q2(b)');
  assert.equal(answer.targetMarks, 8);
  const expandedSec = answer.sections.find((s) => s.kind === 'scheme_expanded_points');
  assert.ok(expandedSec);
  // Every official scheme point preserved and expanded inline using textbook
  assert.equal(expandedSec.bullets.length, 4);
  assert.ok(expandedSec.bullets.some((b) => b.expansion && b.expansion.includes('iterations')));
  // Exact original Scheme diagram included, unrelated Cleanroom diagram excluded
  assert.equal(answer.diagrams.length, 1);
  assert.equal(answer.diagrams[0].id, WATERFALL_SCHEME_DIAGRAM.id);
  // Zero clutter sections (no writing guide / historical appearances)
  assert.ok(!answer.sections.some((s) => /writing guide|historical/i.test(s.heading)));
});

test('TEST 2 (Short Keywords Scheme): expands official scheme keywords directly using textbook', () => {
  const answer = buildGroundedSubjectAnswer({
    subjectCode: 'BCS501',
    subjectName: 'Software Engineering and Project Management',
    query: 'Explain specialized process models for 6 marks.',
    mode: 'combined',
    viewerId: 'usr-student-1',
    viewerRole: 'student',
    schemeEntries: SAMPLE_SCHEME_ENTRIES,
    uploadedResources: [OFFICIAL_TEXTBOOK],
    pyqQuestions: SAMPLE_PYQS,
    allDiagrams: [WATERFALL_SCHEME_DIAGRAM],
  });

  assert.equal(answer.answerFormatType, 'scheme_aligned');
  assert.equal(answer.matchedScheme?.questionNumber, 'Q2(c)');
  const expandedSec = answer.sections.find((s) => s.kind === 'scheme_expanded_points');
  assert.ok(expandedSec);
  assert.equal(expandedSec.bullets.length, 3);
  assert.ok(expandedSec.bullets[0].expansion?.includes('prepackaged software components'));
  assert.ok(expandedSec.bullets[1].expansion?.includes('mathematical specification'));
  assert.ok(expandedSec.bullets[2].expansion?.includes('crosscutting concerns'));
});

test('CASE B/D: no matching scheme automatically switches to Normal Textbook-Based VTU Answer Format with original textbook diagram', () => {
  const answer = buildGroundedSubjectAnswer({
    subjectCode: 'BCS501',
    subjectName: 'Software Engineering and Project Management',
    query: 'Explain Cleanroom Software Engineering with a neat diagram for 8 marks.',
    mode: 'combined',
    viewerId: 'usr-student-1',
    viewerRole: 'student',
    schemeEntries: SAMPLE_SCHEME_ENTRIES,
    uploadedResources: [OFFICIAL_TEXTBOOK],
    pyqQuestions: SAMPLE_PYQS,
    allDiagrams: [WATERFALL_SCHEME_DIAGRAM, CLEANROOM_TEXTBOOK_DIAGRAM],
  });

  assert.equal(answer.answerFormatType, 'textbook_vtu');
  assert.equal(answer.matchedScheme, null);
  assert.ok(answer.sections.some((s) => s.kind === 'textbook_definition'));
  assert.ok(answer.sections.some((s) => s.kind === 'textbook_explanation'));
  assert.ok(answer.sections.some((s) => s.kind === 'textbook_examples'));
  assert.ok(answer.sections.some((s) => s.kind === 'textbook_conclusion'));
  assert.equal(answer.diagrams.length, 1);
  assert.equal(answer.diagrams[0].id, CLEANROOM_TEXTBOOK_DIAGRAM.id);
});

test('CASE C: scheme exists without textbook shows official scheme points and honest unavailability notice', () => {
  const answer = buildGroundedSubjectAnswer({
    subjectCode: 'BCS501',
    subjectName: 'Software Engineering and Project Management',
    query: 'Explain the Waterfall Model along with its pros and cons for 8 marks.',
    mode: 'combined',
    viewerId: 'usr-student-1',
    viewerRole: 'student',
    schemeEntries: SAMPLE_SCHEME_ENTRIES,
    uploadedResources: [],
    pyqQuestions: SAMPLE_PYQS,
    allDiagrams: [WATERFALL_SCHEME_DIAGRAM],
  });

  assert.equal(answer.answerFormatType, 'scheme_only_no_textbook');
  assert.ok(answer.statusNotice && /unavailable/i.test(answer.statusNotice));
  assert.equal(answer.diagrams.length, 1);
});

test('CASE E & Student Privacy: Student A private textbook answers Student A but is invisible to Student B', () => {
  const ansA = buildGroundedSubjectAnswer({
    subjectCode: 'BCS501',
    subjectName: 'Software Engineering and Project Management',
    query: 'Explain dependability properties for 6 marks.',
    mode: 'combined',
    viewerId: 'usr-student-1',
    viewerRole: 'student',
    schemeEntries: SAMPLE_SCHEME_ENTRIES,
    uploadedResources: [OFFICIAL_TEXTBOOK, STUDENT_PRIVATE_TEXTBOOK],
    pyqQuestions: SAMPLE_PYQS,
    allDiagrams: [],
  });
  assert.equal(ansA.answerFormatType, 'textbook_vtu');
  assert.ok(ansA.citations.some((c) => c.sourceLabel === 'Student Textbook'));

  const ansB = buildGroundedSubjectAnswer({
    subjectCode: 'BCS501',
    subjectName: 'Software Engineering and Project Management',
    query: 'Explain dependability properties for 6 marks.',
    mode: 'combined',
    viewerId: 'usr-student-2',
    viewerRole: 'student',
    schemeEntries: SAMPLE_SCHEME_ENTRIES,
    uploadedResources: [OFFICIAL_TEXTBOOK, STUDENT_PRIVATE_TEXTBOOK],
    pyqQuestions: SAMPLE_PYQS,
    allDiagrams: [],
  });
  assert.equal(ansB.answerFormatType, 'insufficient_sources');
  assert.equal(ansB.citations.length, 0);
});

test('diagram selection and scheme matching maintain strict BCS502 subject isolation', () => {
  const parsed = parseStudentQuery('Explain the Waterfall Model along with its pros and cons for 8 marks.');
  assert.equal(matchSchemeEntries(parsed, SAMPLE_SCHEME_ENTRIES, 'BCS502').length, 0);
  assert.equal(
    selectRelevantOriginalDiagrams(parsed, 'BCS502', null, [WATERFALL_SCHEME_DIAGRAM], 'combined').length,
    0
  );
});

test('IPv6 questions require the matching protocol, reject full pages and keep official marks separate', () => {
  const query = 'Draw the IPv6 header and explain each field (8 Marks)';
  const parsed = parseStudentQuery(query);
  assert.equal(parsed.asksForDiagram,true);
  const entry = {...SAMPLE_SCHEME_ENTRIES[0],subjectCode:'BCS502', totalMarks:6,
    questionText:'Explain IPv6 packet format in detail.',diagram:undefined,
    questionNumber:'Q6(a)',marksBreakdown:'Diagram: 3, Explanation: 3',
    officialPoints:['Show IPv6 header','Explain the fields'],keywords:['ipv6','packet']};
  const answer = buildGroundedSubjectAnswer({subjectCode:'BCS502',subjectName:'Computer Networks',
    query,mode:'combined',schemeEntries:[entry],uploadedResources:[],pyqQuestions:[],allDiagrams:[]});
  assert.equal(answer.matchedScheme?.totalMarks,6);
  assert.equal(answer.targetMarks,8);
  assert.match(answer.statusNotice || '',/study adaptation/);
  assert.equal(matchSchemeEntries(parseStudentQuery('Draw IPv4 packet format'),[entry],'BCS502').length,0);
  const full={...CLEANROOM_TEXTBOOK_DIAGRAM,subjectCode:'BCS502',isFullPageFallback:true,
    title:'IPv6 packet',caption:'IPv6 header',keywords:['ipv6','header']};
  const other={...full,imageUrl:'/unrelated',isFullPageFallback:false,title:'Packet switching',caption:'A packet-switched network'};
  assert.equal(selectRelevantOriginalDiagrams(parsed,'BCS502',null,[full,other],'combined').length,0);
});

test('a question number reused between exam sessions requires clarification',()=>{
  const first=SAMPLE_SCHEME_ENTRIES[0];
  const second={...first,examSession:'Dec 2024',questionText:'Explain a different topic.'};
  const answer=buildGroundedSubjectAnswer({subjectCode:'BCS501',subjectName:'Software Engineering',
    query:'Q2(b)',mode:'combined',schemeEntries:[first,second],uploadedResources:[],pyqQuestions:[],allDiagrams:[]});
  assert.equal(answer.matchedScheme,null);
  assert.match(answer.statusNotice || '',/Several schemes/);
});

test('safe HTML/non-JSON API response parser never throws raw SyntaxError on HTML proxy errors', () => {
  const html413 = parseApiResponseText({
    ok: false,
    status: 413,
    contentType: 'text/html; charset=UTF-8',
    bodyText: '<html><head><title>413 Request Entity Too Large</title></head><body>Too large</body></html>',
    contextLabel: 'textbook upload',
  });
  assert.equal(html413.ok, false);
  assert.equal(html413.isJson, false);
  assert.equal(html413.errorCode, 'UNEXPECTED_HTML_RESPONSE');
  assert.match(html413.errorMessage || '', /413|size limit/i);

  const html504 = parseApiResponseText({
    ok: false,
    status: 504,
    contentType: 'text/html',
    bodyText: '<html><head><title>504 Gateway Timeout</title></head></html>',
    contextLabel: 'textbook upload finalization',
  });
  assert.equal(html504.ok, false);
  assert.match(html504.errorMessage || '', /timed out|504/i);

  const json409 = parseApiResponseText({
    ok: false,
    status: 409,
    contentType: 'application/json; charset=utf-8',
    bodyText: JSON.stringify({
      code: 'DUPLICATE_TEXTBOOK',
      error: 'This PDF textbook is already uploaded for BCS502.',
    }),
    contextLabel: 'textbook upload finalization',
  });
  assert.equal(json409.ok, false);
  assert.equal(json409.isJson, true);
  assert.equal(json409.errorCode, 'DUPLICATE_TEXTBOOK');
  assert.match(json409.errorMessage || '', /already uploaded/i);
});

test('readiness gating excludes extracting/failed textbooks from chatbot retrieval until ready', () => {
  const extractingBook: SubjectUploadedResource = {
    ...STUDENT_PRIVATE_TEXTBOOK,
    id: 'res-stu-extracting',
    processingStatus: 'extracting',
  };
  const failedBook: SubjectUploadedResource = {
    ...STUDENT_PRIVATE_TEXTBOOK,
    id: 'res-stu-failed',
    processingStatus: 'failed',
  };
  assert.equal(resourceIsReady(extractingBook), false);
  assert.equal(resourceIsReady(failedBook), false);
  assert.equal(resourceIsReady(STUDENT_PRIVATE_TEXTBOOK), true);

  const ansWhileExtracting = buildGroundedSubjectAnswer({
    subjectCode: 'BCS501',
    subjectName: 'Software Engineering and Project Management',
    query: 'Explain dependability properties for 6 marks.',
    mode: 'combined',
    viewerId: 'usr-student-1',
    viewerRole: 'student',
    schemeEntries: SAMPLE_SCHEME_ENTRIES,
    uploadedResources: [extractingBook, failedBook],
    pyqQuestions: SAMPLE_PYQS,
    allDiagrams: [],
  });
  assert.equal(ansWhileExtracting.answerFormatType, 'insufficient_sources');
});

test('lightweight semantic embeddings produce higher cosine similarity for matching networking topics', () => {
  const tcpQuery = computeLightweightTextEmbedding('Explain TCP congestion control and slow start');
  const tcpPage = computeLightweightTextEmbedding(
    'Chapter 3 Transport Layer: TCP congestion control uses slow start, congestion avoidance, and fast recovery.'
  );
  const dnsPage = computeLightweightTextEmbedding(
    'Chapter 2 Application Layer: Domain Name System (DNS) hierarchical root and authoritative name servers.'
  );
  assert.ok(cosineSimilarity(tcpQuery, tcpPage) > cosineSimilarity(tcpQuery, dnsPage));
});

test('bucketSchemePoints splits Q2(b) marks breakdown and flags missing Pros bucket', () => {
  const q2b = SAMPLE_SCHEME_ENTRIES[0];
  const buckets = bucketSchemePoints(q2b);

  const pros = buckets.find((b) => b.category === 'pros');
  const cons = buckets.find((b) => b.category === 'cons');
  const desc = buckets.find((b) => b.category === 'description');
  assert.ok(pros, 'Expected Pros bucket parsed from "Pros and Cons: 4 Marks"');
  assert.ok(cons, 'Expected Cons bucket parsed from "Pros and Cons: 4 Marks"');
  assert.ok(desc, 'Expected Description bucket parsed from "Description: 4 Marks"');

  assert.equal(pros.missingFromScheme, true);
  assert.equal(pros.schemePoints.length, 0);
  assert.equal(pros.allocatedMarks, 2);
  assert.equal(cons.missingFromScheme, false);
  assert.equal(cons.schemePoints.length, 3);
  assert.equal(desc.allocatedMarks, 4);
});

test('relevance cutoff drops weak single-word matches and suppresses verbatim duplicates', () => {
  const mixedResource: SubjectUploadedResource = {
    ...OFFICIAL_TEXTBOOK,
    id: 'res-cutoff-test',
    pages: [
      {
        id: 'cut-p1',
        resourceId: 'res-cutoff-test',
        resourceKind: 'textbook',
        resourceTitle: 'Pressman',
        chapter: 'Chapter 2',
        section: '2.1 The Waterfall Model',
        pdfPage: 1,
        printedPage: 10,
        slideNumber: null,
        text: [
          'It is often difficult for the customer to state all requirements explicitly.',
          'Deployment delivers the working increment and gathers customer feedback after release.',
          'Waterfall model advantages include simple milestone tracking and clear stage reviews when requirements are stable.',
        ].join(' '),
      },
    ],
    diagrams: [],
  };

  // Single keyword "customer" alone must NOT attach "Deployment delivers..." to requirements difficulty point
  const used = new Set<string>();
  const exp = findExpansionForSchemePoint(
    'It is often difficult for the customer to state all requirements explicitly.',
    [
      {
        chunk: mixedResource.pages[0],
        resource: mixedResource,
        score: 20,
        matchedKeywords: ['customer'],
      },
    ],
    used
  );
  assert.equal(exp, null, 'Verbatim repeat and weak single-word Deployment match must both be dropped');

  // Bucket retrieval finds Pros passage while dropping unrelated off-topic content below cutoff
  const prosBucket = bucketSchemePoints(SAMPLE_SCHEME_ENTRIES[0]).find((b) => b.category === 'pros')!;
  const corpus = buildBucketPassageCorpus([mixedResource, STUDENT_PRIVATE_TEXTBOOK]);
  const prosPassages = retrieveBucketPassages({
    topicQuery: 'Explain the waterfall model along with its pros and cons',
    bucket: prosBucket,
    corpus,
    maxResults: 3,
  });
  assert.ok(prosPassages.length >= 1);
  assert.ok(
    prosPassages.every((p) => !p.text.toLowerCase().includes('insulin pump')),
    'Weak off-topic Dependability chunks must stay below cutoff'
  );
});

test('2-diagram rule shows primary + conflicting second labeled Alternative version and puts 3rd+ in extraDiagrams', () => {
  const pressmanTbDiag: SubjectExtractedDiagram = {
    id: 'diag-waterfall-tb-pressman',
    subjectCode: 'BCS501',
    title: 'Figure 2.1 The Waterfall Model (Pressman)',
    caption: 'The Waterfall Model: Communication, Planning, Modeling, Construction, Deployment',
    sourceKind: 'textbook',
    sourceTitle: "Software Engineering: A Practitioner's Approach (Pressman 8e)",
    pdfPage: 1,
    imageUrl: '/api/exam-intelligence/chatbot-assets/tb/wf_pressman.png',
    width: 720,
    height: 260,
    isFullPageFallback: false,
    extractionNote: 'Extracted from Pressman textbook.',
    sourceLabel: 'Prescribed Textbook',
    keywords: ['waterfall', 'waterfall model', 'communication', 'planning', 'modeling', 'construction', 'deployment'],
    topicTags: ['waterfall model', 'waterfall'],
  };

  const sommervilleNotesDiag: SubjectExtractedDiagram = {
    id: 'diag-waterfall-notes-sommerville',
    subjectCode: 'BCS501',
    title: 'Figure 2.1 The Waterfall Model (Sommerville)',
    caption: 'Requirements Definition, System and Software Design, Implementation and Unit Testing, Integration and System Testing, Operation and Maintenance',
    sourceKind: 'lecture_notes',
    sourceTitle: '01 BCS501 Complete Notes',
    pdfPage: 17,
    imageUrl: '/api/exam-intelligence/chatbot-assets/notes/wf_sommerville.png',
    width: 720,
    height: 300,
    isFullPageFallback: false,
    extractionNote: 'Extracted from Lecturer Notes.',
    sourceLabel: 'Lecturer Notes',
    keywords: ['waterfall', 'waterfall model', 'requirements definition', 'software design', 'unit testing'],
    topicTags: ['waterfall model', 'waterfall'],
  };

  const pressmanTbResource: SubjectUploadedResource = {
    ...OFFICIAL_TEXTBOOK,
    diagrams: [pressmanTbDiag, CLEANROOM_TEXTBOOK_DIAGRAM],
  };

  const notesResource: SubjectUploadedResource = {
    ...OFFICIAL_TEXTBOOK,
    id: 'res-notes-bcs501',
    kind: 'lecture_notes',
    title: '01 BCS501 Complete Notes',
    originalFileName: '01_BCS501-Complete-Notes.pdf',
    pages: [],
    diagrams: [sommervilleNotesDiag],
  };

  // Case 1: Matching Pressman diagrams (Scheme + Textbook) -> up to 2, no conflict warning
  const matchingAns = buildGroundedSubjectAnswer({
    subjectCode: 'BCS501',
    subjectName: 'Software Engineering and Project Management',
    query: 'Explain the waterfall model along with its pros and cons for 8 marks',
    mode: 'combined',
    viewerId: 'usr-student-1',
    viewerRole: 'student',
    schemeEntries: SAMPLE_SCHEME_ENTRIES,
    uploadedResources: [pressmanTbResource, notesResource],
    pyqQuestions: SAMPLE_PYQS,
    allDiagrams: [WATERFALL_SCHEME_DIAGRAM, pressmanTbDiag, sommervilleNotesDiag],
  });

  assert.equal(matchingAns.diagrams.length, 2);
  assert.equal(matchingAns.diagrams[0].displayRole, 'Scheme Diagram');
  assert.equal(matchingAns.diagrams[1].displayRole, 'Textbook Diagram');
  assert.equal(matchingAns.diagrams[1].conflictsWithPrimary, false);
  assert.equal(matchingAns.extraDiagrams?.length, 1);
  assert.equal(matchingAns.extraDiagrams?.[0].id, sommervilleNotesDiag.id);

  // Case 2: Scheme (Pressman) + conflicting Notes (Sommerville) when no Pressman textbook diagram exists
  const conflictAns = buildGroundedSubjectAnswer({
    subjectCode: 'BCS501',
    subjectName: 'Software Engineering and Project Management',
    query: 'Explain the waterfall model along with its pros and cons for 8 marks',
    mode: 'combined',
    viewerId: 'usr-student-1',
    viewerRole: 'student',
    schemeEntries: SAMPLE_SCHEME_ENTRIES,
    uploadedResources: [OFFICIAL_TEXTBOOK, notesResource],
    pyqQuestions: SAMPLE_PYQS,
    allDiagrams: [WATERFALL_SCHEME_DIAGRAM, sommervilleNotesDiag],
  });

  assert.equal(conflictAns.diagrams.length, 2);
  assert.equal(conflictAns.diagrams[1].conflictsWithPrimary, true);
  assert.match(
    conflictAns.diagrams[1].displayRole || '',
    /Alternative version:\s*Sommerville\s*\(Lecturer Notes\)/i
  );
  // Primary phase names exclusively passed into composed prose (no Sommerville phase leakage)
  assert.ok(conflictAns.composedAnswer?.includes('Communication'));
  assert.ok(!conflictAns.composedAnswer?.includes('Implementation and Unit Testing'));
});

test('validateSchemeCoverage and composeDeterministicSchemeAnswer produce complete flowing fallback prose', () => {
  const q2b = SAMPLE_SCHEME_ENTRIES[0];
  const buckets = bucketSchemePoints(q2b);
  const partialDraft = 'Waterfall Model phases: Communication -> Planning -> Modeling -> Construction -> Deployment.';
  const partialCheck = validateSchemeCoverage(partialDraft, q2b);
  assert.equal(partialCheck.covered, false);
  assert.ok(partialCheck.missingPoints.length >= 2);

  const composed = composeDeterministicSchemeAnswer({
    questionHeading: 'Q2(b): Explain the waterfall model along with its pros and cons (8 Marks)',
    targetMarks: 8,
    schemeEntry: q2b,
    buckets,
    primaryDiagram: {
      ...WATERFALL_SCHEME_DIAGRAM,
      displayRole: 'Scheme Diagram',
      modelAuthor: 'Pressman',
      phaseNames: ['Communication', 'Planning', 'Modeling', 'Construction', 'Deployment'],
    },
    mode: 'combined',
  });

  assert.match(composed, /###\s*Description/i);
  assert.match(composed, /###\s*Advantages/i);
  assert.match(composed, /###\s*Disadvantages/i);
  assert.match(composed, /Conclusion/i);
  assert.doesNotMatch(composed, /Expected Point \d+/i);

  const fullCheck = validateSchemeCoverage(composed, q2b);
  assert.equal(fullCheck.covered, true, `Expected full coverage, missed: ${fullCheck.missingPoints.join('; ')}`);
});
