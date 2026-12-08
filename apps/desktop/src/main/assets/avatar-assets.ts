import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inspectVrm, maxAvatarBytes } from "../../../../../packages/avatar/vrm-input";

const hash = (bytes: ArrayBuffer) => createHash("sha256").update(new Uint8Array(bytes)).digest("hex");
const digestPattern = /^[a-f0-9]{64}$/;

function atomicWrite(path: string, data: string | Uint8Array) {
  const pending = path + "." + randomUUID() + ".pending";
  try {
    writeFileSync(pending, data, { flag:"wx" });
    renameSync(pending, path);
  } finally {
    rmSync(pending, { force: true });
  }
}

export function readCandidate(path: string): ArrayBuffer {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > maxAvatarBytes) throw new Error("Choose a VRM file up to 25 MB.");
  const bytes = new Uint8Array(readFileSync(path)).buffer;
  inspectVrm(bytes);
  return bytes;
}

export class AvatarAssets {
  // Only the latest picker result per character can be activated. Staged bytes are
  // transient and promptly released on replace, discard, clear, or timeout.
  private pending = new Map<string, { token: string; bytes: ArrayBuffer; expires: number }>();

  constructor(private readonly root: string, private readonly now = () => Date.now()) {}

  private selection(id: string) {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) throw new Error("Invalid character.");
    return join(this.root, id + ".selection");
  }

  load(id: string) {
    const selection = this.selection(id);
    if (!existsSync(selection)) {
      const legacy = join(this.root, id + ".vrm");
      return existsSync(legacy) ? readCandidate(legacy) : null;
    }
    const sha = readFileSync(selection, "utf8");
    if (sha === "builtin") return null;
    if (!digestPattern.test(sha)) throw new Error("Saved avatar selection is invalid.");
    const bytes = readCandidate(join(this.root, "objects", sha + ".vrm"));
    if (hash(bytes) !== sha) throw new Error("Saved avatar file failed its integrity check.");
    return bytes;
  }

  stage(id: string, bytes: ArrayBuffer) {
    this.selection(id);
    inspectVrm(bytes);
    for (const [key, value] of this.pending) if (this.now() >= value.expires) this.pending.delete(key);
    if (!this.pending.has(id) && this.pending.size >= 2) throw new Error("Too many pending avatar imports.");
    const token = randomUUID();
    this.pending.set(id, { token, bytes, expires: this.now() + 120000 });
    const expiry = setTimeout(() => this.discard(id, token), 120000);
    expiry.unref();
    return token;
  }

  discard(id: string, token: string) {
    if (this.pending.get(id)?.token === token) this.pending.delete(id);
  }

  commit(id: string, token: string) {
    const selection = this.selection(id);
    const candidate = this.pending.get(id);
    if (!candidate || candidate.token !== token || candidate.expires <= this.now()) throw new Error("Avatar preview expired. Choose the file again.");
    const sha = hash(candidate.bytes);
    const objects = join(this.root, "objects");
    mkdirSync(objects, { recursive: true });
    const path = join(objects, sha + ".vrm");
    // Replacing a corrupt object is safe only with bytes verified against its name.
    if (!existsSync(path) || hash(readCandidateOrEmpty(path)) !== sha) {
      atomicWrite(path, new Uint8Array(candidate.bytes));
    }
    atomicWrite(selection, sha);
    this.pending.delete(id);
  }

  clear(id: string) {
    const selection = this.selection(id);
    mkdirSync(this.root, { recursive: true });
    // The old asset and any legacy data remain recoverable. The pointer is atomic.
    atomicWrite(selection, "builtin");
    this.pending.delete(id);
  }
}

function readCandidateOrEmpty(path: string): ArrayBuffer {
  try { return readCandidate(path); } catch { return new ArrayBuffer(0); }
}
