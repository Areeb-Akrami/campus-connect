# CampusConnect

AI-powered academic and VTU exam intelligence platform featuring a **page-aware multimodal PDF RAG**, **real-time diagram extraction & cropping**, scheme-of-evaluation subject chatbots, repeated-question analytics, and an interactive HTML `<canvas>` PDF reader for students, faculty, and administrators.

---

## Key Capabilities

- **Real-Time Multimodal PDF RAG (`src/lib/ragEngine.ts`, `src/lib/pdfPipeline.ts`)**
  - Page-aware chunking preserving PDF page numbers, printed textbook page offsets, chapters, sections, and tables.
  - Hybrid lexical + 384-dim semantic vector search (Qdrant / local vector cache in `src/lib/qdrantVectorStore.ts`).
  - Automatic multi-provider AI failover (`Gemini -> local Ollama -> Groq -> local synthesis engine` via `src/lib/aiProviderManager.ts`).

- **Automated Diagram Detection & Cropping (`src/lib/diagramExtractor.ts`, `src/lib/pdfHelper.py`)**
  - Inspects `pdfjs-dist` drawing operators (`paintImageXObject`, `constructPath`, etc.) and caption cues, skipping non-content pages (`Cover`, `TOC`, `Index`, `Preface`, `Bibliography`) via `src/lib/pageClassifier.ts`.
  - Renders candidate PDF pages to PNG via PyMuPDF (`pymupdf`) and crops individual diagrams via **Gemini Vision** bounding boxes (with layout-caption geometry + Pillow autotrim fallback).
  - Performs on-demand extraction at query time for unprocessed pages and verifies figure dimensions on disk before display.

- **VTU Exam Intelligence & Subject Chatbots (`src/lib/examCatalogService.ts`, `src/lib/subjectAnalysisService.ts`, `src/lib/subjectChatbotService.ts`)**
  - Question analytics, repeated-question clustering, grounded practice-paper generation, and subject-isolated study chatbots.
  - Interactive PDF canvas viewer (`src/components/exam-intelligence/PdfCanvasViewerModal.tsx`) powered by `pdfjs-dist`.

---

## Prerequisites

- **Node.js** (v18+ recommended)
- **Python 3.9+** with `pymupdf` and `pillow` (used by `src/lib/pdfHelper.py` for high-DPI page rendering and diagram cropping)

---

## Setup & Run Locally

1. **Install Node dependencies:**
   ```bash
   npm install
   ```

2. **Install Python PDF/image dependencies:**
   ```bash
   pip install pymupdf pillow
   ```

3. **Configure environment variables:**
   Copy `.env.example` to `.env` and add your API key(s):
   ```bash
   cp .env.example .env
   ```
   Set `GEMINI_API_KEY` (and optionally `GROQ_API_KEY`, `QDRANT_URL`, or local Ollama).

4. **Start the application:**
   ```bash
   npm run dev
   ```
   The Express + Vite server runs on `http://localhost:3000` by default.
