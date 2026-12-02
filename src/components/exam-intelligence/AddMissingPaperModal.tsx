import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileUp,
  Loader2,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import type { SubjectAnalysisDataset } from '../../types/campus';

interface AddMissingPaperModalProps {
  open: boolean;
  subjectCode: string;
  subjectName: string;
  currentVersion: number;
  studentId: string;
  onClose: () => void;
  onUploaded: (dataset: SubjectAnalysisDataset, message: string) => void;
  onSwitchSubject?: (newCode: string) => void;
}

interface UploadErrorDetail {
  code?: string;
  error: string;
  detectedSubjectCode?: string | null;
  detectedSubjectTitle?: string | null;
}

export const AddMissingPaperModal: React.FC<AddMissingPaperModalProps> = ({
  open,
  subjectCode,
  subjectName,
  currentVersion,
  studentId,
  onClose,
  onUploaded,
  onSwitchSubject,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [examSession, setExamSession] = useState('');
  const [year, setYear] = useState('');
  const [scheme, setScheme] = useState('');
  const [paperTypeLabel, setPaperTypeLabel] = useState('Previous Paper');
  const [uploading, setUploading] = useState(false);
  const [stageMessage, setStageMessage] = useState('');
  const [errorDetail, setErrorDetail] = useState<UploadErrorDetail | null>(null);

  if (!open) return null;

  const resetForm = () => {
    setSelectedFile(null);
    setExamSession('');
    setYear('');
    setScheme('');
    setPaperTypeLabel('Previous Paper');
    setErrorDetail(null);
    setStageMessage('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    if (uploading) return;
    resetForm();
    onClose();
  };

  const handleFileChange = (file: File | null) => {
    setErrorDetail(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setSelectedFile(null);
      setErrorDetail({
        code: 'INVALID_PDF',
        error: 'Only PDF (.pdf) question paper files are supported.',
      });
      return;
    }
    setSelectedFile(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setErrorDetail({ code: 'INVALID_PDF', error: 'Choose a PDF question paper to upload.' });
      return;
    }

    setUploading(true);
    setErrorDetail(null);
    setStageMessage(
      `Validating PDF, verifying subject code ${subjectCode}, extracting questions, and re-running complete ${subjectCode} analysis…`
    );

    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('studentId', studentId);
      if (examSession.trim()) formData.append('examSession', examSession.trim());
      if (year.trim()) formData.append('year', year.trim());
      if (scheme.trim()) formData.append('scheme', scheme.trim());
      if (paperTypeLabel.trim()) formData.append('paperTypeLabel', paperTypeLabel.trim());

      const res = await fetch(
        `/api/exam-intelligence/subject/${encodeURIComponent(subjectCode)}/upload`,
        {
          method: 'POST',
          body: formData,
        }
      );

      const data = await res.json();
      if (!res.ok) {
        setErrorDetail({
          code: data.code,
          error: data.error || 'Could not process the uploaded question paper.',
          detectedSubjectCode: data.detectedSubjectCode,
          detectedSubjectTitle: data.detectedSubjectTitle,
        });
        return;
      }

      if (data.dataset) {
        onUploaded(
          data.dataset,
          data.message || `Added paper and updated ${subjectCode} to Analysis V${data.dataset.currentVersion}.`
        );
        resetForm();
        onClose();
      }
    } catch (err) {
      setErrorDetail({
        code: 'EXTRACTION_FAILED',
        error: err instanceof Error ? err.message : 'Network error while uploading question paper.',
      });
    } finally {
      setUploading(false);
      setStageMessage('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-missing-paper-title"
    >
      <div className="w-full max-w-xl rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] overflow-hidden shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E5E2DC] dark:border-[#26292E] px-5 py-4">
          <div>
            <p className="font-mono text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
              {subjectCode} · Current Analysis {currentVersion > 0 ? `V${currentVersion}` : 'Baseline'}
            </p>
            <h2 id="add-missing-paper-title" className="mt-0.5 font-editorial text-2xl font-medium">
              Add Missing Question Paper
            </h2>
            <p className="mt-1 text-xs text-[#57534E] dark:text-[#A1A1AA]">
              Upload a missing {subjectCode} ({subjectName}) VTU PDF. The engine validates its subject code, detects duplicates, extracts all questions, and reruns the complete {subjectCode} analysis.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={uploading}
            aria-label="Close upload dialog"
            className="rounded-lg p-1.5 text-[#57534E] hover:bg-[#EFECE5] dark:text-[#A1A1AA] dark:hover:bg-[#1D2025] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* File dropzone / input */}
          <div>
            <label
              htmlFor="missing-paper-file"
              className="block text-xs font-medium text-[#18181B] dark:text-[#F4F4F5] mb-1.5"
            >
              Question Paper PDF File
            </label>
            <div className="rounded-lg border border-dashed border-[#D6D3CD] dark:border-[#2E3238] bg-[#F7F6F2] dark:bg-[#0D0E10] p-4 text-center">
              <input
                ref={fileInputRef}
                id="missing-paper-file"
                type="file"
                accept="application/pdf,.pdf"
                disabled={uploading}
                onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
                className="sr-only"
              />
              {selectedFile ? (
                <div className="flex items-center justify-between gap-3 text-left">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{selectedFile.name}</p>
                    <p className="font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                      {(selectedFile.size / 1024).toFixed(1)} KB · PDF ready for verification
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-3 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] whitespace-nowrap"
                  >
                    Change File
                  </button>
                </div>
              ) : (
                <div className="space-y-2 py-2">
                  <FileUp className="mx-auto h-6 w-6 text-[#57534E] dark:text-[#A1A1AA]" />
                  <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                    Select a text-readable VTU question paper PDF (max 25 MB)
                  </p>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-3 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Choose PDF File
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Optional metadata overrides */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="upload-session" className="block text-xs font-medium mb-1">
                Exam Session (optional)
              </label>
              <input
                id="upload-session"
                type="text"
                value={examSession}
                onChange={(e) => setExamSession(e.target.value)}
                disabled={uploading}
                placeholder="Auto-detected (e.g., Jun/Jul 2024)"
                className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label htmlFor="upload-year" className="block text-xs font-medium mb-1">
                Exam Year (optional)
              </label>
              <input
                id="upload-year"
                type="number"
                min={2015}
                max={2030}
                value={year}
                onChange={(e) => setYear(e.target.value)}
                disabled={uploading}
                placeholder="Auto-detected (e.g., 2024)"
                className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-mono tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="upload-scheme" className="block text-xs font-medium mb-1">
                Academic Scheme (optional)
              </label>
              <input
                id="upload-scheme"
                type="text"
                value={scheme}
                onChange={(e) => setScheme(e.target.value)}
                disabled={uploading}
                placeholder="Auto-detected (e.g., 2022 Scheme)"
                className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label htmlFor="upload-type" className="block text-xs font-medium mb-1">
                Paper Type
              </label>
              <select
                id="upload-type"
                value={paperTypeLabel}
                onChange={(e) => setPaperTypeLabel(e.target.value)}
                disabled={uploading}
                className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
              >
                <option value="Previous Paper">Previous Year Paper</option>
                <option value="Model Paper">Model Question Paper</option>
                <option value="Supplementary Paper">Supplementary / Makeup Paper</option>
              </select>
            </div>
          </div>

          {/* Live Processing Progress */}
          {uploading && (
            <div className="rounded-lg border border-[#1B5E4B]/30 bg-[#1B5E4B]/5 dark:bg-[#34A07D]/10 px-4 py-3 flex items-start gap-2.5 text-xs">
              <Loader2 className="h-4 w-4 animate-spin text-[#1B5E4B] dark:text-[#34A07D] shrink-0 mt-0.5" />
              <p className="text-[#18181B] dark:text-[#F4F4F5]">{stageMessage}</p>
            </div>
          )}

          {/* Subject Mismatch Warning / Duplicate / Extraction Error */}
          {errorDetail && (
            <div
              role="alert"
              className="rounded-lg border border-[#B91C1C]/35 bg-[#FEF2F2] dark:bg-[#2A1517] px-4 py-3 space-y-2 text-xs"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-[#B91C1C] dark:text-[#F87171] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold text-[#991B1B] dark:text-[#FCA5A5]">
                    {errorDetail.code === 'SUBJECT_MISMATCH'
                      ? 'Subject Mismatch Warning — Paper Not Added'
                      : errorDetail.code === 'DUPLICATE_PAPER'
                        ? 'Duplicate Question Paper Detected'
                        : 'Question Paper Processing Failed'}
                  </p>
                  <p className="text-[#7F1D1D] dark:text-[#FECACA] leading-relaxed">
                    {errorDetail.error}
                  </p>
                </div>
              </div>

              {errorDetail.code === 'SUBJECT_MISMATCH' &&
                errorDetail.detectedSubjectCode &&
                onSwitchSubject && (
                  <div className="pt-1 flex flex-wrap items-center gap-2 pl-6">
                    <button
                      type="button"
                      onClick={() => {
                        const target = errorDetail.detectedSubjectCode!;
                        resetForm();
                        onClose();
                        onSwitchSubject(target);
                      }}
                      className="rounded-md bg-[#1B5E4B] dark:bg-[#34A07D] px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10]"
                    >
                      Switch Workspace to {errorDetail.detectedSubjectCode}
                    </button>
                  </div>
                )}

              {errorDetail.code === 'EXTRACTION_FAILED' && (
                <div className="pt-1 pl-6">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#B91C1C]/30 bg-white dark:bg-[#15171A] px-2.5 py-1 text-xs font-medium text-[#991B1B] dark:text-[#FCA5A5]"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Select Another PDF & Retry
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Pipeline guarantee notice */}
          <div className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
            <CheckCircle2 className="h-3.5 w-3.5 text-[#1B5E4B] dark:text-[#34A07D] shrink-0 mt-0.5" />
            <span>
              Original PDF is stored immutably without overwriting existing archives. Adding this paper triggers a complete {subjectCode} reanalysis (V{currentVersion + 1}) updating Important Questions, Repeated Questions, Question Analysis, and Paper Generator.
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E5E2DC] dark:border-[#26292E]">
            <button
              type="button"
              onClick={handleClose}
              disabled={uploading}
              className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-4 py-2 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={uploading || !selectedFile}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-50 whitespace-nowrap"
            >
              {uploading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Analyzing Collection…
                </>
              ) : (
                <>
                  <Upload className="h-3.5 w-3.5" />
                  Upload & Reanalyze {subjectCode}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
