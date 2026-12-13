import { ArrowRight, Cpu, RotateCcw } from 'lucide-react';
import { DEFAULT_EDITING_SETTINGS } from '../data/demoProject';
import type { EditingSettings, Project, ProjectStage } from '../types/project';

interface SettingsStageProps {
  project: Project;
  onUpdateSettings: (patch: Partial<EditingSettings>) => void;
  onNavigateStage: (stage: ProjectStage) => void;
  onNotify: (title: string, description?: string, variant?: 'default' | 'success' | 'warning' | 'error') => void;
}

interface ToggleRowProps {
  id: string;
  title: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children?: React.ReactNode;
}

function ToggleRow({ id, title, description, checked, onChange, children }: ToggleRowProps) {
  return (
    <div className="py-5 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <label htmlFor={id} className="block text-sm font-semibold text-[#F4F4F5] cursor-pointer">
            {title}
          </label>
          <p className="mt-1 text-xs leading-relaxed text-[#A1A1AA]">{description}</p>
        </div>
        <button
          id={id}
          type="button"
          role="switch"
          aria-checked={checked}
          onClick={() => onChange(!checked)}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
            checked
              ? 'border-[#38BDF8] bg-[#38BDF8]/25'
              : 'border-[#343946] bg-[#0B0C0E]'
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
              checked ? 'translate-x-5.5 bg-[#38BDF8]' : 'translate-x-1 bg-[#71717A]'
            }`}
          />
        </button>
      </div>
      {checked && children ? <div className="mt-4">{children}</div> : null}
    </div>
  );
}

export function SettingsStage({
  project,
  onUpdateSettings,
  onNavigateStage,
  onNotify,
}: SettingsStageProps) {
  const { settings } = project;

  const handleReset = () => {
    onUpdateSettings({ ...DEFAULT_EDITING_SETTINGS });
    onNotify('Settings reset', 'Restored default editing rule preferences.', 'default');
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-7 sm:px-8">
      {/* Stage Header */}
      <div className="flex flex-col gap-4 border-b border-[#262A33] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#71717A]">Stage 3 of 5</p>
          <h1 className="mt-1 text-2xl font-semibold text-[#F4F4F5]">Editing & Detection Settings</h1>
          <p className="mt-1.5 text-sm text-[#A1A1AA]">
            Configure how ScriptCut AI&apos;s in-browser analysis evaluates repeated takes, script
            accuracy, and long silences. Changes apply immediately when you run Analyze Video or
            Re-match Script in the Workspace.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#343946] bg-[#1A1D23] px-3.5 py-2 text-sm font-medium text-[#A1A1AA] transition-colors hover:bg-[#21252D] hover:text-[#F4F4F5] whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-4 w-4" />
            Reset Defaults
          </button>
          <button
            type="button"
            onClick={() => onNavigateStage('workspace')}
            className="inline-flex items-center gap-2 rounded-lg bg-[#F4F4F5] px-4 py-2 text-sm font-semibold text-[#0B0C0E] transition-colors hover:bg-white whitespace-nowrap shrink-0"
          >
            Next: Editing Workspace
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Active Browser Engine Notice */}
      <div className="mt-6 flex items-start gap-3 rounded-xl border border-[#262A33] bg-[#131519] px-5 py-4">
        <Cpu className="h-4 w-4 text-[#38BDF8] shrink-0 mt-0.5" />
        <div className="text-sm text-[#A1A1AA] leading-relaxed">
          <span className="font-semibold text-[#F4F4F5]">
            In-browser AI &amp; script matching active.
          </span>{' '}
          These rules directly drive the open-source Whisper transcription and fuzzy script matcher
          inside your browser. Nothing is ever deleted automatically—every cut appears as a Keep,
          Review, or Remove suggestion you can adjust before exporting MP4.
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Interactive Editing Rules */}
        <div className="lg:col-span-7 rounded-xl border border-[#262A33] bg-[#131519] p-6 divide-y divide-[#262A33]">
          <ToggleRow
            id="toggle-repeated-dialogues"
            title="Detect repeated dialogues"
            description="Identify when you record the same sentence multiple times in a row and keep the cleanest final delivery."
            checked={settings.detectRepeatedDialogues}
            onChange={(checked) => onUpdateSettings({ detectRepeatedDialogues: checked })}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#71717A] mr-1">Sensitivity:</span>
              {(
                [
                  { id: 'conservative', label: 'Conservative' },
                  { id: 'balanced', label: 'Balanced' },
                  { id: 'aggressive', label: 'Aggressive' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateSettings({ repeatedDialogueSensitivity: opt.id })}
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    settings.repeatedDialogueSensitivity === opt.id
                      ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#F4F4F5]'
                      : 'border-[#262A33] bg-[#0B0C0E] text-[#A1A1AA] hover:text-[#F4F4F5]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </ToggleRow>

          <ToggleRow
            id="toggle-incorrect-takes"
            title="Detect incorrect takes"
            description="Flag stumbled sentences, restarts, verbal false starts, and off-script corrections for removal or review."
            checked={settings.detectIncorrectTakes}
            onChange={(checked) => onUpdateSettings({ detectIncorrectTakes: checked })}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#71717A] mr-1">Strictness:</span>
              {(
                [
                  { id: 'relaxed', label: 'Relaxed' },
                  { id: 'standard', label: 'Standard' },
                  { id: 'strict', label: 'Strict' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateSettings({ incorrectTakeStrictness: opt.id })}
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    settings.incorrectTakeStrictness === opt.id
                      ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#F4F4F5]'
                      : 'border-[#262A33] bg-[#0B0C0E] text-[#A1A1AA] hover:text-[#F4F4F5]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </ToggleRow>

          <ToggleRow
            id="toggle-script-match"
            title="Match spoken words with the original script"
            description="Compare transcribed speech against your uploaded script paragraphs to map each clip to its intended beat."
            checked={settings.matchSpokenWordsWithScript}
            onChange={(checked) => onUpdateSettings({ matchSpokenWordsWithScript: checked })}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#71717A] mr-1">Matching mode:</span>
              {(
                [
                  { id: 'semantic-meaning', label: 'Semantic Meaning (Allow minor ad-libs)' },
                  { id: 'exact-phrases', label: 'Exact Wording' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateSettings({ scriptMatchMode: opt.id })}
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    settings.scriptMatchMode === opt.id
                      ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#F4F4F5]'
                      : 'border-[#262A33] bg-[#0B0C0E] text-[#A1A1AA] hover:text-[#F4F4F5]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </ToggleRow>

          <ToggleRow
            id="toggle-long-pauses"
            title="Detect long pauses"
            description="Mark extended dead air and breathing gaps between sentences above your chosen silence threshold."
            checked={settings.detectLongPauses}
            onChange={(checked) => onUpdateSettings({ detectLongPauses: checked })}
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
              <label htmlFor="pause-threshold-slider" className="text-xs text-[#A1A1AA] shrink-0">
                Silence threshold:
              </label>
              <input
                id="pause-threshold-slider"
                type="range"
                min={0.5}
                max={3.0}
                step={0.1}
                value={settings.longPauseThresholdSeconds}
                onChange={(e) =>
                  onUpdateSettings({ longPauseThresholdSeconds: Number(e.target.value) })
                }
                className="w-full max-w-xs accent-[#38BDF8]"
              />
              <span className="font-mono text-xs font-semibold tabular-nums text-[#F4F4F5] shrink-0">
                {settings.longPauseThresholdSeconds.toFixed(1)}s
              </span>
            </div>
          </ToggleRow>

          <ToggleRow
            id="toggle-review-cuts"
            title="Allow users to review suggested cuts before export"
            description="Route ambiguous takes into the Review queue so you always approve final edits before rendering."
            checked={settings.allowReviewBeforeExport}
            onChange={(checked) => onUpdateSettings({ allowReviewBeforeExport: checked })}
          />
        </div>

        {/* Right: Built-in Open-Source Browser Pipeline */}
        <aside className="lg:col-span-5 flex flex-col gap-5">
          <div className="rounded-xl border border-[#262A33] bg-[#131519] p-5">
            <h2 className="text-sm font-semibold text-[#F4F4F5]">
              Built-in Browser Engine (Free &amp; Local)
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#A1A1AA]">
              Every stage below runs locally inside your browser tab with open-source WebAssembly
              and WebGPU—no Python installation or paid API required:
            </p>

            <div className="mt-4 divide-y divide-[#262A33]">
              <div className="py-3 first:pt-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-[#F4F4F5]">1. Speech-to-Text</span>
                  <span className="text-xs text-[#38BDF8]">Whisper ONNX (Worker)</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#A1A1AA]">
                  Extracts 16 kHz audio locally and transcribes spoken dialogue with timestamps
                  using quantized Whisper Tiny or Base cached in your browser.
                </p>
              </div>
              <div className="py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-[#F4F4F5]">2. Script Alignment</span>
                  <span className="text-xs text-[#10B981]">In-Browser Fuzzy Diff</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#A1A1AA]">
                  Compares spoken sentences against your pasted script beats to flag repeated
                  takes, fillers, off-script stumbles, and long pauses.
                </p>
              </div>
              <div className="py-3 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-[#F4F4F5]">3. MP4 Rendering</span>
                  <span className="text-xs text-[#F59E0B]">FFmpeg WebAssembly</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#A1A1AA]">
                  Trims only your approved segments, applies saved rotation, and exports a real
                  MP4 file locally—with FFmpeg script &amp; EDL fallback for multi-GB 4K footage.
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#262A33] bg-[#131519] p-5">
            <h3 className="text-sm font-semibold text-[#F4F4F5]">Active Rule Summary</h3>
            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex justify-between">
                <dt className="text-[#71717A]">Repeated dialogues</dt>
                <dd className="text-[#F4F4F5]">
                  {settings.detectRepeatedDialogues
                    ? `Enabled (${settings.repeatedDialogueSensitivity})`
                    : 'Disabled'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#71717A]">Incorrect takes</dt>
                <dd className="text-[#F4F4F5]">
                  {settings.detectIncorrectTakes
                    ? `Enabled (${settings.incorrectTakeStrictness})`
                    : 'Disabled'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#71717A]">Script matching</dt>
                <dd className="text-[#F4F4F5]">
                  {settings.matchSpokenWordsWithScript
                    ? settings.scriptMatchMode === 'exact-phrases'
                      ? 'Exact wording'
                      : 'Semantic meaning'
                    : 'Disabled'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#71717A]">Long pauses</dt>
                <dd className="font-mono tabular-nums text-[#F4F4F5]">
                  {settings.detectLongPauses
                    ? `> ${settings.longPauseThresholdSeconds.toFixed(1)}s`
                    : 'Disabled'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#71717A]">Manual review gate</dt>
                <dd className="text-[#F4F4F5]">
                  {settings.allowReviewBeforeExport ? 'Required' : 'Bypass'}
                </dd>
              </div>
            </dl>
          </div>
        </aside>
      </div>
    </div>
  );
}
