import { contrast, DARK, LIGHT, mix, readable, type Theme } from "./theme";

/** The themes the app comes with. Their colours are the published ones of each; only what could not be read on its own
 *  ground is moved, and no more than it takes. */

export type Family = "black" | "neon" | "retro" | "classic" | "light";
export interface Known extends Theme {
  family: Family;
}

const LEAST = 3;
/** Those sixteen, over another ground. The black is a ground and not a letter: it stays. */
export const inked = (ansi: string[], bg: string, text: string) => ansi.map((color, at) => (at === 0 ? color : readable(color, bg, text, LEAST)));

function made(family: Family, id: string, name: string, bg: string, panel: string, ink: string, accent: string, colors: string): Known {
  const dark = family !== "light";
  const strongest = dark ? "#ffffff" : "#000000";
  // It is also written over what is lit, which is nearer to it than the ground.
  const lit = (text: string) => Math.min(contrast(text, mix(panel, text, dark ? 0.12 : 0.09)), contrast(text, mix(bg, text, dark ? 0.2 : 0.16)));
  let text = ink;
  for (let step = 1; lit(text) < 5 && step <= 20; step++) text = mix(ink, strongest, step / 20);
  return { id, name, dark, family, accent, ui: { bg, panel, text }, ansi: inked(colors.split(" ").map((one) => `#${one}`), bg, text) };
}

