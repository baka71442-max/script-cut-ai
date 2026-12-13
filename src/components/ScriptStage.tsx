import { useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ClipboardPaste,
  Download,
  Edit3,
  Eye,
  FileText,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Project, ProjectStage } from '../types/project';
import { downloadTextFile } from '../utils/exportGenerators';
import {
  analyzeScript,
  formatRelativeDate,
  formatTimecode,
  slugifyFilename,
} from '../utils/formatters';

interface ScriptStageProps {
  project: Project;
  onUpdateScript: (content: string, fileName?: string | null) => void;
  onNavigateStage: (stage: ProjectStage) => void;
  onNotify: (
    title: string,
    description?: string,
    variant?: 'default' | 'success' | 'warning' | 'error'
  ) => void;
}

export function ScriptStage({
  project,
  onUpdateScript,
  onNavigateStage,
  onNotify,
}: ScriptStageProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');

  const stats = analyzeScript(project.script.content);
  const hasScript = project.script.content.trim().length > 0;

  const focusEditor = () => {
    setViewMode('edit');
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }, 20);
  };

  const handlePasteFromClipboard = async () => {
    setUploadError(null);
    setViewMode('edit');

    try {
      if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
        throw new Error('Clipboard API unavailable');
      }
      const clipboardText = await navigator.clipboard.readText();
      if (!clipboardText.trim()) {
        onNotify(
          'Clipboard is empty',
          'Copy your script first, or press Ctrl/Cmd + V inside the editor.',
          'warning'
        );
        focusEditor();
        return;
      }

      const existing = project.script.content;
      const nextContent = existing.trim()
        ? `${existing.trimEnd()}\n\n${clipboardText}`
        : clipboardText;

      onUpdateScript(nextContent);
      onNotify(
        'Script pasted & saved',
        existing.trim()
          ? 'Appended clipboard text to your current script.'
          : 'Pasted your complete script and saved it to this project.',
        'success'
      );
      focusEditor();
    } catch {
      focusEditor();
      onNotify(
        'Ready to paste',
        'Press Ctrl+V (or Cmd+V on Mac) inside the focused script editor below.',
        'default'
      );
    }
  };

  const handleClearScript = () => {
    if (!hasScript) return;
    onUpdateScript('', null);
    setViewMode('edit');
    onNotify('Script cleared', 'You can paste a new script or upload a .txt file anytime.');
    focusEditor();
  };

  const handleTxtFile = (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);

    const isTxt =
      file.name.toLowerCase().endsWith('.txt') ||
      file.type === 'text/plain' ||
      file.type === '';

    if (!isTxt) {
      setUploadError('Please upload a plain text (.txt) script file.');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setUploadError('Script file exceeds the 5 MB limit.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      onUpdateScript(text, file.name);
      setViewMode('edit');
      onNotify('TXT script imported', `${file.name} loaded and auto-saved.`, 'success');
    };
    reader.onerror = () => {
      setUploadError('Could not read the selected file. Please try again.');
    };
    reader.readAsText(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    handleTxtFile(e.dataTransfer.files?.[0]);
  };

  const handleDownloadTxt = () => {
    if (!hasScript) return;
    const fileName = project.script.fileName || `${slugifyFilename(project.title)}-script.txt`;
    downloadTextFile(fileName, project.script.content, 'text/plain;charset=utf-8');
    onNotify('Script downloaded', `Saved ${fileName}`, 'success');
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-7 sm:px-8">
      {/* Stage Header */}
      <div className="flex flex-col gap-4 border-b border-[#262A33] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#71717A]">Stage 1 of 5</p>
          <h1 className="mt-1 text-2xl font-semibold text-[#F4F4F5]">Original Video Script</h1>
          <p className="mt-1.5 text-sm text-[#A1A1AA]">
            Copy and paste your complete script directly into the editor below—everything saves
            automatically to this project. Uploading a{' '}
            <span className="font-mono text-[#F4F4F5]">.txt</span> file is optional.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,text/plain"
            className="hidden"
            onChange={(e) => {
              handleTxtFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => void handlePasteFromClipboard()}
            className="inline-flex items-center gap-2 rounded-lg border border-[#343946] bg-[#1A1D23] px-3.5 py-2 text-sm font-medium text-[#F4F4F5] transition-colors hover:bg-[#21252D] whitespace-nowrap shrink-0"
          >
            <ClipboardPaste className="h-4 w-4 text-[#38BDF8]" />
            Paste Script
          </button>
          <button
            type="button"
            onClick={() => onNavigateStage('video')}
            className="inline-flex items-center gap-2 rounded-lg bg-[#F4F4F5] px-4 py-2 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-white whitespace-nowrap shrink-0"
          >
            Next: Video Upload
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Split Grid */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Primary Direct Script Editor + Optional TXT Upload */}
        <div className="lg:col-span-8 flex flex-col gap-4">
          {/* Primary Large Script Editor Card */}
          <div className="overflow-hidden rounded-xl border border-[#262A33] bg-[#131519]">
            {/* Editor Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262A33] px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="script-editor-textarea"
                  className="text-sm font-semibold text-[#F4F4F5]"
                >
                  Direct Script Editor
                </label>
                {project.script.updatedAt ? (
                  <span className="inline-flex items-center gap-1 text-xs text-[#10B981]">
                    <Check className="h-3.5 w-3.5" />
                    Auto-saved {formatRelativeDate(project.script.updatedAt)}
                  </span>
                ) : (
                  <span className="text-xs text-[#71717A]">Auto-saves as you type or paste</span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handlePasteFromClipboard()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1.5 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-[#1A1D23] whitespace-nowrap shrink-0"
                >
                  <ClipboardPaste className="h-3.5 w-3.5 text-[#38BDF8]" />
                  Paste
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (viewMode === 'preview') {
                      focusEditor();
                    } else {
                      setViewMode('preview');
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === 'edit'
                      ? 'border-[#38BDF8]/50 bg-[#38BDF8]/10 text-[#38BDF8]'
                      : 'border-[#262A33] bg-[#0B0C0E] text-[#A1A1AA] hover:text-[#F4F4F5]'
                  }`}
                >
                  {viewMode === 'edit' ? (
                    <>
                      <Eye className="h-3.5 w-3.5" />
                      Reading View
                    </>
                  ) : (
                    <>
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit Script
                    </>
                  )}
                </button>

                {hasScript ? (
                  <>
                    <button
                      type="button"
                      onClick={handleDownloadTxt}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1.5 text-xs font-medium text-[#A1A1AA] transition-colors hover:bg-[#1A1D23] hover:text-[#F4F4F5] whitespace-nowrap shrink-0"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Save .txt
                    </button>
                    <button
                      type="button"
                      onClick={handleClearScript}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1.5 text-xs font-medium text-[#A1A1AA] transition-colors hover:border-[#F43F5E]/40 hover:bg-[#F43F5E]/10 hover:text-[#F43F5E] whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Clear Script
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            {/* Editor or Formatted Reading View */}
            {viewMode === 'edit' ? (
              <textarea
                ref={textareaRef}
                id="script-editor-textarea"
                value={project.script.content}
                onChange={(e) => onUpdateScript(e.target.value)}
                rows={18}
                placeholder={
                  'Paste or type your complete YouTube script directly here...\n\nNo file upload required—your script saves automatically to this project.\n\nTip: Separate speaking beats with blank lines so you can easily pull paragraphs into the Editing Workspace.'
                }
                className="min-h-[420px] w-full resize-y bg-[#0F1115] px-5 py-4 text-[15px] leading-7 text-[#F4F4F5] placeholder-[#71717A] focus:outline-none"
              />
            ) : (
              <div className="min-h-[420px] bg-[#0F1115] px-6 py-5">
                {stats.paragraphs.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-20 text-center">
                    <p className="text-sm text-[#A1A1AA]">Your script is currently empty.</p>
                    <button
                      type="button"
                      onClick={focusEditor}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#F4F4F5] px-3.5 py-2 text-xs font-semibold text-[#0B0C0E] hover:bg-white"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Start Editing Script
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {stats.paragraphs.map((paragraph, idx) => (
                      <div key={idx} className="flex gap-3.5">
                        <span className="mt-1 font-mono text-xs tabular-nums text-[#71717A] shrink-0">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <p className="text-[15px] leading-7 text-[#F4F4F5]">{paragraph}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Editor Footer Stats */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#262A33] bg-[#131519] px-4 py-2.5 text-xs text-[#71717A]">
              <span>
                {project.script.fileName
                  ? `Imported from ${project.script.fileName}`
                  : 'Direct pasted script (no file required)'}
              </span>
              <div className="flex items-center gap-2 font-mono tabular-nums text-[#A1A1AA]">
                <span>{stats.wordCount} words</span>
                <span aria-hidden="true">·</span>
                <span>{stats.paragraphs.length} paragraphs</span>
                <span aria-hidden="true">·</span>
                <span>~{formatTimecode(stats.estimatedSeconds)} read time</span>
              </div>
            </div>
          </div>

          {uploadError ? (
            <div
              role="alert"
              className="rounded-lg border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-4 py-3 text-sm text-[#FDA4AF]"
            >
              {uploadError}
            </div>
          ) : null}

          {/* Optional TXT Upload Utility */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`flex flex-col gap-3 rounded-xl border border-dashed px-5 py-4 transition-colors sm:flex-row sm:items-center sm:justify-between ${
              isDragging
                ? 'border-[#38BDF8] bg-[#38BDF8]/10'
                : 'border-[#262A33] bg-[#131519]'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <FileText className="h-5 w-5 text-[#71717A] shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#F4F4F5] truncate">
                  Optional: Import from a local <span className="font-mono">.txt</span> file
                </p>
                <p className="text-xs text-[#71717A]">
                  Drag and drop a plain text script here if you prefer loading from disk instead of
                  pasting directly.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#343946] bg-[#1A1D23] px-3.5 py-2 text-xs font-medium text-[#F4F4F5] transition-colors hover:bg-[#21252D] whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5 text-[#A1A1AA]" />
              Upload .txt (Optional)
            </button>
          </div>
        </div>

        {/* Right: Script Metrics & Indexed Paragraph Outline */}
        <aside className="lg:col-span-4 flex flex-col gap-5">
          <div className="rounded-xl border border-[#262A33] bg-[#131519] p-5">
            <h2 className="text-sm font-semibold text-[#F4F4F5]">Script Metrics</h2>
            <dl className="mt-4 divide-y divide-[#262A33] text-sm">
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#A1A1AA]">Word count</dt>
                <dd className="font-mono font-medium tabular-nums text-[#F4F4F5]">
                  {stats.wordCount}
                </dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#A1A1AA]">Paragraphs / Beats</dt>
                <dd className="font-mono font-medium tabular-nums text-[#F4F4F5]">
                  {stats.paragraphs.length}
                </dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[#A1A1AA]">Characters</dt>
                <dd className="font-mono font-medium tabular-nums text-[#F4F4F5]">
                  {stats.characterCount}
                </dd>
              </div>
              <div className="flex items-center justify-between pt-2.5">
                <dt className="text-[#A1A1AA]">Estimated read (150 WPM)</dt>
                <dd className="font-mono font-medium tabular-nums text-[#F4F4F5]">
                  {formatTimecode(stats.estimatedSeconds)}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl border border-[#262A33] bg-[#131519] p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#F4F4F5]">Indexed Script Beats</h2>
              <span className="font-mono text-xs tabular-nums text-[#71717A]">
                {stats.paragraphs.length} items
              </span>
            </div>
            <p className="mt-1 text-xs text-[#71717A]">
              Used automatically by in-browser Whisper script alignment to suggest Keep, Review,
              and Remove cuts.
            </p>

            {stats.paragraphs.length === 0 ? (
              <p className="mt-4 text-xs text-[#71717A]">
                Paste or type your script on the left to see indexed beats here.
              </p>
            ) : (
              <ol className="mt-4 max-h-80 space-y-2.5 overflow-y-auto pr-1">
                {stats.paragraphs.map((paragraph, index) => (
                  <li
                    key={`${index}-${paragraph.slice(0, 16)}`}
                    className="flex gap-2.5 border-b border-[#262A33] pb-2.5 last:border-b-0 last:pb-0 text-xs"
                  >
                    <span className="font-mono tabular-nums text-[#71717A] shrink-0">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <p className="line-clamp-3 leading-relaxed text-[#A1A1AA]">{paragraph}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
