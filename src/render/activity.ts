import type { Room } from '../../shared/events.ts';
import { t } from '../i18n.ts';
import { duration, type ActivityEntry, type ActivityLog } from '../state/activity.ts';
import { lookFor } from './character.ts';
import { ago } from './directory.ts';
import { esc } from './iso.ts';

const ICON: Record<Room, string> = {
  library: '📚',
  dev: '💻',
  server: '🗄️',
  search: '🌐',
  meeting: '🗒️',
  user: '🙋',
  desk: '🪑',
};

// 진행 중인 호출의 경과 시간을 고치는 간격
const TICK_MS = 200;
// 요청 줄의 '몇 분 전'을 고치는 간격
const AGO_MS = 5000;

interface Row {
  li: HTMLLIElement;
  cls: string;
  html: string;
  // 경과 시간은 따로 고친다. 줄 전체를 다시 쓰면 도는 표시(.spin)가 매번 처음부터 다시 돈다.
  dur: HTMLElement | null;
  durText: string;
}

function iconOf(e: ActivityEntry): string {
  if (e.kind === 'prompt') return '💬';
  return e.name === 'Agent' || e.name === 'Task' ? '📞' : ICON[e.room];
}

function statusOf(e: ActivityEntry): string {
  if (e.kind === 'prompt') return 'prompt';
  if (e.end === undefined) return 'running';
  return e.error ? 'err' : 'ok';
}

/** 왼쪽 아래 활동 기록. 줄마다 DOM을 재사용해 새 줄만 미끄러져 들어온다. */
export class ActivityFeed {
  private list: HTMLOListElement;
  private head: HTMLElement;
  private empty: HTMLElement;
  private rows = new Map<string, Row>();
  private version = -1;
  private at = 0;
  private agoAt = 0;

  constructor(host: HTMLElement) {
    host.innerHTML = `
      <div class="dir-head feed-head"><span class="dir-logo">⏱️</span><div><b></b><small></small></div><span class="feed-count"></span></div>
      <p class="feed-empty"></p>
      <ol class="feed"></ol>`;
    this.list = host.querySelector('.feed')!;
    this.head = host.querySelector('.feed-head')!;
    this.empty = host.querySelector('.feed-empty')!;
    this.relabel();
  }

  /** 언어가 바뀌면 머리글과 줄을 다시 쓴다 */
  relabel() {
    this.head.querySelector('b')!.textContent = t('feed.title');
    this.head.querySelector('small')!.textContent = t('feed.subtitle');
    this.empty.textContent = t('feed.empty');
    this.list.setAttribute('aria-label', t('feed.title'));
    this.version = -1;
  }

  /** 세션을 바꾸면 줄을 비운다 */
  clear() {
    this.list.replaceChildren();
    this.rows.clear();
    this.version = -1;
  }

  /** 매 프레임 불린다. 바뀐 게 있거나 시계를 고칠 때만 그린다. */
  tick(log: ActivityLog, now: number) {
    const running = log.running() > 0;
    const due = log.version !== this.version || (running && now - this.at >= TICK_MS) || now - this.agoAt >= AGO_MS;
    if (due) this.sync(log, now, true);
  }

  /** animate가 false면(세션을 처음 불러올 때) 새 줄도 바로 놓는다 */
  sync(log: ActivityLog, now: number, animate: boolean) {
    this.version = log.version;
    this.at = now;
    this.agoAt = now;
    const seen = new Set<string>();
    let prev: HTMLLIElement | null = null;
    for (const e of log.entries) {
      seen.add(e.id);
      let row = this.rows.get(e.id);
      if (!row) {
        const li = document.createElement('li');
        if (animate) {
          li.classList.add('fresh');
          li.addEventListener('animationend', () => li.classList.remove('fresh'), { once: true });
        }
        row = { li, cls: '', html: '', dur: null, durText: '' };
        this.rows.set(e.id, row);
      }
      const status = statusOf(e);
      const cls = `act act-${status}${e.kind === 'tool' && e.sub ? ' sub' : ''}`;
      if (row.cls !== cls) {
        row.cls = cls;
        const fresh = row.li.classList.contains('fresh');
        row.li.className = cls + (fresh ? ' fresh' : '');
      }
      const html = this.rowHtml(e, status);
      if (row.html !== html) {
        row.html = html;
        row.li.innerHTML = html;
        row.dur = row.li.querySelector('.act-dur');
        row.durText = '';
      }
      const dur = e.kind === 'prompt' ? ago(now - e.start) : duration((e.end ?? now) - e.start);
      if (row.dur && row.durText !== dur) {
        row.durText = dur;
        row.dur.textContent = dur;
      }
      const want: ChildNode | null = prev ? prev.nextSibling : this.list.firstChild;
      if (want !== row.li) this.list.insertBefore(row.li, want);
      prev = row.li;
    }
    for (const [id, row] of this.rows) {
      if (seen.has(id)) continue;
      row.li.remove();
      this.rows.delete(id);
    }
    this.empty.hidden = log.entries.length > 0;
    const n = log.running();
    const count = this.head.querySelector<HTMLElement>('.feed-count')!;
    count.textContent = n ? t('feed.running', { n }) : '';
    count.hidden = !n;
  }

  /** 시간을 뺀 줄 내용. 시간은 .act-dur에 sync가 따로 쓴다. */
  private rowHtml(e: ActivityEntry, status: string): string {
    const icon = `<span class="act-icon" aria-hidden="true">${iconOf(e)}</span>`;
    if (e.kind === 'prompt') {
      return `${icon}<div class="act-main"><div class="act-text" title="${esc(e.text)}">${esc(e.text)}</div></div><span class="act-time"><span class="act-dur"></span></span>`;
    }
    // 캐릭터 이름표와 같은 이름·옷 색 (general-purpose → General)
    const chip = (type: string) => {
      const look = lookFor(type, 'sub');
      return `<span class="act-who" style="--who:${look.outfit}">${esc(look.tag)}</span>`;
    };
    const who = e.sub ? chip(e.who) : '';
    const target = e.target ? chip(e.target) : '';
    // mcp__서버__도구는 길어서 이름 자리에 MCP만 쓴다. 서버·도구는 설명에 이미 있다.
    const name = e.name.startsWith('mcp__') ? 'MCP' : e.name;
    const label = e.label ? `<span class="act-label">${esc(e.label)}</span>` : '';
    const err = e.error && e.errText ? `<div class="act-errtext">${esc(e.errText)}</div>` : '';
    const mark = status === 'running' ? '<span class="spin" aria-hidden="true"></span>' : `<span class="mark">${status === 'err' ? '✕' : '✓'}</span>`;
    return `${icon}<div class="act-main" title="${esc(`${e.name} ${e.label}`.trim())}"><div class="act-line">${who}<b class="act-name">${esc(name)}</b>${target}${label}</div>${err}</div><span class="act-time">${mark}<span class="act-dur"></span></span>`;
  }
}
