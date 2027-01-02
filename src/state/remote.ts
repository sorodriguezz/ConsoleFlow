import type { IBufferCell, Terminal } from "@xterm/xterm";
import { create } from "zustand";
import { t } from "../lib/i18n";
import { ipc, type Phone, type RemoteEvent, type RemoteScreen, type RemoteStatus, type ShareChoice } from "../lib/ipc";
import { terms } from "../term/term";
import { settings } from "./settings";
import { toast, useWorkspace } from "./workspace";

/** A phone that is in, and the terminal it looks at. */
export type Guest = { session: number; device: string; ip: string; looking: string | null };
type State = { server: RemoteStatus | null; guests: Guest[]; choices: ShareChoice[]; devices: Phone[]; busy: boolean; /** When typing ends. Zero is never. */ until: number; expired: boolean };
export const useRemote = create<State>(() => ({ server: null, guests: [], choices: [], devices: [], busy: false, until: 0, expired: false }));

/** The numbers of the colours of a cell, as a terminal writes them. */
function lookOf(cell: IBufferCell): string {
  const on: (number | string)[] = [];
  if (cell.isBold()) on.push(1);
  if (cell.isDim()) on.push(2);
  if (cell.isItalic()) on.push(3);
  if (cell.isUnderline()) on.push(4);
  if (cell.isInverse()) on.push(7);
  if (cell.isStrikethrough()) on.push(9);
  const color = (base: 38 | 48, rgb: boolean, palette: boolean, value: number) => {
    if (rgb) on.push(`${base};2;${(value >> 16) & 255};${(value >> 8) & 255};${value & 255}`);
    else if (palette) on.push(`${base};5;${value}`);
  };
  color(38, cell.isFgRGB(), cell.isFgPalette(), cell.getFgColor());
  color(48, cell.isBgRGB(), cell.isBgPalette(), cell.getBgColor());
  return on.join(";");
}

/** What a phone of that many lines sees of a terminal, that far up in its history. The phone cuts what does not fit at its sides. */
export function screenOf(xterm: Pick<Terminal, "buffer" | "modes">, rows: number, up: number): RemoteScreen {
  const b = xterm.buffer.active;
  const full = b.type === "alternate";
  const top = Math.max(0, b.cursorY + 1 - rows);
  const far = full ? 0 : Math.max(0, Math.min(up, b.baseY + top));
  const from = b.baseY + top - far;
  const cell = b.getNullCell();
  const lines = Array.from({ length: rows }, (_, y) => {
    const line = b.getLine(from + y);
    const runs: [string, string][] = [];
    for (let x = 0; line && x < line.length; x++) {
      const now = line.getCell(x, cell);
      if (!now || !now.getWidth()) continue;
      const text = now.isInvisible() ? " ".repeat(now.getWidth()) : now.getChars() || " ";
      const look = lookOf(now);
      const last = runs.at(-1);
      if (last && last[1] === look) last[0] += text;
      else runs.push([text, look]);
    }
    const last = runs.at(-1);
    if (last && !last[1]) last[0] = last[0].trimEnd();
    return runs.filter(([text]) => text);
  });
  const { mouseTrackingMode, bracketedPasteMode, applicationCursorKeysMode } = xterm.modes;
  return { lines, x: b.cursorX, y: b.cursorY - top, top, up: far, full, mouse: mouseTrackingMode !== "none", paste: bracketedPasteMode, arrows: applicationCursorKeysMode };
}

/** What each phone that is looking is sent: only while it looks, and only what it sees. */
class View {
  private up = 0;
  /** Where the history ended the last time: what arrives meanwhile does not move what is being read. */
  private base = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending = false;
  private sent = 0;
  private dirty = false;
  private stopped = false;
  private readonly heard: { dispose: () => void }[];
  private readonly term;
  constructor(
    private readonly ticket: string,
    private readonly id: string,
    private rows: number,
  ) {
    this.term = terms.get(id);
    const xterm = this.term?.xterm;
    this.heard = xterm ? [xterm.onWriteParsed(() => this.soon()), xterm.onResize(() => this.soon())] : [];
    void this.send();
  }
  size(rows: number) {
    this.rows = rows;
    this.soon(0);
  }
  scroll(by: number | null) {
    this.up = by === null ? 0 : Math.max(0, this.up + by);
    this.soon(0);
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    for (const one of this.heard) one.dispose();
  }
  /** The first change goes at once, as the echo of a key. The ones that follow it go together. */
  private soon(ms = Math.max(0, this.sent + 60 - Date.now())) {
    this.dirty = true;
    if (!this.sending && this.timer === undefined && !this.stopped) this.timer = setTimeout(() => void this.send(), ms);
  }
  private async send() {
    this.timer = undefined;
    const { term } = this;
    if (this.stopped || !term || terms.get(this.id) !== term || term.snapshot().phase !== "running") return;
    this.sending = true;
    this.sent = Date.now();
    this.dirty = false;
    try {
      const { baseY } = term.xterm.buffer.active;
      if (this.up > 0) this.up += Math.max(0, baseY - this.base);
      this.base = baseY;
      const screen = screenOf(term.xterm, this.rows, this.up);
      this.up = screen.up;
      await ipc.remoteFrame(this.ticket, screen);
    } catch {
      if (!this.stopped) void stopRemote();
    } finally {
      this.sending = false;
      if (this.dirty) this.soon();
    }
  }
}

