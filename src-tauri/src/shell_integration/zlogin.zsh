# ConsoleFlow shell integration for zsh — login shells only, and the last file zsh reads: the user's
# .zlogin, then ZDOTDIR goes back to the user's so a `zsh` typed at this prompt starts normally.
if [[ -n "${CONSOLEFLOW_USER_ZDOTDIR-}" ]]; then
  __consoleflow_zdotdir="$ZDOTDIR"
  ZDOTDIR="$CONSOLEFLOW_USER_ZDOTDIR"
  if [[ "$ZDOTDIR" != "$__consoleflow_zdotdir" && -r "$ZDOTDIR/.zlogin" ]]; then
    builtin source "$ZDOTDIR/.zlogin"
  fi
  CONSOLEFLOW_USER_ZDOTDIR="$ZDOTDIR"
  ZDOTDIR="$__consoleflow_zdotdir"
  if (( $+functions[__consoleflow_restore_zdotdir] )); then
    __consoleflow_restore_zdotdir
  fi
fi
