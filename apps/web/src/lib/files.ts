import type { Attachment } from './types';

export const attachmentUrl = (a: { id: string }, variant: 'thumb' | 'preview' | 'original') =>
  `/api/attachments/${a.id}/${variant}`;

export function formatSize(bytes: number): string {
  if (bytes === 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/**
 * Plan 6.4: the share sheet offers «In Fotos sichern» on iOS; elsewhere the original
 * is downloaded. Web apps cannot save to the gallery on their own.
 */
export async function savePhoto(a: Attachment) {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.maxTouchPoints > 2;
  if (ios && 'canShare' in navigator) {
    const res = await fetch(attachmentUrl(a, 'original'));
    if (!res.ok) throw new Error('Das Foto konnte nicht geladen werden.');
    const file = new File([await res.blob()], a.name, { type: a.mime });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        // Too slow after the tap for the browser: fall back to the download
      }
    }
  }
  const link = document.createElement('a');
  link.href = attachmentUrl(a, 'original');
  link.download = a.name;
  link.click();
}

/** Upload with progress, which fetch does not offer. */
export function upload<T = Attachment>(
  method: 'POST' | 'PUT',
  url: string,
  file: File,
  onProgress: (share: number) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    xhr.setRequestHeader('x-fwzug', '1');
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => onProgress(e.loaded / e.total);
    xhr.onerror = () => reject(new Error('Hochladen unterbrochen. Bist du online?'));
    xhr.onload = () => {
      const body = xhr.response as (T & { error?: string }) | null;
      if (xhr.status === 200 && body) resolve(body);
      else if (xhr.status === 413 && !body) reject(new Error('Die Datei ist zu gross.'));
      else reject(new Error(body?.error ?? `Fehler ${xhr.status}`));
    };
    const data = new FormData();
    data.append('file', file);
    xhr.send(data);
  });
}
