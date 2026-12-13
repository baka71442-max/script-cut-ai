import { useEffect, useRef, useState } from 'react';
import { ClipboardPaste, Edit3, Trash2, Upload, X } from 'lucide-react';
import { analyzeScript, formatTimecode } from '../utils/formatters';

interface CreateProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (
    title: string,
    notes: string,
    initialScript: string,
    initialScriptFileName: string | null
  ) => void;
}

export function CreateProjectModal({ isOpen, onClose, onCreate }: CreateProjectModalProps) {
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [scriptContent, setScriptContent] = useState('');
  const [scriptFileName, setScriptFileName] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [scriptNotice, setScriptNotice] = useState('');

  const inputRef = useRef<HTMLInputElement>(null);
  const scriptTextareaRef = useRef<HTMLTextAreaElement>(null);
  const txtInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setTitle('');
      setNotes('');
      setScriptContent('');
      setScriptFileName(null);
      setError('');
      setScriptNotice('');
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const stats = analyzeScript(scriptContent);

  const handleFocusScript = () => {
    scriptTextareaRef.current?.focus();
  };

  const handlePasteScript = async () => {
    setScriptNotice('');
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
        throw new Error('Clipboard unavailable');
      }
      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        setScriptNotice('Clipboard is empty. Copy your script or press Ctrl/Cmd + V below.');
        handleFocusScript();
        return;
      }
      setScriptContent((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${clipText}` : clipText));
      setScriptNotice('Script pasted from clipboard.');
      handleFocusScript();
    } catch {
      setScriptNotice('Editor focused — press Ctrl+V (or Cmd+V on Mac) to paste your script.');
      handleFocusScript();
    }
  };

  const handleTxtUpload = (file: File | undefined) => {
    if (!file) return;
    setScriptNotice('');
    if (!file.name.toLowerCase().endsWith('.txt') && file.type !== 'text/plain') {
      setScriptNotice('Please select a plain text (.txt) file.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setScriptContent(text);
      setScriptFileName(file.name);
      setScriptNotice(`Loaded optional script file: ${file.name}`);
    };
    reader.readAsText(file);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = title.trim();
    if (!cleaned) {
      setError('Enter a project name to continue.');
      inputRef.current?.focus();
      return;
    }
    onCreate(cleaned, notes, scriptContent, scriptFileName);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px] overflow-y-auto"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-project-title"
    >
      <div
        className="my-auto w-full max-w-2xl rounded-xl border border-[#262A33] bg-[#131519] p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="create-project-title" className="text-lg font-semibold text-[#F4F4F5]">
              Create New Project
            </h2>
            <p className="mt-1 text-sm text-[#A1A1AA]">
              Name your video and optionally paste your full script directly below—no script file
              required.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-[#71717A] transition-colors hover:bg-[#1A1D23] hover:text-[#F4F4F5]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="project-name-input"
                className="block text-sm font-medium text-[#F4F4F5]"
              >
                Project title
              </label>
              <input
                ref={inputRef}
                id="project-name-input"
                type="text"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (error) setError('');
                }}
                placeholder="e.g. Camera Gear Breakdown — Ep. 14"
                className="mt-1.5 w-full rounded-lg border border-[#262A33] bg-[#0B0C0E] px-3.5 py-2.5 text-sm text-[#F4F4F5] placeholder-[#71717A] transition-colors focus:border-[#38BDF8]"
              />
              {error ? <p className="mt-1.5 text-xs text-[#F43F5E]">{error}</p> : null}
            </div>

            <div>
              <label
                htmlFor="project-notes-input"
                className="block text-sm font-medium text-[#F4F4F5]"
              >
                Episode notes <span className="font-normal text-[#71717A]">(optional)</span>
              </label>
              <input
                id="project-notes-input"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Target runtime, camera, or reminders..."
                className="mt-1.5 w-full rounded-lg border border-[#262A33] bg-[#0B0C0E] px-3.5 py-2.5 text-sm text-[#F4F4F5] placeholder-[#71717A] transition-colors focus:border-[#38BDF8]"
              />
            </div>
          </div>

          {/* Direct Script Paste Area in New Project Flow */}
          <div className="rounded-xl border border-[#262A33] bg-[#0B0C0E] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262A33] bg-[#131519] px-3.5 py-2.5">
              <div>
                <label
                  htmlFor="new-project-script-input"
                  className="text-xs font-semibold text-[#F4F4F5]"
                >
                  Paste Video Script
                </label>
                <span className="ml-2 text-[11px] text-[#71717A]">
                  Optional · No .txt file needed
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  ref={txtInputRef}
                  type="file"
                  accept=".txt,text/plain"
                  className="hidden"
                  onChange={(e) => {
                    handleTxtUpload(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => void handlePasteScript()}
                  className="inline-flex items-center gap-1 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1 text-[11px] font-medium text-[#F4F4F5] transition-colors hover:bg-[#1A1D23] whitespace-nowrap shrink-0"
                >
                  <ClipboardPaste className="h-3 w-3 text-[#38BDF8]" />
                  Paste
                </button>
                <button
                  type="button"
                  onClick={handleFocusScript}
                  className="inline-flex items-center gap-1 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1 text-[11px] font-medium text-[#A1A1AA] transition-colors hover:bg-[#1A1D23] hover:text-[#F4F4F5] whitespace-nowrap shrink-0"
                >
                  <Edit3 className="h-3 w-3" />
                  Edit Script
                </button>
                <button
                  type="button"
                  onClick={() => txtInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1 text-[11px] font-medium text-[#A1A1AA] transition-colors hover:bg-[#1A1D23] hover:text-[#F4F4F5] whitespace-nowrap shrink-0"
                >
                  <Upload className="h-3 w-3" />
                  Upload .txt
                </button>
                {scriptContent.trim() ? (
                  <button
                    type="button"
                    onClick={() => {
                      setScriptContent('');
                      setScriptFileName(null);
                      setScriptNotice('Script cleared.');
                      handleFocusScript();
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-[#262A33] bg-[#0B0C0E] px-2.5 py-1 text-[11px] font-medium text-[#A1A1AA] transition-colors hover:border-[#F43F5E]/40 hover:bg-[#F43F5E]/10 hover:text-[#F43F5E] whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear Script
                  </button>
                ) : null}
              </div>
            </div>

            <textarea
              ref={scriptTextareaRef}
              id="new-project-script-input"
              rows={8}
              value={scriptContent}
              onChange={(e) => setScriptContent(e.target.value)}
              placeholder={
                'Copy and paste your complete YouTube script directly here...\n\nIt will be saved automatically in your browser local storage with this project.'
              }
              className="w-full resize-y bg-[#0B0C0E] px-4 py-3 text-sm leading-relaxed text-[#F4F4F5] placeholder-[#71717A] focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#262A33] bg-[#131519] px-3.5 py-2 text-[11px] text-[#71717A]">
              <span>{scriptNotice || 'Saved locally in browser storage upon creation'}</span>
              <span className="font-mono tabular-nums text-[#A1A1AA]">
                {stats.wordCount} words · ~{formatTimecode(stats.estimatedSeconds)} read
              </span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#262A33] bg-transparent px-4 py-2 text-sm font-medium text-[#A1A1AA] transition-colors hover:bg-[#1A1D23] hover:text-[#F4F4F5] whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#F4F4F5] px-4 py-2 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-white whitespace-nowrap shrink-0"
            >
              Create Project
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
