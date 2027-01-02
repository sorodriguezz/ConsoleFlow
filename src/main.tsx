import "@fontsource-variable/jetbrains-mono";
import "@xterm/xterm/css/xterm.css";
import "./styles/app.css";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { watchFullScreen } from "./lib/fullscreen";
import { installBrowserManners } from "./lib/browserManners";
import { lang, setLanguage } from "./lib/i18n";
import { ipc } from "./lib/ipc";
import type { Action } from "./lib/keys";
import { ACTIONS } from "./lib/keys";
import { platform } from "./lib/platform";
import { startProgress } from "./state/progress";
import { grabFrom } from "./ui/drag";
import { openAsked } from "./ui/outside";
import { cameBack, startAttention, useNotices } from "./state/attention";
import { settleAll, startEditor, useEditor } from "./state/editor";
import { startFlow } from "./state/flow";
import { startReader } from "./state/reader";
import { offerAll, startResume } from "./state/resume";
import { startRuns } from "./state/run";
import { offerGit } from "./state/git";
import { forget, forgetAll, useGiven } from "./state/given";
import { startAssist } from "./state/assist";
import { startFar } from "./state/far";
import { startHistory } from "./state/history";
import { startInstalled } from "./state/installed";
import { startPlans } from "./state/plans";
import { startPorts } from "./state/ports";
import { keepScreens, readScreens, startScreens } from "./state/screens";
import { startJobs, useJobs } from "./state/schedule";
import { startRemote } from "./state/remote";
import { flushSettings, getFont, loadSettings, paint, paintPrompt, repaints, settings, useSettings } from "./state/settings";
import { startTogether } from "./state/together";
import { startVersions, watchUpdates } from "./state/versions";
import { startVoiceKeys, useVoice } from "./state/voice";
import { listeners, openTab, savedPanes, saveNow, startWorkspace, useWorkspace } from "./state/workspace";
import { terms } from "./term/term";
import { installKeys, perform } from "./ui/actions";
import { App } from "./ui/App";
import { attachFiles, attachPaths, openFile, peekAt, sendGiven, sentPicture, show } from "./ui/files";
import { textMenu } from "./ui/Menu";
import { startTips } from "./ui/tips";

async function start() {
  // Reloading the webview invalidates its SSH grants and frame channel.
  await ipc.remoteStop();
  const boot = await ipc.boot();
  Object.assign(platform, { os: boot.os, arch: boot.arch, home: boot.home, version: boot.version, updates: boot.updates, locale: boot.locale });
  document.documentElement.dataset.os = boot.os;
  loadSettings(boot.settings, boot.locale);
  const dark = window.matchMedia("(prefers-color-scheme: dark)");
  useSettings.setState({ systemDark: dark.matches });
  dark.addEventListener("change", () => useSettings.setState({ systemDark: dark.matches }));
  paint();
  void ipc.setMenuLanguage(lang());
  const zoom = (to: number) => void getCurrentWebview().setZoom(to).catch(() => {});
  if (settings().zoom !== 1) zoom(settings().zoom);
  // Before any shell opens: its first prompt is already drawn like this.
  await paintPrompt();
  let later: ReturnType<typeof setTimeout>;
  useSettings.subscribe((now, before) => {
    if (!repaints(now, before)) return;
    paint();
    clearTimeout(later);
    later = setTimeout(async () => {
      if (!(await paintPrompt())) return;
      for (const term of terms.values()) term.repaint();
    }, 120);
    if (now.settings.zoom !== before.settings.zoom) zoom(now.settings.zoom);
    if (now.settings.fontFamily !== before.settings.fontFamily) void getFont();
    for (const term of terms.values()) term.restyle();
  });

  useWorkspace.setState({ shells: boot.shells, projects: boot.projects });
  installKeys();
  // After them: it takes from the browser the keys the app has not used.
  installBrowserManners(textMenu);
  startTips();
  startVoiceKeys();
  // Sent, or given up: what is written next has nothing with it. It goes first, and the rest go on from it.
  listeners.input = (pane, data) => data === "\r" ? sendGiven(pane.id) : data === "\x03" && forget(pane.id);
  startAttention();
  startEditor();
  startProgress();
  void watchFullScreen();
  startHistory();
  startPlans();
  startPorts();
  watchUpdates();
  listeners.files = (pane, files) => void attachFiles(pane, files);
  listeners.picture = (pane, number, which) => sentPicture(pane.id, number, which);
  listeners.held = grabFrom;
  listeners.peek = peekAt;
  listeners.view = (file) => (peekAt(null), show(file));
  listeners.closed = forgetAll;
  startScreens();
  startFlow();
  startRuns();
  startReader();
  startResume();
  startAssist();
  startTogether();
  startFar();
  listeners.leaving = settleAll;
  listeners.shown = () => useEditor.setState({ large: false });
  listeners.open = (pane, text) => void openFile(pane, text);
  void listen<string>("menu:action", ({ payload }) => {
    if (payload in ACTIONS) perform(payload as Action);
  });
  window.addEventListener("beforeunload", () => void Promise.all([saveNow(), flushSettings(), keepScreens()]));
  await Promise.all([getFont(), document.fonts.load('14px "JetBrains Mono Variable"'), document.fonts.load('14px "ConsoleFlow Symbols"', "\ue0b0")]).catch(() => {});
  await startWorkspace(boot.layouts, await readScreens(savedPanes(boot.layouts)));
  offerAll();
  startJobs(boot.settings.jobTimes);
  // Only in the builds that `tests/desktop` drives: a release has no such thing.
  if (boot.test) Object.assign(window, { __cf: { terms, perform, setLanguage, workspace: useWorkspace, settings: useSettings, notices: useNotices, jobs: useJobs, given: useGiven, voice: useVoice, ipc, cameBack, openFile, openTab, attachPaths, startRemote, editor: useEditor } });
  const root = document.getElementById("root");
  if (root)
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  // Folders from the Finder, also the ones that came while this was starting.
  void listen("outside:open", () => void openAsked());
  void openAsked();
  void offerGit();
  startInstalled();
  // The suites ask when they want to.
  if (!boot.test) startVersions();
}

start().catch((error) => {
  // Without the app there is nobody else to say it.
  document.body.textContent = `ConsoleFlow: ${String(error)}`;
});
