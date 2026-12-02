import type { OfficeEvent, Room, SessionSource } from '../../shared/events.ts';

// 활동 기록: 지금 보는 세션이 한 일(도구 호출, 사용자 요청)을 최신순으로 쌓는다.
// 사무실 상태 기계와 따로 두어 node 테스트에서 바로 돌린다.

export const ACTIVITY_MAX = 80;

export interface ToolEntry {
  kind: 'tool';
  id: string;
  /** 에이전트 키('main' 또는 서브에이전트 키) */
  agent: string;
  /** 누가 했는지: 'Claude', 'Codex' 또는 서브에이전트 종류 그대로(Explore, feature-dev:code-reviewer…) */
  who: string;
  sub: boolean;
  name: string;
  room: Room;
  label: string;
  /** Agent/Task 호출이면 불려 온 서브에이전트 종류 */
  target?: string;
  start: number;
  end?: number;
  error?: boolean;
  errText?: string;
}

export interface PromptEntry {
  kind: 'prompt';
  id: string;
  text: string;
  start: number;
}

export type ActivityEntry = ToolEntry | PromptEntry;

export class ActivityLog {
  /** 최신이 앞 */
  entries: ActivityEntry[] = [];
  /** 바뀔 때마다 1씩 오른다. 화면은 이 값이 바뀌었을 때만 다시 그린다. */
  version = 0;
  private mainName = 'Claude';
  // 서브에이전트 키(spawn tool_use id) → 종류, 팀메이트 기록 파일 키 → spawn id
  private types = new Map<string, string>();
  private aliases = new Map<string, string>();
  private byId = new Map<string, ToolEntry>();
  private seq = 0;

  reset(source: SessionSource = 'claude') {
    this.entries = [];
    this.types.clear();
    this.aliases.clear();
    this.byId.clear();
    this.mainName = source === 'codex' ? 'Codex' : 'Claude';
    this.version++;
  }

  private whoOf(agent: string): { who: string; sub: boolean } {
    if (agent === 'main') return { who: this.mainName, sub: false };
    const key = this.aliases.get(agent) ?? agent;
    return { who: this.types.get(key) ?? 'Agent', sub: true };
  }

  private push(e: ActivityEntry) {
    this.entries.unshift(e);
    while (this.entries.length > ACTIVITY_MAX) {
      const old = this.entries.pop()!;
      if (old.kind === 'tool') this.byId.delete(old.id);
    }
    this.version++;
  }

  apply(ev: OfficeEvent) {
    switch (ev.k) {
      case 'spawn': {
        // 종류는 자르지 않고 둔다. 캐릭터와 같은 옷 색이 나오려면 lookFor에 같은 값을 넘겨야 한다.
        const type = ev.subagentType;
        this.types.set(ev.toolUseId, type);
        const e = this.byId.get(ev.toolUseId);
        if (e) {
          e.target = type;
          e.label = ev.description;
        }
        // spawn보다 먼저 읽힌 서브에이전트 호출에도 종류를 붙인다
        this.retag(ev.toolUseId, ev.toolUseId);
        this.version++;
        return;
      }
      case 'teammate': {
        const fileKey = `agent:${ev.agentId}`;
        this.aliases.set(fileKey, ev.toolUseId);
        // 팀메이트 기록이 이 이벤트보다 먼저 읽혔으면 그 줄들을 spawn id로 옮겨야 턴 끝에 닫힌다
        if (this.retag(fileKey, ev.toolUseId)) this.version++;
        return;
      }
      case 'prompt':
        if (ev.agent !== 'main') return;
        this.push({ kind: 'prompt', id: `p${++this.seq}`, text: ev.text, start: ev.ts });
        return;
      case 'tool': {
        if (this.byId.has(ev.id)) return;
        const agent = this.aliases.get(ev.agent) ?? ev.agent;
        const e: ToolEntry = { kind: 'tool', id: ev.id, agent, ...this.whoOf(ev.agent), name: ev.name, room: ev.room, label: labelOf(ev), start: ev.ts };
        this.byId.set(ev.id, e);
        this.push(e);
        return;
      }
      case 'toolDone': {
        const e = this.byId.get(ev.id);
        if (!e || e.end !== undefined) return;
        e.end = Math.max(e.start, ev.ts);
        if (ev.error) {
          e.error = true;
          e.errText = ev.errText;
        }
        this.version++;
        return;
      }
      case 'turnEnd': {
        // 턴이 끝났는데 결과가 없는 호출은 중단된 것이다. 계속 도는 것처럼 보이지 않게 닫는다.
        const agent = this.aliases.get(ev.agent) ?? ev.agent;
        let changed = false;
        for (const e of this.byId.values()) {
          if (e.agent === agent && e.end === undefined) {
            e.end = Math.max(e.start, ev.ts);
            changed = true;
          }
        }
        if (changed) this.version++;
        return;
      }
    }
  }

  /** from 키로 남은 줄을 to 키와 그 종류로 고친다. 고친 줄이 있으면 true. */
  private retag(from: string, to: string): boolean {
    let changed = false;
    for (const e of this.byId.values()) {
      if (e.agent !== from) continue;
      e.agent = to;
      e.who = this.types.get(to) ?? e.who;
      changed = true;
    }
    return changed;
  }

  /** 아직 결과가 안 온 도구 호출 수 */
  running(): number {
    return this.entries.filter((e) => e.kind === 'tool' && e.end === undefined).length;
  }
}

/** 줄에 쓸 설명. 도구 이름과 같으면 비우고, TodoWrite는 진행 상황(2/5 · 지금 하는 일)을 쓴다. */
function labelOf(ev: Extract<OfficeEvent, { k: 'tool' }>): string {
  if (ev.name === 'TodoWrite' && ev.board?.length) {
    const done = ev.board.filter((l) => l.startsWith('✔')).length;
    const cur = ev.board.find((l) => l.startsWith('▶'));
    return `${done}/${ev.board.length}${cur ? ` · ${cur.slice(2)}` : ''}`;
  }
  return ev.label === ev.name ? '' : ev.label;
}

/** 1.2s, 14s, 2m 5s */
export function duration(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s < 10) return `${s.toFixed(1)}s`;
  if (s < 60) return `${Math.round(s)}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.round(s - m * 60)}s`;
}
