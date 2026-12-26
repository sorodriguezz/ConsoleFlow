# ConsoleFlow shell integration for zsh — the first of four files zsh reads from $ZDOTDIR.
#
# ConsoleFlow points ZDOTDIR at the folder holding this file, so zsh reads *these* startup files
# instead of the user's, and each of them reads the user's own straight back. The user's real
# folder arrives in CONSOLEFLOW_USER_ZDOTDIR (their ZDOTDIR, or HOME when they set none). ZDOTDIR is
# put back to it around every user file, because a .zshenv that sources "$ZDOTDIR/aliases.zsh"
# must find *their* aliases, not ours. Nothing in the user's home is ever written.
#
# A user .zshenv that sets ZDOTDIR itself (the XDG pattern) is respected: whatever ZDOTDIR is
# after it ran becomes the folder the next three files read from.
if [[ -n "${CONSOLEFLOW_USER_ZDOTDIR-}" ]]; then
  __consoleflow_zdotdir="$ZDOTDIR"
  ZDOTDIR="$CONSOLEFLOW_USER_ZDOTDIR"
  if [[ "$ZDOTDIR" != "$__consoleflow_zdotdir" && -r "$ZDOTDIR/.zshenv" ]]; then
    builtin source "$ZDOTDIR/.zshenv"
  fi
  CONSOLEFLOW_USER_ZDOTDIR="$ZDOTDIR"
  ZDOTDIR="$__consoleflow_zdotdir"
fi
