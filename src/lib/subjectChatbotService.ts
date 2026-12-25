import crypto from 'crypto';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { GoogleGenAI } from '@google/genai';
import { extractPdfPagesFromBufferViaPython, loadPdfJsLazy, resolvePythonBinary } from './pdfRuntime';
import type {
  AcademicDocument,
  SubjectChatAnswerPayload,
  SubjectChatbotAnswerMode,
  SubjectExtractedDiagram,
  SubjectResourceInventory,
  SubjectResourceKind,
  SubjectResourcePageChunk,
  SubjectResourceProcessingStatus,
  SubjectResourceSummaryItem,
  SubjectResourceVisibility,
  SubjectSchemePointBucket,
  SubjectSchemeQuestionEntry,
  SubjectUploadedResource,
  UserRole,
} from '../types/campus';
import { normalizeSubjectCode, parseVtuSubjectMetadata } from './examCatalogLogic';
import { getCatalogRecordsForSubject, getVerifiedCatalogPdf } from './examCatalogService';
import { hasPdfMagicBytes } from './pdfValidation';
import { getSubjectDataset } from './subjectAnalysisService';
import { checkProviderHealth } from './aiProviderManager';
import { callGroqChat } from './aiOrchestrator';
import { generateDocumentStudyPack } from './studyPackGenerator';
import { generateBatchEmbeddings384, upsertDocumentChunksToQdrant } from './qdrantVectorStore';
import {
  buildGroundedSubjectAnswer,
  matchSchemeEntries, parseStudentQuery,
  composeDeterministicSchemeAnswer,
  computeLightweightTextEmbedding,
  extractDomainKeywords,
  normalizeChatbotSubjectCode,
  resourceBelongsToSubject,
  resourceIsReady,
  resourceVisibleToUser,
  validateSchemeCoverage,
} from './subjectChatbotLogic';

export class SubjectResourceError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'SubjectResourceError';
    this.status = status;
    this.code = code;
  }
}

const activeResourceProcessingJobs = new Set<string>();

const execFileAsync = promisify(execFile);

const BASE_DIR = path.resolve(process.cwd(), '.data', 'exam-intelligence');
const PDF_STORE_DIR = path.join(BASE_DIR, 'pdfs');
const CHATBOT_ASSETS_DIR = path.join(BASE_DIR, 'chatbot-assets');
const CHATBOT_SCHEME_INDEX_DIR = path.join(BASE_DIR, 'chatbot-scheme-index');
const SUBJECT_RESOURCES_DIR = path.join(BASE_DIR, 'subject-resources');
const SUBJECT_RESOURCE_FILES_DIR = path.join(SUBJECT_RESOURCES_DIR, 'files');

const SAFE_HASH_RE = /^[a-f0-9]{16,64}$/;
const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]{1,120}$/;

function ensureChatbotDirs(): void {
  fs.mkdirSync(CHATBOT_ASSETS_DIR, { recursive: true });
  fs.mkdirSync(CHATBOT_SCHEME_INDEX_DIR, { recursive: true });
  fs.mkdirSync(SUBJECT_RESOURCES_DIR, { recursive: true });
  fs.mkdirSync(SUBJECT_RESOURCE_FILES_DIR, { recursive: true });
}

