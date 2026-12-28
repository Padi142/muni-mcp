import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BYTE_CHUNK, createDownloadCache, readInline, TEXT_CHUNK } from "./inline-file.js";

async function save(data: Buffer) {
  const savedTo = join(await mkdtemp(join(tmpdir(), "muni-inline-")), "file");
  await writeFile(savedTo, data);
  return { savedTo, bytes: data.length, mimeType: null };
}

test("base64 chunks join back into the original file", async () => {
  const data = Buffer.from(Array.from({ length: BYTE_CHUNK * 2 + 5 }, (_, i) => i % 251));
  const file = await save(data);
  const parts: Buffer[] = [];
  for (let offset: number | null = 0; offset !== null;) {
    const chunk = await readInline(file, "base64", offset);
    parts.push(Buffer.from(chunk.content, "base64"));
    offset = chunk.nextOffset;
  }
  assert.equal(parts.length, 3);
  assert.ok(Buffer.concat(parts).equals(data));
});

test("text continues at nextOffset, and binary files are refused as text", async () => {
  const file = await save(Buffer.from("ř".repeat(TEXT_CHUNK + 1)));
  const first = await readInline(file, "text");
  assert.equal(first.nextOffset, TEXT_CHUNK);
  assert.deepEqual(await readInline(file, "text", TEXT_CHUNK), { encoding: "text", content: "ř", totalChars: TEXT_CHUNK + 1, nextOffset: null });
  await assert.rejects(readInline(await save(Buffer.from([1, 0, 2])), "text"), /base64/);
});

test("later chunks reuse the download, and a new read fetches it again", async () => {
  const cached = createDownloadCache();
  let downloads = 0;
  const download = () => (downloads++, save(Buffer.from("x")));
  await cached("a", 0, download);
  await cached("a", 5, download);
  assert.equal(downloads, 1);
  await cached("a", 0, download);
  assert.equal(downloads, 2);
});
