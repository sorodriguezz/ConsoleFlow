# ConsoleFlow shell integration for zsh — login shells only: reads the user's .zprofile, where
# Homebrew, nvm, pnpm and asdf put their PATH entries. See .zshenv for the ZDOTDIR dance.
if [[ -n "${CONSOLEFLOW_USER_ZDOTDIR-}" ]]; then
  __consoleflow_zdotdir="$ZDOTDIR"
  ZDOTDIR="$CONSOLEFLOW_USER_ZDOTDIR"
  if [[ "$ZDOTDIR" != "$__consoleflow_zdotdir" && -r "$ZDOTDIR/.zprofile" ]]; then
    builtin source "$ZDOTDIR/.zprofile"
  fi
  CONSOLEFLOW_USER_ZDOTDIR="$ZDOTDIR"
  ZDOTDIR="$__consoleflow_zdotdir"
fi
