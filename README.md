<div align="center">

<img src="public/favicon.svg" width="120" height="120" alt="Panoptes icon">

# Panoptes

An isometric office that moves along with your Claude Code sessions.

**English** · [한국어](README.ko.md)

</div>

<img src="docs/images/demo-agents.gif" alt="Claude splits a task, phones three subagents who arrive by elevator, work in the Library and Server Room, report back and head home, while the activity log lists each call">

Panoptes shows what your AI coding agents are doing as you work. It reads the session logs that Claude Code and Codex CLI write on your machine, then animates characters in a small isometric office to match.

- **A room for each kind of work.** Reading files happens in the library, edits in the dev room, shell commands in the server room, and web searches in the research room.
- **Subagents arrive by elevator.** They work alongside Claude, report back, and go home when they finish. Codex runs that Claude starts show up as subagents too.
- **One floor per project.** Each floor shows that project's git branch and status, plus a store for each session.
- **Same-file warnings.** You get an alert when two sessions edit the same file at the same time.
- **Activity log.** A list beside the office shows each tool call with its target, how long it took and whether it failed.
- **Light and dark themes**, with Korean and English UI.

| Thinking | A command failed |
|:---:|:---:|
| <img src="docs/images/state-thinking.jpg" width="400" alt="Claude thinking, with a cloud bubble"> | <img src="docs/images/state-error.jpg" width="400" alt="Claude in the Server Room with a red error bubble"> |
| **Asking you a question** | **Two sessions editing the same file** |
| <img src="docs/images/state-asking.jpg" width="400" alt="Claude at your desk asking which payment provider to use"> | <img src="docs/images/state-collision.jpg" width="400" alt="Clash warning over red Dev Room screens"> |

## Quick start

As a Claude Code plugin (needs Node.js 20 or later):

```
/plugin install panoptes --marketplace smyeong123/panoptes
/panoptes:open
```

### Install the command

To run it without Claude Code, or for the plugin from the plugin directory, install the `panoptes` command (Node.js 20 or later):

```bash
npm install -g panoptes-office
panoptes open    # http://127.0.0.1:4317
panoptes stop
```

### From source

```bash
npm install
npm run dev                  # http://127.0.0.1:5173
# or
npm run build && npm start   # http://127.0.0.1:4317
```

Panoptes runs entirely on your machine. It listens on 127.0.0.1 only and masks common secrets before anything reaches the page. See [SECURITY.md](SECURITY.md) for details.

## More

- [Docs](docs/README.md): features, the plugin, configuration, architecture, development
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Privacy](PRIVACY.md)
- License: [MIT](LICENSE)
