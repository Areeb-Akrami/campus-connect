import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSourceStats,
  filterAndPaginateCatalog,
  isPermittedRedirectUrl,
  mapVtuCircleAjaxItem,
  mapVtuSyncRawItem,
  matchSchemeForPyq,
  normalizeAndValidateDownloadUrl,
  parseVtuSubjectMetadata,
  parseVtuSyncHtml,
} from './examCatalogLogic';
import type { CatalogSchemeRecord } from '../types/campus';

test('parseVtuSubjectMetadata accurately parses 2022, 2025, 2021, and 2018 VTU codes', () => {
  const cs2022 = parseVtuSubjectMetadata({
    rawCode: 'BCS502',
    rawTitle: 'Computer Networks DEC-2024/JAN-2025',
    rawScheme: '2022',
    rawSession: 'DEC-2024/JAN-2025',
  });
  assert.equal(cs2022.subjectCode, 'BCS502');
  assert.equal(cs2022.branch, 'Computer Science & Engineering (CSE)');
  assert.equal(cs2022.semester, 5);
  assert.equal(cs2022.scheme, '2022 Scheme');
  assert.equal(cs2022.year, 2025);

  const phys2025 = parseVtuSubjectMetadata({
    fileName: 'sch_1bphys202.pdf',
    rawContext: 'Year 2026 - June - July 2026 - 2025 Scheme',
  });
  assert.equal(phys2025.subjectCode, '1BPHYS202');
  assert.equal(phys2025.branch, 'First Year / Physics');
  assert.equal(phys2025.semester, 2);
  assert.equal(phys2025.scheme, '2025 Scheme');
  assert.equal(phys2025.year, 2026);
  assert.equal(phys2025.examSession, 'June - July 2026');

  const ec2021 = parseVtuSubjectMetadata({
    rawCode: '21EC42',
    rawSession: 'JUN/JUL 2024',
  });
  assert.equal(ec2021.branch, 'Electronics & Communication (ECE)');
  assert.equal(ec2021.semester, 4);
  assert.equal(ec2021.scheme, '2021 Scheme');
  assert.equal(ec2021.year, 2024);

  const me2018 = parseVtuSubjectMetadata({
    fileName: '18ME61_scheme.pdf',
    rawContext: 'Year 2023 - July 2023 - 2018 Scheme',
  });
  assert.equal(me2018.subjectCode, '18ME61');
  assert.equal(me2018.branch, 'Mechanical Engineering (ME)');
  assert.equal(me2018.semester, 6);
  assert.equal(me2018.scheme, '2018 Scheme');
  assert.equal(me2018.year, 2023);
});

test('normalizeAndValidateDownloadUrl converts Drive links and blocks private/unauthorized hosts', () => {
  const drive = normalizeAndValidateDownloadUrl(
    'https://drive.google.com/file/d/1HfJTn0NNTS57n1VHRbWjDusfA6_iGdbC/view?usp=sharing'
  );
  assert.equal(drive.valid, true);
  assert.equal(
    drive.resolvedUrl,
    'https://drive.usercontent.google.com/download?id=1HfJTn0NNTS57n1VHRbWjDusfA6_iGdbC&export=download&confirm=t'
  );

  const yt = normalizeAndValidateDownloadUrl('https://youtu.be/dQw4w9WgXcQ');
  assert.equal(yt.valid, false);
  assert.match(yt.reason || '', /YouTube/i);

  const ssrfLoopback = normalizeAndValidateDownloadUrl('https://127.0.0.1/secret.pdf');
  assert.equal(ssrfLoopback.valid, false);

  const ssrfMetadata = normalizeAndValidateDownloadUrl('http://169.254.169.254/latest/meta-data/');
  assert.equal(ssrfMetadata.valid, false);

  const unauthorizedHost = normalizeAndValidateDownloadUrl('https://evil.example.com/paper.pdf');
  assert.equal(unauthorizedHost.valid, false);

  assert.equal(isPermittedRedirectUrl('https://drive.usercontent.google.com/download?id=abc'), true);
  assert.equal(isPermittedRedirectUrl('http://drive.google.com/file/d/abc'), false);
  assert.equal(isPermittedRedirectUrl('https://10.0.0.1/internal'), false);
});