const VIVID = "2a2a2e ff5c5c 3ddc84 ffd23f 4d9fff c77dff 2ce5e5 d6d6da 7a7a82 ff8a8a 7af0ae ffe27a 86bfff dca8ff 7ff3f3 ffffff";
export const THEMES: Known[] = [
  // Black of the kind that turns the pixel off.
  made("black", "amoled", "Amoled", "#000000", "#000000", "#f2f2f4", "#5aa2ff", VIVID),
  made("black", "amoled-mint", "Amoled Mint", "#000000", "#000000", "#e6fff4", "#2ee6a6", "1f2b27 ff6b7a 2ee6a6 e8e06a 4cc3ff b69cff 4ff0d8 cfe3da 6f857c ff96a1 7df5c8 f4ee9c 8bd9ff d2c1ff 97f8ea ffffff"),
  made("black", "amoled-ember", "Amoled Ember", "#000000", "#000000", "#fff1e6", "#ff8a3d", "2b2320 ff5a4f a6d65c ffb52e 6fb3e8 e88ac0 6fd0c0 e0d2c6 8a7a6e ff8a7d c4ea86 ffcf73 9ccdf2 f3b0d6 9be4d8 ffffff"),
  made("black", "amoled-violet", "Amoled Violet", "#000000", "#000000", "#f3edff", "#b18cff", "261f33 ff6d9d 6fe3a1 f2c96b 8aa4ff b18cff 7fd8f2 d8cfe8 7d7291 ff9abb 9cf0c0 f9dd9b b1c2ff d0b8ff aee8f9 ffffff"),
  made("black", "vercel", "Vercel", "#000000", "#010101", "#dce3ea", "#f75f8f", "34393e e61f44 62c073 43aaf9 43aaf9 f75f8f b267e6 dce3ea 454d54 e61f44 b7f0e5 a7d1f5 a7d1f5 f75f8f d7c9f0 dce3ea"),

  made("neon", "synthwave", "Synthwave '84", "#262335", "#1d1a2b", "#f4eeff", "#ff7edb", "3b3552 fe4450 72f1b8 fede5d 36a3ff ff7edb 03edf9 e4def2 848bbd ff6b74 9cf7cf fff08a 74c0ff ffa6e6 7cf6fd ffffff"),
  made("neon", "cyberpunk", "Cyberpunk", "#0d0b1f", "#07060f", "#e9f7ff", "#f5f02a", "25214a ff2e63 00ff9f f5f02a 2d8cff ff2bd6 00f0ff d6e4f0 6b68a3 ff6b90 6bffc4 fffa80 7ab6ff ff7ae5 7df7ff ffffff"),
  made("neon", "matrix", "Matrix", "#020a04", "#000401", "#b8ffc9", "#00ff66", "0f2a17 ff4f5e 00ff66 c8ff3d 2bd9a0 7dffb0 4dffd2 a4e8b4 4b8f60 ff8590 6bffa0 e0ff8a 79f0cb adffcd 99ffe6 eafff0"),
  made("neon", "laser", "Laser", "#0a0212", "#05000a", "#ffeafd", "#ff2bd6", "2b1138 ff3355 39ff14 ffe600 4d7cff ff2bd6 00e5ff eed6ee 85608f ff7085 86ff6e fff06b 8caaff ff80e8 7af1ff ffffff"),
  made("neon", "tron", "Tron", "#02131c", "#010a10", "#d9f7ff", "#00e5ff", "0b2f40 ff5d3b 3dffb8 ffb627 1ea7ff c58cff 00e5ff c2e4ee 4f8397 ff9078 8affd6 ffd27a 7accff ddb8ff 80f2ff f2fdff"),
  made("neon", "omni-owl", "Omni Owl", "#13111b", "#15121e", "#e1e1e6", "#ff79c6", "201b2d ff79c6 67e480 e7de79 78d1e1 988bc7 a1efe4 e1e1e6 626483 ed4556 00f769 e7de79 78d1e1 988bc7 a4ffff f7f7fb"),
  made("neon", "midnight-synth", "Midnight Synth", "#0c0020", "#07071b", "#dbd4fa", "#ff57f7", "000000 d52132 72f1b8 f9f072 2544ce ff7edb 03edf9 e5e5e5 666666 fe4450 62cca1 53d49e 039ff9 ff7edb 66f7ff e5e5e5"),

  // One phosphor and no other colour: what the sixteen are told apart by is how lit they are, and a little by their hue.
  made("retro", "amber", "Amber", "#170e04", "#100902", "#ffb04d", "#ffd23f", "3a2408 ff7a2e e0a030 ffd23f d98a2b ff9a4a f0b860 ffc27a 9a6420 ff9457 f5bd55 ffe27a f0a548 ffb878 ffd08a ffe9c4"),
  made("retro", "phosphor", "Phosphor", "#04140a", "#020d06", "#4dff88", "#a6ff4d", "0a3319 b8e04a 2fe070 d2ff5c 2bc49a 7af0a0 4df0c0 8fffb4 2a8f50 d0f070 66ff99 e6ff94 58e0b8 a0ffc0 88ffdc e0ffea"),

  { ...DARK, family: "classic" },
  made("classic", "dracula", "Dracula", "#282a36", "#21222c", "#f8f8f2", "#bd93f9", "21222c ff5555 50fa7b f1fa8c bd93f9 ff79c6 8be9fd f8f8f2 6272a4 ff6e6e 69ff94 ffffa5 d6acff ff92df a4ffff ffffff"),
  made("classic", "monokai", "Monokai", "#272822", "#22231c", "#f8f8f2", "#a6e22e", "333333 c4265e 86b42b b3b42b 6a7ec8 8c6bc8 56adbc e3e3dd 666666 f92672 a6e22e e2e22e 819aff ae81ff 66d9ef f8f8f2"),
  made("classic", "one-dark", "One Dark", "#282c34", "#21252b", "#abb2bf", "#61afef", "3f4451 e05561 8cc265 d18f52 4aa5f0 c162de 42b3c2 d7dae0 4f5666 ff616e a5e075 f0a45d 4dc4ff de73ff 4cd1e0 e6e6e6"),
  made("classic", "nord", "Nord", "#2e3440", "#2b303b", "#d8dee9", "#88c0d0", "3b4252 bf616a a3be8c ebcb8b 81a1c1 b48ead 88c0d0 e5e9f0 4c566a bf616a a3be8c ebcb8b 81a1c1 b48ead 8fbcbb eceff4"),
  made("classic", "tokyo-night", "Tokyo Night", "#1a1b26", "#16161e", "#a9b1d6", "#7aa2f7", "363b54 f7768e 73daca e0af68 7aa2f7 bb9af7 7dcfff 787c99 363b54 f7768e 73daca e0af68 7aa2f7 bb9af7 7dcfff acb0d0"),
  made("classic", "gruvbox-dark", "Gruvbox Dark", "#282828", "#1d2021", "#ebdbb2", "#fe8019", "3c3836 cc241d 98971a d79921 458588 b16286 689d6a a89984 928374 fb4934 b8bb26 fabd2f 83a598 d3869b 8ec07c ebdbb2"),
  made("classic", "github-dark", "GitHub Dark", "#0d1117", "#010409", "#c9d1d9", "#58a6ff", "484f58 ff7b72 3fb950 d29922 58a6ff bc8cff 39c5cf b1bac4 6e7681 ffa198 56d364 e3b341 79c0ff d2a8ff 56d4dd ffffff"),
  made("classic", "night-owl", "Night Owl", "#011627", "#01111d", "#d6deeb", "#82aaff", "011627 ef5350 22da6e c5e478 82aaff c792ea 21c7a8 ffffff 575656 ef5350 22da6e ffeb95 82aaff c792ea 7fdbca ffffff"),
  made("classic", "catppuccin-mocha", "Catppuccin Mocha", "#1e1e2e", "#181825", "#cdd6f4", "#cba6f7", "45475a f38ba8 a6e3a1 f9e2af 89b4fa f5c2e7 94e2d5 a6adc8 585b70 f37799 89d88b ebd391 74a8fc f2aede 6bd7ca bac2de"),
  made("classic", "solarized-dark", "Solarized Dark", "#002b36", "#00212b", "#93a1a1", "#268bd2", "073642 dc322f 859900 b58900 268bd2 d33682 2aa198 eee8d5 002b36 cb4b16 586e75 657b83 839496 6c71c4 93a1a1 fdf6e3"),
  made("classic", "panda-syntax", "Panda", "#292a2b", "#242526", "#e6e6e6", "#ff75b5", "000000 ff2c6d 19f9d8 ffb86c 45a9f9 ff75b5 b084eb cdcdcd 757575 ff2c6d 19f9d8 ffcc95 6fc1ff ff9ac1 bcaafe e6e6e6"),
  made("classic", "rose-pine", "Rosé Pine", "#1f1d2e", "#191724", "#e0def4", "#ebbcba", "26233a eb6f92 31748f f6c177 9ccfd8 c4a7e7 ebbcba e0def4 6e6a86 eb6f92 31748f f6c177 9ccfd8 c4a7e7 ebbcba e0def4"),
  made("classic", "everforest", "Everforest", "#2d353b", "#232a2e", "#d3c6aa", "#a7c080", "475258 e67e80 a7c080 dbbc7f 7fbbb3 d699b6 83c092 d3c6aa 859289 e67e80 a7c080 dbbc7f 7fbbb3 d699b6 83c092 e6dcc4"),
  made("classic", "kanagawa", "Kanagawa", "#1f1f28", "#16161d", "#dcd7ba", "#7e9cd8", "2a2a37 c34043 76946a c0a36e 7e9cd8 957fb8 6a9589 c8c093 727169 e82424 98bb6c e6c384 7fb4ca 938aa9 7aa89f dcd7ba"),
  made("classic", "ayu-dark", "Ayu Dark", "#0f131a", "#0b0e14", "#bfbdb6", "#e6b450", "1e232b ea6c73 7fd962 f9af4f 53bdfa cda1fa 90e1c6 c7c7c7 686868 f07178 aad94c ffb454 59c2ff d2a6ff 95e6cb ffffff"),

  { ...LIGHT, family: "light" },
  made("light", "github-light", "GitHub Light", "#f9fafc", "#f6f8fa", "#24292f", "#0969da", "24292f cf222e 116329 4d2d00 0969da 8250df 1b7c83 6e7781 57606a a40e26 1a7f37 633c01 218bff a475f9 3192aa 8c959f"),
  made("light", "solarized-light", "Solarized Light", "#fdf6e3", "#eee8d5", "#586e75", "#268bd2", "073642 dc322f 859900 b58900 268bd2 d33682 2aa198 eee8d5 002b36 cb4b16 586e75 657b83 839496 6c71c4 93a1a1 fdf6e3"),
  made("light", "gruvbox-light", "Gruvbox Light", "#fbf1c7", "#f2e5bc", "#3c3836", "#af3a03", "ebdbb2 cc241d 98971a d79921 458588 b16286 689d6a 7c6f64 928374 9d0006 79740e b57614 076678 8f3f71 427b58 3c3836"),
  made("light", "catppuccin-latte", "Catppuccin Latte", "#eff1f5", "#e6e9ef", "#4c4f69", "#8839ef", "5c5f77 d20f39 40a02b df8e1d 1e66f5 ea76cb 179299 acb0be 6c6f85 de293e 49af3d eea02d 456eff fe85d8 2d9fa8 bcc0cc"),
  made("light", "tokyo-night-light", "Tokyo Night Light", "#d5d6db", "#cbccd1", "#343b58", "#2959aa", "343b58 8c4351 33635c 8f5e15 2959aa 7b43ba 006c86 707280 343b58 8c4351 33635c 8f5e15 2959aa 7b43ba 006c86 707280"),
  made("light", "ayu-light", "Ayu Light", "#fcfcfc", "#f3f4f5", "#5c6166", "#c65d00", "000000 f06b6c 6cbf43 e7a100 21a1e2 a176cb 4abc96 c7c7c7 686868 f07171 86b300 eba400 22a4e6 a37acc 4cbf99 d1d1d1"),
  made("light", "night-owl-light", "Night Owl Light", "#fbfbfb", "#f0f0f0", "#403f53", "#4876d6", "403f53 de3d3b 08916a e0af02 288ed7 d6438a 2aa298 93a1a1 403f53 de3d3b 08916a daaa01 288ed7 d6438a 2aa298 93a1a1"),
  made("light", "rose-pine-dawn", "Rosé Pine Dawn", "#fffaf3", "#f2ece4", "#575279", "#907aa9", "f2e9e1 b4637a 286983 ea9d34 56949f 907aa9 d7827e 575279 797593 b4637a 286983 ea9d34 56949f 907aa9 d7827e 575279"),
  made("light", "noctis-hibernus", "Noctis Hibernus", "#f4f6f6", "#e7f2f3", "#005661", "#0095a8", "003b42 e34e1c 00b368 f49725 0094f0 ff5792 00bdd6 8ca6a6 004d57 ff4000 00d17a ff8c00 0fa3ff ff6b9f 00cbe6 bbc3c4"),
  made("light", "pink-candy-light", "Pink Candy", "#fff6fa", "#ffeef5", "#565869", "#c2368a", "fafbfc ff5c57 2dae58 c69613 09a1ed c75af3 27b0ac 565869 8b8fa0 db3839 1e9347 a1790c 1684c2 a853cb 288d8a 343545"),
  made("light", "one-light", "One Light", "#fafafa", "#ececed", "#383a42", "#4078f2", "383a42 e45649 50a14f c18401 4078f2 a626a4 0184bc a0a1a7 4f525e e06c75 98c379 e5c07b 61afef c678dd 56b6c2 fafafa"),
];

export const themeById = (id: string, own: Theme[]): Theme | undefined => THEMES.find((one) => one.id === id) ?? own.find((one) => one.id === id);

/** Whether it is seen as in a screen of its time. What it is depends on its ground, whatever its colours are. */
export const isRetro = (theme: Theme): boolean => THEMES.some((one) => one.family === "retro" && one.id === theme.id.split("+")[0]);

/** The ground of one with the colours of another. */
export function mixed(ground: Theme, colors: Theme): Theme {
  if (ground.id === colors.id) return ground;
  return { id: `${ground.id}+${colors.id}`, name: `${ground.name} + ${colors.name}`, dark: ground.dark, ui: ground.ui, ansi: inked(colors.ansi, ground.ui.bg, ground.ui.text), accent: colors.accent };
}
