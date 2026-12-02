import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGroundedSubjectPaper,
  buildSubjectImportantQuestions,
  checkSubjectCodeMatch,
  cleanVtuPdfText,
  clusterSubjectQuestions,
  computeSubjectQuestionAnalytics,
  detectPdfHeaderMetadata,
  parseVtuQuestionPaperText,
} from './subjectAnalysisLogic';
import type { SubjectMatchedScheme, SubjectPaperRecord } from '../types/campus';

const SAMPLE_BCS501_EXAM_2025 = `
BCS501
USN
Fifth Semester B.E./B.Tech. Degree Examination, June/July 2025
Software Engineering and Project Management
Time: 3 hrs. Max. Marks: 100
Note: 1. Answer any FIVE full questions, choosing ONE full question from each module.
2. M : Marks , L: Bloom’s level , C: Course outcomes.
Module – 1 M L C
Q.1 a. Define Software Engineering. Briefly explain the seven broad categories of 8 L2 CO1
software application domains.
b. Define software process. Explain five generic process framework activities. 6 L2 CO1
c. Explain any six principles that focus on software engineering practice as a 6 L2 CO1
whole.
OR
Q.2 a. Explain two common evolutionary process model with neat diagrams. 10 L2 CO1
b. Explain the different phases of the unified process model. 10 L2 CO1
Module – 2
VTU-08-10-2025 01:18:38pm
Q.3 a. Explain the seven distinct tasks of requirements engineering process. 10 L2 CO2
b. Develop a use case model for Safe Home system by considering home 10 L3 CO2
owner as a primary actor.
Module – 3
Q.5 a. Explain the activities of XP process with a neat diagram. 10 L2 CO3
b. Explain the following agile process models. 10 L2 CO3
i) Adaptive Software Development (ASD)
AD - AD - AD - AD - AD - AD - AD - AD - AD
ii) Scrum.
Module – 4
Q.7 a. Explain the sequence of software development activities recommended by 10 L2 CO4
ISO12207 with a neat diagram.
b. Explain the traditional versus modern project management practices. 10 L2 CO4
1 of 2
Module – 5
Q.9 a. Explain the following software quality models. 10 L2 CO5
i) Garvin’s quality dimensions
ii) McCall’s Model.
b. Write a short note on Dromey’s Model and Boehm’s Model. 10 L2 CO5
* * * * *
2 of 2
`;

const SAMPLE_BCS501_MODEL_2023 = `
BCS501
Model Question Paper-1 with effect from 2022(CBCS Scheme)
USN
Fifth Semester B.E. Degree Examination
Software Engineering and Project Management
TIME: 03 Hours Max.Marks:100
Module-1 * Bloom’s Taxonomy Level COs Marks
Q.01 a Define process and explain generic process framework for software engineering. L1 CO1 10
b Explain the different attributes are encountered in the vast majority of WebApps. L2 CO1 10
OR
Q.02 a Compare and contrast Waterfall model and spiral model. L1 CO1 10
b Discuss the David Hooker’s seven principles of software engineering practice. L2 CO1 10
Module-2
Q.03 a With an example, describe the Class-Responsibility-Collaborator(CRC) modeling. L1 CO2 10
b Develop a UML use case diagram for SafeHome security function. L3 CO2 10
Module-3
Q.05 a Elucidate the concepts of extreme programming(XP) with its functional diagram. L2 CO3 10
b Elucidate SCRUM process with a neat diagram. L1 CO3 10
Module-4
Q.07 a Explain the procedure of setting objectives for successful completion of software project. L2 CO4 10
b Explain the Risk Evaluation with example. L3 CO4 10
Module-5
Q.09 a Explain McCall’s quality model and Garvin’s quality dimensions in detail. L2 CO5 10
b Explain the step wise project planning framework with neat diagram. L2 CO5 10
`;

const SAMPLE_BCS502_EXAM = `
BCS502
Fifth Semester B.E./B.Tech. Degree Examination, Dec.2025/Jan.2026
Computer Networks
Time: 3 hrs. Max. Marks: 100
Module – 1 M L C
Q.1 a. Explain the layers of TCP/IP protocol suite with neat diagram. 10 L2 CO1
b. Explain packet switching and circuit switching with neat diagrams. 10 L2 CO1
`;

test('cleanVtuPdfText removes VTU watermarks, timestamps, and AD artifacts while keeping questions', () => {
  const cleaned = cleanVtuPdfText(SAMPLE_BCS501_EXAM_2025);
  assert.equal(cleaned.includes('AD - AD - AD'), false);
  assert.equal(cleaned.includes('VTU-08-10-2025'), false);
  assert.equal(cleaned.includes('* * * * *'), false);
  assert.equal(cleaned.includes('Adaptive Software Development'), true);
});