test('parseVtuSyncHtml extracts all vsm-file evaluation schemes without artificial limits', () => {
  const sampleHtml = `
    <ul>
      <li class="vsm-file" data-name="sch_bcs502.pdf" data-context="Year 2025 - Dec 2024 / Jan 2025 - 2022 Scheme">
        <a class="vsm-action-btn vsm-download" href="https://drive.google.com/uc?export=download&amp;id=FILE_ONE">Download</a>
      </li>
      <li class="vsm-file" data-name="sch_1bphys202.pdf" data-context="Year 2026 - June - July 2026 - 2025 Scheme">
        <a class="vsm-action-btn vsm-download" href="https://drive.google.com/uc?export=download&amp;id=FILE_TWO">Download</a>
      </li>
    </ul>
  `;
  const parsed = parseVtuSyncHtml(sampleHtml);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.contextsDiscovered.length, 2);
  assert.equal(parsed.items[0].fileName, 'sch_bcs502.pdf');
  assert.equal(parsed.items[0].downloadUrl, 'https://drive.google.com/uc?export=download&id=FILE_ONE');
});

test('parseVtuSyncHtml handles minified unquoted HTML attributes from vtusync.in', () => {
  const minifiedHtml = `
    <ul>
      <li class=vsm-file data-name=sch_1bphys202.pdf data-context="Year 2026 - June - July 2026 - 2025 Scheme">
        <div class=vsm-file-info><div class=vsm-file-name>SCH_1BPHYS202.pdf</div></div>
        <div class=vsm-file-actions>
          <a class="vsm-action-btn vsm-download" href="https://drive.google.com/uc?export=download&amp;id=MIN_ONE" target=_blank>Download</a>
        </div>
      </li>
    </ul>
  `;
  const parsed = parseVtuSyncHtml(minifiedHtml);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.contextsDiscovered.length, 1);
  assert.equal(parsed.items[0].fileName, 'sch_1bphys202.pdf');
  assert.equal(parsed.items[0].contextLabel, 'Year 2026 - June - July 2026 - 2025 Scheme');
  assert.equal(parsed.items[0].downloadUrl, 'https://drive.google.com/uc?export=download&id=MIN_ONE');
});

test('matchSchemeForPyq matches exact subject code + scheme and returns null for unrelated subjects', () => {
  const now = '2026-01-01T00:00:00.000Z';
  const schemes: CatalogSchemeRecord[] = [
    mapVtuSyncRawItem(
      {
        fileName: 'sch_bcs502.pdf',
        contextLabel: 'Year 2025 - Dec 2024 / Jan 2025 - 2022 Scheme',
        downloadUrl: 'https://drive.google.com/uc?export=download&id=ID_DEC24',
      },
      0,
      now
    ),
    mapVtuSyncRawItem(
      {
        fileName: 'sch_bcs502.pdf',
        contextLabel: 'Year 2024 - Jun / Jul 2024 - 2022 Scheme',
        downloadUrl: 'https://drive.google.com/uc?export=download&id=ID_JUN24',
      },
      1,
      now
    ),
    mapVtuSyncRawItem(
      {
        fileName: 'sch_18cs52.pdf',
        contextLabel: 'Year 2023 - Dec 2023 - 2018 Scheme',
        downloadUrl: 'https://drive.google.com/uc?export=download&id=ID_18CS52',
      },
      2,
      now
    ),
  ];

  // Exact match by subject code + scheme + session
  const matchedDec = matchSchemeForPyq(
    { normalizedCode: 'BCS502', scheme: '2022 Scheme', year: 2025, examSession: 'DEC-2024/JAN-2025' },
    schemes
  );
  assert.ok(matchedDec);
  assert.equal(matchedDec.year, 2025);
  assert.match(matchedDec.originalPdfUrl, /ID_DEC24/);

  // Exact match for June 2024 session
  const matchedJun = matchSchemeForPyq(
    { normalizedCode: 'BCS502', scheme: '2022 Scheme', year: 2024, examSession: 'JUN/JUL 2024' },
    schemes
  );
  assert.ok(matchedJun);
  assert.equal(matchedJun.year, 2024);

  // Unrelated subject MUST return null (never attach wrong subject scheme)
  const unmatched = matchSchemeForPyq(
    { normalizedCode: 'BCS703', scheme: '2022 Scheme', year: 2025, examSession: 'DEC-2024/JAN-2025' },
    schemes
  );
  assert.equal(unmatched, null);

  // Scheme mismatch MUST return null
  const wrongScheme = matchSchemeForPyq(
    { normalizedCode: 'BCS502', scheme: '2018 Scheme', year: 2025, examSession: 'DEC-2024/JAN-2025' },
    schemes
  );
  assert.equal(wrongScheme, null);
});

