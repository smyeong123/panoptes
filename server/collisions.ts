import fs from 'node:fs';
import path from 'node:path';
import type { Collision, FloorInfo } from '../shared/events.ts';
import { patchFiles } from './parseCodex.ts';

// 같은 파일을 둘 이상이 고치고 있으면 알린다. agent-tail의 Hub.recomputeConflicts를
// 한 대짜리로 옮긴 것: git 상태 대신 세션 기록의 Edit/Write 경로를 본다.

export const COLLISION_WINDOW_MS = 10 * 60_000;
const TAIL_BYTES = 256 * 1024;
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const CLEAR_MARK = '<command-name>/clear</command-name>';
// 첫 사용자 줄은 큰 첨부(CLAUDE.md, 스킬 목록 등) 뒤에 온다. 보통 200KB 안팎이고 더 뒤일 수도 있다.
const OPENING_BYTES = 1024 * 1024;
// /clear를 하면 앞 세션 기록에 마지막 줄이 조금 늦게(0.3초쯤) 붙는다
const CLEAR_SLACK_MS = 5000;

/**
 * 세션 기록 앞부분의 온전한 줄들에서 첫 사용자 입력을 찾는다.
 * 그게 /clear면 그 시각, 다른 입력이나 답이 먼저 나오면 null, 아직 없으면 undefined.
 * /clear는 새 세션 파일을 만들고 그 첫 사용자 줄에 명령을 남긴다.
 */
export function clearedAt(lines: string): number | null | undefined {
  for (const line of lines.split('\n')) {
    if (!line.includes('"user"') && !line.includes('"assistant"')) continue;
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o?.type === 'assistant') return null;
    if (o?.type !== 'user' || o.isMeta) continue;
    return line.includes(CLEAR_MARK) ? Date.parse(o.timestamp) || null : null;
  }
  return undefined;
}

export interface Edit {
  path: string;
  ts: number;
}

/**
 * jsonl 조각에서 파일 수정을 뽑는다: Claude의 Edit/Write tool_use, Codex의 apply_patch.
 * 잘린 첫 줄 같은 깨진 줄은 건너뛴다. Codex 패치의 상대 경로는 cwd 기준.
 */
export function editsFromText(text: string, cwd = ''): Edit[] {
  const out: Edit[] = [];
  for (const line of text.split('\n')) {
    const patch = line.includes('*** Begin Patch');
    if (!patch && !line.includes('"tool_use"')) continue;
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (patch && o?.type === 'response_item') {
      const p = o.payload ?? {};
      const body = typeof p.input === 'string' ? p.input : String(p.arguments ?? '');
      const ts = Date.parse(o.timestamp) || 0;
      for (const f of patchFiles(body.replace(/\\n/g, '\n'))) out.push({ path: path.resolve(cwd, f), ts });
      continue;
    }
    if (o?.type !== 'assistant' || !Array.isArray(o.message?.content)) continue;
    const ts = Date.parse(o.timestamp) || 0;
    for (const c of o.message.content) {
      if (c?.type !== 'tool_use' || !EDIT_TOOLS.has(c.name)) continue;
      const p = c.input?.file_path ?? c.input?.notebook_path;
      if (typeof p === 'string' && p) out.push({ path: path.resolve(p), ts });
    }
  }
  return out;
}

export interface Editor {
  dir: string;
  id: string;
  agent: string;
  edits: Edit[];
}

/**
 * 창 안에서 같은 경로를 고친 편집자를 묶는다. 다른 세션끼리, 또는 한 세션의 서로 다른
 * 서브에이전트끼리(병렬 작업)를 충돌로 본다. 메인이 자기 서브에이전트 결과를 손보는 건 뺀다.
 */
