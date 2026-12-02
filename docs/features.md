# Features

What you see in the office, and which log activity drives it.

## Rooms

Each tool call sends the character to a room. The mapping lives in `shared/rooms.ts` (`roomForTool`).

| Room | Tools | What happens there |
|---|---|---|
| 📚 Library | Read, Grep, Glob, LS, NotebookRead | Opens a book and reads |
| 💻 Dev Room | Edit, Write, MultiEdit, NotebookEdit | Code scrolls across the iMac screen |
| 🗄️ Server Room | Bash, PowerShell, BashOutput, Monitor, worktree tools… | Rack lights blink faster while a command runs; git commands get a git badge |
| 🌐 Research | WebSearch, WebFetch, ToolSearch, MCP resource tools, any `mcp__*` | The globe spins and the antenna sends signals |
| 🗒️ Meeting Room | TodoWrite, Task* tools, EnterPlanMode, Skill | Plans are written on the whiteboard |
| 🧑‍💻 Your desk | AskUserQuestion, ExitPlanMode | Walks over to your desk to ask |
| Claude's desk | Agent, Task, SendMessage, and any unknown tool | Works at its own desk |

## Poses and bubbles

- **Thinking:** Claude rests its chin on a hand, and the thinking summary shows in a cloud bubble. An empty summary shows just "…".
- **Tool failure:** Claude breaks into a cold sweat and shows a red bubble.
- Speech bubbles and name tags are drawn above the building, so furniture and room signs never cover them.

## Subagents

- When Claude starts a subagent, it makes a phone call and the subagent arrives by elevator.
- Each subagent type has its own look. Explore wears green with a cap, Plan wears purple with glasses, and other types get a color hashed from their name.
- When it's done, the subagent reports to Claude, says "👋 Heading home!" and leaves by elevator. If it gets more work on the way to report, it goes back to work.
- Agent-team teammates follow the same lifecycle.

## Codex CLI

- Codex sessions land on the same floor as the Claude sessions for that folder, marked with a Codex chip. Their character wears black with a headset.
- When Claude hands work to Codex (`codex exec "…"` via Bash, or a `mcp__codex__*` tool), the Codex run appears as Claude's subagent instead of a separate store. It reports back when the command returns. [architecture.md](architecture.md#codex-hand-off-linking) explains how the run is matched.

## Floor directory

- The panel on the left has one floor per project folder and one store per session.
- Floors with recent activity light up green. Click a floor to ride the elevator there.
- When `/clear` starts a new session on the same floor, the view follows it. Click a store to pin that session instead.
- Each floor shows its git state under the name: `⎇ branch · ●uncommitted · ↑ahead ↓behind`. Hover it to see the last commit subject.

## Activity log

The lower half of the left panel lists what the session you're watching has done, newest first:

<img src="images/activity-log.jpg" width="263" alt="Activity log: TodoWrite running, finished Bash, Edit and Read calls with durations, Plan, General and Explore chips on subagent calls, and a failed test run in red with its error">

- one row per tool call, with the room's icon, the tool name and its target (a file name, a search pattern, a command's description),
- a spinner and a running timer while the call is in progress, then ✓ or ✕ with how long it took,
- the first lines of the error under a failed call,
- a chip on calls a subagent made, with the same name and outfit color as that subagent's name tag,
- the subagent type and its task on `Agent` calls, and progress (`1/3 · current item`) on `TodoWrite`,
- your prompts, so you can see which request each run of calls belongs to.

The header counts the calls still running. A call that never got a result is closed when its turn ends. The log keeps the last 80 rows and starts over when you switch sessions. It's hidden on screens narrower than 720 px to leave room for the office.

## Same-file warning

When two sessions, or two subagents of one session, edit the same file within 10 minutes:

- the floor and the stores get a ⚠,
- a toast names the other side,
- the Dev Room screens flash red, and
- the characters involved shout about it in a bubble.

Both Claude edits (Edit/Write/MultiEdit/NotebookEdit) and Codex `apply_patch` count.

A session that `/clear` started counts as the same editor as the session it replaced, so editing a file again after `/clear` doesn't raise a warning.

## Theme and language

- Light mode is the office by day. Dark mode is the office at night, with city lights, glowing screens and floor lamps. All colors are CSS variables in `src/styles.css`.
- UI text is available in Korean and English (`src/i18n.ts`).