function resolveConfinedPath(baseDir: string, ...segments: string[]): string {
  const safeBase = path.resolve(baseDir);
  const resolved = path.resolve(safeBase, ...segments);
  if (resolved !== safeBase && !resolved.startsWith(safeBase + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  return resolved;
}

function readJsonSafe<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureChatbotDirs();
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

/**
 * Resolves a stored original diagram / rendered PDF page asset safely for HTTP serving.
 */
export function resolveChatbotAssetFile(
  hash: string,
  fileName: string
): { ok: true; filePath: string; contentType: string } | { ok: false; status: number; error: string } {
  if (!SAFE_HASH_RE.test(hash) || !SAFE_FILENAME_RE.test(fileName)) {
    return { ok: false, status: 400, error: 'Invalid diagram asset identifier.' };
  }
  try {
    const filePath = resolveConfinedPath(CHATBOT_ASSETS_DIR, hash, fileName);
    if (!fs.existsSync(filePath)) {
      return { ok: false, status: 404, error: 'Original diagram asset not found.' };
    }
    const ext = path.extname(fileName).toLowerCase();
    const contentType =
      ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : ext === '.webp'
          ? 'image/webp'
          : 'image/png';
    return { ok: true, filePath, contentType };
  } catch {
    return { ok: false, status: 400, error: 'Invalid asset path.' };
  }
}

/**
 * Renders an exact single PDF page to PNG at high DPI using native PyMuPDF helper.
 */
async function renderPdfPageToAsset(
  pdfPath: string,
  sha256: string,
  pageNum: number,
  dpi = 170
): Promise<{ pngPath: string; width: number; height: number; imageUrl: string } | null> {
  ensureChatbotDirs();
  const assetDir = resolveConfinedPath(CHATBOT_ASSETS_DIR, sha256);
  fs.mkdirSync(assetDir, { recursive: true });
  const fileName = `page_${pageNum}.png`;
  const pngPath = resolveConfinedPath(assetDir, fileName);

  if (!fs.existsSync(pngPath) || fs.statSync(pngPath).size < 1024) {
    const scriptPath = path.resolve(process.cwd(), 'src', 'lib', 'pdfHelper.py');
    try {
      const pyBin = await resolvePythonBinary();
      await execFileAsync(pyBin, [scriptPath, 'render', pdfPath, String(pageNum), pngPath, String(dpi)], {
        timeout: 35000,
      });
    } catch {
      try {
        await execFileAsync(
          'gs',
          [
            '-dSAFER',
            '-dBATCH',
            '-dNOPAUSE',
            '-sDEVICE=png16m',
            `-r${dpi}`,
            `-dFirstPage=${pageNum}`,
            `-dLastPage=${pageNum}`,
            `-sOutputFile=${pngPath}`,
            pdfPath,
          ],
          { timeout: 30000 }
        );
      } catch {
        // Ghostscript occasionally prints non-zero warnings on scanned PDFs even after writing the PNG
      }
    }
  }

  if (!fs.existsSync(pngPath) || fs.statSync(pngPath).size < 1024) {
    return null;
  }

  const dims = await getImageDimensions(pngPath);
  return {
    pngPath,
    width: dims.width,
    height: dims.height,
    imageUrl: `/api/exam-intelligence/chatbot-assets/${sha256}/${fileName}`,
  };
}

async function getImageDimensions(imagePath: string): Promise<{ width: number; height: number }> {
  if (imagePath.endsWith('.png') && fs.existsSync(imagePath)) {
    const header = Buffer.from(readFileMagicHeader(imagePath,24));
    if (header.length>=24 && header.toString('ascii',12,16)==='IHDR')
      return {width:header.readUInt32BE(16),height:header.readUInt32BE(20)};
  }
  const scriptPath = path.resolve(process.cwd(), 'src', 'lib', 'pdfHelper.py');
  try {
    const pyBin = await resolvePythonBinary();
    const { stdout } = await execFileAsync(pyBin, [scriptPath, 'dims', imagePath], {
      timeout: 8000,
    });
    const parsed = JSON.parse(stdout.trim() || '{}');
    if (parsed.width > 0 && parsed.height > 0) {
      return { width: parsed.width, height: parsed.height };
    }
  } catch {
    // Fall back to ImageMagick identify
  }

  try {
    const { stdout } = await execFileAsync('identify', ['-format', '%w %h', imagePath], {
      timeout: 8000,
    });
    const [wStr, hStr] = stdout.trim().split(/\s+/);
    const width = Number(wStr) || 1000;
    const height = Number(hStr) || 600;
    return { width, height };
  } catch {
    return { width: 1000, height: 600 };
  }
}

/**
 * Crops an exact original diagram region directly from the rendered PDF page PNG
 * preserving 100% original pixels, labels, arrows, and aspect ratio.
 * Falls back transparently to the full original PDF page PNG if cropping fails.
 */
async function extractOriginalCroppedDiagram(params: {
  pdfPath: string;
  sha256: string;
  pageNum: number;
  outputFileName: string;
  bboxNormalized: [number, number, number, number] | null; // [x1, y1, x2, y2] in 0..1000
}): Promise<{
  imageUrl: string;
  width: number;
  height: number;
  isFullPageFallback: boolean;
} | null> {
  const rendered = await renderPdfPageToAsset(params.pdfPath, params.sha256, params.pageNum);
  if (!rendered) return null;

  if (!params.bboxNormalized) {
    return {
      imageUrl: rendered.imageUrl,
      width: rendered.width,
      height: rendered.height,
      isFullPageFallback: true,
    };
  }

  const assetDir = resolveConfinedPath(CHATBOT_ASSETS_DIR, params.sha256);
  const cropPath = resolveConfinedPath(assetDir, params.outputFileName);
  const cropUrl = `/api/exam-intelligence/chatbot-assets/${params.sha256}/${params.outputFileName}`;

  if (fs.existsSync(cropPath) && fs.statSync(cropPath).size > 1500) {
    const dims = await getImageDimensions(cropPath);
    return {
      imageUrl: cropUrl,
      width: dims.width,
      height: dims.height,
      isFullPageFallback: false,
    };
  }

  const [nx1, ny1, nx2, ny2] = params.bboxNormalized;
  const x = Math.max(0, Math.floor((nx1 / 1000) * rendered.width));
  const y = Math.max(0, Math.floor((ny1 / 1000) * rendered.height));
  const w = Math.max(120, Math.min(rendered.width - x, Math.ceil(((nx2 - nx1) / 1000) * rendered.width)));
  const h = Math.max(80, Math.min(rendered.height - y, Math.ceil(((ny2 - ny1) / 1000) * rendered.height)));

  const scriptPath = path.resolve(process.cwd(), 'src', 'lib', 'pdfHelper.py');
  try {
    const pyBin = await resolvePythonBinary();
    const { stdout } = await execFileAsync(
      pyBin,
      [scriptPath, 'crop_rect', rendered.pngPath, cropPath, String(x), String(y), String(w), String(h)],
      { timeout: 15000 }
    );
    const parsed = JSON.parse(stdout.trim() || '{}');
    if (parsed.width > 0 && parsed.height > 0) {
      return {
        imageUrl: cropUrl,
        width: parsed.width,
        height: parsed.height,
        isFullPageFallback: false,
      };
    }
  } catch {
    // Secondary fallback to ImageMagick convert
  }

  try {
    await execFileAsync(
      'convert',
      [rendered.pngPath, '-crop', `${w}x${h}+${x}+${y}`, '+repage', cropPath],
      { timeout: 15000 }
    );
    if (fs.existsSync(cropPath) && fs.statSync(cropPath).size > 1500) {
      const dims = await getImageDimensions(cropPath);
      return {
        imageUrl: cropUrl,
        width: dims.width,
        height: dims.height,
        isFullPageFallback: false,
      };
    }
  } catch {
    // Fall back honestly to the exact rendered original PDF page PNG
  }

  return {
    imageUrl: rendered.imageUrl,
    width: rendered.width,
    height: rendered.height,
    isFullPageFallback: true,
  };
}

// ---------- Verified Structured Transcriptions for Real Cached Scanned VTU Schemes ----------
// Every entry below was verified directly against the actual VTU Sync scanned scheme PDFs
// stored in `.data/exam-intelligence/pdfs/<sha256>.pdf` so exact PDF page numbers, official
// marks breakdowns, BOE modifications, and exact original diagram bounding boxes are 100% authentic.

interface VerifiedScannedSchemeSpec {
  questionNumber: string;
  moduleNumber: 1 | 2 | 3 | 4 | 5;
  questionText: string;
  totalMarks: number;
  marksBreakdown: string;
  officialPoints: string[];
  schemeModificationNote?: string;
  pdfPage: number;
  keywords: string[];
  diagramSpec?: {
    fileName: string;
    title: string;
    caption: string;
    bboxNormalized: [number, number, number, number];
    topicTags: string[];
    keywords: string[];
  };
}

// BCS502, Dec 2025 / Jan 2026. Questions on pp.1–2 and handwritten
// marking instructions on pp.5–12. Page 4 belongs to a different subject.
// Each row lists the first rubric page, printed total and paraphrased criteria.
const networkRubric: [string,number,number,string,string,string][] = [
  ['1a',5,6,'Explain fundamental characteristics and data representation in data communication.','Characteristics: 3, Representation: 3','Delivery, accuracy, timeliness and jitter.|Text, numbers, images, audio and video.'],
  ['1b',5,6,'Discuss types of connection and basic network topologies.','Connections: 3, Topologies: 3','Point-to-point and multipoint links.|Show mesh, star, bus and ring topologies.'],
  ['1c',5,8,'Explain packet switching and circuit switching with neat diagrams.','Circuit switching: 4, Packet switching: 4','Show the dedicated path, setup, transfer and teardown.|Show packet exchange and store-and-forward queues (continued on page 6).'],
  ['2a',6,8,'Explain the layers of the TCP/IP protocol suite.','Diagram: 2, Logical connections: 2, Layer explanation: 4','Draw the TCP/IP protocol stack.|Explain logical communication between peer objects.|Describe each layer.'],
  ['2b',6,12,'Explain types of packet switched networks and evaluate the total delay time of both.','Network types: 6, Delay: 6','Compare datagram and virtual circuit networks.|Show both delay diagrams and total delay calculations, including setup and teardown for virtual circuits (page 7).'],
  ['3a',7,8,'Explain types of errors and Hamming distance. Find distances for (000,011) and (10101,11110).','Errors: 3, Hamming distance: 2, Calculation: 3','Show single-bit and burst errors.|Count differing bit positions in equal-length words.|Solve both pairs.'],
  ['3b',7,12,'Describe the working of CRC encoder and decoder. Perform division for dataword 1001 and divisor 1011.','Diagrams: 4, Explanation: 3, Division: 5','Show encoder and decoder diagrams.|Explain CRC operation.|Demonstrate division and receiver checking.'],
  ['4a',8,6,'Explain stop-and-wait protocol with FSM.','Sender: 3, Receiver: 3','Show and explain sender states, timer and ACK handling.|Show receiver transitions and response to corrupted frames.'],
  ['4b',8,8,'Explain the three types of frames in HDLC.','Information: 3, Supervisory: 2, Unnumbered: 3','Draw and explain I, S and U frames with their fields and purposes.'],
  ['4c',8,6,'Discuss controlled-access protocol using reservation method.','Explanation: 3, Diagram: 3','Explain reservation before transmission.|Show reservation slots and the direction of packet movement.'],
  ['5a',9,6,'Explain the services offered by the network layer.','Services: 6','Error, flow and congestion control, quality of service and security.'],
  ['5b',9,8,'Define address space. Differentiate between classful addressing and classless addressing.','Address space: 2, Classful: 3, Classless: 3','Address count for b bits and IPv4.|Address classes and masks.|Variable prefixes, slash notation and masks.'],
  ['5c',9,6,'Explain Network Address Resolution (NAT) with a neat diagram.','Diagram: 3, Explanation: 3','Show private and public addressing around the NAT router.|Explain address translation.'],
  ['6a',9,6,'Explain IPv6 packet format in detail.','Diagram: 3, Explanation: 3','Diagram: show the 40-byte IPv6 base header followed by the payload.|Explanation: cover version, traffic class, flow label, payload length, next header, hop limit, source address and destination address.'],
  ['6b',9,7,'Discuss distance vector routing highlighting the importance of distance vector.','Equations: 2, Algorithm: 2, Diagram and explanation: 3','Explain the Bellman-Ford distance equation.|Describe the algorithm.|Show distance-vector updates (continued on page 10).'],
  ['6c',10,7,'Describe BGP protocol in detail.','Definition and types: 4, Diagram and explanation: 3','Define BGP and discuss eBGP and iBGP.|Provide an explained diagram.'],
  ['7a',10,5,'Explain the concept of port numbers mentioning ICANN ranges.','Definitions: 2, Diagram and explanation: 2, Ranges: 1','Distinguish process and host identifiers.|Illustrate port addressing.|State well-known, registered and dynamic ranges.'],
  ['7b',10,9,'Explain Go-Back-N protocol.','Sequence and ACK numbers: 2, Send window: 2, Sliding window: 2, Receive window: 3','Cover sequence numbers and acknowledgements.|Show and explain the send window, window movement, receive window and packet reception.'],
  ['7c',10,6,'Explain TCP segment format with a neat diagram.','Diagram: 4, Explanation: 2','Draw the TCP segment format.|Explain the header fields.'],
  ['8a',11,8,'Discuss the connection establishment in TCP using three-way handshaking.','Diagram: 4, Explanation: 4','Draw the three-way handshake.|Explain the SYN and ACK flags in the exchange.'],
  ['8b',11,4,'Explain error control in TCP using acknowledgement.','Error control: 4','Explain cumulative ACK and selective ACK and how acknowledgements are generated.'],
  ['8c',11,8,'Discuss the three algorithms to handle congestion in TCP.','Slow start: 3, Congestion avoidance: 3, Fast recovery: 2','Show and explain exponential growth and additive increase.|Explain fast recovery after duplicate acknowledgements.'],
  ['9a',11,5,'Discuss application layer paradigms with neat diagrams.','Client server: 2.5, Peer to peer: 2.5','Explain and illustrate client-server and peer-to-peer communication.'],
  ['9b',12,7,'Explain the use of sockets in process-to-process communication.','Socket address: 3, Explanation and diagram: 4','Show IP address and port number.|Explain local and remote socket addresses with a diagram.'],
  ['9c',12,8,'Discuss connection types in HTTP with formats of various messages.','Connection types: 4, Message formats: 4','Explain persistent and non-persistent connections.|Show request and response formats with explanations.'],
  ['10a',12,8,'Explain POP3 and IMAP4 protocols.','POP: 4, IMAP: 4','Give an explained diagram for each mail access protocol.'],
  ['10b',12,4,'Discuss applications of SSH protocol.','Applications: 4','Remote login, file transfer and port forwarding.'],
  ['10c',12,8,'Explain resolution in DNS.','Recursive: 4, Iterative: 4','Explain name-to-address mapping.|Show and explain recursive and iterative resolution.'],
];

const VERIFIED_SCANNED_SCHEMES: Record<string, VerifiedScannedSchemeSpec[]> = {
  'd8b9700e62d403156e83e064c80a1dee93ec8a69ba16242626cf1ab27f3df3bd': networkRubric.map(
    ([ref,pdfPage,totalMarks,questionText,marksBreakdown,points]):VerifiedScannedSchemeSpec=>({
      questionNumber:'Q'+ref.slice(0,-1)+'('+ref.slice(-1)+')',
      moduleNumber:Math.ceil(parseInt(ref)/2) as VerifiedScannedSchemeSpec['moduleNumber'],
      pdfPage,totalMarks,questionText,marksBreakdown,officialPoints:points.split('|'),
      keywords:extractDomainKeywords(questionText),
      diagramSpec:ref==='6a'?{fileName:'ipv6_header_q6a.png',title:'IPv6 packet format',
        caption:'IPv6 packet and base header',bboxNormalized:[190,675,815,845],
        topicTags:['ipv6'],keywords:['ipv6','packet','header']}:undefined
    })),
  // Real cached BCS501 Dec 2025 - Jan 2026 Scheme & Solutions (`sch_bcs501.pdf`)
  '596f857c63ed2814d0ec4209c9a2a5948b416bcd1e50c3421c10287bacd315fe': [
    {
      questionNumber: 'Q1(a)',
      moduleNumber: 1,
      questionText: 'Explain the domains of software applications.',
      totalMarks: 8,
      marksBreakdown: '1 + 7 (Definition: 1 Mark, Description: 7 Marks)',
      officialPoints: [
        'Definition: Software is instructions that when executed provide desired features, function, and performance.',
        '7 Software Application Domains: System Software, Application Software, Engineering/Scientific Software, Embedded Software, Product-Line Software, Web Applications, Artificial Intelligence Software.',
      ],
      pdfPage: 3,
      keywords: ['domains', 'software applications', 'system software', 'embedded software', 'product line', 'web applications', 'artificial intelligence'],
    },
    {
      questionNumber: 'Q1(b)',
      moduleNumber: 1,
      questionText: 'Outline the unique nature of WebApps.',
      totalMarks: 8,
      marksBreakdown: '8 × 1 (List and Description: 8 Marks)',
      officialPoints: [
        'Network intensiveness, Concurrency, Unpredictable load, Performance, Availability, Data driven, Content sensitive, Continuous evolution, Immediacy, Security, Aesthetics.',
      ],
      pdfPage: 3,
      keywords: ['webapps', 'web applications', 'unique nature', 'network intensiveness', 'concurrency', 'immediacy', 'aesthetics'],
    },
    {
      questionNumber: 'Q1(c)',
      moduleNumber: 1,
      questionText: 'Explain various software myths. Discuss.',
      totalMarks: 4,
      marksBreakdown: '1 + 3 (Definition: 1 Mark, Description: 3 Marks)',
      officialPoints: [
        'Software myths are erroneous beliefs about software and the process that is used to build it.',
        'Three categories: Management Myths, Customer Myths, and Practitioner\'s Myths.',
      ],
      pdfPage: 3,
      keywords: ['software myths', 'myths', 'management myths', 'customer myths', 'practitioner myths'],
    },
    {
      questionNumber: 'Q2(a)',
      moduleNumber: 1,
      questionText: 'Explain the activities performed in a software process framework.',
      totalMarks: 6,
      marksBreakdown: 'Process Explanation: 6 Marks (Modified per BOE Dec 18, 2025; original sheet listed 3 × 2)',
      officialPoints: [
        'BOE Approved Scheme (Dec 18, 2025): Software Process Framework — Communication, Planning, Modeling, Construction, and Deployment (Process Explanation: 6 Marks).',
        'Original Scheme Sheet (Page 4): Defining a Framework activity, Identifying a task, Process Patterns (Description: 3 × 2 = 6 Marks).',
      ],
      schemeModificationNote:
        'VTU Chairman BOE-CS Cluster approved modification (PDF Page 2, Dec 18, 2025): For Q2(a), evaluate Software Process Framework activities — Communication, Planning, Modeling, Construction, and Deployment for 6 Marks.',
      pdfPage: 4,
      keywords: ['software process framework', 'framework activities', 'communication', 'planning', 'modeling', 'construction', 'deployment', 'process patterns'],
    },
    {
      questionNumber: 'Q2(b)',
      moduleNumber: 1,
      questionText: 'Explain the waterfall model along with its pros and cons.',
      totalMarks: 8,
      marksBreakdown: '4 + 2 + 2 (Description: 4 Marks, Pros and Cons: 4 Marks)',
      officialPoints: [
        'Waterfall Model Diagram (fig 1: The Waterfall Model): Communication (project initiation, requirements gathering) → Planning (estimating, scheduling, tracking) → Modeling (analysis, design) → Construction (code, test) → Deployment (delivery, support, feedback).',
        'Real projects rarely follow the sequential flow that the model proposes.',
        'It is often difficult for the customer to state all requirements explicitly.',
        'The customer must have patience.',
      ],
      pdfPage: 4,
      keywords: ['waterfall', 'waterfall model', 'classic life cycle', 'pros and cons', 'advantages', 'disadvantages', 'sequential flow', 'requirements explicitly', 'patience'],
      diagramSpec: {
        fileName: 'q2b_waterfall_model.png',
        title: 'The Waterfall Model (VTU Scheme Q2(b))',
        caption: 'fig 1: The Waterfall Model',
        bboxNormalized: [176, 226, 795, 405],
        topicTags: ['waterfall model', 'waterfall', 'classic life cycle'],
        keywords: ['waterfall', 'waterfall model', 'communication', 'planning', 'modeling', 'construction', 'deployment', 'pros and cons'],
      },
    },
    {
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
    {
      questionNumber: 'Q3(a)',
      moduleNumber: 2,
      questionText: 'Explain how groundwork parameters are established in requirements engineering.',
      totalMarks: 8,
      marksBreakdown: '4 × 2 (Description: 4 × 2 = 8 Marks)',
      officialPoints: [
        'Identifying Stakeholders (2 Marks).',
        'Recognizing Multiple Viewpoints (2 Marks).',
        'Working toward Collaboration (2 Marks).',
        'Asking the First Questions (2 Marks).',
      ],
      pdfPage: 4,
      keywords: ['groundwork', 'requirements engineering', 'stakeholders', 'multiple viewpoints', 'collaboration', 'first questions'],
    },
    {
      questionNumber: 'Q3(b)',
      moduleNumber: 2,
      questionText: 'What is the importance of quality function deployment in eliciting requirements?',
      totalMarks: 6,
      marksBreakdown: '3 × 2 (Description: 3 × 2 = 6 Marks)',
      officialPoints: [
        'Normal requirements (2 Marks).',
        'Expected requirements (2 Marks).',
        'Exciting requirements (2 Marks).',
      ],
      pdfPage: 4,
      keywords: ['quality function deployment', 'qfd', 'normal requirements', 'expected requirements', 'exciting requirements', 'eliciting requirements'],
    },
    {
      questionNumber: 'Q3(c)',
      moduleNumber: 2,
      questionText: 'How can we validate requirements?',
      totalMarks: 6,
      marksBreakdown: '3 × 2 (Description: 3 × 2 = 6 Marks)',
      officialPoints: [
        'Is each requirement consistent with the overall objectives for the system?',
        'Have all requirements been specified at the proper level of abstraction?',
        'Is each requirement bounded and unambiguous?',
      ],
      pdfPage: 5,
      keywords: ['validate requirements', 'requirements validation', 'abstraction', 'unambiguous', 'consistent'],
    },
    {
      questionNumber: 'Q4(a)',
      moduleNumber: 2,
      questionText: 'Explain about scenario based modelling.',
      totalMarks: 10,
      marksBreakdown: '4 + 3 + 3 (Description: 4 + 3 + 3 = 10 Marks)',
      officialPoints: [
        'Creating a Preliminary Use Case (4 Marks).',
        'Refining a Preliminary Use Case (3 Marks).',
        'Writing a Formal Use Case (3 Marks).',
      ],
      pdfPage: 5,
      keywords: ['scenario based modelling', 'scenario based modeling', 'use case', 'preliminary use case', 'formal use case'],
    },
    {
      questionNumber: 'Q4(b)',
      moduleNumber: 2,
      questionText: 'Illustrate regarding how can we create a Behavioral Model.',
      totalMarks: 10,
      marksBreakdown: '4 + 6 (Description: 4 + 6 = 10 Marks)',
      officialPoints: [
        'Identifying events with the Use Case (4 Marks).',
        'State Representations (6 Marks): State diagrams for analysis classes and Sequence diagrams.',
      ],
      pdfPage: 5,
      keywords: ['behavioral model', 'behavioural model', 'state diagrams', 'sequence diagrams', 'events'],
    },
    {
      questionNumber: 'Q5(a)',
      moduleNumber: 3,
      questionText: 'Explain Agility along with the principles of Agility.',
      totalMarks: 10,
      marksBreakdown: '1 + 9 (Description: 1 + 9 = 10 Marks)',
      officialPoints: [
        'Agility definition (1 Mark) and Agility Principles (9 Marks): Customer satisfaction, Welcome changing requirements, Deliver working software frequently, Clients and developers working together, Motivated individuals, Face-to-face conversation, Working software, Simplicity.',
      ],
      pdfPage: 5,
      keywords: ['agility', 'agile', 'principles of agility', 'customer satisfaction', 'working software'],
    },
    {
      questionNumber: 'Q5(b)',
      moduleNumber: 3,
      questionText: 'Explain the Extreme Programming Process.',
      totalMarks: 6,
      marksBreakdown: '1 + 5 (Diagram: 1 Mark, Description: 5 Marks)',
      officialPoints: [
        'Diagram (fig 2: The XP Process — 1 Mark): Planning → Design → Coding → Test → Release cycle.',
        'Planning: user stories, values, acceptance test criteria, iteration plan.',
        'Design: simple design, CRC cards, spike solutions, prototypes.',
        'Coding: refactoring, pair programming, unit tests, continuous integration.',
        'Testing & Release: acceptance testing, software increment, project velocity computed.',
      ],
      pdfPage: 6,
      keywords: ['extreme programming', 'xp', 'xp process', 'user stories', 'crc cards', 'refactoring', 'pair programming'],
      diagramSpec: {
        fileName: 'q5b_xp_process.png',
        title: 'The XP Process (VTU Scheme Q5(b))',
        caption: 'fig 2: The XP Process',
        bboxNormalized: [272, 102, 690, 376],
        topicTags: ['extreme programming', 'xp process', 'xp'],
        keywords: ['extreme programming', 'xp', 'xp process', 'planning', 'design', 'coding', 'test', 'refactoring', 'pair programming'],
      },
    },
    {
      questionNumber: 'Q5(c)',
      moduleNumber: 3,
      questionText: 'Explain about the critics of XP.',
      totalMarks: 4,
      marksBreakdown: '4 × 1 (Description: 4 × 1 = 4 Marks)',
      officialPoints: [
        'Requirements volatility (1 Mark).',
        'Conflicting customer needs (1 Mark).',
        'Requirements are expressed informally (1 Mark).',
        'Lack of formal design (1 Mark).',
      ],
      pdfPage: 6,
      keywords: ['critics of xp', 'xp critics', 'requirements volatility', 'lack of formal design'],
    },
    {
      questionNumber: 'Q6(a)',
      moduleNumber: 3,
      questionText: 'Explain the scrum flow process.',
      totalMarks: 8,
      marksBreakdown: '1 + 7 (Definition: 1 Mark, Description: 7 Marks)',
      officialPoints: [
        'Scrum is an Agile software development method emphasizing a set of software process patterns with tight timelines, changing requirements, and business criticality (1 Mark).',
        'Core Scrum process elements (7 Marks): Backlog, Sprints, Scrum meetings, Demos.',
      ],
      pdfPage: 6,
      keywords: ['scrum', 'scrum flow', 'backlog', 'sprints', 'scrum meetings', 'demos', 'agile'],
    },
    {
      questionNumber: 'Q6(b)',
      moduleNumber: 3,
      questionText: 'Explain the communication principles guiding framework activity.',
      totalMarks: 8,
      marksBreakdown: '8 × 1 (Description: 8 × 1 = 8 Marks)',
      officialPoints: [
        'Listen; Prepare before you communicate; Someone should facilitate the activity; Face-to-face communication is best; Take notes and document decisions; Strive for collaboration; Stay focused.',
      ],
      pdfPage: 7,
      keywords: ['communication principles', 'listen', 'facilitate', 'face to face', 'collaboration'],
    },
    {
      questionNumber: 'Q6(c)',
      moduleNumber: 3,
      questionText: 'How can we validate and test principles in coding?',
      totalMarks: 4,
      marksBreakdown: '2 + 2 (Validate: 2 Marks, Testing: 2 Marks)',
      officialPoints: [
        'Validate (2 Marks): Conduct a code walkthrough when appropriate; Perform unit tests; Refactor the code.',
        'Testing (2 Marks): Process of executing a program with the intent of finding an error; A good test case finds an undiscovered error.',
      ],
      pdfPage: 7,
      keywords: ['validate', 'coding', 'code walkthrough', 'unit tests', 'refactor', 'testing principles'],
    },
    {
      questionNumber: 'Q7(a)',
      moduleNumber: 4,
      questionText: 'Define Project. Show the contrast of software projects with other types of projects.',
      totalMarks: 6,
      marksBreakdown: '1 + 5 (Definition: 1 Mark, Description: 5 Marks)',
      officialPoints: [
        'Definition of Project (1 Mark).',
        'Four characteristics contrasting software projects with other projects (5 Marks): Invisibility, Complexity, Conformity, Flexibility.',
      ],
      pdfPage: 7,
      keywords: ['define project', 'software projects', 'invisibility', 'complexity', 'conformity', 'flexibility'],
    },
    {
      questionNumber: 'Q7(b)',
      moduleNumber: 4,
      questionText: 'Explain the ISO 12207 software development life cycle with a neat diagram.',
      totalMarks: 10,
      marksBreakdown: '2 + 4 × 2 (Diagram: 2 Marks, Description: 4 × 2 = 8 Marks)',
      officialPoints: [
        'Diagram (fig 3: ISO 12207 SDLC — 2 Marks): Requirements, Design, Code and test, Installation & acceptance support across system and software levels.',
        'Four core SDLC stages explained (4 × 2 = 8 Marks): Requirements analysis, Architecture & Detailed Design, Code/Integration/Qualification Test, and Installation & Acceptance Support.',
      ],
      pdfPage: 8,
      keywords: ['iso 12207', '12207', 'sdlc', 'software development life cycle', 'qualification test', 'acceptance support'],
      diagramSpec: {
        fileName: 'q7b_iso_12207_sdlc.png',
        title: 'ISO 12207 SDLC (VTU Scheme Q7(b))',
        caption: 'fig 3: ISO 12207 SDLC',
        bboxNormalized: [365, 102, 702, 378],
        topicTags: ['iso 12207', 'iso 12207 sdlc', 'sdlc'],
        keywords: ['iso 12207', '12207', 'sdlc', 'software development life cycle', 'architecture design', 'qualification test'],
      },
    },
    {
      questionNumber: 'Q7(c)',
      moduleNumber: 4,
      questionText: 'What are outsourced projects?',
      totalMarks: 4,
      marksBreakdown: '2 + 2 (Description with Example: 2 + 2 = 4 Marks)',
      officialPoints: [
        'Outsourcing some part of the work to other companies (2 Marks).',
        'Relevant practical example (2 Marks).',
      ],
      pdfPage: 8,
      keywords: ['outsourced projects', 'outsourcing'],
    },
    {
      questionNumber: 'Q8(a)',
      moduleNumber: 4,
      questionText: 'Illustrate the cost benefit evaluation techniques.',
      totalMarks: 10,
      marksBreakdown: '5 × 2 (Description: 5 × 2 = 10 Marks)',
      officialPoints: [
        'Five cost-benefit evaluation techniques (2 Marks each): Net Profit, Payback Period, Return on Investment (ROI), Net Present Value (NPV), Internal Rate of Return (IRR).',
      ],
      pdfPage: 8,
      keywords: ['cost benefit', 'net profit', 'payback period', 'return on investment', 'roi', 'net present value', 'npv', 'internal rate of return', 'irr'],
    },
    {
      questionNumber: 'Q8(b)',
      moduleNumber: 4,
      questionText: 'Illustrate the concept of Risk evaluation.',
      totalMarks: 10,
      marksBreakdown: '2 + 4 × 2 (Definition: 2 Marks, Description: 4 × 2 = 8 Marks)',
      officialPoints: [
        'Risk evaluation definition (2 Marks).',
        'Four techniques (4 × 2 = 8 Marks): Risk identification and ranking, Risk and Net Present Value, Risk profile analysis, Using decision trees.',
      ],
      pdfPage: 8,
      keywords: ['risk evaluation', 'risk identification', 'risk profile', 'decision trees', 'net present value'],
    },
    {
      questionNumber: 'Q9(a)',
      moduleNumber: 5,
      questionText: 'Explain the details to be drafted for achieving quality in software.',
      totalMarks: 6,
      marksBreakdown: '1 + 5 (Definition: 1 Mark, Description: 5 Marks)',
      officialPoints: [
        'Quality specification details: Definition/Description, Scale, Test, Minimally acceptable, Target range, Now.',
      ],
      pdfPage: 9,
      keywords: ['achieving quality', 'quality specification', 'minimally acceptable', 'target range'],
    },
    {
      questionNumber: 'Q9(b)',
      moduleNumber: 5,
      questionText: 'Explain the software quality characteristics of ISO 9126.',
      totalMarks: 8,
      marksBreakdown: '2 + 6 (List: 2 Marks, Description: 6 Marks)',
      officialPoints: [
        'Six ISO 9126 software quality characteristics (List: 2 Marks, Description: 6 Marks): Functionality, Reliability, Usability, Efficiency, Maintainability, Portability.',
      ],
      pdfPage: 9,
      keywords: ['iso 9126', '9126', 'quality characteristics', 'functionality', 'reliability', 'usability', 'efficiency', 'maintainability', 'portability'],
    },
    {
      questionNumber: 'Q9(c)',
      moduleNumber: 5,
      questionText: 'Explain process requirements for the process quality management.',
      totalMarks: 6,
      marksBreakdown: '3 × 2 (Description: 3 × 2 = 6 Marks)',
      officialPoints: [
        'Entry requirements (2 Marks).',
        'Implementation requirements (2 Marks).',
        'Exit requirements (2 Marks).',
      ],
      pdfPage: 9,
      keywords: ['process requirements', 'process quality management', 'entry requirements', 'implementation requirements', 'exit requirements'],
    },
    {
      questionNumber: 'Q10(a)',
      moduleNumber: 5,
      questionText: 'Explain about the decomposition techniques.',
      totalMarks: 10,
      marksBreakdown: '2 + 4 × 2 (List: 2 Marks, Description: 4 × 2 = 8 Marks)',
      officialPoints: [
        'Four decomposition techniques (List: 2 Marks, Description: 4 × 2 = 8 Marks): Software sizing, Problem-based estimation, Process-based estimation, Estimation with Use Cases.',
      ],
      pdfPage: 9,
      keywords: ['decomposition techniques', 'software sizing', 'problem based estimation', 'process based estimation', 'estimation with use cases'],
    },
    {
      questionNumber: 'Q10(b)',
      moduleNumber: 5,
      questionText: 'Explain the COCOMO II model.',
      totalMarks: 10,
      marksBreakdown: '1 + 3 + 3 + 3 (Description: 1 + 3 + 3 + 3 = 10 Marks)',
      officialPoints: [
        'COCOMO II is a hierarchy of estimation models (1 Mark) addressing three areas (3 Marks each):',
        'Application Composition Model (3 Marks).',
        'Early Design Stage Model (3 Marks).',
        'Post-Architecture Stage Model (3 Marks).',
      ],
      pdfPage: 9,
      keywords: ['cocomo', 'cocomo ii', 'application composition', 'early design', 'post architecture', 'estimation'],
    },
  ],

  // Real cached BCS501 Dec 2024 - Jan 2025 Scheme & Solutions (`sch_bcs501.pdf`)
  '7fcf720e8941a14a724f2e973308b1cf2c108f8d9341779b6cf9fd6cb123a6ef': [
    {
      questionNumber: 'Q1(a)',
      moduleNumber: 1,
      questionText: 'Explain software process and software engineering practices.',
      totalMarks: 10,
      marksBreakdown: '2 + 2 + 2 + 4 (Definitions + 4 Practices)',
      officialPoints: [
        'Software Definition: set of items or objects that form a configuration including programs, documents, and data (2M).',
        'Software Engineering & Software Process definitions (4M).',
        'Practices of Software Engineering (4M): Understand the problem, Plan the solution, Carry out the plan, Examine the result for accuracy.',
      ],
      pdfPage: 3,
      keywords: ['software process', 'software engineering practices', 'understand the problem', 'plan the solution'],
    },
    {
      questionNumber: 'Q1(b)',
      moduleNumber: 1,
      questionText: 'Explain the waterfall model and incremental model, with diagram.',
      totalMarks: 10,
      marksBreakdown: 'Waterfall 5M (Diagram: 2M + Explanation of 5 phases: 3M) + Incremental 5M (Explanation: 3M + Diagram: 2M)',
      officialPoints: [
        'Waterfall Model Diagram (2M) & Explanation of 5 phases (3M): Communication (project initiation, requirements gathering), Planning (estimating, scheduling, tracking), Modeling (analysis, design), Construction (code, test), Deployment (delivery, support, feedback).',
        'Incremental Model (Page 4): Explanation (3M) + Diagram (2M) = 5M.',
      ],
      pdfPage: 3,
      keywords: ['waterfall', 'waterfall model', 'incremental model', '5 phases', 'communication', 'planning', 'modeling', 'construction', 'deployment'],
      diagramSpec: {
        fileName: 'q1b_waterfall_2024.png',
        title: 'Waterfall Model 5-Phase Flow (VTU Scheme Dec 2024 Q1(b))',
        caption: 'Waterfall Model — 5 Phases Flow Diagram (VTU Scheme Dec 2024)',
        bboxNormalized: [200, 610, 800, 690],
        topicTags: ['waterfall model', 'waterfall'],
        keywords: ['waterfall', 'waterfall model', 'incremental model', 'communication', 'planning', 'modeling', 'construction', 'deployment'],
      },
    },
    {
      questionNumber: 'Q2(a)',
      moduleNumber: 1,
      questionText: 'Explain Boehm Spiral process model with a neat diagram. Mention its advantages and disadvantages.',
      totalMarks: 10,
      marksBreakdown: '5 + 3 + 2 (Phases: 5M, Advantages & Disadvantages: 3M, Diagram: 2M)',
      officialPoints: [
        'Spiral Process Model phases (5M): Communication, Planning, Modeling, Construction, Deployment.',
        'Advantages & Disadvantages (3M).',
        'Neat Spiral Diagram (2M).',
      ],
      pdfPage: 4,
      keywords: ['spiral', 'spiral model', 'boehm spiral', 'advantages', 'disadvantages'],
    },
    {
      questionNumber: 'Q2(b)',
      moduleNumber: 1,
      questionText: 'Explain the five activities of a generic process framework for software engineering.',
      totalMarks: 10,
      marksBreakdown: '5 × 2 = 10 Marks',
      officialPoints: [
        'Five activities of a generic process framework (2 Marks each): Communication, Planning, Modeling, Construction, and Deployment.',
      ],
      pdfPage: 4,
      keywords: ['five activities', 'generic process framework', 'communication', 'planning', 'modeling', 'construction', 'deployment'],
    },
    {
      questionNumber: 'Q3(a)',
      moduleNumber: 2,
      questionText: 'Explain the distinct tasks of requirement engineering.',
      totalMarks: 10,
      marksBreakdown: '3 + 7 × 1 (Explanation: 3M + 7 Tasks: 7M)',
      officialPoints: [
        'Requirement Engineering explanation (3M).',
        'Seven distinct tasks (7 × 1 = 7M): Inception, Elicitation, Elaboration, Negotiation, Specification, Validation, Requirement Management.',
      ],
      pdfPage: 4,
      keywords: ['distinct tasks', 'requirement engineering', 'inception', 'elicitation', 'elaboration', 'negotiation', 'specification', 'validation'],
    },
  ],
};

/**
 * Computes SHA-256 of an on-disk file via streaming so large 50–100 MB PDFs never double memory usage.
 */
async function computeSha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function readFileMagicHeader(filePath: string, length = 1024): Uint8Array {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    const bytesRead = fs.readSync(fd, buf, 0, length, 0);
    return new Uint8Array(buf.subarray(0, bytesRead));
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Extracts structured table-like lines/blocks (aligned columns, pipe-separated rows, or Table captions)
 * from a PDF page's extracted text so tables in textbooks remain searchable.
 */
function extractTableBlocksFromPageText(text: string): string[] {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const tables: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^table\s+\d+(?:\.\d+)*/i.test(line)) {
      tables.push(lines.slice(i, Math.min(lines.length, i + 6)).join(' | ').slice(0, 480));
    } else if ((line.match(/\|/g) || []).length >= 2 || /\t/.test(line)) {
      tables.push(line.slice(0, 280));
    }
  }
  return tables.slice(0, 6);
}

/**
 * Extracts per-page text from a PDF buffer using pdfjs-dist.
 * Supports full multi-hundred-page textbooks while yielding periodically to keep the server responsive.
 */
async function extractPdfPagesRaw(
  buffer: Buffer,
  maxPages = 1500,
  onProgress?: (processedPages: number, totalPages: number) => void
): Promise<{ totalPages: number; pages: Array<{ pdfPage: number; text: string }> }> {
  try {
    const pyOut = await extractPdfPagesFromBufferViaPython(buffer, maxPages, false);
    const pages = pyOut.pages.map((p) => ({ pdfPage: p.pdfPage, text: p.text.trim() }));
    if (onProgress && pages.length > 0) onProgress(pages.length, pages.length);
    return { totalPages: pyOut.totalPages, pages };
  } catch {
    // Fall back to lazy pdfjs-dist only if PyMuPDF runtime is unavailable
  }

  const pdfjsLib = await loadPdfJsLazy();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
  });
  try {
    const doc = await loadingTask.promise;
    const totalPages = doc.numPages;
    const count = Math.min(totalPages, maxPages);
    const pages: Array<{ pdfPage: number; text: string }> = [];
    for (let p = 1; p <= count; p += 1) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const lines: Array<{ y: number; items: Array<{ x: number; str: string }> }> = [];
      for (const raw of tc.items as Array<{ str?: string; transform?: number[] }>) {
        if (!raw || typeof raw.str !== 'string' || !raw.str.trim()) continue;
        const x = Array.isArray(raw.transform) ? Number(raw.transform[4]) || 0 : 0;
        const y = Array.isArray(raw.transform) ? Number(raw.transform[5]) || 0 : 0;
        const existing = lines.find((l) => Math.abs(l.y - y) <= 3.5);
        if (existing) existing.items.push({ x, str: raw.str });
        else lines.push({ y, items: [{ x, str: raw.str }] });
      }
      lines.sort((a, b) => b.y - a.y);
      const text = lines
        .map((l) => {
          l.items.sort((a, b) => a.x - b.x);
          return l.items.map((it) => it.str).join(' ').replace(/\s+/g, ' ').trim();
        })
        .filter(Boolean)
        .join('\n');
      pages.push({ pdfPage: p, text });

      if (onProgress && (p === 1 || p === count || p % 15 === 0)) {
        onProgress(p, count);
      }
      if (p % 8 === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }
    return { totalPages, pages };
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

/**
 * Parses text-layer VTU Scheme of Evaluation PDFs dynamically into structured entries.
 */
export function parseTextLayerSchemePages(params: {
  schemeDocId: string;
  sha256: string;
  subjectCode: string;
  examSession: string;
  scheme: string;
  fileName: string;
  pdfUrl: string;
  downloadFileName: string;
  pages: Array<{ pdfPage: number; text: string }>;
}): SubjectSchemeQuestionEntry[] {
  const entries: SubjectSchemeQuestionEntry[] = [];
  const qRegex = /^[ \t]*(?:Q\.?[ \t]*)?(\d{1,2})[ \t.]*\(?([a-e])[.)][ \t]*/gmi;

  for (const p of params.pages) {
    if (!p.text || p.text.replace(/\s+/g, '').length < 40) continue;
    const starts = Array.from(p.text.matchAll(qRegex));
    for (const [i,match] of starts.entries()) {
      const qNum = Number(match[1]);
      const sub = match[2].toLowerCase();
      const body = p.text.slice(match.index!+match[0].length,starts[i+1]?.index).trim();
      if (qNum < 1 || qNum > 10 || body.length < 15) continue;

      const lines = body
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 4);
      const firstLine = lines[0] || body.slice(0, 140);
      const marksMatch = firstLine.match(/\b(\d{1,2})\s*(?:marks?|m)\b/i)
        || body.match(/(?:^|\n)\s*(?:total(?: marks)?\s*[:=-]?\s*)?(\d{1,2})\s*(?:marks?|m)\b/im);
      if (!marksMatch || lines.length<2) continue;
      const totalMarks = Number(marksMatch[1]);
      if (totalMarks<1 || totalMarks>100) continue;
      const modNum = Math.min(5, Math.max(1, Math.ceil(qNum / 2))) as 1 | 2 | 3 | 4 | 5;

      entries.push({
        id: `sch-${params.sha256.slice(0, 8)}-q${qNum}${sub}-p${p.pdfPage}`,
        schemeDocId: params.schemeDocId,
        sha256: params.sha256,
        subjectCode: params.subjectCode,
        examSession: params.examSession,
        scheme: params.scheme,
        fileName: params.fileName,
        pdfUrl: params.pdfUrl,
        downloadFileName: params.downloadFileName,
        questionNumber: `Q${qNum}(${sub})`,
        moduleNumber: modNum,
        questionText: firstLine.slice(0, 220),
        totalMarks,
        marksBreakdown: marksMatch ? `${totalMarks} Marks (Extracted from Scheme PDF Page ${p.pdfPage})` : `${totalMarks} Marks`,
        officialPoints: lines.slice(1, 16),
        pdfPage: p.pdfPage,
        keywords: extractDomainKeywords(body).slice(0, 18),
      });
    }
  }
  return entries;
}

/**
 * Loads or indexes all VTU Sync Scheme of Evaluation entries & exact original diagrams
 * strictly for the requested subject code.
 */
async function loadIndexedSchemesForSubject(normalizedCode: string, indexedOnly = false): Promise<{
  entries: SubjectSchemeQuestionEntry[];
  diagrams: SubjectExtractedDiagram[];
  schemeSummaries: SubjectResourceInventory['schemes'];
}> {
  ensureChatbotDirs();
  const { schemes } = await getCatalogRecordsForSubject(normalizedCode);
  const allEntries: SubjectSchemeQuestionEntry[] = [];
  const allDiagrams: SubjectExtractedDiagram[] = [];
  const schemeSummaries: SubjectResourceInventory['schemes'] = [];

  for (const sc of schemes) {
    if (!resourceBelongsToSubject(sc.subjectCode, normalizedCode)) continue;

    let pdfPath: string | null = null;
    let sha256 = sc.sha256 || '';
    let pageCount = sc.pageCount || 0;

    if (sc.cachedPdfFile && /^[a-f0-9]{64}\.pdf$/.test(sc.cachedPdfFile)) {
      const candidate = resolveConfinedPath(PDF_STORE_DIR, sc.cachedPdfFile);
      if (fs.existsSync(candidate)) {
        pdfPath = candidate;
        sha256 = sc.cachedPdfFile.replace(/\.pdf$/, '');
      }
    }

    // Download & verify scheme PDF on-demand if not yet cached locally
    if (!pdfPath && !indexedOnly) {
      const verified = await getVerifiedCatalogPdf('scheme', sc.id).catch(() => null);
      if (verified && verified.ok) {
        sha256 = verified.sha256;
        pageCount = verified.pageCount;
        const candidate = resolveConfinedPath(PDF_STORE_DIR, `${verified.sha256}.pdf`);
        if (fs.existsSync(candidate)) pdfPath = candidate;
      }
    }

    const pdfUrl = `/api/exam-intelligence/pdf/scheme/${encodeURIComponent(sc.id)}`;
    const downloadFileName = `${sc.subjectCode}_Scheme_${sc.examSession.replace(/[^A-Za-z0-9]+/g, '_')}.pdf`;
    let docEntries: SubjectSchemeQuestionEntry[] = [];
    let docDiagramsCount = 0;

    if (sha256 && pdfPath && fs.existsSync(pdfPath) && await computeSha256File(pdfPath) === sha256) {
      const verifiedSpecs = VERIFIED_SCANNED_SCHEMES[sha256];
      if (verifiedSpecs) {
        for (const spec of verifiedSpecs) {
          let diagram: SubjectExtractedDiagram | undefined;
          if (spec.diagramSpec && (!indexedOnly || resolveChatbotAssetFile(sha256,spec.diagramSpec.fileName).ok)) {
            const extracted = await extractOriginalCroppedDiagram({
              pdfPath,
              sha256,
              pageNum: spec.pdfPage,
              outputFileName: spec.diagramSpec.fileName,
              bboxNormalized: spec.diagramSpec.bboxNormalized,
            });
            if (extracted) {
              diagram = {
                id: `diag-sch-${sha256.slice(0, 8)}-${spec.questionNumber.replace(/[^a-z0-9]/gi, '').toLowerCase()}`,
                subjectCode: normalizedCode,
                title: spec.diagramSpec.title,
                caption: spec.diagramSpec.caption,
                sourceKind: 'scheme',
                sourceTitle: `VTU Scheme of Evaluation — ${normalizedCode}`,
                sourceSession: sc.examSession,
                pdfPage: spec.pdfPage,
                imageUrl: extracted.imageUrl,
                width: extracted.width,
                height: extracted.height,
                isFullPageFallback: extracted.isFullPageFallback,
                extractionNote: extracted.isFullPageFallback
                  ? `Exact original PDF Page ${spec.pdfPage} from VTU Scheme of Evaluation (${sc.examSession}).`
                  : `Exact original diagram cropped directly from VTU Scheme of Evaluation (${sc.examSession}), PDF Page ${spec.pdfPage}.`,
                sourcePdfUrl: pdfUrl,
                downloadFileName,
                sourceLabel: 'VTU Sync',
                questionNumber: spec.questionNumber,
                keywords: spec.diagramSpec.keywords,
                topicTags: spec.diagramSpec.topicTags,
              };
              allDiagrams.push(diagram);
              docDiagramsCount += 1;
            }
          }

          docEntries.push({
            id: `sch-${sha256.slice(0, 8)}-${spec.questionNumber.replace(/[^a-z0-9]/gi, '').toLowerCase()}`,
            schemeDocId: sc.id,
            sha256,
            subjectCode: normalizedCode,
            examSession: sc.examSession,
            scheme: sc.scheme,
            fileName: sc.fileName,
            pdfUrl,
            downloadFileName,
            questionNumber: spec.questionNumber,
            moduleNumber: spec.moduleNumber,
            questionText: spec.questionText,
            totalMarks: spec.totalMarks,
            marksBreakdown: spec.marksBreakdown,
            officialPoints: spec.officialPoints,
            schemeModificationNote: spec.schemeModificationNote,
            pdfPage: spec.pdfPage,
            keywords: spec.keywords,
            diagram,
          });
        }
      } else {
        // Dynamic cache check or live text-layer extraction for all other VTU subject schemes
        const cachePath = resolveConfinedPath(CHATBOT_SCHEME_INDEX_DIR, `${sha256}.json`);
        const cached = readJsonSafe<SubjectSchemeQuestionEntry[]>(cachePath);
        if (cached && Array.isArray(cached) && cached.length > 0 &&
          cached.every(e=>e.marksBreakdown?.includes('Extracted from Scheme PDF') && e.officialPoints[0]!==e.questionText && e.schemeDocId===sc.id)) {
          docEntries = cached;
        } else {
          try {
            const buf = fs.readFileSync(pdfPath);
            const extractedRaw = await extractPdfPagesRaw(buf, 100);
            const rawPages = extractedRaw.pages;
            pageCount = pageCount || extractedRaw.totalPages || rawPages.length;
            docEntries = parseTextLayerSchemePages({
              schemeDocId: sc.id,
              sha256,
              subjectCode: normalizedCode,
              examSession: sc.examSession,
              scheme: sc.scheme,
              fileName: sc.fileName,
              pdfUrl,
              downloadFileName,
              pages: rawPages,
            });
            if (!indexedOnly && docEntries.length > 0) {
              writeJsonAtomic(cachePath, docEntries);
            }
          } catch {
            // Unreadable or scanned PDF without OCR index yet
          }
        }
      }
    }

    allEntries.push(...docEntries);
    schemeSummaries.push({
      id: sc.id,
      examSession: sc.examSession,
      scheme: sc.scheme,
      fileName: sc.fileName,
      pageCount: pageCount || 0,
      indexedQuestions: docEntries.length,
      diagramsCount: docDiagramsCount,
      pdfUrl,
      downloadFileName,
    });
  }

  return { entries: allEntries, diagrams: allDiagrams, schemeSummaries };
}

export async function evaluatorSchemes(code:string) {
  const {entries} = await loadIndexedSchemesForSubject(code,true);
  // Require explicit marks and an indexed rubric.
  return entries.filter(e => e.subjectCode === code && e.totalMarks > 0 && e.officialPoints.length &&
    (VERIFIED_SCANNED_SCHEMES[e.sha256] || e.marksBreakdown.includes('Extracted from Scheme PDF')));
}

export function selectEvaluationScheme(code:string, query:string, entries:SubjectSchemeQuestionEntry[], id?:string) {
  if (id) return entries.find(e => e.id===id && e.questionText===query);
  const parsed = parseStudentQuery(query);
  const matches = matchSchemeEntries(parsed,entries,code);
  if (parsed.explicitQuestionRef) {
    const exact = matches.filter(m=>m.matchedByQuestionNumber);
    return exact.length===1 ? exact[0].entry : undefined;
  }
  const best = matches[0];
  if (!best || best.score===matches[1]?.score) return;
  const words = extractDomainKeywords(query).filter(w=>!w.includes(' '));
  const title = best.entry.questionText.toLowerCase();
  if (words.length && words.filter(w=>title.includes(w)).length >= Math.ceil(words.length*0.6)) return best.entry;
}

/**
 * Normalizes legacy stored subject resources that predate explicit visibility/ownerId fields.
 */
/**
 * Resolves the canonical human-readable source label from an uploaded file's category, kind, and type.
 */
export function resolveUploadSourceLabel(params: {
  kind: SubjectResourceKind;
  visibility: SubjectResourceVisibility;
  fileType?: string;
  category?: string;
}): SubjectExtractedDiagram['sourceLabel'] {
  const fileExt = (params.fileType || '').toLowerCase();
  if (params.category === 'presentation' || fileExt === 'pptx' || fileExt === 'ppt') {
    return 'Slides';
  }
  if (
    params.kind === 'lecture_notes' ||
    params.category === 'lecture_notes' ||
    params.category === 'notes'
  ) {
    return 'Lecturer Notes';
  }
  return params.visibility === 'student_private' ? 'Student Textbook' : 'Prescribed Textbook';
}

function resolveEffectiveResourceKind(params: {
  explicitKind?: string;
  category?: string;
  fileName?: string;
  title?: string;
}): SubjectResourceKind {
  if (
    params.explicitKind === 'lecture_notes' ||
    params.category === 'lecture_notes' ||
    params.category === 'presentation' ||
    params.category === 'notes' ||
    /\.(?:pptx?|odp|key)$/i.test(params.fileName || '')
  ) {
    return 'lecture_notes';
  }
  const labelText = `${params.title || ''} ${params.fileName || ''}`;
  // Legacy bridged/faculty uploads whose title explicitly identifies complete/lecture notes
  if (/\b(?:complete|lecture|class)\s*[-_\s]*notes\b/i.test(labelText) && !/\btextbook\b/i.test(labelText)) {
    return 'lecture_notes';
  }
  return 'textbook';
}

function normalizeStoredResource(raw: SubjectUploadedResource): SubjectUploadedResource {
  const visibility: SubjectResourceVisibility =
    raw.visibility === 'student_private' ? 'student_private' : 'official';
  const kind = resolveEffectiveResourceKind({
    explicitKind: raw.kind,
    fileName: raw.originalFileName,
    title: raw.title,
  });
  const ownerId =
    typeof raw.ownerId === 'string' && raw.ownerId.trim()
      ? raw.ownerId.trim()
      : raw.uploadedByRole === 'student'
        ? 'student-legacy'
        : 'official-faculty';
  const validStatuses: SubjectResourceProcessingStatus[] = [
    'uploading',
    'uploaded',
    'extracting',
    'indexing',
    'ready',
    'failed',
  ];
  const processingStatus: SubjectResourceProcessingStatus =
    raw.processingStatus && validStatuses.includes(raw.processingStatus)
      ? raw.processingStatus
      : 'ready';
  const processingProgress =
    typeof raw.processingProgress === 'number'
      ? raw.processingProgress
      : processingStatus === 'ready'
        ? 100
        : processingStatus === 'failed'
          ? 0
          : 10;
  const resolvedLabel = resolveUploadSourceLabel({
    kind,
    visibility,
    fileType: raw.fileType,
  });
  return {
    ...raw,
    kind,
    visibility,
    ownerId,
    processingStatus,
    processingProgress,
    totalPages: typeof raw.totalPages === 'number' ? raw.totalPages : raw.pageCount,
    processedPages:
      typeof raw.processedPages === 'number'
        ? raw.processedPages
        : processingStatus === 'ready'
          ? raw.pageCount
          : 0,
    pages: (raw.pages || []).map((p) =>
      p.resourceKind === kind ? p : { ...p, resourceKind: kind }
    ),
    diagrams: (raw.diagrams || []).map((d) => ({
      ...d,
      sourceKind: d.sourceKind === 'scheme' ? 'scheme' : kind,
      sourceLabel: d.sourceKind === 'scheme' ? 'VTU Sync' : resolvedLabel,
    })),
  };
}

/**
 * Loads Textbooks & Lecturer Notes strictly for a VTU subject code,
 * enforcing strict privacy so student-uploaded textbooks are ONLY visible to their owner (or admin),
 * while official Teacher/Admin resources remain visible to all students.
 */
export function loadSubjectUploadedResources(
  rawCode: string,
  campusDocuments: AcademicDocument[] = [],
  options?: {
    viewerId?: string;
    viewerRole?: UserRole;
    userRolesById?: Record<string, UserRole>;
  }
): SubjectUploadedResource[] {
  ensureChatbotDirs();
  const normalizedCode = normalizeChatbotSubjectCode(rawCode);
  if (!normalizedCode) return [];

  const viewerId = options?.viewerId;
  const viewerRole = options?.viewerRole;
  const userRolesById = options?.userRolesById || {};

  const filePath = resolveConfinedPath(SUBJECT_RESOURCES_DIR, `${normalizedCode}.json`);
  const stored = (readJsonSafe<SubjectUploadedResource[]>(filePath) || []).map(
    normalizeStoredResource
  );
  const result: SubjectUploadedResource[] = stored.filter(
    (r) =>
      resourceBelongsToSubject(r.subjectCode, normalizedCode) &&
      resourceVisibleToUser(r, viewerId, viewerRole)
  );
  const existingKeys = new Set(result.map((r) => `${r.visibility}:${r.ownerId}:${r.sha256}`));

  // Bridge matching documents from existing CampusConnect library (strict subject code + visibility match)
  for (const doc of campusDocuments) {
    if (!resourceBelongsToSubject(doc.subjectCode, normalizedCode)) continue;
    const ownerRole: UserRole = userRolesById[doc.ownerId] || 'teacher';
    const visibility: SubjectResourceVisibility =
      ownerRole === 'student' ? 'student_private' : 'official';
    const dedupKey = `${visibility}:${doc.ownerId}:${doc.contentHash}`;
    if (existingKeys.has(dedupKey)) continue;

    const kind = resolveEffectiveResourceKind({
      category: doc.category,
      fileName: doc.originalFileName,
      title: doc.title,
    });
    const inferredFileType: 'pdf' | 'pptx' | 'ppt' = /\.pptx$/i.test(doc.originalFileName || '')
      ? 'pptx'
      : /\.ppt$/i.test(doc.originalFileName || '')
        ? 'ppt'
        : 'pdf';
    const pdfUrl = `/api/documents/${encodeURIComponent(doc.id)}/pdf`;
    const downloadFileName =
      doc.originalFileName ||
      `${doc.subjectCode}_${doc.title.replace(/[^A-Za-z0-9]+/g, '_')}.pdf`;

    const pages: SubjectResourcePageChunk[] = doc.pages.map((p) => ({
      id: `${doc.id}-p${p.pdfPage}`,
      resourceId: doc.id,
      resourceKind: kind,
      resourceTitle: doc.title,
      chapter: p.chapter || `Page ${p.pdfPage}`,
      section: p.section || p.passages[0]?.heading || '',
      pdfPage: p.pdfPage,
      printedPage: p.printedPage,
      slideNumber: inferredFileType !== 'pdf' ? p.pdfPage : null,
      text: p.passages.map((ps) => `${ps.heading ? `${ps.heading}: ` : ''}${ps.text}`).join('\n'),
    }));

    const diagramSourceLabel = resolveUploadSourceLabel({
      kind,
      visibility,
      fileType: inferredFileType,
      category: doc.category,
    });

    const diagrams: SubjectExtractedDiagram[] = (doc.figures || []).map((fig) => ({
      id: fig.id,
      subjectCode: normalizedCode,
      title: fig.caption || fig.figureNumber || `Figure on Page ${fig.pdfPage}`,
      caption: fig.caption || `Original Figure (PDF Page ${fig.pdfPage})`,
      sourceKind: kind,
      sourceTitle: doc.title,
      chapter: fig.chapterContext || undefined,
      pdfPage: fig.pdfPage,
      printedPage: fig.printedPage,
      slideNumber: null,
      imageUrl: fig.imageUrl,
      width: fig.width,
      height: fig.height,
      isFullPageFallback: false,
      extractionNote: `Exact original figure extracted from ${diagramSourceLabel} PDF Page ${fig.pdfPage}.`,
      sourcePdfUrl: pdfUrl,
      downloadFileName,
      sourceLabel: diagramSourceLabel,
      keywords: fig.keywords || extractDomainKeywords(`${fig.caption} ${fig.description}`),
      topicTags: extractDomainKeywords(fig.caption || ''),
    }));

    const candidate: SubjectUploadedResource = {
      id: doc.id,
      subjectCode: normalizedCode,
      normalizedCode,
      kind,
      visibility,
      ownerId: doc.ownerId,
      title: doc.title,
      author: doc.author || doc.ownerName,
      originalFileName: doc.originalFileName || downloadFileName,
      fileType: 'pdf',
      sha256: doc.contentHash,
      fileSizeBytes: 0,
      pageCount: doc.totalPdfPages,
      uploadedBy: doc.ownerName,
      uploadedByRole: ownerRole,
      uploadedAt: doc.createdAt,
      processingStatus: 'ready',
      processingProgress: 100,
      processedPages: doc.totalPdfPages,
      totalPages: doc.totalPdfPages,
      pdfUrl,
      downloadFileName,
      pages,
      diagrams,
    };

    if (resourceVisibleToUser(candidate, viewerId, viewerRole)) {
      result.push(candidate);
      existingKeys.add(dedupKey);
    }
  }

  return result;
}

/**
 * Extracts exact slide text and exact original embedded media images from a `.pptx` archive
 * using Python's built-in `zipfile` + `xml.etree.ElementTree` (zero external dependencies, zero redrawing).
 */
async function extractPptxSlidesAndOriginalImages(params: {
  pptxPath: string;
  sha256: string;
  subjectCode: string;
  resourceId: string;
  resourceKind: SubjectResourceKind;
  title: string;
  downloadFileName: string;
}): Promise<{
  pages: SubjectResourcePageChunk[];
  diagrams: SubjectExtractedDiagram[];
}> {
  ensureChatbotDirs();
  const assetDir = resolveConfinedPath(CHATBOT_ASSETS_DIR, params.sha256);
  fs.mkdirSync(assetDir, { recursive: true });

  const pyScript = `
import json, os, posixpath, re, sys, zipfile
import xml.etree.ElementTree as ET

pptx_path, out_dir = sys.argv[1], sys.argv[2]
slides_out = []
images_out = []

with zipfile.ZipFile(pptx_path, 'r') as zf:
    names = zf.namelist()
    slide_files = sorted(
        [n for n in names if re.match(r'^ppt/slides/slide\\d+\\.xml$', n)],
        key=lambda n: int(re.search(r'slide(\\d+)\\.xml$', n).group(1))
    )
    for sf in slide_files:
        snum = int(re.search(r'slide(\\d+)\\.xml$', sf).group(1))
        root = ET.fromstring(zf.read(sf))
        texts = [el.text.strip() for el in root.iter() if el.tag.endswith('}t') and el.text and el.text.strip()]
        slide_title = texts[0] if texts else f'Slide {snum}'
        body = '\\n'.join(texts)
        slides_out.append({'slideNumber': snum, 'title': slide_title[:160], 'text': body})

        rels_path = f'ppt/slides/_rels/slide{snum}.xml.rels'
        if rels_path in names:
            rels_root = ET.fromstring(zf.read(rels_path))
            img_idx = 0
            for rel in rels_root:
                target = rel.attrib.get('Target', '')
                if not target or not re.search(r'\\.(png|jpg|jpeg|webp)$', target, re.I):
                    continue
                resolved = posixpath.normpath(posixpath.join('ppt/slides', target))
                if resolved in names:
                    data = zf.read(resolved)
                    if len(data) < 2048:
                        continue
                    ext = os.path.splitext(resolved)[1].lower()
                    img_idx += 1
                    fname = f'slide_{snum}_img_{img_idx}{ext}'
                    with open(os.path.join(out_dir, fname), 'wb') as out_f:
                        out_f.write(data)
                    images_out.append({
                        'slideNumber': snum,
                        'fileName': fname,
                        'slideTitle': slide_title[:160],
                        'slideText': body[:600],
                    })

print(json.dumps({'slides': slides_out, 'images': images_out}))
`;

  const pyBin = await resolvePythonBinary();
  const { stdout } = await execFileAsync(pyBin, ['-c', pyScript, params.pptxPath, assetDir], {
    timeout: 25000,
    maxBuffer: 10 * 1024 * 1024,
  });

  const parsed = JSON.parse(stdout) as {
    slides: Array<{ slideNumber: number; title: string; text: string }>;
    images: Array<{ slideNumber: number; fileName: string; slideTitle: string; slideText: string }>;
  };

  const pages: SubjectResourcePageChunk[] = parsed.slides.map((s) => ({
    id: `${params.resourceId}-s${s.slideNumber}`,
    resourceId: params.resourceId,
    resourceKind: params.resourceKind,
    resourceTitle: params.title,
    chapter: `Slide Deck: ${params.title}`,
    section: s.title,
    pdfPage: s.slideNumber,
    printedPage: null,
    slideNumber: s.slideNumber,
    text: s.text,
  }));

  const diagrams: SubjectExtractedDiagram[] = [];
  for (const img of parsed.images) {
    const filePath = resolveConfinedPath(assetDir, img.fileName);
    const dims = await getImageDimensions(filePath);
    const kw = extractDomainKeywords(`${img.slideTitle} ${img.slideText}`);
    diagrams.push({
      id: `diag-${params.resourceId}-s${img.slideNumber}-${diagrams.length + 1}`,
      subjectCode: params.subjectCode,
      title: img.slideTitle || `Slide ${img.slideNumber} Diagram`,
      caption: `${img.slideTitle} (Slide ${img.slideNumber})`,
      sourceKind: params.resourceKind,
      sourceTitle: params.title,
      chapter: `Slide ${img.slideNumber}`,
      pdfPage: img.slideNumber,
      printedPage: null,
      slideNumber: img.slideNumber,
      imageUrl: `/api/exam-intelligence/chatbot-assets/${params.sha256}/${img.fileName}`,
      width: dims.width,
      height: dims.height,
      isFullPageFallback: false,
      extractionNote: `Exact original embedded diagram extracted from Lecturer Presentation Slide ${img.slideNumber}.`,
      downloadFileName: params.downloadFileName,
      sourceLabel: 'Slides',
      keywords: kw.slice(0, 20),
      topicTags: extractDomainKeywords(img.slideTitle).slice(0, 10),
    });
  }

  return { pages, diagrams };
}

/**
 * Automatically detects figure/diagram regions on PDF pages (both embedded PDF images and
 * figure captions) and crops exact original diagrams directly from the rendered PDF pages.
 */
async function extractOriginalDiagramsFromUploadedPdf(params: {
  pdfPath: string;
  sha256: string;
  subjectCode: string;
  resourceId: string;
  resourceKind: SubjectResourceKind;
  visibility: SubjectResourceVisibility;
  title: string;
  pdfUrl: string;
  downloadFileName: string;
  pages: SubjectResourcePageChunk[];
}): Promise<SubjectExtractedDiagram[]> {
  const diagrams: SubjectExtractedDiagram[] = [];
  const figLineRe = /(?:^|\n)\s*\b(?:figure|fig\.?)\s*(?:([0-9]+(?:\.[0-9]+)*)\s*[:\-–—.]?|[:\-–—])\s*([^\n]{4,140})/i;
  const sourceLabel = resolveUploadSourceLabel({
    kind: params.resourceKind,
    visibility: params.visibility,
    fileType: 'pdf',
  });

  for (const page of params.pages) {
    if (diagrams.length >= 16) break;
    const match = page.text.match(figLineRe);
    if (!match) continue;

    const figNum = match[1] ? `Figure ${match[1]}` : 'Figure';
    const figDesc = (match[2] || '').replace(/\s+/g, ' ').trim();
    const caption = `${figNum}${figDesc ? `: ${figDesc}` : ''}`;

    const scriptPath = path.resolve(process.cwd(), 'src', 'lib', 'pdfHelper.py');
    const pyBin = await resolvePythonBinary();
    const assetDir = resolveConfinedPath(CHATBOT_ASSETS_DIR, params.sha256);
    fs.mkdirSync(assetDir, { recursive: true });
    let imageUrl = '';
    let width = 0;
    let height = 0;
    let isFullPageFallback = true;

    // Prefer tight rule-bracketed captioned figure crop first (produces exact Figure X.Y diagram, not full page!)
    if (match[1]) {
      const tightFileName = `crop_${page.pdfPage}_${match[1].replaceAll('.', '_')}.png`;
      const tightPath = resolveConfinedPath(assetDir, tightFileName);
      try {
        if (!fs.existsSync(tightPath)) {
          await execFileAsync(pyBin, [scriptPath, 'figure', params.pdfPath, String(page.pdfPage), match[1], tightPath], {
            timeout: 12000,
          });
        }
        if (fs.existsSync(tightPath) && fs.statSync(tightPath).size > 1500) {
          const tightDims = await getImageDimensions(tightPath);
          if (tightDims.width > 120 && tightDims.height > 100) {
            imageUrl = `/api/exam-intelligence/chatbot-assets/${params.sha256}/${tightFileName}`;
            width = tightDims.width;
            height = tightDims.height;
            isFullPageFallback = false;
          }
        }
      } catch {
        // Fall through to rendered page trim fallback
      }
    }

    if (!imageUrl) {
      const rendered = await renderPdfPageToAsset(params.pdfPath, params.sha256, page.pdfPage, 160);
      if (!rendered) continue;
      imageUrl = rendered.imageUrl;
      width = rendered.width;
      height = rendered.height;
      try {
        const { stdout } = await execFileAsync(pyBin, [scriptPath, 'trim', rendered.pngPath], { timeout: 8000 });
        const box = JSON.parse(stdout || '{}');
        if (box.cw && box.ch && box.pw && box.ph) {
          const pad = 28;
          const x = Math.max(0, box.cx - pad);
          const y = Math.max(0, box.cy - pad);
          const w = Math.min(box.pw - x, box.cw + pad * 2);
          const h = Math.min(box.ph - y, box.ch + pad * 2);
          const cropFileName = `fig_p${page.pdfPage}.png`;
          const cropPath = resolveConfinedPath(assetDir, cropFileName);
          const { stdout: cropOut } = await execFileAsync(
            pyBin,
            [scriptPath, 'crop_rect', rendered.pngPath, cropPath, String(x), String(y), String(w), String(h)],
            { timeout: 12000 }
          );
          const cropDims = JSON.parse(cropOut || '{}');
          if (cropDims.width && cropDims.height && fs.existsSync(cropPath) && fs.statSync(cropPath).size > 1500) {
            imageUrl = `/api/exam-intelligence/chatbot-assets/${params.sha256}/${cropFileName}`;
            width = cropDims.width;
            height = cropDims.height;
            isFullPageFallback = h > box.ph * 0.72;
          }
        }
      } catch {
        // Keep full original page PNG fallback
      }
    }

    diagrams.push({
      id: `diag-${params.resourceId}-p${page.pdfPage}`,
      subjectCode: params.subjectCode,
      title: caption,
      caption,
      sourceKind: params.resourceKind,
      sourceTitle: params.title,
      chapter: page.chapter,
      pdfPage: page.pdfPage,
      printedPage: page.printedPage,
      slideNumber: null,
      imageUrl,
      width,
      height,
      isFullPageFallback,
      extractionNote: isFullPageFallback
        ? `Exact original PDF Page ${page.pdfPage} from ${sourceLabel} (${params.title}).`
        : `Exact original figure extracted directly from ${sourceLabel} PDF Page ${page.pdfPage}.`,
      sourcePdfUrl: params.pdfUrl,
      downloadFileName: params.downloadFileName,
      sourceLabel,
      keywords: extractDomainKeywords(`${caption} ${page.chapter} ${page.section} ${page.text.slice(0, 400)}`).slice(0, 22),
      topicTags: extractDomainKeywords(`${caption} ${page.section}`).slice(0, 12),
    });
  }

  return diagrams;
}

/**
 * Validates early (e.g. during chunked upload `/init`) whether a student is authorized
 * to replace `replaceResourceId` under `subjectCode`.
 */
export function validateStudentReplacePermission(params: {
  subjectCode: string;
  replaceResourceId: string;
  ownerId: string;
}): void {
  ensureChatbotDirs();
  const normalizedCode = normalizeChatbotSubjectCode(params.subjectCode);
  if (!normalizedCode || !/^[A-Z0-9]{3,16}$/.test(normalizedCode)) {
    throw new SubjectResourceError(
      400,
      'INVALID_SUBJECT_CODE',
      'Provide a valid VTU subject code (for example: BCS501, BCS502, BCS503).'
    );
  }
  const indexPath = resolveConfinedPath(SUBJECT_RESOURCES_DIR, `${normalizedCode}.json`);
  const existing = (readJsonSafe<SubjectUploadedResource[]>(indexPath) || []).map(
    normalizeStoredResource
  );
  const replaceTarget = existing.find((item) => item.id === params.replaceResourceId);
  if (!replaceTarget) {
    throw new SubjectResourceError(
      404,
      'REPLACE_TARGET_NOT_FOUND',
      'The textbook selected for replacement could not be found.'
    );
  }
  if (
    replaceTarget.visibility !== 'student_private' ||
    replaceTarget.ownerId !== params.ownerId
  ) {
    throw new SubjectResourceError(
      403,
      'FORBIDDEN',
      'Students can only replace their own personal textbooks. Official faculty resources cannot be modified.'
    );
  }
}

function updateStoredResourceAtomic(
  normalizedCode: string,
  resourceId: string,
  mutator: (current: SubjectUploadedResource) => SubjectUploadedResource
): SubjectUploadedResource | null {
  const indexPath = resolveConfinedPath(SUBJECT_RESOURCES_DIR, `${normalizedCode}.json`);
  const existing = (readJsonSafe<SubjectUploadedResource[]>(indexPath) || []).map(
    normalizeStoredResource
  );
  const idx = existing.findIndex((item) => item.id === resourceId);
  if (idx === -1) return null;
  const updated = mutator(existing[idx]);
  existing[idx] = updated;
  writeJsonAtomic(indexPath, existing);
  return updated;
}

/**
 * PHASE 1 (Fast Save): Validates a student personal PDF textbook on disk or in memory,
 * prevents accidental duplicates per `(ownerId, subjectCode)`, persists the original PDF
 * to permanent storage, and records `processingStatus: 'uploaded'` immediately so the HTTP
 * response returns JSON in milliseconds without hitting gateway timeouts.
 */
export async function createPendingSubjectTextbookFromFile(params: {
  subjectCode: string;
  visibility: SubjectResourceVisibility;
  ownerId: string;
  title?: string;
  author?: string;
  sourceFilePath?: string;
  fileBuffer?: Buffer;
  originalFileName: string;
  uploadedBy: string;
  uploadedByRole: UserRole;
  printedPageOffset?: number;
  replaceResourceId?: string;
}): Promise<{
  resource: SubjectUploadedResource;
  printedPageOffset: number;
}> {
  ensureChatbotDirs();
  const normalizedCode = normalizeChatbotSubjectCode(params.subjectCode);
  if (!normalizedCode || !/^[A-Z0-9]{3,16}$/.test(normalizedCode)) {
    throw new SubjectResourceError(
      400,
      'INVALID_SUBJECT_CODE',
      'Provide a valid VTU subject code (for example: BCS501, BCS502, BCS503).'
    );
  }

  const ext = path.extname(params.originalFileName || '').toLowerCase();
  if (ext !== '.pdf') {
    throw new SubjectResourceError(
      400,
      'INVALID_PDF',
      'Personal textbooks must be valid PDF (.pdf) files.'
    );
  }

  let fileSizeBytes = 0;
  let headerBytes: Uint8Array;
  if (params.sourceFilePath) {
    if (!fs.existsSync(params.sourceFilePath)) {
      throw new SubjectResourceError(400, 'MISSING_FILE', 'Uploaded PDF file could not be read.');
    }
    fileSizeBytes = fs.statSync(params.sourceFilePath).size;
    if (fileSizeBytes < 100) {
      throw new SubjectResourceError(
        400,
        'INVALID_PDF',
        'Uploaded file is empty or too small to be a valid PDF document.'
      );
    }
    headerBytes = readFileMagicHeader(params.sourceFilePath, 1024);
  } else if (params.fileBuffer) {
    fileSizeBytes = params.fileBuffer.length;
    if (fileSizeBytes < 100) {
      throw new SubjectResourceError(
        400,
        'INVALID_PDF',
        'Uploaded file is empty or too small to be a valid PDF document.'
      );
    }
    headerBytes = new Uint8Array(params.fileBuffer.subarray(0, Math.min(1024, fileSizeBytes)));
  } else {
    throw new SubjectResourceError(400, 'MISSING_FILE', 'Select a PDF (.pdf) textbook file first.');
  }

  if (!hasPdfMagicBytes(headerBytes)) {
    throw new SubjectResourceError(
      400,
      'INVALID_PDF',
      'Uploaded file failed %PDF- signature verification. Please upload an authentic PDF document.'
    );
  }

  const indexPath = resolveConfinedPath(SUBJECT_RESOURCES_DIR, `${normalizedCode}.json`);
  const existing = (readJsonSafe<SubjectUploadedResource[]>(indexPath) || []).map(
    normalizeStoredResource
  );

  // Enforce strict ownership when replacing an existing textbook
  let replaceTarget: SubjectUploadedResource | null = null;
  if (params.replaceResourceId) {
    replaceTarget = existing.find((item) => item.id === params.replaceResourceId) || null;
    if (!replaceTarget) {
      throw new SubjectResourceError(
        404,
        'REPLACE_TARGET_NOT_FOUND',
        'The textbook selected for replacement could not be found.'
      );
    }
    if (
      params.visibility === 'student_private' &&
      (replaceTarget.visibility !== 'student_private' || replaceTarget.ownerId !== params.ownerId)
    ) {
      throw new SubjectResourceError(
        403,
        'FORBIDDEN',
        'Students can only replace their own personal textbooks. Official faculty resources cannot be modified.'
      );
    }
  }

  const sha256 = params.sourceFilePath
    ? await computeSha256File(params.sourceFilePath)
    : crypto.createHash('sha256').update(params.fileBuffer!).digest('hex');

  // Prevent accidental duplicate uploads for the same student & subject (unless explicitly replacing)
  if (!replaceTarget) {
    const duplicate = existing.find((item) => {
      if (params.visibility === 'student_private') {
        return (
          item.visibility === 'student_private' &&
          item.ownerId === params.ownerId &&
          item.sha256 === sha256
        );
      }
      return item.visibility === 'official' && item.sha256 === sha256;
    });
    if (duplicate) {
      throw new SubjectResourceError(
        409,
        'DUPLICATE_TEXTBOOK',
        `This PDF textbook is already uploaded for ${normalizedCode} as "${duplicate.title}". Use Replace or Retry Processing if you want to re-index it.`
      );
    }
  }

  const resourceId = `subres-${Date.now()}-${sha256.slice(0, 8)}`;
  const cleanTitle =
    (params.title || '').trim() ||
    params.originalFileName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
  const safeDownloadName = `${normalizedCode}_Textbook_${cleanTitle.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 48)}.pdf`;
  const storedFilePath = resolveConfinedPath(SUBJECT_RESOURCE_FILES_DIR, `${resourceId}.pdf`);

  if (params.sourceFilePath) {
    fs.copyFileSync(params.sourceFilePath, storedFilePath);
  } else {
    fs.writeFileSync(storedFilePath, params.fileBuffer!);
  }

  const nowIso = new Date().toISOString();
  const pdfUrl = `/api/exam-intelligence/subject/${encodeURIComponent(normalizedCode)}/resources/${encodeURIComponent(resourceId)}/pdf`;

  const record: SubjectUploadedResource = {
    id: resourceId,
    subjectCode: normalizedCode,
    normalizedCode,
    kind: 'textbook',
    visibility: params.visibility,
    ownerId: params.ownerId,
    title: cleanTitle,
    author: (params.author || '').trim() || params.uploadedBy,
    originalFileName: params.originalFileName,
    fileType: 'pdf',
    sha256,
    fileSizeBytes,
    pageCount: 0,
    uploadedBy: params.uploadedBy,
    uploadedByRole: params.uploadedByRole,
    uploadedAt: nowIso,
    processingStatus: 'uploaded',
    processingStageLabel: 'Uploaded — starting text, table, and diagram extraction',
    processingProgress: 10,
    processedPages: 0,
    totalPages: 0,
    extractedTablesCount: 0,
    embeddingsCount: 0,
    processingUpdatedAt: nowIso,
    pdfUrl,
    downloadFileName: safeDownloadName,
    pages: [],
    diagrams: [],
  };

  const remaining = replaceTarget
    ? existing.filter((item) => item.id !== replaceTarget!.id)
    : existing;
  remaining.unshift(record);
  writeJsonAtomic(indexPath, remaining);

  if (replaceTarget && replaceTarget.id !== resourceId) {
    try {
      const oldExt = replaceTarget.fileType === 'pptx' ? '.pptx' : '.pdf';
      const oldPath = resolveConfinedPath(SUBJECT_RESOURCE_FILES_DIR, `${replaceTarget.id}${oldExt}`);
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    } catch {
      // Ignore cleanup warnings
    }
  }

  return {
    resource: record,
    printedPageOffset: Math.max(0, Number(params.printedPageOffset) || 0),
  };
}

/**
 * PHASE 2 (Background Processing Pipeline):
 * Executes full PDF page text extraction, chapter/section/table parsing, exact original
 * diagram extraction, and semantic embedding indexing asynchronously while persisting
 * real state transitions: Uploaded -> Extracting -> Indexing -> Ready (or Failed, keeping
 * the original PDF intact on disk for one-click Retry Processing).
 */
export async function processSubjectResourceInBackground(params: {
  subjectCode: string;
  resourceId: string;
  printedPageOffset?: number;
}): Promise<void> {
  const normalizedCode = normalizeChatbotSubjectCode(params.subjectCode);
  const jobKey = `${normalizedCode}:${params.resourceId}`;
  if (!normalizedCode || activeResourceProcessingJobs.has(jobKey)) return;
  activeResourceProcessingJobs.add(jobKey);

  try {
    const indexPath = resolveConfinedPath(SUBJECT_RESOURCES_DIR, `${normalizedCode}.json`);
    const currentList = (readJsonSafe<SubjectUploadedResource[]>(indexPath) || []).map(
      normalizeStoredResource
    );
    const current = currentList.find((r) => r.id === params.resourceId);
    if (!current) return;

    const storedFilePath = resolveConfinedPath(SUBJECT_RESOURCE_FILES_DIR, `${current.id}.pdf`);
    if (!fs.existsSync(storedFilePath)) {
      updateStoredResourceAtomic(normalizedCode, current.id, (r) => ({
        ...r,
        processingStatus: 'failed',
        processingProgress: 0,
        processingStageLabel: 'Processing failed — stored PDF file missing',
        processingError: 'Original PDF file could not be found on disk.',
        processingUpdatedAt: new Date().toISOString(),
      }));
      return;
    }

    // Stage 1: Extracting
    updateStoredResourceAtomic(normalizedCode, current.id, (r) => ({
      ...r,
      processingStatus: 'extracting',
      processingProgress: 15,
      processingStageLabel: 'Extracting text, chapters, and tables from PDF pages…',
      processingError: undefined,
      processingUpdatedAt: new Date().toISOString(),
    }));

    const fileBuffer = fs.readFileSync(storedFilePath);
    if (fileBuffer.length < 100 || !hasPdfMagicBytes(fileBuffer.subarray(0, 1024))) {
      throw new Error('Stored file failed %PDF- integrity verification.');
    }

    const offset = Math.max(0, Number(params.printedPageOffset) || 0);
    const extracted = await extractPdfPagesRaw(fileBuffer, 1500, (processed, total) => {
      const pct = Math.min(58, 15 + Math.round((processed / Math.max(1, total)) * 43));
      updateStoredResourceAtomic(normalizedCode, current.id, (r) => ({
        ...r,
        processingStatus: 'extracting',
        processingProgress: pct,
        processedPages: processed,
        totalPages: total,
        pageCount: total,
        processingStageLabel: `Extracting text & tables (page ${processed} of ${total})…`,
        processingUpdatedAt: new Date().toISOString(),
      }));
    });

    const rawPages = extracted.pages;
    if (rawPages.length === 0) {
      throw new Error('PDF contains 0 readable pages.');
    }

    let currentChapter = current.title;
    let extractedTablesCount = 0;
    const pages: SubjectResourcePageChunk[] = rawPages.map((rp) => {
      const lines = rp.text.split('\n').map((l) => l.trim()).filter(Boolean);
      const chapterLine = lines.find((l) => /^(?:chapter|module|unit)\s+\d+/i.test(l));
      if (chapterLine) currentChapter = chapterLine.slice(0, 110);
      const sectionLine =
        lines.find((l) => /^\d+\.\d+(?:\.\d+)?\s+[A-Za-z]/.test(l)) ||
        lines[0] ||
        `Page ${rp.pdfPage}`;
      const tables = extractTableBlocksFromPageText(rp.text);
      extractedTablesCount += tables.length;
      return {
        id: `${current.id}-p${rp.pdfPage}`,
        resourceId: current.id,
        resourceKind: current.kind,
        resourceTitle: current.title,
        chapter: currentChapter,
        section: sectionLine.slice(0, 120),
        pdfPage: rp.pdfPage,
        printedPage: rp.pdfPage > offset ? rp.pdfPage - offset : null,
        slideNumber: null,
        text: rp.text,
        tables: tables.length > 0 ? tables : undefined,
      };
    });

    // Stage 1b: Extracting exact original diagrams from figure-containing pages
    const stillExists = updateStoredResourceAtomic(normalizedCode, current.id, (r) => ({
      ...r,
      processingStatus: 'extracting',
      processingProgress: 64,
      processedPages: rawPages.length,
      totalPages: extracted.totalPages,
      pageCount: extracted.totalPages,
      extractedTablesCount,
      processingStageLabel: 'Detecting and extracting exact original diagrams…',
      processingUpdatedAt: new Date().toISOString(),
    }));
    if (!stillExists) return;

    const diagrams = await extractOriginalDiagramsFromUploadedPdf({
      pdfPath: storedFilePath,
      sha256: current.sha256,
      subjectCode: normalizedCode,
      resourceId: current.id,
      resourceKind: current.kind,
      visibility: current.visibility,
      title: current.title,
      pdfUrl:
        current.pdfUrl ||
        `/api/exam-intelligence/subject/${encodeURIComponent(normalizedCode)}/resources/${encodeURIComponent(current.id)}/pdf`,
      downloadFileName: current.downloadFileName,
      pages,
    });

    // Stage 2: Indexing semantic embeddings across all extracted pages
    const stillExists2 = updateStoredResourceAtomic(normalizedCode, current.id, (r) => ({
      ...r,
      processingStatus: 'indexing',
      processingProgress: 82,
      processingStageLabel: `Indexing ${pages.length} pages and ${diagrams.length} original figures for ${normalizedCode}…`,
      processingUpdatedAt: new Date().toISOString(),
    }));
    if (!stillExists2) return;

    let embeddingsCount = 0;
    for (let i = 0; i < pages.length; i += 1) {
      const p = pages[i];
      const combinedText = `${p.chapter} ${p.section} ${p.text} ${(p.tables || []).join(' ')}`.trim();
      if (combinedText.length >= 12) {
        p.embedding = computeLightweightTextEmbedding(combinedText);
        embeddingsCount += 1;
      }
      if ((i + 1) % 40 === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }

    // Stage 2b: Auto-generate 1-page summary, glossary & practice quiz
    const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
    const chatbotGemini =
      geminiKey && geminiKey !== 'MY_GEMINI_API_KEY' && geminiKey !== 'YOUR_GEMINI_API_KEY'
        ? new GoogleGenAI({ apiKey: geminiKey })
        : null;

    await upsertDocumentChunksToQdrant({
      documentId: current.id,
      subjectCode: normalizedCode,
      geminiClient: chatbotGemini,
      chunks: pages.map((p, idx) => ({
        chunkId: `${current.id}-c${idx + 1}`,
        documentId: current.id,
        pdfPage: p.pdfPage,
        printedPage: p.printedPage,
        printedLabel: p.printedPage ? String(p.printedPage) : null,
        chapter: p.chapter,
        section: p.section,
        heading: p.section || p.chapter,
        contentType: 'prose' as const,
        passageId: p.id,
        text: `${p.text}${p.tables?.length ? `\n${p.tables.join('\n')}` : ''}`,
        embeddingModelVersion: 'gemini-embedding-001:384',
      })),
    }).catch(() => undefined);
    const studyPack = await generateDocumentStudyPack({
      title: current.title,
      pages: pages.map((p) => ({
        pdfPage: p.pdfPage,
        heading: p.section || p.chapter,
        text: p.text,
      })),
      geminiClient: chatbotGemini,
    }).catch(() => undefined);

    // Stage 3: Ready
    updateStoredResourceAtomic(normalizedCode, current.id, (r) => ({
      ...r,
      pageCount: extracted.totalPages,
      totalPages: extracted.totalPages,
      processedPages: rawPages.length,
      extractedTablesCount,
      embeddingsCount,
      pages,
      diagrams,
      ...(studyPack ? { studyPack } : {}),
      processingStatus: 'ready',
      processingProgress: 100,
      processingStageLabel: `Ready — ${rawPages.length} pages & ${diagrams.length} original figures indexed`,
      processingError: undefined,
      processingUpdatedAt: new Date().toISOString(),
    }));
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'PDF extraction or indexing failed.';
    const safeMsg =
      /password|encrypted/i.test(rawMsg)
        ? 'This PDF is password-protected or encrypted. Remove the password lock and retry.'
        : /invalid pdf|signature|corrupt|xref/i.test(rawMsg)
          ? 'This PDF appears corrupted or incomplete. Please verify the file and try again.'
          : rawMsg.slice(0, 220);

    console.error(`[SubjectTextbookProcessingError] ${jobKey}:`, err);
    updateStoredResourceAtomic(normalizedCode, params.resourceId, (r) => ({
      ...r,
      processingStatus: 'failed',
      processingProgress: 0,
      processingStageLabel: 'Indexing failed — original PDF preserved for retry',
      processingError: safeMsg,
      processingUpdatedAt: new Date().toISOString(),
    }));
  } finally {
    activeResourceProcessingJobs.delete(jobKey);
  }
}

/**
 * Returns live processing status for a specific subject textbook, enforcing strict student privacy.
 */
export function getSubjectResourceStatus(params: {
  subjectCode: string;
  resourceId: string;
  viewerId?: string;
  viewerRole?: UserRole;
}):
  | { ok: true; resource: SubjectResourceSummaryItem }
  | { ok: false; status: number; error: string } {
  ensureChatbotDirs();
  const normalizedCode = normalizeChatbotSubjectCode(params.subjectCode);
  if (!normalizedCode || !/^subres-[a-zA-Z0-9-]+$/.test(params.resourceId)) {
    return { ok: false, status: 400, error: 'Invalid textbook identifier.' };
  }
  const indexPath = resolveConfinedPath(SUBJECT_RESOURCES_DIR, `${normalizedCode}.json`);
  const existing = (readJsonSafe<SubjectUploadedResource[]>(indexPath) || []).map(
    normalizeStoredResource
  );
  const target = existing.find((r) => r.id === params.resourceId);
  if (!target) {
    return { ok: false, status: 404, error: 'Textbook resource not found.' };
  }
  if (!resourceVisibleToUser(target, params.viewerId, params.viewerRole)) {
    return {
      ok: false,
      status: 403,
      error: 'This personal textbook is private to the student who uploaded it.',
    };
  }
  return {
    ok: true,
    resource: toSummaryItem(target, params.viewerId, params.viewerRole),
  };
}

/**
 * Retries text, table, diagram, and embedding processing for an already-saved textbook PDF
 * WITHOUT requiring the user to re-upload the file. Strictly enforces ownership.
 */
export function retrySubjectResourceProcessing(params: {
  subjectCode: string;
  resourceId: string;
  actorId: string;
  actorRole: UserRole;
  deferExecution?: boolean;
}):
  | { ok: true; resource: SubjectResourceSummaryItem }
  | { ok: false; status: number; error: string } {
  ensureChatbotDirs();
  const normalizedCode = normalizeChatbotSubjectCode(params.subjectCode);
  if (!normalizedCode || !/^subres-[a-zA-Z0-9-]+$/.test(params.resourceId)) {
    return { ok: false, status: 400, error: 'Invalid textbook identifier.' };
  }
  const indexPath = resolveConfinedPath(SUBJECT_RESOURCES_DIR, `${normalizedCode}.json`);
  const existing = (readJsonSafe<SubjectUploadedResource[]>(indexPath) || []).map(
    normalizeStoredResource
  );
  const target = existing.find((r) => r.id === params.resourceId);
  if (!target) {
    return { ok: false, status: 404, error: 'Textbook not found for this subject.' };
  }
  if (target.visibility === 'student_private') {
    if (target.ownerId !== params.actorId && params.actorRole !== 'admin') {
      return {
        ok: false,
        status: 403,
        error: 'You can only retry processing for your own personal textbooks.',
      };
    }
  } else if (params.actorRole !== 'teacher' && params.actorRole !== 'admin') {
    return {
      ok: false,
      status: 403,
      error: 'Only teachers or administrators can re-index official subject textbooks.',
    };
  }

  const storedPath = resolveConfinedPath(SUBJECT_RESOURCE_FILES_DIR, `${target.id}.pdf`);
  if (!fs.existsSync(storedPath)) {
    return {
      ok: false,
      status: 404,
      error: 'Original PDF file is no longer stored on disk. Please upload the PDF again.',
    };
  }

  const updated = updateStoredResourceAtomic(normalizedCode, target.id, (r) => ({
    ...r,
    processingStatus: 'uploaded',
    processingProgress: 10,
    processingStageLabel: 'Re-queued — restarting PDF extraction and indexing',
    processingError: undefined,
    processingUpdatedAt: new Date().toISOString(),
  }));

  if (!params.deferExecution) {
    void processSubjectResourceInBackground({
      subjectCode: normalizedCode,
      resourceId: target.id,
    });
  }

  return {
    ok: true,
    resource: toSummaryItem(updated || target, params.actorId, params.actorRole),
  };
}

/**
 * Uploads & indexes either:
 * - an official Teacher/Admin Prescribed Textbook or Lecturer Notes file (PDF or PPTX), OR
 * - a Student Personal Textbook PDF (`visibility: 'student_private'`) owned exclusively by that student.
 *
 * Security guarantee: Student uploads can NEVER overwrite or delete official Teacher/Admin resources
 * or another student's private textbooks.
 */
export async function uploadSubjectAcademicResource(params: {
  subjectCode: string;
  kind: SubjectResourceKind;
  visibility: SubjectResourceVisibility;
  ownerId: string;
  title?: string;
  author?: string;
  fileBuffer: Buffer;
  originalFileName: string;
  uploadedBy: string;
  uploadedByRole: UserRole;
  printedPageOffset?: number;
  replaceResourceId?: string;
}): Promise<SubjectUploadedResource> {
  ensureChatbotDirs();
  const normalizedCode = normalizeChatbotSubjectCode(params.subjectCode);
  if (!normalizedCode || !/^[A-Z0-9]{3,16}$/.test(normalizedCode)) {
    throw new SubjectResourceError(
      400,
      'INVALID_SUBJECT_CODE',
      'Provide a valid VTU subject code (for example: BCS501, BCS502, BCS503).'
    );
  }

  const ext = path.extname(params.originalFileName).toLowerCase();
  if (params.visibility === 'student_private' && ext !== '.pdf') {
    throw new SubjectResourceError(
      400,
      'INVALID_PDF',
      'Personal student textbooks must be valid PDF (.pdf) files.'
    );
  }
  if (ext !== '.pdf' && ext !== '.pptx') {
    throw new SubjectResourceError(
      400,
      'INVALID_FILE_TYPE',
      'Only PDF (.pdf) and PowerPoint (.pptx) files are supported for subject textbooks and lecturer notes.'
    );
  }

  const indexPath = resolveConfinedPath(SUBJECT_RESOURCES_DIR, `${normalizedCode}.json`);
  const existing = (readJsonSafe<SubjectUploadedResource[]>(indexPath) || []).map(
    normalizeStoredResource
  );

  // Enforce strict ownership if replacing an existing resource
  let replaceTarget: SubjectUploadedResource | null = null;
  if (params.replaceResourceId) {
    replaceTarget = existing.find((item) => item.id === params.replaceResourceId) || null;
    if (!replaceTarget) {
      throw new SubjectResourceError(
        404,
        'REPLACE_TARGET_NOT_FOUND',
        'The textbook selected for replacement could not be found.'
      );
    }
    if (params.visibility === 'student_private') {
      if (
        replaceTarget.visibility !== 'student_private' ||
        replaceTarget.ownerId !== params.ownerId
      ) {
        throw new SubjectResourceError(
          403,
          'FORBIDDEN',
          'FORBIDDEN: Students can only replace their own personal textbooks. Official faculty resources cannot be modified.'
        );
      }
    }
  }

  const sha256 = crypto.createHash('sha256').update(params.fileBuffer).digest('hex');
  const resourceId = `subres-${Date.now()}-${sha256.slice(0, 8)}`;
  const cleanTitle =
    (params.title || '').trim() ||
    params.originalFileName.replace(/\.(pdf|pptx)$/i, '').replace(/[_-]+/g, ' ').trim();
  const safeDownloadName = `${normalizedCode}_${params.kind === 'textbook' ? 'Textbook' : 'Notes'}_${cleanTitle.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 48)}${ext}`;

  const storedFilePath = resolveConfinedPath(SUBJECT_RESOURCE_FILES_DIR, `${resourceId}${ext}`);
  fs.writeFileSync(storedFilePath, params.fileBuffer);

  let pages: SubjectResourcePageChunk[] = [];
  let diagrams: SubjectExtractedDiagram[] = [];
  let pdfUrl: string | undefined;
  let extractedTablesCount = 0;

  if (ext === '.pdf') {
    if (params.fileBuffer.length < 100 || !hasPdfMagicBytes(params.fileBuffer.subarray(0, 1024))) {
      fs.unlinkSync(storedFilePath);
      throw new SubjectResourceError(
        400,
        'INVALID_PDF',
        'Uploaded file failed %PDF- signature verification.'
      );
    }

    pdfUrl = `/api/exam-intelligence/subject/${encodeURIComponent(normalizedCode)}/resources/${encodeURIComponent(resourceId)}/pdf`;
    const extractedRaw = await extractPdfPagesRaw(params.fileBuffer, 1500);
    const offset = Math.max(0, Number(params.printedPageOffset) || 0);

    let currentChapter = cleanTitle;
    pages = extractedRaw.pages.map((rp) => {
      const lines = rp.text.split('\n').map((l) => l.trim()).filter(Boolean);
      const chapterLine = lines.find((l) => /^(?:chapter|module|unit)\s+\d+/i.test(l));
      if (chapterLine) currentChapter = chapterLine.slice(0, 110);
      const sectionLine =
        lines.find((l) => /^\d+\.\d+(?:\.\d+)?\s+[A-Za-z]/.test(l)) ||
        lines[0] ||
        `Page ${rp.pdfPage}`;
      const tables = extractTableBlocksFromPageText(rp.text);
      extractedTablesCount += tables.length;
      const combinedText = `${currentChapter} ${sectionLine} ${rp.text} ${tables.join(' ')}`.trim();
      return {
        id: `${resourceId}-p${rp.pdfPage}`,
        resourceId,
        resourceKind: params.kind,
        resourceTitle: cleanTitle,
        chapter: currentChapter,
        section: sectionLine.slice(0, 120),
        pdfPage: rp.pdfPage,
        printedPage: rp.pdfPage > offset ? rp.pdfPage - offset : null,
        slideNumber: null,
        text: rp.text,
        tables: tables.length > 0 ? tables : undefined,
        embedding:
          combinedText.length >= 12 ? computeLightweightTextEmbedding(combinedText) : undefined,
      };
    });

    diagrams = await extractOriginalDiagramsFromUploadedPdf({
      pdfPath: storedFilePath,
      sha256,
      subjectCode: normalizedCode,
      resourceId,
      resourceKind: params.kind,
      visibility: params.visibility,
      title: cleanTitle,
      pdfUrl,
      downloadFileName: safeDownloadName,
      pages,
    });
  } else {
    if (params.fileBuffer.length < 100 || params.fileBuffer.subarray(0, 2).toString('latin1') !== 'PK') {
      fs.unlinkSync(storedFilePath);
      throw new SubjectResourceError(
        400,
        'INVALID_PPTX',
        'Uploaded file is not a valid PowerPoint (.pptx) archive.'
      );
    }
    const extracted = await extractPptxSlidesAndOriginalImages({
      pptxPath: storedFilePath,
      sha256,
      subjectCode: normalizedCode,
      resourceId,
      resourceKind: params.kind,
      title: cleanTitle,
      downloadFileName: safeDownloadName,
    });
    pages = extracted.pages.map((p) => ({
      ...p,
      embedding:
        p.text.trim().length >= 12
          ? computeLightweightTextEmbedding(`${p.chapter} ${p.section} ${p.text}`)
          : undefined,
    }));
    diagrams = extracted.diagrams;
  }

  const geminiKeySync = (process.env.GEMINI_API_KEY || '').trim();
  const syncGeminiClient =
    geminiKeySync && geminiKeySync !== 'MY_GEMINI_API_KEY' && geminiKeySync !== 'YOUR_GEMINI_API_KEY'
      ? new GoogleGenAI({ apiKey: geminiKeySync })
      : null;

  await upsertDocumentChunksToQdrant({
    documentId: resourceId,
    subjectCode: normalizedCode,
    geminiClient: syncGeminiClient,
    chunks: pages.map((p, idx) => ({
      chunkId: `${resourceId}-c${idx + 1}`,
      documentId: resourceId,
      pdfPage: p.pdfPage,
      printedPage: p.printedPage,
      printedLabel: p.printedPage ? String(p.printedPage) : null,
      chapter: p.chapter,
      section: p.section,
      heading: p.section || p.chapter,
      contentType: 'prose' as const,
      passageId: p.id,
      text: p.text,
      embeddingModelVersion: 'gemini-embedding-001:384',
    })),
  }).catch(() => undefined);
  const syncStudyPack = await generateDocumentStudyPack({
    title: cleanTitle,
    pages: pages.map((p) => ({
      pdfPage: p.pdfPage,
      heading: p.section || p.chapter,
      text: p.text,
    })),
    geminiClient: syncGeminiClient,
  }).catch(() => undefined);

  const nowIso = new Date().toISOString();
  const record: SubjectUploadedResource = {
    id: resourceId,
    subjectCode: normalizedCode,
    normalizedCode,
    kind: params.kind,
    visibility: params.visibility,
    ownerId: params.ownerId,
    title: cleanTitle,
    author: (params.author || '').trim() || params.uploadedBy,
    originalFileName: params.originalFileName,
    fileType: ext === '.pdf' ? 'pdf' : 'pptx',
    sha256,
    fileSizeBytes: params.fileBuffer.length,
    pageCount: pages.length,
    uploadedBy: params.uploadedBy,
    uploadedByRole: params.uploadedByRole,
    uploadedAt: nowIso,
    processingStatus: 'ready',
    processingProgress: 100,
    processedPages: pages.length,
    totalPages: pages.length,
    extractedTablesCount,
    embeddingsCount: pages.filter((p) => Boolean(p.embedding)).length,
    processingStageLabel: `Ready — ${pages.length} pages/slides & ${diagrams.length} original figures indexed`,
    processingUpdatedAt: nowIso,
    pdfUrl,
    downloadFileName: safeDownloadName,
    pages,
    diagrams,
    ...(syncStudyPack ? { studyPack: syncStudyPack } : {}),
  };

  // Deduplicate ONLY within the same ownership scope so student uploads NEVER touch official textbooks or other students' uploads
  const filtered = existing.filter((item) => {
    if (replaceTarget && item.id === replaceTarget.id) return false;
    if (params.visibility === 'student_private') {
      return !(
        item.visibility === 'student_private' &&
        item.ownerId === params.ownerId &&
        item.sha256 === sha256
      );
    }
    return !(item.visibility === 'official' && item.sha256 === sha256);
  });
  filtered.unshift(record);
  writeJsonAtomic(indexPath, filtered);

  if (replaceTarget && replaceTarget.id !== resourceId) {
    try {
      const oldExt = replaceTarget.fileType === 'pptx' ? '.pptx' : '.pdf';
      const oldPath = resolveConfinedPath(SUBJECT_RESOURCE_FILES_DIR, `${replaceTarget.id}${oldExt}`);
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    } catch {
      // Ignore cleanup failures
    }
  }

  return record;
}

/**
 * Deletes a student's own personal uploaded textbook for a subject.
 * Strictly blocks deleting official Teacher/Admin resources or another student's private upload.
 */
export function deleteStudentSubjectTextbook(params: {
  subjectCode: string;
  resourceId: string;
  actorId: string;
  actorRole: UserRole;
}): { ok: true; deletedTitle: string } | { ok: false; status: number; error: string } {
  ensureChatbotDirs();
  const normalizedCode = normalizeChatbotSubjectCode(params.subjectCode);
  if (!normalizedCode || !/^subres-[a-zA-Z0-9-]+$/.test(params.resourceId)) {
    return { ok: false, status: 400, error: 'Invalid textbook identifier.' };
  }

  const indexPath = resolveConfinedPath(SUBJECT_RESOURCES_DIR, `${normalizedCode}.json`);
  const existing = (readJsonSafe<SubjectUploadedResource[]>(indexPath) || []).map(
    normalizeStoredResource
  );
  const target = existing.find((r) => r.id === params.resourceId);
  if (!target) {
    return { ok: false, status: 404, error: 'Personal textbook not found for this subject.' };
  }
  if (target.visibility !== 'student_private') {
    return {
      ok: false,
      status: 403,
      error: 'Official Teacher/Admin textbooks cannot be removed by students.',
    };
  }
  if (target.ownerId !== params.actorId && params.actorRole !== 'admin') {
    return {
      ok: false,
      status: 403,
      error: 'You can only remove your own personal textbook uploads.',
    };
  }

  const remaining = existing.filter((r) => r.id !== target.id);
  writeJsonAtomic(indexPath, remaining);

  try {
    const ext = target.fileType === 'pptx' ? '.pptx' : '.pdf';
    const storedPath = resolveConfinedPath(SUBJECT_RESOURCE_FILES_DIR, `${target.id}${ext}`);
    if (fs.existsSync(storedPath)) fs.unlinkSync(storedPath);
  } catch {
    // Ignore file cleanup warnings
  }

  return { ok: true, deletedTitle: target.title };
}

/**
 * Retrieves an uploaded textbook/notes PDF binary for exact-page viewing in PdfCanvasViewerModal.
 * Enforces strict privacy for student-private textbooks.
 */
export function getSubjectResourcePdfFile(
  rawCode: string,
  resourceId: string,
  viewerId?: string,
  viewerRole?: UserRole
):
  | { ok: true; filePath: string; fileName: string; sha256: string; pageCount: number }
  | { ok: false; status: number; error: string } {
  const normalizedCode = normalizeChatbotSubjectCode(rawCode);
  if (!normalizedCode || !/^subres-[a-zA-Z0-9-]+$/.test(resourceId)) {
    return { ok: false, status: 400, error: 'Invalid resource identifier.' };
  }
  const indexPath = resolveConfinedPath(SUBJECT_RESOURCES_DIR, `${normalizedCode}.json`);
  const existing = (readJsonSafe<SubjectUploadedResource[]>(indexPath) || []).map(
    normalizeStoredResource
  );
  const item = existing.find((r) => r.id === resourceId);
  if (!item || item.fileType !== 'pdf') {
    return { ok: false, status: 404, error: 'Subject PDF resource not found.' };
  }
  if (!resourceVisibleToUser(item, viewerId, viewerRole)) {
    return {
      ok: false,
      status: 403,
      error: 'This personal textbook is private to the student who uploaded it.',
    };
  }
  const filePath = resolveConfinedPath(SUBJECT_RESOURCE_FILES_DIR, `${item.id}.pdf`);
  if (!fs.existsSync(filePath)) {
    return { ok: false, status: 404, error: 'Stored PDF binary not found.' };
  }
  return {
    ok: true,
    filePath,
    fileName: item.downloadFileName || `${item.id}.pdf`,
    sha256: item.sha256,
    pageCount: item.pageCount,
  };
}

export function getSubjectResourcePdfBinary(
  rawCode: string,
  resourceId: string,
  viewerId?: string,
  viewerRole?: UserRole
):
  | { ok: true; buffer: Buffer; fileName: string; sha256: string; pageCount: number }
  | { ok: false; status: number; error: string } {
  const normalizedCode = normalizeChatbotSubjectCode(rawCode);
  if (!normalizedCode || !/^subres-[a-zA-Z0-9-]+$/.test(resourceId)) {
    return { ok: false, status: 400, error: 'Invalid resource identifier.' };
  }
  const indexPath = resolveConfinedPath(SUBJECT_RESOURCES_DIR, `${normalizedCode}.json`);
  const existing = (readJsonSafe<SubjectUploadedResource[]>(indexPath) || []).map(
    normalizeStoredResource
  );
  const item = existing.find((r) => r.id === resourceId);
  if (!item || item.fileType !== 'pdf') {
    return { ok: false, status: 404, error: 'Subject PDF resource not found.' };
  }
  if (!resourceVisibleToUser(item, viewerId, viewerRole)) {
    return {
      ok: false,
      status: 403,
      error: 'This personal textbook is private to the student who uploaded it.',
    };
  }
  const filePath = resolveConfinedPath(SUBJECT_RESOURCE_FILES_DIR, `${item.id}.pdf`);
  if (!fs.existsSync(filePath)) {
    return { ok: false, status: 404, error: 'Stored PDF binary not found.' };
  }
  const buffer = fs.readFileSync(filePath);
  return {
    ok: true,
    buffer,
    fileName: item.downloadFileName,
    sha256: item.sha256,
    pageCount: item.pageCount,
  };
}

function toSummaryItem(
  r: SubjectUploadedResource,
  viewerId?: string,
  viewerRole?: UserRole
): SubjectResourceSummaryItem {
  const status: SubjectResourceProcessingStatus = r.processingStatus || 'ready';
  return {
    id: r.id,
    title: r.title,
    author: r.author,
    visibility: r.visibility,
    ownerId: r.ownerId,
    canManage:
      r.visibility === 'student_private' &&
      (Boolean(viewerId && r.ownerId === viewerId) || viewerRole === 'admin'),
    fileType: r.fileType,
    pageCount: r.pageCount,
    diagramsCount: r.diagrams.length,
    uploadedBy: r.uploadedBy,
    uploadedAt: r.uploadedAt,
    processingStatus: status,
    processingStageLabel: r.processingStageLabel,
    processingProgress:
      typeof r.processingProgress === 'number'
        ? r.processingProgress
        : status === 'ready'
          ? 100
          : 0,
    processedPages: r.processedPages ?? (status === 'ready' ? r.pageCount : 0),
    totalPages: r.totalPages ?? r.pageCount,
    extractedTablesCount: r.extractedTablesCount,
    embeddingsCount: r.embeddingsCount,
    processingError: r.processingError,
    processingUpdatedAt: r.processingUpdatedAt,
    pdfUrl: r.pdfUrl,
    downloadFileName: r.downloadFileName,
    studyPack: r.studyPack,
  };
}

/**
 * Builds the complete Subject Resource Inventory automatically detected for the active VTU subject,
 * categorized cleanly into Official Schemes, Teacher/Admin Textbooks, Student Personal Textbooks, and Lecturer Notes.
 */
export async function getSubjectChatbotInventory(
  rawCode: string,
  campusDocuments: AcademicDocument[] = [],
  options?: {
    viewerId?: string;
    viewerRole?: UserRole;
    userRolesById?: Record<string, UserRole>;
  }
): Promise<SubjectResourceInventory> {
  const normalizedCode = normalizeChatbotSubjectCode(rawCode);
  if (!normalizedCode) throw new Error('Invalid VTU subject code.');

  const [dataset, schemeData] = await Promise.all([
    getSubjectDataset(normalizedCode),
    loadIndexedSchemesForSubject(normalizedCode, true),
  ]);
  const resources = loadSubjectUploadedResources(normalizedCode, campusDocuments, options);
  const officialTextbooks = resources.filter(
    (r) => r.kind === 'textbook' && r.visibility === 'official'
  );
  const studentTextbooks = resources.filter(
    (r) => r.kind === 'textbook' && r.visibility === 'student_private'
  );
  const allTextbooks = [...officialTextbooks, ...studentTextbooks];
  const lectureNotes = resources.filter((r) => r.kind === 'lecture_notes');

  const totalDiagrams =
    schemeData.diagrams.length +
    resources.reduce((sum, r) => sum + r.diagrams.length, 0);

  const suggestedPrompts: string[] = [];
  if (normalizedCode === 'BCS501') {
    suggestedPrompts.push(
      'Explain the Waterfall Model along with its pros and cons for 8 marks.',
      'Explain specialized process models for 6 marks.',
      'Explain Cleanroom Software Engineering for 8 marks.',
      'Explain the Extreme Programming Process with the original diagram for 6 marks.',
      'Explain the ISO 12207 software development life cycle with a neat diagram for 10 marks.'
    );
  } else {
    const topImp = dataset.importantQuestions.slice(0, 3);
    for (const imp of topImp) {
      suggestedPrompts.push(
        `${imp.representativeQuestion} (${imp.averageMarks || 8} marks)`
      );
    }
    if (suggestedPrompts.length === 0) {
      const meta = parseVtuSubjectMetadata({ rawCode: normalizedCode });
      suggestedPrompts.push(
        `Explain the core concepts of ${meta.subjectName || normalizedCode} for 8 marks.`,
        `Give a quick revision summary of Module 1 in ${normalizedCode}.`
      );
    }
  }

  return {
    subjectCode: dataset.subjectCode,
    normalizedCode: dataset.normalizedCode,
    subjectName: dataset.subjectName,
    branch: dataset.branch,
    semester: dataset.semester,
    primaryScheme: dataset.primaryScheme,
    counts: {
      schemes: schemeData.schemeSummaries.length,
      schemeEntriesIndexed: schemeData.entries.length,
      pyqs: dataset.papers.length,
      officialTextbooks: officialTextbooks.length,
      studentTextbooks: studentTextbooks.length,
      textbooks: allTextbooks.length,
      lectureNotes: lectureNotes.length,
      originalDiagrams: totalDiagrams,
    },
    schemes: schemeData.schemeSummaries,
    officialTextbooks: officialTextbooks.map((t) =>
      toSummaryItem(t, options?.viewerId, options?.viewerRole)
    ),
    studentTextbooks: studentTextbooks.map((t) =>
      toSummaryItem(t, options?.viewerId, options?.viewerRole)
    ),
    textbooks: allTextbooks.map((t) =>
      toSummaryItem(t, options?.viewerId, options?.viewerRole)
    ),
    lectureNotes: lectureNotes.map((n) =>
      toSummaryItem(n, options?.viewerId, options?.viewerRole)
    ),
    suggestedPrompts,
  };
}

/**
 * Executes the dynamic Subject AI Chatbot workflow:
 * - Matching Scheme exists → Follow actual Scheme structure & marking points, expanded inline from Textbook/Notes + exact original diagram.
 * - No matching Scheme → Switch cleanly to normal Textbook-Based VTU Answer Format + exact original textbook diagram.
 */
async function invokeChatbotLlmChain(params: {
  systemPrompt: string;
  userPrompt: string;
  geminiClient?: GoogleGenAI | null;
  geminiModel?: string;
  maxTokens?: number;
  timeoutMs?: number;
  imageBase64List?: string[];
}): Promise<{ text: string; source: 'gemini' | 'ollama' | 'groq'; model: string } | null> {
  const timeoutMs = params.timeoutMs ?? 20000;

  // 1. Try Gemini (primary -> flash-lite backup when 503/rate-limited)
  if (params.geminiClient) {
    const geminiModels = Array.from(
      new Set([params.geminiModel || 'gemini-4-hydrogen', 'gemini-3.1-flash-lite'])
    );
    const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
    for (const b64 of (params.imageBase64List || []).slice(0, 2)) {
      parts.push({ inlineData: { mimeType: 'image/png', data: b64 } });
    }
    parts.push({ text: `${params.systemPrompt}\n\n${params.userPrompt}` });
    for (const model of geminiModels) {
      try {
        const response = await Promise.race([
          params.geminiClient.models.generateContent({
            model,
            contents: parts.length > 1 ? { parts } : `${params.systemPrompt}\n\n${params.userPrompt}`,
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`Gemini ${model} timeout`)), 9000)
          ),
        ]);
        const text = (response.text || '').trim();
        if (text) return { text, source: 'gemini', model };
      } catch {
        // Try next Gemini model or fall through to Ollama
      }
    }
  }

  // 2. Try Ollama (Local GPU / LLM)
  try {
    const health = await checkProviderHealth();
    if (health.ollama.available) {
      const chosenModel = health.ollama.defaultTextModel || 'qwen2.5:7b';
      const endpoint = health.ollama.endpoint || 'http://localhost:11434';
      const oRes = await fetch(`${endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: chosenModel,
          messages: [
            { role: 'system', content: params.systemPrompt },
            { role: 'user', content: params.userPrompt },
          ],
          stream: false,
          options: { temperature: 0.2, num_ctx: 6144 },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (oRes.ok) {
        const oData = (await oRes.json()) as { message?: { content?: string } };
        const oText = (oData.message?.content || '').trim();
        if (oText) return { text: oText, source: 'ollama', model: chosenModel };
      }
    }
  } catch {
    // Fall through to Groq
  }

  // 3. Try Groq Cloud Inference
  try {
    const groqRes = await callGroqChat({
      systemPrompt: params.systemPrompt,
      userPrompt: params.userPrompt,
      maxTokens: params.maxTokens ?? 1800,
      timeoutMs,
    });
    const gText = (groqRes.text || '').trim();
    if (gText) return { text: gText, source: 'groq', model: groqRes.model };
  } catch {
    // Fall through to deterministic fallback
  }

  return null;
}

async function computeSchemeBucketDenseEmbeddings(params: {
  query: string;
  buckets: SubjectSchemePointBucket[];
  resources: SubjectUploadedResource[];
  geminiClient?: GoogleGenAI | null;
}): Promise<{ queryEmbeddingsByBucket: Record<string, number[]>; chunkEmbeddings: Map<string, number[]> } | undefined> {
  const { buckets, resources, geminiClient, query } = params;
  if (buckets.length === 0) return undefined;

  // Check if a real neural embedding provider (Gemini or Ollama nomic-embed-text) is available
  let useOllamaEmbed = false;
  let ollamaEndpoint = 'http://localhost:11434';
  if (!geminiClient) {
    try {
      const health = await checkProviderHealth();
      if (health.ollama.available && health.ollama.models.some((m) => /embed|nomic/i.test(m))) {
        useOllamaEmbed = true;
        ollamaEndpoint = health.ollama.endpoint || ollamaEndpoint;
      }
    } catch {
      return undefined;
    }
  }
  if (!geminiClient && !useOllamaEmbed) return undefined;

  const queryKeywords = extractDomainKeywords(query);
  const candidateChunks = resources
    .flatMap((r) => r.pages)
    .filter((c) => {
      if (c.embedding && c.embedding.length >= 128) return false;
      const hay = `${c.chapter} ${c.section} ${c.text}`.toLowerCase();
      return queryKeywords.some((kw) => hay.includes(kw));
    })
    .slice(0, 14);

  const bucketQueries = buckets.map((b) => ({
    id: b.id,
    text: `${query} ${b.label} ${b.schemePoints.join(' ')}`.trim(),
  }));

  const chunkEmbeddings = new Map<string, number[]>();
  const queryEmbeddingsByBucket: Record<string, number[]> = {};

  try {
    const textsToEmbed = [
      ...bucketQueries.map((bq) => bq.text),
      ...candidateChunks.map((c) => `${c.section || c.chapter}: ${c.text.slice(0, 900)}`),
    ];

    let vectors: number[][] = [];
    if (geminiClient) {
      const batchResult = await generateBatchEmbeddings384(textsToEmbed, geminiClient);
      vectors = batchResult.vectors;
    } else if (useOllamaEmbed) {
      for (const txt of textsToEmbed) {
        const res = await fetch(`${ollamaEndpoint}/api/embeddings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'nomic-embed-text', prompt: txt }),
          signal: AbortSignal.timeout(4000),
        });
        if (res.ok) {
          const data = (await res.json()) as { embedding?: number[] };
          vectors.push(Array.isArray(data.embedding) ? data.embedding : []);
        } else {
          vectors.push([]);
        }
      }
    }

    if (vectors.length === textsToEmbed.length) {
      bucketQueries.forEach((bq, i) => {
        if (vectors[i] && vectors[i].length >= 128) {
          queryEmbeddingsByBucket[bq.id] = vectors[i];
        }
      });
      candidateChunks.forEach((chunk, idx) => {
        const vec = vectors[bucketQueries.length + idx];
        if (vec && vec.length >= 128) {
          chunkEmbeddings.set(chunk.id, vec);
        }
      });
    }
  } catch {
    return undefined;
  }

  return Object.keys(queryEmbeddingsByBucket).length > 0
    ? { queryEmbeddingsByBucket, chunkEmbeddings }
    : undefined;
}

