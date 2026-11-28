import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { clearedAt, CollisionTracker, editsFromText, findCollisions, type Editor } from '../server/collisions.ts';
import type { FloorInfo } from '../shared/events.ts';

const now = Date.parse('2026-10-24T05:00:00Z');
const at = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
const edit = (file: string, minAgo: number, name = 'Edit') =>
  JSON.stringify({
    type: 'assistant',
    timestamp: at(minAgo),
    message: { content: [{ type: 'tool_use', id: 'x', name, input: { file_path: file } }] },
  });
const editor = (dir: string, id: string, agent: string, lines: string[]): Editor => ({
  dir,
  id,
  agent,
  edits: editsFromText(lines.join('\n')),
});

describe('editsFromText', () => {
  it('Edit/Write만 뽑고 깨진 줄과 다른 도구는 건너뛴다', () => {
    const read = JSON.stringify({
      type: 'assistant',
      timestamp: at(1),
      message: { content: [{ type: 'tool_use', id: 'r', name: 'Read', input: { file_path: '/r.ts' } }] },
    });
    const edits = editsFromText(['{"type":"tool_use" broken', edit('/a.ts', 1), read, edit('/b.ts', 2, 'Write')].join('\n'));
    expect(edits.map((e) => e.path)).toEqual([path.resolve('/a.ts'), path.resolve('/b.ts')]);
  });
});

describe('findCollisions', () => {
  it('두 세션이 같은 파일을 고치면 충돌', () => {
    const list = findCollisions(
      [editor('p', 's1', 'main', [edit('/a.ts', 2)]), editor('q', 's2', 'main', [edit('/a.ts', 1)])],
      now,
    );
    expect(list).toHaveLength(1);
    expect(list[0].editors.map((e) => e.id)).toEqual(['s1', 's2']);
  });

  it('한 세션이 두 번 고친 건 충돌이 아니다', () => {
    expect(findCollisions([editor('p', 's1', 'main', [edit('/a.ts', 2), edit('/a.ts', 1)])], now)).toEqual([]);
  });

  it('창(10분) 밖의 수정은 무시한다', () => {
    const list = findCollisions(
      [editor('p', 's1', 'main', [edit('/a.ts', 30)]), editor('q', 's2', 'main', [edit('/a.ts', 1)])],
      now,
    );
    expect(list).toEqual([]);
  });

  it('한 세션의 서브에이전트 둘이 같은 파일을 고치면 충돌', () => {
    const list = findCollisions(
      [editor('p', 's1', 'toolu_a', [edit('/a.ts', 2)]), editor('p', 's1', 'toolu_b', [edit('/a.ts', 1)])],
      now,
    );
    expect(list).toHaveLength(1);
  });

  it('메인이 자기 서브에이전트가 고친 파일을 손보는 건 충돌이 아니다', () => {
    const list = findCollisions(
      [editor('p', 's1', 'toolu_a', [edit('/a.ts', 2)]), editor('p', 's1', 'main', [edit('/a.ts', 1)])],
      now,
    );
    expect(list).toEqual([]);
  });
});

// /clear로 시작한 세션 기록의 앞부분: 모드·첨부 줄 뒤에 메타 안내, 그다음 첫 사용자 줄이 /clear 명령이다
const opening = (ts: string, first: string) =>
  [
    JSON.stringify({ type: 'mode', mode: 'default' }),
    JSON.stringify({ type: 'attachment', cwd: '/w', timestamp: ts, attachment: { content: 'x'.repeat(300 * 1024) } }),
    JSON.stringify({ type: 'user', isMeta: true, timestamp: ts, message: { role: 'user', content: 'Caveat: local command' } }),
    JSON.stringify({ type: 'user', timestamp: ts, message: { role: 'user', content: first } }),
  ].join('\n');
const CLEAR = '<command-name>/clear</command-name>\n<command-message>clear</command-message>';

describe('clearedAt', () => {
  it('첫 사용자 줄이 /clear면 그 시각', () => {
    expect(clearedAt(opening(at(3), CLEAR))).toBe(now - 3 * 60_000);
  });

  it('다른 입력으로 시작했으면 null', () => {
    expect(clearedAt(opening(at(3), 'fix the login bug'))).toBeNull();
    const answer = JSON.stringify({ type: 'assistant', timestamp: at(3), message: { content: [{ type: 'text', text: CLEAR }] } });
    expect(clearedAt(answer)).toBeNull();
  });

  it('아직 첫 사용자 줄이 안 써졌으면 undefined', () => {
    expect(clearedAt(JSON.stringify({ type: 'mode', mode: 'default' }))).toBeUndefined();
  });
});

