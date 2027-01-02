<div align="center">

<img src="assets/icon.svg" width="96" alt="">

# ConsoleFlow

**A terminal for working on several projects, with several AI agents, without losing track of any.**

[Download](https://github.com/sorodriguezz/ConsoleFlow/releases/latest) · [What it offers](#what-it-offers) · [Install](#install) · **English** · [Español](README.es.md)

</div>

![Two terminals and an agent in one window](docs/img/en/terminal.png)

It opens in your usual terminal, with your folder and your branch. There is no account to create, it sends no statistics, and
you need no AI to use it every day.

*The projects, agents and figures in these pictures are made up; the app is the real one.*

## What it offers

| | |
|---|---|
| 🖼️ **[Share pictures](#share-pictures-between-terminals)** | Drag them from one terminal to another |
| 🤖 **[Agents](#your-agents-at-a-glance)** | See who is working, who finished unseen and who needs you |
| 🕘 **[History](#a-history-that-remembers)** | Commands, conversations and closed terminals |
| ✨ **[Animations](#animations-to-your-taste)** | When typing, attaching, resizing and finishing |
| 🎨 **[Themes](#make-it-yours)** | 42 themes, a neon glow, a retro screen and a prompt in twelve styles |
| 📁 **[Files and Git](#your-project-beside-you)** | Edit, review and commit beside the terminal |
| 📊 **[Usage](#how-much-you-have-left)** | How much is left of your subscriptions |
| ⏰ **[Scheduled](#leave-things-scheduled)** | Commands and agents that run by themselves |

### Share pictures between terminals

Paste a screenshot or drop a file on an agent and it goes into the message you are writing, with a thumbnail below. Does another
agent need it too? **Drag the thumbnail to its terminal** or to its name in the sidebar. The same goes for a path, a
link or any text you have selected.

Point at a thumbnail to see it large. Nothing is sent until you press Enter.

![A picture on its way from one agent to another](docs/img/en/share.png)

### Your agents at a glance

Claude Code, Codex, OpenCode, Antigravity, Gemini or one of your own, each in its terminal. The sidebar groups them by project
and shows which one is working. Fold the projects you are not looking at, and drag the terminals to put them in order.

**If one finishes while you look at something else, its row lights up** and says "Unread" until you open it.

![The looks to mark what you have not read](docs/img/en/unread.png)

Is the conversation long? Two arrows beside your message take you to the previous one and the next. In a terminal, they go from
command to command.

When Claude Code asks for permission, you see exactly what it wants to do and where, and you answer from wherever you are. You can
also give an agent its own copy of the project, so that two of them do not get in each other's way, and review its work before
you keep it.

![Claude Code asks for permission to run a command](docs/img/en/permission.png)

### A history that remembers

- **Your commands**, by project: what you ran, how many times, and whether it failed last time. You turn it on in Settings.
- **Your conversations** with Claude Code, Codex and Antigravity: pick an earlier one and carry on.
- **Your terminals**: close one by mistake and `⌘⇧T` brings it back, with what it showed. It works another day too.
- **Your whole window**: on reopening the app, your folders, your panes and their text are there. No command runs again.

![The history of commands of a project](docs/img/en/history.png)

### Animations to your taste

A comet goes round the window when an agent finishes. Or confetti falls, or a tide rises. You choose:

- **When typing**: fire, sparks, stars, confetti, lightning, fireworks or the rain of Matrix on each letter.
- **When an agent finishes**: six ways of lighting up the window.
- **What you have not read**: a light, an aurora, a shine, a heartbeat or a neon bar on its row.
- **When attaching** a file or a picture: six effects over the terminal.
- **When resizing** the panes: lines of light, laser or rainbow.

Prefer calm? Each one can be turned off by itself, or all of them reduced with one setting. The app follows your system's.

![The window lights up when an agent finishes](docs/img/en/finished.png)

### Make it yours

42 dark, light, Amoled, neon and retro themes (with their tube screen), and you can put the background of one with the colours of another. There are seven fonts
included besides your own, high contrast, and a colour for each project.

![Choosing a theme](docs/img/en/themes.png)

The line where you type is yours as well: twelve styles that show your folder, your branch and what failed. If you already have
your own, it stays as it is.

![Choosing the prompt](docs/img/en/prompt.png)

### Your project, beside you

Open files and edit them next to the terminal. The panel shows the folder you are in and follows every `cd`, without closing what you have open. Search by name or by what is inside. Pictures, PDFs, tables and formatted
documents can be seen without leaving. So can HTML pages and, on Mac, you can run their scripts, isolated and with no network.

![A file of the project beside the terminal](docs/img/en/editor.png)

See what changed line by line, commit it, push it and switch branches. You can also write comments on an agent's changes and hand
them over together, as you would with a colleague.

![The changes of the project, ready to commit](docs/img/en/changes.png)

### How much you have left

The limits of Claude, Codex and Antigravity, and when they renew. For Claude and Codex, also your activity by day, hour and model.

![Usage of the subscriptions](docs/img/en/usage.png)

### Leave things scheduled

A backup every six hours, an agent that reviews the changes of the day, a check of your server. They run in the background and you
are told if something fails. ConsoleFlow has to be open, even if its window is closed.

![Scheduled tasks](docs/img/en/scheduled.png)

### And also

- **Help while you type**: it suggests what comes next and offers a fix when you get a command wrong. It never runs anything for you.
- **Saved commands and prompts**, with blanks for what changes each time.
- **Dictation** on Mac: speak instead of typing. Your voice does not leave your computer.
- **Protected keys**: an agent can use a password without seeing it.
- **Your servers** in the sidebar, one click away, with their files.
- **Reader** shows the final answer of Claude Code, Codex or Antigravity as a page, with its titles, tables and lists. The button stands out when it is worth it; you can also have long ones open by themselves, or turn it off.
- **Attach** pictures, files or folders to the message of an agent from its header.
- **Flow Lens** opens command output from the block menu as a JSON tree, a CSV table you can search, filter and sort, or a test report (Node.js and TAP, Vitest, Jest, pytest and Rust) that jumps to the first failure. The original output is always one click away.
- **Flow Handoff** prepares a reviewable draft for another agent with several terminal outputs, selections, diffs, and notes. Each source is editable and files can be attached.
- **Flow Watch and Pins** keep important values visible and report matching text, exit codes, or changes in a local HTTP service. Rules and static pins are saved per project. Monitor readings are refreshed when a project terminal is open.
- **Flow Time Machine** shows what happened in a project: commands, results and handoffs, each with what is left of it, and exports it to Markdown. It only reads, and only has what your history settings let it keep.
- **Flow Workspaces** saves a project's layout, folders, monitors and startup commands to a `consoleflow.json`, and opens it elsewhere. Secrets go by name. You read every command before allowing it to run.
- **Flow Replay and Compare** turns commands from the history into a recipe with variables. It stops at the first error, asks before each step that publishes, and compares two runs by the criteria you set.
- **Type in several terminals at once.**
- **Close the window and everything goes on**, with a notice if an agent needs you.
- **One-button updates**, and only when you press it.
- **In English and in Spanish.**

## Install

Download the one for your computer from the [latest version](https://github.com/sorodriguezz/ConsoleFlow/releases/latest):

| Computer | File |
|---|---|
| Mac with an Apple chip | `macos_arm64.dmg` |
| Mac with Intel | `macos_x64.dmg` |
| Windows | `windows_x64-setup.exe` |
| Windows on ARM | `windows_arm64-setup.exe` |

The app is not signed with an Apple or Microsoft account yet, so your system asks the first time:

- **Mac**: System Settings → Privacy & Security → "Open Anyway".
- **Windows**: "More info" → "Run anyway".

## To get started

| To | Mac | Windows |
|---|---|---|
| Find any action | `⌘K` | `Ctrl+Shift+K` |
| Divide the window | `⌘D` | `Ctrl+Shift+D` |
| Start an agent | `⌘⇧L` | `Ctrl+Shift+L` |
| Go to the agent that needs you | `⌘⇧J` | `Ctrl+Shift+X` |
| Attach a file | `⌘⇧A` | `Ctrl+Shift+A` |
| See the files | `⌘⇧M` | `Ctrl+Shift+M` |
| See the changes | `⌘⇧G` | `Ctrl+Shift+G` |
| Reopen what you closed | `⌘⇧T` | `Ctrl+Shift+Z` |

You can change them in Settings → Shortcuts.

---

Want to know what works with each agent, or to build the app yourself? See [capabilities](docs/CAPACIDADES.md) and
[development](docs/DESARROLLO.md), both in Spanish.

[MIT](LICENSE) licence.