function buildSchemeComposerPrompt(params: {
  grounded: SubjectChatAnswerPayload;
  buckets: SubjectSchemePointBucket[];
  mode: SubjectChatbotAnswerMode;
}): string {
  const { grounded, buckets, mode } = params;
  const scheme = grounded.matchedScheme!;
  const primaryDiagram = grounded.primaryDiagram || grounded.diagrams[0];
  const primaryPhases = primaryDiagram?.phaseNames || [];
  const targetWordCount =
    mode === 'quick_revision'
      ? Math.max(80, grounded.targetMarks * 15)
      : mode === 'detailed_learning'
        ? Math.max(200, grounded.targetMarks * 35)
        : Math.max(110, grounded.targetMarks * 25);

  const mandatoryLines: string[] = [];
  for (const b of buckets) {
    if (b.schemePoints.length === 0) {
      mandatoryLines.push(
        `[${b.label}] (none in scheme: derive concisely from excerpts below, or keep brief and tag [general])`
      );
    } else {
      for (const pt of b.schemePoints) {
        mandatoryLines.push(`[${b.label}] ${pt}`);
      }
    }
  }

  const seenExcerpts = new Set<string>();
  const excerptLines: string[] = [];
  for (const b of buckets) {
    for (const ex of b.retrievedExcerpts) {
      const dedup = `${ex.citationIndex}:${ex.text.slice(0, 80)}`;
      if (seenExcerpts.has(dedup)) continue;
      seenExcerpts.add(dedup);
      const loc =
        ex.slideNumber != null
          ? `Slide ${ex.slideNumber}`
          : ex.printedPage != null
            ? `p.${ex.printedPage}`
            : `PDF p.${ex.pdfPage}`;
      const tag = ex.citationIndex > 0 ? `[S${ex.citationIndex}]` : `[S1]`;
      excerptLines.push(`${tag} (${ex.sourceLabel} — ${ex.sourceTitle}, ${loc}) ${ex.text}`);
    }
  }

  return `You are a VTU examiner-style answer writer.

QUESTION: ${scheme.questionText || grounded.questionHeading} (${grounded.targetMarks} marks)
MARK SPLIT: ${scheme.marksBreakdown || `${grounded.targetMarks} Marks`}

MANDATORY POINTS (every one must appear, using the same key terms):
${mandatoryLines.join('\n')}

EXCERPTS (the only source of facts; cite inline using the exact tag e.g. [S2], [S3]):
${excerptLines.length > 0 ? excerptLines.join('\n') : '(No additional textbook excerpts matched the relevance cutoff — cover mandatory points faithfully and tag supplementary points [general].)'}

DIAGRAM CHOSEN: ${primaryDiagram ? `${primaryDiagram.displayRole || primaryDiagram.title}: ${primaryDiagram.caption}` : 'None'}
DIAGRAM PHASE NAMES: ${primaryPhases.length > 0 ? primaryPhases.join(', ') : 'Use syllabus terms matching primary points'}

RULES:
- Write like a VTU topper: one-line definition/intro, diagram reference, numbered phase explanation, then headed sections matching the mark split (Description / Advantages / Disadvantages), then a one-line conclusion.
- Use ONLY the phase names from DIAGRAM PHASE NAMES above (do NOT mix phase names from conflicting authors).
- Target length around ${targetWordCount} words.
- No facts beyond the excerpts. If a mandatory or missing bucket (such as Pros) needs outside syllabus info, keep it brief and tag it [general].
- Do NOT include "Expected Point N" labels and do NOT dump raw reference lists at the end.`;
}