export function findCollisions(
  editors: Editor[],
  now: number,
  windowMs = COLLISION_WINDOW_MS,
  follows: ReadonlyMap<string, string> = new Map(),
): Collision[] {
  // /clear로 이어진 세션들(follows: 뒤 세션 → 앞 세션)은 한 편집자로 본다
  const lineage = (key: string) => {
    const seen = new Set<string>();
    while (follows.has(key) && !seen.has(key)) {
      seen.add(key);
      key = follows.get(key)!;
    }
    return key;
  };
  const byPath = new Map<string, Collision['editors']>();
  for (const e of editors) {
    const latest = new Map<string, number>();
    for (const ed of e.edits) {
      if (now - ed.ts > windowMs) continue;
      latest.set(ed.path, Math.max(latest.get(ed.path) ?? 0, ed.ts));
    }
    for (const [p, ts] of latest) {
      const list = byPath.get(p) ?? [];
      list.push({ dir: e.dir, id: e.id, agent: e.agent, ts });
      byPath.set(p, list);
    }
  }
  const out: Collision[] = [];
  for (const [p, all] of byPath) {
    // 한 줄기에서는 가장 나중에 고친 세션만 남긴다. 앞 세션이 고친 파일을 /clear 뒤에 다시 고치는 건 충돌이 아니다.
    const newest = new Map<string, { key: string; ts: number }>();
    for (const x of all) {
      const key = `${x.dir}/${x.id}`;
      const root = lineage(key);
      const cur = newest.get(root);
      if (!cur || x.ts > cur.ts) newest.set(root, { key, ts: x.ts });
    }
    const list = all.filter((x) => newest.get(lineage(`${x.dir}/${x.id}`))?.key === `${x.dir}/${x.id}`);
    const sessions = new Set(list.map((x) => `${x.dir}/${x.id}`));
    const subsBySession = new Map<string, number>();
    for (const x of list) {
      if (x.agent === 'main') continue;
      const k = `${x.dir}/${x.id}`;
      subsBySession.set(k, (subsBySession.get(k) ?? 0) + 1);
    }
    if (sessions.size < 2 && ![...subsBySession.values()].some((n) => n > 1)) continue;
    out.push({ path: p, editors: list.sort((a, b) => a.ts - b.ts) });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

interface Cached {
  mtime: number;
  agent: string;
  edits: Edit[];
}

function readRange(file: string, start: number, end: number): Buffer {
  const buf = Buffer.alloc(Math.max(0, end - start));
  const fd = fs.openSync(file, 'r');
  try {
    let read = 0;
    while (read < buf.length) {
      const n = fs.readSync(fd, buf, read, buf.length - read, start + read);
      if (n <= 0) break;
      read += n;
    }
    return buf.subarray(0, read);
  } finally {
    fs.closeSync(fd);
  }
}

function readTail(file: string, size: number): string {
  return readRange(file, Math.max(0, size - TAIL_BYTES), size).toString('utf8');
}

interface Opening {
  /** 앞에서부터 읽은 바이트 */
  scanned: number;
  /** /clear로 시작한 시각, 아니면 null, 아직 모르면 undefined */
  at: number | null | undefined;
}

/** 최근 세션(본 기록 + 서브에이전트)의 꼬리를 mtime이 바뀔 때만 다시 읽는다. */
export class CollisionTracker {
  private cache = new Map<string, Cached>();
  private openings = new Map<string, Opening>();

  constructor(private sessionFile: (dir: string, id: string) => string) {}

  private load(file: string, agent: () => string, now: number, cwd = ''): Cached | null {
    let st: fs.Stats;
    try {
      st = fs.statSync(file);
    } catch {
      this.cache.delete(file);
      return null;
    }
    if (now - st.mtimeMs > COLLISION_WINDOW_MS) return null;
    const hit = this.cache.get(file);
    if (hit && hit.mtime === st.mtimeMs) return hit;
    let edits: Edit[] = [];
    try {
      edits = editsFromText(readTail(file, st.size), cwd);
    } catch {
      // 읽다 사라진 파일은 다음 번에
    }
    // meta.json이 늦게 생기면 agent:<id>로 잡아 둔 키를 다시 확인한다
    const c = { mtime: st.mtimeMs, agent: hit && !hit.agent.startsWith('agent:') ? hit.agent : agent(), edits };
    this.cache.set(file, c);
    return c;
  }

  /** 본 기록이 /clear로 시작했으면 그 시각. 앞부분을 새로 써진 만큼만 이어서 읽는다. */
  private clearStart(file: string, size: number): number | null {
    let o = this.openings.get(file);
    if (!o) this.openings.set(file, (o = { scanned: 0, at: undefined }));
    // 줄어든 파일은 새로 쓰인 것으로 보고 처음부터 다시 읽는다
    if (size < o.scanned) Object.assign(o, { scanned: 0, at: undefined });
    const end = Math.min(size, OPENING_BYTES);
    if (o.at === undefined && o.scanned < end) {
      try {
        const buf = readRange(file, o.scanned, end);
        const cut = buf.lastIndexOf(0x0a);
        if (cut >= 0) {
          o.at = clearedAt(buf.subarray(0, cut).toString('utf8'));
          o.scanned += cut + 1;
        }
      } catch {
        // 읽다 사라진 파일은 다음 번에
      }
      // 이만큼 읽어도 첫 사용자 줄이 없으면 더 찾지 않는다
      if (o.at === undefined && end === OPENING_BYTES) o.at = null;
    }
    return o.at ?? null;
  }

  /**
   * /clear로 시작한 세션 → 그 바로 앞 세션. 기록에는 앞 세션을 가리키는 값이 없어서 시각으로 짝을 찾는다.
   * 앞 세션은 /clear 직후에 마지막 줄이 붙으므로, 같은 층에서 /clear 뒤 5초 안까지 기록된 세션 중
   * 마지막 기록이 /clear 시각에 가장 가까운 것을 고른다. 그래야 옆에서 돌던 세션이나 동시에 한 /clear와 헷갈리지 않는다.
   */
  private follows(floors: FloorInfo[], now: number): Map<string, string> {
    const out = new Map<string, string>();
    for (const f of floors) {
      const claude = f.sessions.filter((s) => s.source !== 'codex');
      for (const s of claude) {
        if (now - s.mtime > COLLISION_WINDOW_MS) continue;
        const main = this.sessionFile(f.dir, s.id);
        const at = this.clearStart(main, s.size);
        if (at === null) continue;
        let prev: (typeof claude)[number] | undefined;
        for (const o of claude) {
          if (o === s || o.mtime > at + CLEAR_SLACK_MS) continue;
          if (!prev || Math.abs(o.mtime - at) < Math.abs(prev.mtime - at)) prev = o;
        }
        if (prev) out.set(`${f.dir}/${s.id}`, `${f.dir}/${prev.id}`);
      }
    }
    return out;
  }

  update(floors: FloorInfo[], now = Date.now()): Collision[] {
    const editors: Editor[] = [];
    const seen = new Set<string>();
    const follows = this.follows(floors, now);
    for (const f of floors) {
      for (const s of f.sessions) {
        if (now - s.mtime > COLLISION_WINDOW_MS) continue;
        const main = this.sessionFile(f.dir, s.id);
        seen.add(main);
        const m = this.load(main, () => 'main', now, f.cwd);
        if (m?.edits.length) editors.push({ dir: f.dir, id: s.id, agent: 'main', edits: m.edits });

        const subDir = path.join(path.dirname(main), s.id, 'subagents');
        let names: string[] = [];
        try {
          names = fs.readdirSync(subDir).filter((n) => n.endsWith('.jsonl'));
        } catch {
          // 서브에이전트가 없는 세션
        }
        for (const n of names) {
          const file = path.join(subDir, n);
          seen.add(file);
          const c = this.load(file, () => subagentKey(file, n), now);
          if (c?.edits.length) editors.push({ dir: f.dir, id: s.id, agent: c.agent, edits: c.edits });
        }
      }
    }
    for (const k of this.cache.keys()) if (!seen.has(k)) this.cache.delete(k);
    for (const k of this.openings.keys()) if (!seen.has(k)) this.openings.delete(k);
    return findCollisions(editors, now, COLLISION_WINDOW_MS, follows);
  }
}

/** 화면의 서브에이전트 키와 같게: meta.json의 toolUseId, 없으면 agent:<id> */
function subagentKey(file: string, name: string): string {
  try {
    const meta = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8'));
    if (meta?.toolUseId) return String(meta.toolUseId);
  } catch {
    // meta가 아직 없을 수 있음
  }
  return `agent:${name.replace(/^agent-/, '').replace(/\.jsonl$/, '')}`;
}