test('detectPdfHeaderMetadata identifies subject code, title, session, year, and catches mismatches', () => {
  const meta501 = detectPdfHeaderMetadata(SAMPLE_BCS501_EXAM_2025, 'bcs501_jun2025.pdf');
  assert.equal(meta501.detectedSubjectCode, 'BCS501');
  assert.equal(meta501.detectedSubjectTitle, 'Software Engineering and Project Management');
  assert.equal(meta501.detectedYear, 2025);
  assert.equal(meta501.detectedMaxMarks, 100);
  assert.equal(checkSubjectCodeMatch('BCS501', meta501.detectedSubjectCode).matches, true);

  const meta502 = detectPdfHeaderMetadata(SAMPLE_BCS502_EXAM, 'bcs502_dec2025.pdf');
  assert.equal(meta502.detectedSubjectCode, 'BCS502');
  const mismatch = checkSubjectCodeMatch('BCS501', meta502.detectedSubjectCode);
  assert.equal(mismatch.matches, false);
  assert.match(mismatch.reason || '', /BCS502.*BCS501/);
});

test('parseVtuQuestionPaperText parses both Standard Exam (M L C) and Model Paper (L CO M) formats accurately', () => {
  const qExam = parseVtuQuestionPaperText(SAMPLE_BCS501_EXAM_2025, {
    paperId: 'vc-496',
    subjectCode: 'BCS501',
    paperTitle: 'Previous Year Paper',
    year: 2025,
    examSession: 'JUNE-JULY-2025',
    scheme: '2022 Scheme',
    paperOrigin: 'vtu_circle',
  });

  assert.ok(qExam.length >= 12, `Expected >=12 questions from exam paper, got ${qExam.length}`);
  const q1a = qExam.find((q) => q.questionNumber === '1' && q.subPart === 'a');
  assert.ok(q1a);
  assert.equal(q1a.moduleNumber, 1);
  assert.equal(q1a.marks, 8);
  assert.equal(q1a.bloomLevel, 'L2');
  assert.equal(q1a.courseOutcome, 'CO1');
  assert.match(q1a.text, /software application domains/i);

  const q5b = qExam.find((q) => q.questionNumber === '5' && q.subPart === 'b');
  assert.ok(q5b);
  assert.equal(q5b.moduleNumber, 3);
  assert.match(q5b.text, /Adaptive Software Development/i);
  assert.match(q5b.text, /Scrum/i);
  assert.equal(q5b.text.includes('AD - AD'), false);

  const qModel = parseVtuQuestionPaperText(SAMPLE_BCS501_MODEL_2023, {
    paperId: 'vc-495',
    subjectCode: 'BCS501',
    paperTitle: 'Model Set 1 Paper',
    year: 2023,
    examSession: '2023-24',
    scheme: '2022 Scheme',
    paperOrigin: 'vtu_circle',
  });

  assert.ok(qModel.length >= 12, `Expected >=12 questions from model paper, got ${qModel.length}`);
  const m1a = qModel.find((q) => q.questionNumber === '1' && q.subPart === 'a');
  assert.ok(m1a);
  assert.equal(m1a.moduleNumber, 1);
  assert.equal(m1a.marks, 10);
  assert.equal(m1a.bloomLevel, 'L1');
  assert.equal(m1a.courseOutcome, 'CO1');
});

test('clusterSubjectQuestions groups repeated topics across papers without merging unrelated questions', () => {
  const qExam = parseVtuQuestionPaperText(SAMPLE_BCS501_EXAM_2025, {
    paperId: 'vc-496',
    subjectCode: 'BCS501',
    paperTitle: 'Previous Year Paper',
    year: 2025,
    examSession: 'JUNE-JULY-2025',
    scheme: '2022 Scheme',
    paperOrigin: 'vtu_circle',
  });
  const qModel = parseVtuQuestionPaperText(SAMPLE_BCS501_MODEL_2023, {
    paperId: 'vc-495',
    subjectCode: 'BCS501',
    paperTitle: 'Model Set 1 Paper',
    year: 2023,
    examSession: '2023-24',
    scheme: '2022 Scheme',
    paperOrigin: 'vtu_circle',
  });

  const combined = [...qExam, ...qModel];
  const clusters = clusterSubjectQuestions(combined, 2);

  assert.ok(clusters.length >= 4, `Expected >=4 repeated clusters across the two papers, got ${clusters.length}`);

  const topicNames = clusters.map((c) => c.canonicalTopic.toLowerCase());
  assert.ok(
    topicNames.some((t) => t.includes('generic process framework')),
    `Expected Generic Process Framework cluster, got ${topicNames.join(', ')}`
  );
  assert.ok(
    topicNames.some((t) => t.includes('extreme programming') || t.includes('xp')),
    `Expected Extreme Programming (XP) cluster, got ${topicNames.join(', ')}`
  );
  assert.ok(
    topicNames.some((t) => t.includes('scrum')),
    `Expected Scrum cluster, got ${topicNames.join(', ')}`
  );
  assert.ok(
    topicNames.some((t) => t.includes('mccall') || t.includes('garvin')),
    `Expected McCall/Garvin quality cluster, got ${topicNames.join(', ')}`
  );

  // Verify no cluster mixes distinct modules
  for (const cl of clusters) {
    const mods = new Set(cl.occurrences.map((o) => o.moduleNumber).filter((m) => m !== null));
    assert.ok(mods.size <= 1, `Cluster "${cl.canonicalTopic}" mixed multiple modules: ${Array.from(mods)}`);
  }
});