describe('findCollisions와 /clear', () => {
  // s2는 s1에서 /clear로 이어진 세션
  const follows = new Map([['p/s2', 'p/s1']]);

  it('/clear 앞뒤 세션이 같은 파일을 고친 건 충돌이 아니다', () => {
    const editors = [editor('p', 's1', 'main', [edit('/a.ts', 3)]), editor('p', 's2', 'main', [edit('/a.ts', 1)])];
    expect(findCollisions(editors, now)).toHaveLength(1);
    expect(findCollisions(editors, now, undefined, follows)).toEqual([]);
  });

  it('다른 세션도 고쳤으면 충돌이고, 앞 세션 대신 /clear 뒤 세션을 보여 준다', () => {
    const list = findCollisions(
      [
        editor('p', 's1', 'main', [edit('/a.ts', 3)]),
        editor('q', 'd1', 'main', [edit('/a.ts', 2)]),
        editor('p', 's2', 'main', [edit('/a.ts', 1)]),
      ],
      now,
      undefined,
      follows,
    );
    expect(list).toHaveLength(1);
    expect(list[0].editors.map((e) => e.id)).toEqual(['d1', 's2']);
  });

  it('/clear 뒤 세션이 안 고쳤으면 앞 세션과 다른 세션의 충돌은 그대로', () => {
    const list = findCollisions(
      [editor('p', 's1', 'main', [edit('/a.ts', 3)]), editor('q', 'd1', 'main', [edit('/a.ts', 2)])],
      now,
      undefined,
      follows,
    );
    expect(list[0].editors.map((e) => e.id)).toEqual(['s1', 'd1']);
  });
});

describe('CollisionTracker와 /clear', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'panoptes-clear-'));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (id: string) => path.join(root, `${id}.jsonl`);
  const live = Date.now();
  const iso = (msAgo: number) => new Date(live - msAgo).toISOString();
  const editLine = (msAgo: number) =>
    JSON.stringify({
      type: 'assistant',
      timestamp: iso(msAgo),
      message: { content: [{ type: 'tool_use', id: `e${msAgo}`, name: 'Edit', input: { file_path: '/w/a.ts' } }] },
    });

  /** old에서 고치고, 2분 전에 new를 시작해 다시 고친다. new의 첫 입력이 first. */
  function floorWith(first: string): FloorInfo {
    const clearMs = 2 * 60_000;
    fs.writeFileSync(file('old'), editLine(3 * 60_000) + '\n');
    // /clear 하면 앞 세션 기록에 마지막 줄이 0.3초쯤 늦게 붙는다
    const oldMtime = (live - clearMs + 300) / 1000;
    fs.utimesSync(file('old'), oldMtime, oldMtime);
    fs.writeFileSync(file('new'), `${opening(iso(clearMs), first)}\n${editLine(60_000)}\n`);
    const stat = (id: string) => fs.statSync(file(id));
    return {
      dir: 'p',
      name: 'w',
      cwd: '/w',
      mtime: stat('new').mtimeMs,
      sessions: ['new', 'old'].map((id) => ({ id, title: id, mtime: stat(id).mtimeMs, size: stat(id).size })),
    };
  }

  it('/clear로 이어진 세션끼리는 경고하지 않는다', () => {
    const tracker = new CollisionTracker((_dir, id) => file(id));
    expect(tracker.update([floorWith(CLEAR)], live)).toEqual([]);
  });

  it('/clear가 아니라 따로 연 세션이면 경고한다', () => {
    const tracker = new CollisionTracker((_dir, id) => file(id));
    expect(tracker.update([floorWith('fix the login bug')], live)).toHaveLength(1);
  });

  it('/clear 직후에 옆 세션이 기록했어도 바로 앞 세션을 고른다', () => {
    const f = floorWith(CLEAR);
    // 같은 층의 다른 세션이 /clear 2초 뒤에 한 줄 쓰고 멈췄다. 이 세션은 a.ts를 고치지 않았다.
    fs.writeFileSync(file('side'), JSON.stringify({ type: 'user', timestamp: iso(2 * 60_000 - 2000), message: { content: 'hi' } }) + '\n');
    const sideMtime = (live - 2 * 60_000 + 2000) / 1000;
    fs.utimesSync(file('side'), sideMtime, sideMtime);
    const st = fs.statSync(file('side'));
    f.sessions.push({ id: 'side', title: 'side', mtime: st.mtimeMs, size: st.size });
    const tracker = new CollisionTracker((_dir, id) => file(id));
    expect(tracker.update([f], live)).toEqual([]);
  });
});
