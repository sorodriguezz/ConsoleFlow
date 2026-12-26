/**
 * What is typed, from the hidden field of the emulator to the program: each letter once, and none left behind.
 *
 * xterm leaves letters in that field and, when the input method of the system hands one over (its key says 229),
 * compares the whole field with what it was. macOS completes and corrects what it finds there, and then "what is
 * new" was everything typed since the last Enter, sent again. Here what arrives is read from the event itself, and
 * the field is emptied: the system finds nothing to complete.
 */
export class Typing {
  /** A letter is being made of several keys, or its last word is still being read: that is xterm's. */
  private composing = false;
  private begun = false;
  /** The key said its letter by itself, and xterm sent it: what goes into the field is a copy. */
  private pressed = false;

  constructor(
    host: HTMLElement,
    private readonly field: HTMLTextAreaElement,
    private readonly send: (data: string) => void,
    /** A screen reader reads what is typed from the field. */
    private readonly keeps: () => boolean,
  ) {
    for (const [name, value] of [["autocomplete", "off"], ["autocorrect", "off"], ["writingsuggestions", "false"]]) field.setAttribute(name, value);
    // On the host and on the way down: before xterm, which listens on the field.
    host.addEventListener("keydown", () => (this.pressed = false), true);
    host.addEventListener("keypress", () => (this.pressed = true), true);
    host.addEventListener("beforeinput", (event) => {
      // What was typed is already in the program: it cannot be changed for something else from here.
      if (event.inputType === "insertReplacementText") event.preventDefault();
    }, true);
    host.addEventListener("input", (event) => this.input(event as InputEvent), true);
    host.addEventListener("compositionstart", () => (this.composing = this.begun = true), true);
    host.addEventListener("compositionend", (event) => {
      // WebKit ends some that never began, with what it offered to complete.
      if (!this.begun) return event.stopPropagation();
      this.begun = false;
    }, true);
    // On the field and after xterm's own: it reads the field a moment later, and only then is it emptied.
    field.addEventListener("compositionend", () =>
      setTimeout(() => {
        if (this.begun) return;
        this.composing = false;
        this.empty();
      }),
    );
  }

  /** Whether xterm has to see this key. The ones of an input method arrive as text, in `input`. */
  key(event: KeyboardEvent): boolean {
    if (event.keyCode !== 229 || event.isComposing || this.composing) return true;
    if (event.key === "Backspace") {
      event.preventDefault();
      this.send("\x7f");
    }
    return false;
  }

  private input(event: InputEvent) {
    if (this.composing || event.isComposing) return;
    event.stopPropagation();
    const { pressed } = this;
    this.pressed = false;
    if (!pressed) {
      if (event.inputType === "insertText" && event.data) this.send(event.data);
      else if (event.inputType === "insertLineBreak" || event.inputType === "insertParagraph") this.send("\r");
    }
    this.empty();
  }
  private empty() {
    if (!this.keeps() && this.field.value) this.field.value = "";
  }
}
