import { open, readFile, rm } from "node:fs/promises";
import { extractText, getDocumentProxy } from "unpdf";

/** Characters or bytes per answer. Base64 adds a third, and clients such as AgentSync keep at most 1 MB. */
export const TEXT_CHUNK = 100_000;
export const BYTE_CHUNK = 600_000;
const KEEP_MS = 30 * 60_000;

export type InlineFormat = "text" | "base64";
type SavedFile = { savedTo: string; bytes: number; mimeType: string | null };

async function readText({ savedTo }: SavedFile) {
  const data = await readFile(savedTo);
  if (data.subarray(0, 1024).includes("%PDF-")) {
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(data)), { mergePages: true });
    if (!text.trim()) throw new Error("This PDF has no text, so it is probably scanned. Ask for it with inline: base64.");
    return text;
  }
  if (data.includes(0)) throw new Error("This file isn't text or a PDF. Ask for it with inline: base64.");
  return data.toString("utf8");
}

/** One chunk of a saved file for the tool's answer. `nextOffset` is where the next one starts, or null at the end. */
export async function readInline(file: SavedFile, format: InlineFormat, offset = 0) {
  if (format === "text") {
    const text = await readText(file);
    const end = offset + TEXT_CHUNK;
    return { encoding: format, content: text.slice(offset, end), totalChars: text.length, nextOffset: end < text.length ? end : null };
  }
  const handle = await open(file.savedTo);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(BYTE_CHUNK), 0, BYTE_CHUNK, offset);
    const end = offset + bytesRead;
    return { encoding: format, content: buffer.subarray(0, bytesRead).toString("base64"), nextOffset: end < file.bytes ? end : null };
  } finally {
    await handle.close();
  }
}

/** Keeps downloads for half an hour, so reading a file in chunks fetches it from IS only once. */
export function createDownloadCache<T extends SavedFile>() {
  const entries = new Map<string, { file: T; at: number }>();
  return async (key: string, offset: number, download: () => Promise<T>) => {
    for (const [old, { file, at }] of entries) {
      if (Date.now() - at < KEEP_MS) continue;
      entries.delete(old);
      await rm(file.savedTo, { force: true });
    }
    const cached = offset > 0 ? entries.get(key) : undefined;
    if (cached) return cached.file;
    const file = await download();
    entries.set(key, { file, at: Date.now() });
    return file;
  };
}
