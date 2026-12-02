import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLocalVtuPracticePaper,
  clusterRepeatedQuestions,
  computeExamAnalytics,
  computeImportantQuestions,
  createInitialExamIntelligenceState,
  generateExamPrepSchedule,
  validateExamSourceUrl,
} from './examIntelligence';

test('validateExamSourceUrl enforces strict VTU Circle and VTU Sync host allowlists', () => {
  assert.equal(validateExamSourceUrl('vtu_circle', 'https://vtucircle.com/bcs502-papers/').valid, true);
  assert.equal(validateExamSourceUrl('vtu_circle', 'https://www.vtucircle.com/pyqs').valid, true);
  assert.equal(validateExamSourceUrl('vtu_sync', 'https://vtusync.in/scheme-2025/').valid, true);

  // Cross-source mismatch must fail
  assert.equal(validateExamSourceUrl('vtu_circle', 'https://vtusync.in/scheme-2025/').valid, false);
  assert.equal(validateExamSourceUrl('vtu_sync', 'https://vtucircle.com/bcs502-papers/').valid, false);

  // Disallowed hosts, non-HTTPS, and loopback/private IPs must fail
  assert.equal(validateExamSourceUrl('vtu_circle', 'http://vtucircle.com/papers').valid, false);
  assert.equal(validateExamSourceUrl('vtu_circle', 'https://evil-example.com/vtucircle.com').valid, false);
  assert.equal(validateExamSourceUrl('vtu_sync', 'https://127.0.0.1/scheme').valid, false);
  assert.equal(validateExamSourceUrl('vtu_sync', 'https://localhost:3000/api/state').valid, false);
});

test('clusterRepeatedQuestions groups semantically equivalent questions across VTU years', () => {
  const initial = createInitialExamIntelligenceState();
  const cnClusters = clusterRepeatedQuestions(initial.pyqPapers, {
    subjectCode: 'CS503',
    minFrequency: 2,
  });

  assert.ok(cnClusters.length >= 5, 'Expected at least 5 repeated topic clusters in Computer Networks');
  const gbnCluster = cnClusters.find((c) => c.canonicalTopic.toLowerCase().includes('go-back-n'));
  assert.ok(gbnCluster, 'Go-Back-N ARQ must be clustered across multiple years');
  assert.equal(gbnCluster.frequency, 4);
  assert.deepEqual(gbnCluster.yearsAsked, [2025, 2024, 2023, 2022]);
  assert.equal(gbnCluster.variants.length, 4);

  const tcpCluster = cnClusters.find((c) => c.canonicalTopic.toLowerCase().includes('congestion'));
  assert.ok(tcpCluster);
  assert.equal(tcpCluster.frequency, 4);
});

test('computeExamAnalytics calculates consistent module-wise and year-wise totals', () => {
  const initial = createInitialExamIntelligenceState();
  const analytics = computeExamAnalytics(initial.pyqPapers, 'CS503');

  assert.equal(analytics.totalPapers, 4);
  assert.deepEqual(analytics.uniqueYears, [2022, 2023, 2024, 2025]);

  const sumModuleQuestions = analytics.byModule.reduce((s, m) => s + m.questionCount, 0);
  const sumYearQuestions = analytics.byYear.reduce((s, y) => s + y.questionCount, 0);
  const sumMarksBuckets = analytics.byMarksBucket.reduce((s, b) => s + b.count, 0);

  assert.equal(sumModuleQuestions, analytics.totalQuestions);
  assert.equal(sumYearQuestions, analytics.totalQuestions);
  assert.equal(sumMarksBuckets, analytics.totalQuestions);
  assert.ok(analytics.byModule.every((m) => m.questionCount > 0));
});

test('computeImportantQuestions ranks high-frequency scheme-aligned topics highest', () => {
  const initial = createInitialExamIntelligenceState();
  const insights = computeImportantQuestions(initial.pyqPapers, initial.evaluationSchemes, 'CS503');

  assert.ok(insights.length > 0);
  // Sorted descending by priorityScore
  for (let i = 1; i < insights.length; i++) {
    assert.ok(insights[i - 1].priorityScore >= insights[i].priorityScore);
  }
  const topTopics = insights.slice(0, 3).map((i) => i.topic.toLowerCase());
  assert.ok(topTopics.some((t) => t.includes('go-back-n') || t.includes('congestion')));
  assert.equal(insights[0].priorityTier, 'critical');
  assert.equal(insights[0].schemeAligned, true);
});

test('generateExamPrepSchedule builds prioritized countdown tasks respecting daily hour budget', () => {
  const initial = createInitialExamIntelligenceState();
  const insights = computeImportantQuestions(initial.pyqPapers, initial.evaluationSchemes);
  const tasks = generateExamPrepSchedule({
    upcomingExams: initial.upcomingExams,
    importantQuestions: insights,
    dailyHours: 2,
    referenceDateIso: '2026-11-22',
  });

  assert.ok(tasks.length >= 6);
  // First scheduled subject should match earliest exam (CS503 on 2026-12-08)
  assert.equal(tasks[0].subjectCode, 'CS503');
  // Every day's total duration should stay within 2 hours (120 mins) unless single task > 120
  const byDate = new Map<string, number>();
  for (const t of tasks) {
    byDate.set(t.dateIso, (byDate.get(t.dateIso) || 0) + t.durationMinutes);
  }
  for (const totalMins of byDate.values()) {
    assert.ok(totalMins <= 120, `Expected <= 120 mins/day, got ${totalMins}`);
  }
});

test('buildLocalVtuPracticePaper preserves exact 100-mark VTU and 50-mark IA totals', () => {
  const initial = createInitialExamIntelligenceState();

  const fullPaper = buildLocalVtuPracticePaper({
    subjectCode: 'CS503',
    paperType: 'vtu_100',
    includeAnswerKey: true,
    pyqPapers: initial.pyqPapers,
    evaluationSchemes: initial.evaluationSchemes,
  });

  assert.equal(fullPaper.totalMarks, 100);
  assert.equal(fullPaper.sections.length, 5);
  for (const section of fullPaper.sections) {
    const aMarks = section.optionA.parts.reduce((s, p) => s + p.marks, 0);
    const bMarks = section.optionB ? section.optionB.parts.reduce((s, p) => s + p.marks, 0) : 0;
    assert.equal(aMarks, 20);
    assert.equal(bMarks, 20);
    assert.ok(section.optionA.parts.every((p) => Boolean(p.expectedKey)));
  }

  const iaPaper = buildLocalVtuPracticePaper({
    subjectCode: 'CS501',
    paperType: 'ia_50',
    selectedModules: [1, 3, 5],
    includeAnswerKey: false,
    pyqPapers: initial.pyqPapers,
    evaluationSchemes: initial.evaluationSchemes,
  });

  assert.equal(iaPaper.totalMarks, 50);
  assert.equal(iaPaper.sections.length, 3);
  const sumOptionA = iaPaper.sections.reduce(
    (sum, s) => sum + s.optionA.parts.reduce((ps, p) => ps + p.marks, 0),
    0
  );
  assert.equal(sumOptionA, 50);
});
