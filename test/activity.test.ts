import { describe, expect, it } from 'vitest';
import type { OfficeEvent } from '../shared/events.ts';
import { ACTIVITY_MAX, ActivityLog, duration, type ToolEntry } from '../src/state/activity.ts';

type NoBase<E> = E extends OfficeEvent ? Omit<E, 'ts' | 'agent'> & { ts?: number; agent?: string } : never;
const ev = (e: NoBase<OfficeEvent>) => ({ ts: 0, agent: 'main', ...e }) as OfficeEvent;
const tool = (id: string, name: string, label: string, extra: object = {}) =>
  ev({ k: 'tool', id, name, room: 'library', label, ...extra });

function tools(log: ActivityLog): ToolEntry[] {
  return log.entries.filter((e): e is ToolEntry => e.kind === 'tool');
}

describe('ActivityLog', () => {
  it('쌓이는 순서는 최신이 앞이고, 결과가 오면 걸린 시간과 성공 여부를 적는다', () => {
    const log = new ActivityLog();
    log.apply(ev({ k: 'prompt', text: 'Add a switch', ts: 0 }));
    log.apply(tool('r1', 'Read', 'Settings.tsx', { ts: 1000 }));
    log.apply(tool('b1', 'Bash', 'npm test', { ts: 2000, room: 'server' }));
    expect(log.running()).toBe(2);
    log.apply(ev({ k: 'toolDone', id: 'r1', error: false, ts: 3500 }));
    log.apply(ev({ k: 'toolDone', id: 'b1', error: true, errText: 'exit 1', ts: 4000 }));
    expect(log.entries.map((e) => e.kind)).toEqual(['tool', 'tool', 'prompt']);
    const [b, r] = tools(log);
    expect(r).toMatchObject({ name: 'Read', who: 'Claude', sub: false, start: 1000, end: 3500 });
    expect(r.error).toBeUndefined();
    expect(b).toMatchObject({ name: 'Bash', error: true, errText: 'exit 1', end: 4000 });
    expect(log.running()).toBe(0);
  });

  it('서브에이전트의 호출에는 그 종류를 붙이고, Agent 줄에는 부른 대상과 할 일을 쓴다', () => {
    const log = new ActivityLog();
    log.apply(tool('a1', 'Agent', 'Agent', { room: 'desk' }));
    log.apply(ev({ k: 'spawn', toolUseId: 'a1', subagentType: 'Explore', description: 'map tokens' }));
    log.apply(tool('s1', 'Glob', 'src/**', { agent: 'a1' }));
    const [glob, agent] = tools(log);
    expect(agent).toMatchObject({ who: 'Claude', target: 'Explore', label: 'map tokens' });
    expect(glob).toMatchObject({ who: 'Explore', sub: true, agent: 'a1' });
  });

  it('플러그인 서브에이전트(plugin:type)는 종류를 자르지 않고 둔다(캐릭터와 같은 옷 색). 팀메이트는 기록 파일 키로 찾는다', () => {
    const log = new ActivityLog();
    log.apply(ev({ k: 'spawn', toolUseId: 't1', subagentType: 'feature-dev:code-reviewer', description: 'review' }));
    log.apply(ev({ k: 'teammate', toolUseId: 't1', agentId: 'abc', name: 'rev' }));
    log.apply(tool('x1', 'Read', 'a.ts', { agent: 'agent:abc' }));
    expect(tools(log)[0]).toMatchObject({ who: 'feature-dev:code-reviewer', sub: true, agent: 't1' });
  });

  it('팀메이트 기록이 teammate보다 먼저 와도, 알게 되면 그 줄을 옮겨 턴 끝에 닫는다', () => {
    const log = new ActivityLog();
    log.apply(ev({ k: 'spawn', toolUseId: 't1', subagentType: 'Plan', description: 'plan' }));
    log.apply(tool('x1', 'Read', 'a.ts', { agent: 'agent:abc', ts: 5 }));
    expect(tools(log)[0]).toMatchObject({ who: 'Agent', agent: 'agent:abc' });
    const v = log.version;
    log.apply(ev({ k: 'teammate', toolUseId: 't1', agentId: 'abc', name: 'rev' }));
    expect(log.version).toBeGreaterThan(v);
    expect(tools(log)[0]).toMatchObject({ who: 'Plan', agent: 't1' });
    log.apply(ev({ k: 'turnEnd', agent: 'agent:abc', ts: 9 }));
    expect(tools(log)[0].end).toBe(9);
  });

  it('spawn보다 먼저 읽힌 서브에이전트 호출에도 종류를 붙인다', () => {
    const log = new ActivityLog();
    log.apply(tool('s1', 'Glob', 'src/**', { agent: 'a1' }));
    log.apply(ev({ k: 'spawn', toolUseId: 'a1', subagentType: 'Explore', description: 'map' }));
    expect(tools(log)[0]).toMatchObject({ who: 'Explore', sub: true });
  });

  it('설명이 도구 이름과 같으면 비우고, TodoWrite는 목록 전체의 진행 상황을 쓴다', () => {
    const log = new ActivityLog();
    log.apply(tool('t1', 'TodoWrite', 'TodoWrite', { room: 'meeting', board: ['✔ Parser', '▶ Render'], todos: { done: 1, total: 3, current: 'Render' } }));
    log.apply(tool('t2', 'EnterPlanMode', 'EnterPlanMode', { room: 'meeting' }));
    const [plan, todo] = tools(log);
    expect(todo.label).toBe('1/3 · Render');
    expect(plan.label).toBe('');
  });

  it('같은 호출이 두 번 와도 한 줄이고, 턴이 끝나면 결과 없는 호출을 닫는다', () => {
    const log = new ActivityLog();
    log.apply(tool('r1', 'Read', 'a.ts', { ts: 10 }));
    log.apply(tool('r1', 'Read', 'a.ts', { ts: 10 }));
    log.apply(tool('s1', 'Read', 'b.ts', { agent: 'sub', ts: 10 }));
    expect(log.entries).toHaveLength(2);
    log.apply(ev({ k: 'turnEnd', ts: 50 }));
    expect(tools(log).find((e) => e.id === 'r1')?.end).toBe(50);
    // 다른 에이전트의 호출은 그대로 돈다
    expect(tools(log).find((e) => e.id === 's1')?.end).toBeUndefined();
  });

  it('바뀔 때마다 version이 오르고, 오래된 줄은 버린다', () => {
    const log = new ActivityLog();
    const v0 = log.version;
    for (let i = 0; i < ACTIVITY_MAX + 5; i++) log.apply(tool(`r${i}`, 'Read', `${i}.ts`));
    expect(log.version).toBeGreaterThan(v0);
    expect(log.entries).toHaveLength(ACTIVITY_MAX);
    expect(tools(log).at(-1)?.id).toBe('r5');
    // 버린 호출의 결과는 무시한다
    const v1 = log.version;
    log.apply(ev({ k: 'toolDone', id: 'r0', error: false }));
    expect(log.version).toBe(v1);
  });

  it('reset은 비우고, Codex 세션이면 메인을 Codex로 부른다', () => {
    const log = new ActivityLog();
    log.apply(tool('r1', 'Read', 'a.ts'));
    log.reset('codex');
    expect(log.entries).toHaveLength(0);
    log.apply(tool('c1', 'Bash', 'ls', { room: 'server' }));
    expect(tools(log)[0].who).toBe('Codex');
  });
});

describe('duration', () => {
  it('짧으면 소수 한 자리, 길면 분 단위', () => {
    expect(duration(1234)).toBe('1.2s');
    expect(duration(14_400)).toBe('14s');
    expect(duration(125_000)).toBe('2m 5s');
    expect(duration(-5)).toBe('0.0s');
  });
});
