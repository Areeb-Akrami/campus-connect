import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  FileUp,
  Image as ImageIcon,
  Loader2,
  X,
} from 'lucide-react';
import { useCampus } from '../context/CampusContext';
import { formatFileSize } from '../lib/pdfValidation';
import {
  type PdfUploadSuccess,
  type UploadPipelineStage,
  uploadPdfTextbookChunked,
  validateSelectedPdfFile,
} from '../lib/pdfUploadClient';

interface PdfUploadModalProps {
  open: boolean;
  onClose: () => void;
  onUploaded: (result: PdfUploadSuccess) => void;
}

export const PdfUploadModal: React.FC<PdfUploadModalProps> = ({
  open,
  onClose,
  onUploaded,
}) => {
  const { state, currentUser, refreshState, showToast } = useCampus();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedPdf, setSelectedPdf] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [pageProgress,setPageProgress]=useState('');
  const [printedPageOffset, setPrintedPageOffset] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [stage, setStage] = useState<UploadPipelineStage>('idle');
  const [uploadPercent, setUploadPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PdfUploadSuccess | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stage !== 'uploading' && stage !== 'extracting') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, stage]);

  if (!open) return null;

  const isBusy = stage === 'uploading' || stage === 'extracting' || stage === 'indexing';

  const handleSelectFile = async (file: File | undefined | null) => {
    setResult(null);
    if (!file) return;
    const check = await validateSelectedPdfFile(file);
    if (!check.valid) {
      setSelectedPdf(null);
      setError(check.error);
      setStage('error');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    setError(null);
    setStage('idle');
    setSelectedPdf(file);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPdf) {
      setError('Please choose a PDF textbook (.pdf) before uploading.');
      setStage('error');
      return;
    }

    setError(null);
    setResult(null);

    try {
      const uploaded = await uploadPdfTextbookChunked({
        file: selectedPdf,
        ownerId: currentUser.id,
        title,
        subjectId,
        category: 'textbook',
        printedPageOffset,
        sharedClassIds: currentUser.role === 'student' ? [] : ['cls-cse-5a', 'cls-cse-5b'],
        onPage:(page,total)=>setPageProgress(total ? `Reading page ${page} of ${total}` : 'Queued for indexing'),
        onStageChange: setStage,
        onProgress: setUploadPercent,
      });

      await refreshState();
      setResult(uploaded);
      showToast(
        `Indexed "${uploaded.document.title}" (${uploaded.document.totalPdfPages} pages · ${uploaded.figureCount} original diagrams).`
      );
      onUploaded(uploaded);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'PDF upload failed.';
      setError(msg);
      setStage('error');
      showToast(msg);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-pdf-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] text-[#18181B] dark:text-[#F4F4F5] shadow-xl">
        <div className="flex items-center justify-between border-b border-[#E5E2DC] dark:border-[#26292E] px-5 py-4">
          <div>
            <h2
              id="upload-pdf-modal-title"
              className="font-editorial text-xl font-medium text-[#18181B] dark:text-[#F4F4F5]"
            >
              Upload PDF Textbook
            </h2>
            <p className="mt-0.5 text-xs text-[#57534E] dark:text-[#A1A1AA]">
              Extracts text, page numbers, and original textbook diagrams automatically (PDF only · up to 100 MB).
            </p>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Close upload dialog"
            className="rounded-lg p-1.5 text-[#57534E] hover:bg-[#F7F6F2] dark:text-[#A1A1AA] dark:hover:bg-[#1D2025] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {/* Dropzone & PDF Picker */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              void handleSelectFile(e.dataTransfer.files?.[0]);
            }}
            className={`rounded-xl border border-dashed p-5 text-center transition-colors ${
              dragActive
                ? 'border-[#1B5E4B] dark:border-[#34A07D] bg-[#E8F2EE]/60 dark:bg-[#1B5E4B]/15'
                : 'border-[#D6D3CD] dark:border-[#2E3238] bg-[#F7F6F2]/70 dark:bg-[#0D0E10]/70'
            }`}
          >
            <input
              ref={fileInputRef}
              id="modal-pdf-file-input"
              type="file"
              accept=".pdf,application/pdf"
              disabled={isBusy}
              onChange={(e) => void handleSelectFile(e.target.files?.[0])}
              className="sr-only"
            />
            <FileUp className="mx-auto h-7 w-7 text-[#1B5E4B] dark:text-[#34A07D]" />
            <label
              htmlFor="modal-pdf-file-input"
              className="mt-2 inline-block cursor-pointer text-sm font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
            >
              Choose PDF file
            </label>
            <p className="mt-1 text-xs text-[#57534E] dark:text-[#A1A1AA]">
              or drag and drop your textbook PDF here
            </p>

            {selectedPdf && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-3 py-2 text-left text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0 text-[#1B5E4B] dark:text-[#34A07D]" />
                  <span className="truncate font-medium">{selectedPdf.name}</span>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                  {formatFileSize(selectedPdf.size)}
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="modal-pdf-title" className="block text-xs font-medium">
                Textbook title
              </label>
              <input
                id="modal-pdf-title"
                type="text"
                value={title}
                disabled={isBusy}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Data Communications and Networking"
                className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs focus:border-[#1B5E4B] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="modal-pdf-subject" className="block text-xs font-medium">
                Subject
              </label>
              <select
                id="modal-pdf-subject"
                required
                value={subjectId}
                disabled={isBusy}
                onChange={(e) => setSubjectId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs focus:border-[#1B5E4B] focus:outline-none"
              >
                <option value="">Choose the textbook subject</option>
                {state.subjects.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.code} · {sub.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="modal-pdf-offset" className="block text-xs font-medium">
                Front-matter page offset
              </label>
              <input
                id="modal-pdf-offset"
                type="number"
                min={0}
                max={200}
                value={printedPageOffset}
                disabled={isBusy}
                onChange={(e) => setPrintedPageOffset(Math.max(0, Number(e.target.value) || 0))}
                className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 font-mono text-xs tabular-nums focus:border-[#1B5E4B] focus:outline-none"
              />
            </div>
          </div>

          {/* Pipeline Progress */}
          {isBusy && (
            <div className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 font-medium text-[#18181B] dark:text-[#F4F4F5]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1B5E4B] dark:text-[#34A07D]" />
                  {stage === 'uploading' && `Uploading PDF (${uploadPercent}%)...`}
                  {stage === 'extracting' && (pageProgress || 'Processing uploaded PDF…')}
                  {stage === 'indexing' && 'Building searchable text & figure index...'}
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[#57534E] dark:text-[#A1A1AA]">
                  {stage === 'uploading' ? `${uploadPercent}%` : 'Processing'}
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E5E2DC] dark:bg-[#26292E]">
                <div
                  className="h-full rounded-full bg-[#1B5E4B] dark:bg-[#34A07D] transition-all duration-300"
                  style={{
                    width:
                      stage === 'uploading'
                        ? `${Math.max(8, Math.round(uploadPercent * 0.55))}%`
                        : stage === 'extracting'
                          ? '82%'
                          : '95%',
                  }}
                />
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-[#B91C1C]/35 bg-[#FEF2F2] dark:bg-[#B91C1C]/15 p-3 text-xs text-[#991B1B] dark:text-[#FCA5A5]"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {result && (
            <div className="flex items-start gap-2 rounded-lg border border-[#1B5E4B]/35 bg-[#E8F2EE] dark:bg-[#1B5E4B]/20 p-3 text-xs text-[#1B5E4B] dark:text-[#6EE7B7]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-semibold">{result.document.title} indexed</p>
                <p className="mt-0.5 font-mono text-[11px] tabular-nums">
                  {result.document.totalPdfPages} pages · {result.chunkCount} chunks ·{' '}
                  <span className="inline-flex items-center gap-1">
                    <ImageIcon className="inline h-3 w-3" />
                    {result.figureCount} original diagrams extracted
                  </span>
                </p>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-[#E5E2DC] dark:border-[#26292E] pt-4">
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3.5 py-2 text-xs font-medium text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5] disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isBusy || !selectedPdf}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-45 whitespace-nowrap"
            >
              {isBusy ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Processing PDF...
                </>
              ) : (
                <>
                  <FileUp className="h-3.5 w-3.5" />
                  Upload & Extract Diagrams
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