/**
 * End-to-end grounded Subject AI Chatbot answer orchestration:
 * - Matching Scheme exists → Bucket points, retrieve BM25/dense passages per bucket, compose real VTU prose (Gemini -> Ollama -> Groq -> deterministic fallback), and verify mandatory coverage.
 * - No matching Scheme → Switch cleanly to normal Textbook-Based / Notes VTU Answer Format + exact original diagrams.
 */
async function findCroppedFigure(query:string, resources:SubjectUploadedResource[], answer:SubjectChatAnswerPayload) {
  const parsed = parseStudentQuery(query);
  const schemeRequestsDiagram = Boolean(
    answer.matchedScheme &&
    /\b(fig(?:ure)?|diagram|sketch|draw|chart)\b/i.test(
      [answer.matchedScheme.questionText, ...answer.matchedScheme.officialPoints].join(' ')
    )
  );
  if (!parsed.asksForDiagram && !schemeRequestsDiagram) return [];
  const schemeKeywords = extractDomainKeywords(
    [
      answer.matchedScheme?.questionText || '',
      ...(answer.matchedScheme?.officialPoints || []),
    ].join(' ')
  );
  const words = Array.from(new Set([
    ...parsed.keywords.filter(k => !k.includes(' ') && k.length >= 3),
    ...schemeKeywords.filter(k => !k.includes(' ') && k.length >= 3),
  ]));
  // Only enforce strict digit matching on real technical/protocol/figure identifiers (e.g. ipv6, 24.10, v4),
  // NOT on exam question numbers or marks like Q8(a), 8, 4, 2025, 2026.
  const isExamMetaToken = (w: string) =>
    /^q\d+[a-z]?$/i.test(w) || /^(?:20\d{2}|[1-9]\d?m?|0\d)$/i.test(w);
  const strictTechDigits = words.filter(w => /\d/.test(w) && !isExamMetaToken(w) && /[a-z]|\./i.test(w));

  const candidates: Array<{resource: SubjectUploadedResource; page: SubjectResourcePageChunk; caption: string; number: string; score: number}> = [];
  const pyBin = await resolvePythonBinary();
  for (const resource of resources) {
    if (!/^subres-[a-zA-Z0-9-]+$/.test(resource.id) || resource.fileType !== 'pdf' || !SAFE_HASH_RE.test(resource.sha256)) continue;
    const cited = answer.citations.filter(c => c.pdfUrl === resource.pdfUrl && c.pdfPage);
    for (const page of resource.pages) {
      const nearCited = cited.some(c => Math.abs(c.pdfPage! - page.pdfPage) <= 2);
      if (cited.length > 0 && !nearCited) continue;
      // Match both single-line ("Figure 24.10 Connection establishment...") and two-line ("Figure 24.10\nConnection establishment...") captions
      for (const match of page.text.matchAll(/(?:^|\n)\s*Fig(?:ure)?\.?\s*(\d+(?:\.\d+)*)\s*[:\-–—.]?\s*\n?\s*([^\n]{3,140})/gi)) {
        const number = match[1];
        const desc = match[2].trim();
        const caption = `Figure ${number} ${desc}`;
        const terms = extractDomainKeywords(`${number} ${desc}`);
        const hits = words.filter(k => terms.includes(k));
        if (!hits.length) continue;
        if (strictTechDigits.some(w => !terms.includes(w) && !number.startsWith(w))) continue;
        if (hits.length < 2 && !hits.some(k => /\d/.test(k) || k.length >= 6)) continue;
        const score = hits.length * 10
          + Number(cited.some(c => c.pdfPage === page.pdfPage)) * 6
          + Number(nearCited) * 3
          - Number(/header/i.test(query) && /payload/i.test(caption)) * 6;
        candidates.push({ resource, page, caption, number, score });
      }
    }
  }
  for (const { resource: r, page, caption, number } of candidates.sort((a, b) => b.score - a.score).slice(0, 3)) {
    const file = 'crop_' + page.pdfPage + '_' + number.replaceAll('.', '_') + '.png';
    const dir = resolveConfinedPath(CHATBOT_ASSETS_DIR, r.sha256);
    const out = resolveConfinedPath(dir, file);
    const srcPdf = resolveConfinedPath(SUBJECT_RESOURCE_FILES_DIR, r.id + '.pdf');
    if (!fs.existsSync(srcPdf)) continue;
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (!fs.existsSync(out)) {
        await execFileAsync(pyBin, [path.resolve('src/lib/pdfHelper.py'), 'figure', srcPdf, String(page.pdfPage), number, out], { timeout: 12000 });
      }
      if (!fs.existsSync(out)) continue;
      const dims = await getImageDimensions(out);
      if (!dims.width || !dims.height) continue;
      const diagram: SubjectExtractedDiagram = {
        id: 'crop-' + r.id + '-' + number, subjectCode: r.subjectCode, title: caption, caption, sourceKind: r.kind,
        sourceTitle: r.title, sourceLabel: resolveUploadSourceLabel(r), pdfPage: page.pdfPage, printedPage: page.printedPage,
        imageUrl: '/api/exam-intelligence/chatbot-assets/' + r.sha256 + '/' + file, ...dims, isFullPageFallback: false,
        extractionNote: 'Exact original figure cropped from the captioned textbook page.', sourcePdfUrl: r.pdfUrl, downloadFileName: r.downloadFileName,
        keywords: extractDomainKeywords(caption), topicTags: [],
      };
      return [diagram];
    } catch { continue; }
  }
  return [];
}

