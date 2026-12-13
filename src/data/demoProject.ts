import type { EditingSettings, ExportConfig, Project } from '../types/project';

export const DEMO_STUDIO_FRAME_URL =
  '/src/assets/images/demo_creator_studio_frame_1796666599688.jpg';

export const DEFAULT_EDITING_SETTINGS: EditingSettings = {
  detectRepeatedDialogues: true,
  repeatedDialogueSensitivity: 'balanced',
  detectIncorrectTakes: true,
  incorrectTakeStrictness: 'standard',
  matchSpokenWordsWithScript: true,
  scriptMatchMode: 'semantic-meaning',
  detectLongPauses: true,
  longPauseThresholdSeconds: 1.2,
  allowReviewBeforeExport: true,
};

export function createDefaultExportConfig(outputFileName = 'scriptcut-edit'): ExportConfig {
  return {
    format: 'mp4',
    resolution: '1080p',
    frameRate: 'source',
    codec: 'h264',
    qualityPreset: 'high',
    normalizeAudio: true,
    includeReviewSegments: false,
    outputFileName,
  };
}

export function createDemoProject(): Project {
  const now = new Date().toISOString();

  const demoScript = [
    'If your YouTube videos look flat even with a great camera, the problem is almost never your lens—it is how you place your key light.',
    'Today I am going to walk through a simple two-light desk setup you can build in ten minutes inside a small bedroom or home office.',
    'First, move your main key light 45 degrees off camera and raise it slightly above eye level so shadows fall naturally across the far side of your face.',
    'Second, drop your background brightness by two stops and add one small warm accent lamp behind you to separate your shoulders from the wall.',
    'Finally, lock your white balance manually at 5600 Kelvin so your skin tones stay consistent from the first take to the final export.',
  ].join('\n\n');

  return {
    id: 'demo-studio-lighting',
    title: 'Two-Light YouTube Desk Setup (Demo Project)',
    notes:
      'Sample project with clearly labeled demo segments so you can test timeline playback, Keep-only cut preview, manual segment editing, and FFmpeg/EDL export before uploading your own video.',
    isDemo: true,
    createdAt: now,
    updatedAt: now,
    script: {
      content: demoScript,
      fileName: 'two-light-desk-setup-script.txt',
      updatedAt: now,
    },
    videoMeta: {
      fileName: 'A_ROLL_lighting_tutorial_raw.mp4',
      fileSizeBytes: 648_200_000,
      mimeType: 'video/mp4',
      durationSeconds: 108,
      width: 3840,
      height: 2160,
      isDemoSample: true,
      demoPreviewImage: DEMO_STUDIO_FRAME_URL,
      addedAt: now,
    },
    videoRotation: 0,
    settings: { ...DEFAULT_EDITING_SETTINGS },
    segments: [
      {
        id: 'demo_seg_1',
        startTime: 0,
        endTime: 6.5,
        text: '[Mic check, adjusting chair and clearing throat before camera roll]',
        status: 'remove',
        reason: 'Pre-roll silence and mic check (Demo sample)',
        scriptLineIndex: null,
        source: 'demo',
      },
      {
        id: 'demo_seg_2',
        startTime: 6.5,
        endTime: 14.2,
        text: 'If your YouTube videos look flat even with a great camera, the problem is almost never your lens—uh, wait, let me say that cleaner.',
        status: 'remove',
        reason: 'Incomplete first take (Demo sample)',
        scriptLineIndex: 0,
        source: 'demo',
      },
      {
        id: 'demo_seg_3',
        startTime: 14.2,
        endTime: 24.8,
        text: 'If your YouTube videos look flat even with a great camera, the problem is almost never your lens—it is how you place your key light.',
        status: 'keep',
        reason: 'Clean delivery matching opening hook',
        scriptLineIndex: 0,
        source: 'demo',
      },
      {
        id: 'demo_seg_4',
        startTime: 24.8,
        endTime: 35.4,
        text: 'Today I am going to walk through a simple two-light desk setup you can build in ten minutes inside a small bedroom or home office.',
        status: 'keep',
        reason: 'Matches script paragraph 2',
        scriptLineIndex: 1,
        source: 'demo',
      },
      {
        id: 'demo_seg_5',
        startTime: 35.4,
        endTime: 40.0,
        text: '[4.6s pause while checking script notes on monitor]',
        status: 'remove',
        reason: 'Long pause over 1.2s threshold (Demo sample)',
        scriptLineIndex: null,
        source: 'demo',
      },
      {
        id: 'demo_seg_6',
        startTime: 40.0,
        endTime: 53.5,
        text: 'First, move your main key light 45 degrees off camera and raise it slightly above eye level so shadows fall naturally across the far side of your face.',
        status: 'keep',
        reason: 'Clean delivery matching paragraph 3',
        scriptLineIndex: 2,
        source: 'demo',
      },
      {
        id: 'demo_seg_7',
        startTime: 53.5,
        endTime: 65.0,
        text: 'First, position your key light at 45 degrees and angle it downward a bit so you get natural shadow depth on the opposite cheek.',
        status: 'review',
        reason: 'Alternate ad-lib phrasing — compare with previous take',
        scriptLineIndex: 2,
        source: 'demo',
      },
      {
        id: 'demo_seg_8',
        startTime: 65.0,
        endTime: 78.6,
        text: 'Second, drop your background brightness by two stops and add one small warm accent lamp behind you to separate your shoulders from the wall.',
        status: 'keep',
        reason: 'Matches script paragraph 4',
        scriptLineIndex: 3,
        source: 'demo',
      },
      {
        id: 'demo_seg_9',
        startTime: 78.6,
        endTime: 86.4,
        text: 'Finally, lock your white balance manually at 5600—sorry, 5600 Kelvin—let me redo the ending line.',
        status: 'remove',
        reason: 'Stumbled closing sentence (Demo sample)',
        scriptLineIndex: 4,
        source: 'demo',
      },
      {
        id: 'demo_seg_10',
        startTime: 86.4,
        endTime: 99.2,
        text: 'Finally, lock your white balance manually at 5600 Kelvin so your skin tones stay consistent from the first take to the final export.',
        status: 'keep',
        reason: 'Clean final take matching paragraph 5',
        scriptLineIndex: 4,
        source: 'demo',
      },
      {
        id: 'demo_seg_11',
        startTime: 99.2,
        endTime: 108.0,
        text: '[Reaching over desk to stop camera recording]',
        status: 'remove',
        reason: 'Post-roll movement (Demo sample)',
        scriptLineIndex: null,
        source: 'demo',
      },
    ],
    exportConfig: createDefaultExportConfig('two-light-youtube-desk-setup-edited'),
  };
}