test('important questions, analytics, and 5-mode grounded paper generator operate strictly on analyzed dataset', () => {
  const qExam = parseVtuQuestionPaperText(SAMPLE_BCS501_EXAM_2025, {
    paperId: 'vc-496',
    subjectCode: 'BCS501',
    paperTitle: 'Previous Year Paper',
    year: 2025,
    examSession: 'JUNE-JULY-2025',
    scheme: '2022 Scheme',
    paperOrigin: 'vtu_circle',
  });
  const qModel = parseVtuQuestionPaperText(SAMPLE_BCS501_MODEL_2023, {
    paperId: 'vc-495',
    subjectCode: 'BCS501',
    paperTitle: 'Model Set 1 Paper',
    year: 2023,
    examSession: '2023-24',
    scheme: '2022 Scheme',
    paperOrigin: 'vtu_circle',
  });
  const combined = [...qExam, ...qModel];
  const clusters = clusterSubjectQuestions(combined, 2);

  const papers: SubjectPaperRecord[] = [
    {
      id: 'vc-496',
      subjectCode: 'BCS501',
      normalizedCode: 'BCS501',
      subjectName: 'Software Engineering and Project Management',
      paperTitle: 'Previous Year Paper',
      year: 2025,
      examSession: 'JUNE-JULY-2025',
      scheme: '2022 Scheme',
      paperType: 'previous',
      paperTypeLabel: 'Previous Paper',
      origin: 'vtu_circle',
      sourceLabel: 'VTU Circle',
      pdfUrl: '/api/exam-intelligence/pdf/pyq/vc-496',
      downloadFileName: 'BCS501_2025.pdf',
      processingStatus: 'analyzed',
      extractedQuestionCount: qExam.length,
    },
    {
      id: 'vc-495',
      subjectCode: 'BCS501',
      normalizedCode: 'BCS501',
      subjectName: 'Software Engineering and Project Management',
      paperTitle: 'Model Set 1 Paper',
      year: 2023,
      examSession: '2023-24',
      scheme: '2022 Scheme',
      paperType: 'model',
      paperTypeLabel: 'Model Paper',
      origin: 'vtu_circle',
      sourceLabel: 'VTU Circle',
      pdfUrl: '/api/exam-intelligence/pdf/pyq/vc-495',
      downloadFileName: 'BCS501_2023.pdf',
      processingStatus: 'analyzed',
      extractedQuestionCount: qModel.length,
    },
  ];

  const schemes: SubjectMatchedScheme[] = [
    {
      id: 'vs-bcs501',
      subjectCode: 'BCS501',
      subjectName: 'Software Engineering and Project Management',
      fileName: 'sch_bcs501.pdf',
      scheme: '2022 Scheme',
      year: 2025,
      examSession: 'Dec 2024 - Jan 2025',
      downloadStatus: 'verified',
      pageCount: 8,
      pdfUrl: '/api/exam-intelligence/pdf/scheme/vs-bcs501',
      downloadFileName: 'sch_bcs501.pdf',
      sourcePageUrl: 'https://vtusync.in/vtu-scheme-of-evaluation/',
      isScannedPdf: true,
      extractedRubricCount: 0,
      rubricSnippets: [],
    },
  ];

  const important = buildSubjectImportantQuestions(combined, clusters, schemes, 2);
  assert.ok(important.length >= 10);
  assert.ok(important.every((i) => i.historicalEvidence.startsWith('Historical Evidence:')));
  assert.ok(important.every((i) => i.aiPredictionNote.startsWith('Prediction:')));

  const analytics = computeSubjectQuestionAnalytics(papers, combined, clusters);
  assert.equal(analytics.totalPapersAnalyzed, 2);
  assert.equal(analytics.totalQuestionsExtracted, combined.length);
  assert.equal(analytics.difficultySupported, true);
  assert.ok(analytics.moduleDistribution.length === 5);
  assert.ok(analytics.sessionComparison.length === 2);
  assert.ok(analytics.topConcepts.length >= 5);

  const modes = ['model', 'predicted', 'module_wise', 'custom', 'important_revision'] as const;
  for (const mode of modes) {
    const generated = buildGroundedSubjectPaper(
      {
        subjectCode: 'BCS501',
        subjectName: 'Software Engineering and Project Management',
        primaryScheme: '2022 Scheme',
        currentVersion: 1,
        papers,
        schemes,
        extractedQuestions: combined,
        repeatedClusters: clusters,
        importantQuestions: important,
      },
      {
        mode,
        selectedModules: mode === 'module_wise' ? [1, 2] : [1, 2, 3, 4, 5],
        includeAnswerKey: true,
        customTopicFocus: mode === 'custom' ? 'Scrum XP' : undefined,
      }
    );
    assert.equal(generated.analysisVersion, 1);
    assert.equal(generated.sourcePaperCount, 2);
    assert.equal(generated.schemeIntegrated, true);
    assert.ok(generated.sections.length >= 2);
    if (mode === 'model' || mode === 'predicted') {
      assert.equal(generated.totalMarks, 100);
      assert.equal(generated.sections.length, 5);
    }
  }
});