export async function answerSubjectChatbotQuestion(params: {
  excludedSourceIds?: string[];
  subjectCode: string;
  query: string;
  mode: SubjectChatbotAnswerMode;
  requestedMarks?: number | null;
  viewerId?: string;
  viewerRole?: UserRole;
  preferredTextbookId?: string | null;
  campusDocuments?: AcademicDocument[];
  userRolesById?: Record<string, UserRole>;
  geminiClient?: GoogleGenAI | null;
  geminiModel?: string;
  userScreenshotBase64?: string;
  disableLlm?: boolean;
}): Promise<SubjectChatAnswerPayload> {
  const normalizedCode = normalizeChatbotSubjectCode(params.subjectCode);
  if (!normalizedCode) throw new Error('Invalid VTU subject code.');
  const trimmedQuery = String(params.query || '').trim();
  if (!trimmedQuery) throw new Error('Enter a question for the Subject AI Chatbot.');

  const [dataset, schemeData] = await Promise.all([
    getSubjectDataset(normalizedCode),
    loadIndexedSchemesForSubject(normalizedCode,params.disableLlm===true),
  ]);
  const uploadedResources = loadSubjectUploadedResources(
    normalizedCode,
    params.campusDocuments || [],
    {
      viewerId: params.viewerId,
      viewerRole: params.viewerRole,
      userRolesById: params.userRolesById,
    }
  );

  const excluded = new Set(params.excludedSourceIds);
  const readyResources = uploadedResources.filter((r) => resourceIsReady(r) && !excluded.has(r.id));
  const entries = schemeData.entries.filter(e=>!excluded.has(e.schemeDocId));

  const allDiagrams: SubjectExtractedDiagram[] = [
    ...entries.flatMap(e=>e.diagram ? [e.diagram] : []),
    ...readyResources.flatMap((r) => r.diagrams),
  ];

  // Step 1: Deterministic grounded retrieval, dynamic formatting, bucket parsing & fallback prose
  const inputs = {
    subjectCode: dataset.subjectCode,
    subjectName: dataset.subjectName,
    query: trimmedQuery,
    mode: params.mode,
    requestedMarks: params.requestedMarks,
    viewerId: params.viewerId,
    viewerRole: params.viewerRole,
    preferredTextbookId: params.preferredTextbookId,
    schemeEntries: entries,
    uploadedResources: readyResources,
    pyqQuestions: dataset.extractedQuestions,
    allDiagrams,
  };
  let grounded = buildGroundedSubjectAnswer(inputs);
  const priorityExtractedDiagrams = params.mode==='scheme_only' ? [] : await findCroppedFigure(trimmedQuery,readyResources,grounded);
  if (priorityExtractedDiagrams.length) grounded = buildGroundedSubjectAnswer({...inputs,priorityExtractedDiagrams});

  if (params.disableLlm) {
    return grounded;
  }

  // Step 1b: Upgrade scheme bucket retrieval with dense neural embeddings when Gemini/Ollama embedder is ready
  if (
    params.mode !== 'scheme_only' &&
    grounded.answerFormatType === 'scheme_aligned' &&
    grounded.schemeBuckets &&
    grounded.schemeBuckets.length > 0 &&
    readyResources.length > 0
  ) {
    const denseEmbeddings = await computeSchemeBucketDenseEmbeddings({
      query: `${trimmedQuery} ${grounded.matchedScheme?.questionText || ''}`.trim(),
      buckets: grounded.schemeBuckets,
      resources: readyResources,
      geminiClient: params.geminiClient,
    });
    if (denseEmbeddings) {
      grounded = buildGroundedSubjectAnswer({
        subjectCode: dataset.subjectCode,
        subjectName: dataset.subjectName,
        query: trimmedQuery,
        mode: params.mode,
        requestedMarks: params.requestedMarks,
        viewerId: params.viewerId,
        viewerRole: params.viewerRole,
        preferredTextbookId: params.preferredTextbookId,
        schemeEntries: entries,
        priorityExtractedDiagrams,
        uploadedResources: readyResources,
        pyqQuestions: dataset.extractedQuestions,
        allDiagrams,
        bucketEmbeddings: denseEmbeddings,
      });
    }
  }

  // Step 2A: LLM VTU Answer Composition + Coverage Validation on Scheme-Aligned Path
  if (
    params.mode !== 'scheme_only' &&
    grounded.answerFormatType === 'scheme_aligned' &&
    grounded.matchedScheme &&
    grounded.schemeBuckets
  ) {
    const matchedSchemeEntry =
      entries.find(
        (e) =>
          e.pdfUrl === grounded.matchedScheme!.pdfUrl &&
          e.questionNumber === grounded.matchedScheme!.questionNumber &&
          e.examSession === grounded.matchedScheme!.examSession
      ) || {
        id: 'matched',
        schemeDocId: '',
        sha256: '',
        subjectCode: dataset.subjectCode,
        examSession: grounded.matchedScheme.examSession,
        scheme: grounded.matchedScheme.scheme,
        fileName: grounded.matchedScheme.fileName,
        pdfUrl: grounded.matchedScheme.pdfUrl,
        downloadFileName: grounded.matchedScheme.downloadFileName,
        questionNumber: grounded.matchedScheme.questionNumber,
        moduleNumber: null,
        questionText: grounded.matchedScheme.questionText || grounded.questionHeading,
        totalMarks: grounded.matchedScheme.totalMarks,
        marksBreakdown: grounded.matchedScheme.marksBreakdown,
        officialPoints: grounded.matchedScheme.officialPoints,
        pdfPage: grounded.matchedScheme.pdfPage,
        keywords: [],
      };

    const userPrompt = buildSchemeComposerPrompt({
      grounded,
      buckets: grounded.schemeBuckets,
      mode: params.mode,
    });

    const firstAttempt = await invokeChatbotLlmChain({
      systemPrompt: 'You are a VTU examiner-style answer writer. Produce clean, well-structured exam markdown.',
      userPrompt,
      geminiClient: params.geminiClient,
      geminiModel: params.geminiModel,
      maxTokens: Math.max(1200, grounded.targetMarks * 180),
      timeoutMs: 22000,
    });

    if (firstAttempt?.text) {
      let chosenText = firstAttempt.text;
      let chosenSource = firstAttempt.source;
      let chosenModel = firstAttempt.model;
      let coverage = validateSchemeCoverage(chosenText, matchedSchemeEntry);

      if (!coverage.covered && coverage.missingPoints.length > 0) {
        const retryPrompt = `${userPrompt}\n\nIMPORTANT CORRECTION: Your previous draft missed required scheme points.\nYou missed: ${coverage.missingPoints.join(' | ')}\nRewrite the complete answer covering EVERY point above explicitly.`;
        const secondAttempt = await invokeChatbotLlmChain({
          systemPrompt: 'You are a VTU examiner-style answer writer. Include every missed rubric point verbatim or with its key terms.',
          userPrompt: retryPrompt,
          geminiClient: params.geminiClient,
          geminiModel: params.geminiModel,
          maxTokens: Math.max(1200, grounded.targetMarks * 180),
          timeoutMs: 22000,
        });
        if (secondAttempt?.text) {
          const secondCov = validateSchemeCoverage(secondAttempt.text, matchedSchemeEntry);
          if (secondCov.coverageRatio >= coverage.coverageRatio) {
            chosenText = secondAttempt.text;
            chosenSource = secondAttempt.source;
            chosenModel = secondAttempt.model;
            coverage = secondCov;
          }
        }
      }

      if (coverage.covered) {
        grounded.composedAnswer = chosenText;
        grounded.aiSource = chosenSource;
        grounded.modelUsed = chosenModel;
        const refLines = grounded.citations.map((c) => `[S${c.index}] ${c.title} — ${c.subtitle}`);
        grounded.plainTextSummary = [
          `${grounded.subjectCode} — ${grounded.subjectName}`,
          grounded.questionHeading,
          '',
          chosenText,
          ...(refLines.length > 0 ? ['', '## Source References', ...refLines] : []),
        ].join('\n').trim();
      } else {
        // LLM missed scheme points even after regeneration: ensure deterministic structured VTU answer fallback
        grounded.composedAnswer = composeDeterministicSchemeAnswer({
          questionHeading: grounded.questionHeading,
          targetMarks: grounded.targetMarks,
          schemeEntry: matchedSchemeEntry,
          buckets: grounded.schemeBuckets,
          primaryDiagram: grounded.primaryDiagram || grounded.diagrams[0],
          mode: params.mode,
        });
      }
    }

    return grounded;
  }

  // Step 2B: Multi-Tier AI Prose Enrichment (Gemini -> Ollama -> Groq) for No-Scheme Path
  if (
    params.mode !== 'scheme_only' &&
    (grounded.answerFormatType === 'textbook_vtu' || grounded.answerFormatType === 'notes_based') &&
    grounded.sections.some((s) => s.kind === 'textbook_explanation' || s.kind === 'lecturer_notes')
  ) {
    const contextLines: string[] = [
      `Subject: ${dataset.subjectCode} — ${dataset.subjectName}`,
      `Student Query: ${trimmedQuery}`,
      `Answer Format: ${grounded.answerFormatLabel}`,
      `Target Marks: ${grounded.targetMarks}`,
    ];
    for (const cit of grounded.citations.slice(0, 4)) {
      contextLines.push(`Source [${cit.index}] ${cit.title} (${cit.subtitle}): ${cit.excerpt}`);
    }

    const prompt = `Using ONLY the grounded academic sources below (and any attached original diagram image), write 4 to 6 crisp, numbered VTU exam explanation points for a ${grounded.targetMarks}-mark answer.
Rules:
- Stay strictly within the provided textbook/notes excerpts and attached diagram image.
- For sequence/timeline/handshake diagrams (e.g., TCP 3-way handshake, Stop-and-Wait, GBN), NEVER reverse sender/receiver direction or sequence/ack numbers from scrambled flat PDF text — verify every arrow direction, seq, ack, and rwnd directly against the attached image (and verify ack = peer_seq + 1 for SYN/SYN+ACK).
- If the student asked in Hindi or Hinglish, reply in that same language while keeping technical terms, exact numbers, and citations accurate.
- Do not fabricate citations, page numbers, marking schemes, or diagrams.
- Return plain lines starting with "- **Heading**: explanation".

${contextLines.join('\n')}`;

    const imageBase64List: string[] = [];
    if (params.userScreenshotBase64) imageBase64List.push(params.userScreenshotBase64);
    for (const diag of (grounded.diagrams || []).slice(0, 2)) {
      const m = diag.imageUrl?.match(/\/chatbot-assets\/([a-f0-9]+)\/([a-zA-Z0-9._-]+)$/);
      if (m) {
        const resolved = resolveChatbotAssetFile(m[1], m[2]);
        if (resolved.ok) {
          try { imageBase64List.push(fs.readFileSync(resolved.filePath).toString('base64')); } catch { /* ignore */ }
        }
      }
    }

    const llmResult = await invokeChatbotLlmChain({
      systemPrompt: 'You are CampusConnect Subject AI Chatbot for VTU exam preparation. Verify every number and arrow direction from supplied images and excerpts.',
      userPrompt: prompt,
      geminiClient: params.geminiClient,
      geminiModel: params.geminiModel,
      maxTokens: 1400,
      timeoutMs: 12000,
      imageBase64List,
    });

    if (llmResult?.text) {
      const parsedBullets = llmResult.text
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => /^[-*•]/.test(l))
        .map((l) => {
          const clean = l.replace(/^[-*•]\s*/, '');
          const boldMatch = clean.match(/^\*\*([^*]+)\*\*\s*[:\-–]\s*(.+)$/);
          if (boldMatch) return { lead: boldMatch[1].trim(), text: boldMatch[2].trim() };
          return { text: clean };
        })
        .slice(0, 6);

      if (parsedBullets.length >= 2) {
        const expIdx = grounded.sections.findIndex(
          (s) => s.kind === 'textbook_explanation' || s.kind === 'lecturer_notes'
        );
        if (expIdx >= 0) {
          grounded.sections[expIdx] = {
            ...grounded.sections[expIdx],
            bullets: parsedBullets,
          };
          grounded.aiSource = llmResult.source;
          grounded.modelUsed = llmResult.model;
        }
      }
    }
  }

  return grounded;
}
