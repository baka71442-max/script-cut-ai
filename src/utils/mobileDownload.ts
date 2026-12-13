import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIndex = result.indexOf(',');
      if (commaIndex === -1) {
        reject(new Error('Failed to encode file for Android save.'));
        return;
      }
      resolve(result.slice(commaIndex + 1));
    };
    reader.onerror = () => reject(new Error('Could not read file data for Android save.'));
    reader.readAsDataURL(blob);
  });
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, '_');
}

/**
 * Saves a binary Blob (e.g. rendered MP4) cleanly on both Desktop/Mobile Web browsers
 * AND inside the native Capacitor Android APK (using Filesystem + native Android Share sheet).
 */
export async function saveBlobFile(
  blob: Blob,
  fileName: string,
  existingObjectUrl?: string
): Promise<{ savedToNative: boolean; nativePath?: string }> {
  if (Capacitor.isNativePlatform()) {
    const safeName = sanitizeFileName(fileName);
    const base64Data = await blobToBase64(blob);

    // Save into app cache so Share works cleanly across Android 10-15 without legacy storage prompts
    const written = await Filesystem.writeFile({
      path: `ScriptCutAI/${safeName}`,
      data: base64Data,
      directory: Directory.Cache,
      recursive: true,
    });

    await Share.share({
      title: safeName,
      text: `Exported from ScriptCut AI (${safeName})`,
      url: written.uri,
      dialogTitle: 'Save or Share Exported Video',
    });

    return { savedToNative: true, nativePath: written.uri };
  }

  // Standard Web browser download
  const url = existingObjectUrl || URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (!existingObjectUrl) {
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  return { savedToNative: false };
}

/**
 * Saves a UTF-8 text deliverable (.sh, .edl, .json) cleanly on Web and native Android APK.
 */
export async function saveTextFile(
  fileName: string,
  content: string,
  mimeType: string
): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const safeName = sanitizeFileName(fileName);
    const written = await Filesystem.writeFile({
      path: `ScriptCutAI/${safeName}`,
      data: content,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
      recursive: true,
    });

    await Share.share({
      title: safeName,
      url: written.uri,
      dialogTitle: `Save or Share ${safeName}`,
    });
    return;
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