const views = new Map<string, View>();
let generation = 0;
let ends: ReturnType<typeof setTimeout> | undefined;

function hear(event: RemoteEvent) {
  const change = (session: number, looking: string | null) => useRemote.setState((s) => ({ guests: s.guests.map((one) => (one.session === session ? { ...one, looking } : one)) }));
  if (event.type === "in") {
    const { session, device, ip } = event;
    useRemote.setState((s) => ({ guests: [...s.guests, { session, device, ip, looking: null }] }));
    void arrived(device, ip);
  } else if (event.type === "out") useRemote.setState((s) => ({ guests: s.guests.filter((one) => one.session !== event.session) }));
  else if (event.type === "look") {
    views.set(event.ticket, new View(event.ticket, event.id, event.rows));
    change(event.session, event.id);
  } else if (event.type === "leave") {
    views.get(event.ticket)?.stop();
    views.delete(event.ticket);
    change(event.session, null);
  } else if (event.type === "size") views.get(event.ticket)?.size(event.rows);
  else views.get(event.ticket)?.scroll(event.by);
}
/** Somebody is in this computer: it is said also in the quiet hours, and without a sound. */
async function arrived(device: string, ip: string) {
  const says = t(`${device} se conectó por SSH`, `${device} connected over SSH`);
  toast(says, { label: t("Expulsar", "Send away"), run: () => void kick(device) }, 15_000);
  if (!useWorkspace.getState().windowFocused) await ipc.notifyNative(`ssh-${crypto.randomUUID()}`, says, ip, false).catch(() => false);
}
function forget() {
  generation++;
  clearTimeout(ends);
  for (const view of views.values()) view.stop();
  views.clear();
  useRemote.setState({ server: null, guests: [], choices: [], until: 0, expired: false });
}

const words = () => ({
  read: t("solo lectura", "read only"),
  answer: t("responder", "answer"),
  control: t("control", "control"),
  closed: t("cerrada", "closed"),
  keys: t("Ctrl+] menú   q salir", "Ctrl+] menu   q quit"),
  choose: t("Número e Intro", "Number and Enter"),
  connecting: t("Conectando…", "Connecting…"),
  writing: t("Escribe", "Writing:"),
  free: t("Nadie escribe. Ctrl+] y vuelve a entrar para escribir tú.", "Nobody is writing. Ctrl+] and come in again to write."),
  full: t("Ya hay cuatro teléfonos conectados.", "There are already four phones connected."),
  expired: t("Se acabó el tiempo para escribir. Renuévalo en el equipo.", "The time to type is over. Renew it on the computer."),
  above: t("líneas arriba", "lines up"),
});

/** From now, for the minutes that were chosen. The clock of the server is the one that counts; this one is to show it. */
function timed(): number {
  const { sshMinutes } = settings();
  const until = sshMinutes > 0 ? Date.now() + sshMinutes * 60_000 : 0;
  return until;
}
function show(until: number) {
  clearTimeout(ends);
  useRemote.setState({ until, expired: false });
  if (until) ends = setTimeout(() => useRemote.setState({ expired: true }), until - Date.now());
}

export async function startRemote(ip: string, port: number, choices: ShareChoice[]) {
  if (useRemote.getState().busy || useRemote.getState().server) return;
  const current = ++generation;
  const until = timed();
  useRemote.setState({ busy: true });
  try {
    const server = await ipc.remoteStart(ip, port, until, choices, words(), (event) => {
      if (generation === current) hear(event);
    });
    useRemote.setState({ server, choices });
    show(until);
  } finally {
    useRemote.setState({ busy: false });
  }
}
export async function stopRemote() {
  useRemote.setState({ busy: true });
  try {
    await ipc.remoteStop();
    forget();
  } finally {
    useRemote.setState({ busy: false });
  }
}
export async function renewRemote() {
  const until = timed();
  await ipc.remoteRenew(until);
  show(until);
}
/** Out, and not back in until SSH is started again. */
export const kick = (device: string) => ipc.remoteKick(device);

export const readDevices = async () => useRemote.setState({ devices: await ipc.remoteDevices() });
export const addDevice = async (name: string, key: string) => useRemote.setState({ devices: await ipc.remoteDeviceAdd(name, key) });
export const removeDevice = async (name: string) => useRemote.setState({ devices: await ipc.remoteDeviceRemove(name) });
