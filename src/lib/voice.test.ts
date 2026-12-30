import { describe, expect, it } from "vitest";
import { defaultKey } from "./keys";
import { asCommand, joined, pickLanguage, voiceLanguageName } from "./voice";

describe("dictation", () => {
  const all = ["en-ID", "en-PH", "en-US", "es-CL"];
  it("listens to the language of who speaks, and to none before writing nonsense", () => {
    expect(pickLanguage("", all, "es-CL", "en")).toBe("es-CL");
    expect(pickLanguage("", all, "es_AR", "en")).toBe("es-CL");
    expect(pickLanguage("", all, "en-GB", "es")).toBe("en-US");
    expect(pickLanguage("en-PH", all, "es-CL", "es")).toBe("en-PH");
    // The one that was chosen was taken away.
    expect(pickLanguage("fr-FR", all, "es-CL", "es")).toBe("es-CL");
    expect(pickLanguage("", all, "de-DE", "en")).toBe("en-US");
    expect(pickLanguage("", ["es-CL"], "de-DE", "en")).toBeNull();
    expect(pickLanguage("", [], null, "es")).toBeNull();
  });
  it("writes a command as a command", () => {
    expect(asCommand("Git status.")).toBe("git status");
    expect(asCommand("README.")).toBe("README");
    expect(asCommand("Cd ..")).toBe("cd ..");
    expect(asCommand("Ñandú")).toBe("ñandú");
    expect(asCommand("")).toBe("");
  });
  it("leaves a space only where one goes", () => {
    expect(["", "a", "a ", "(", "¿", "fin."].map((before) => joined(before, "Hola"))).toEqual(["Hola", " Hola", "Hola", "Hola", "Hola", " Hola"]);
    expect(joined("a", ", b")).toBe(", b");
  });
  it("has names, and a key only on a Mac", () => {
    expect(voiceLanguageName("es-CL", "es")).toBe("Español (Chile)");
    expect(defaultKey("voice.toggle", true)).toBe("mod+shift+u");
    expect(defaultKey("voice.toggle", false)).toBe("");
  });
});