test('computeSourceStats separates discovered, downloaded, verified, failed, pending, and non-PDF counts honestly', () => {
  const now = '2026-01-01T00:00:00.000Z';
  const records = [
    { ...mapVtuCircleAjaxItem({ id: 1, subject_code: 'BCS502', source_type: 'pdf', source_url: 'https://drive.google.com/file/d/AAA/view' }, now), downloadStatus: 'verified' as const, sha256: 'hash1' },
    { ...mapVtuCircleAjaxItem({ id: 2, subject_code: 'BCS502', source_type: 'pdf', source_url: 'https://drive.google.com/file/d/BBB/view' }, now), downloadStatus: 'verified' as const, sha256: 'hash1' },
    { ...mapVtuCircleAjaxItem({ id: 3, subject_code: 'BCS503', source_type: 'pdf', source_url: 'https://drive.google.com/file/d/CCC/view' }, now), downloadStatus: 'pending' as const },
    { ...mapVtuCircleAjaxItem({ id: 4, subject_code: 'BEC401', source_type: 'pdf', source_url: 'https://drive.google.com/file/d/DDD/view' }, now), downloadStatus: 'failed' as const },
    mapVtuCircleAjaxItem({ id: 5, subject_code: 'BME301', source_type: 'youtube', source_url: 'https://youtu.be/abc' }, now),
  ];

  const stats = computeSourceStats(records, {
    source: 'vtu_circle',
    sourceLabel: 'VTU Circle',
    sourceUrl: 'https://vtucircle.com/vtu-question-paper/',
    sourcePagesDiscovered: 19,
    lastSuccessfulSyncAt: now,
    syncInProgress: false,
    activeJobMode: null,
    activeJobProcessed: 0,
    activeJobTotal: 0,
    lastMessage: 'Synced',
  });

  assert.equal(stats.documentsDiscovered, 5);
  assert.equal(stats.subjectsDiscovered, 4);
  assert.equal(stats.pdfsDownloaded, 2);
  assert.equal(stats.pdfsVerified, 2);
  assert.equal(stats.uniqueStoredFiles, 1);
  assert.equal(stats.pendingProcessing, 1);
  assert.equal(stats.failedDownloads, 1);
  assert.equal(stats.nonPdfSkipped, 1);
});

test('filterAndPaginateCatalog returns all pages without artificial cap and computes facets', () => {
  const now = '2026-01-01T00:00:00.000Z';
  const records = Array.from({ length: 65 }, (_, i) =>
    mapVtuCircleAjaxItem(
      {
        id: i + 1,
        subject_code: i % 2 === 0 ? 'BCS502' : 'BEC401',
        paper_title: `Paper ${i + 1}`,
        scheme: '2022',
        exam_session: i % 3 === 0 ? 'DEC-2025/JAN-2026' : 'JUN/JUL 2024',
        source_type: 'pdf',
        source_url: `https://drive.google.com/file/d/ID_${i}/view`,
      },
      now
    )
  );
  const stats = computeSourceStats(records, {
    source: 'vtu_circle',
    sourceLabel: 'VTU Circle',
    sourceUrl: 'https://vtucircle.com/vtu-question-paper/',
    sourcePagesDiscovered: 3,
    lastSuccessfulSyncAt: now,
    syncInProgress: false,
    activeJobMode: null,
    activeJobProcessed: 0,
    activeJobTotal: 0,
    lastMessage: 'OK',
  });

  const page1 = filterAndPaginateCatalog(records, { page: 1, pageSize: 24 }, stats);
  assert.equal(page1.total, 65);
  assert.equal(page1.totalPages, 3);
  assert.equal(page1.items.length, 24);
  assert.equal(page1.facets.branches.length, 2);

  const page3 = filterAndPaginateCatalog(records, { page: 3, pageSize: 24 }, stats);
  assert.equal(page3.items.length, 17);

  const eceOnly = filterAndPaginateCatalog(
    records,
    { branch: 'Electronics & Communication (ECE)', page: 1, pageSize: 50 },
    stats
  );
  assert.equal(eceOnly.total, 32);
});
