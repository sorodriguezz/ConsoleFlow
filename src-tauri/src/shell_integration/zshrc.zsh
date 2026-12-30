# ConsoleFlow shell integration for zsh — interactive shells: the user's .zshrc, then the hooks.
#
# The hooks print OSC escape sequences the terminal pane reads and never draws:
#
#   ESC ] 133 ; A BEL             a prompt is about to be drawn
#   ESC ] 133 ; B BEL             the prompt ends here: what is typed starts
#   ESC ] 633 ; E ; <b64> BEL     the command line about to run, base64 of its UTF-8
#   ESC ] 133 ; C BEL             the command's output starts
#   ESC ] 133 ; D ; <code> BEL    a command finished, with its exit status
#   ESC ] 7 ; file://<host><path> BEL   the working directory
#
# Per prompt the order is D (only when a command actually ran), then 7, then A. They are appended
# *last* to precmd_functions / preexec_functions, so A lands after every other precmd hook has
# had its say and right before the prompt is drawn.
if [[ -n "${CONSOLEFLOW_USER_ZDOTDIR-}" ]]; then
  __consoleflow_zdotdir="$ZDOTDIR"
  # /etc/zshrc (macOS) set HISTFILE from ${ZDOTDIR:-$HOME} while ZDOTDIR was ours. History belongs
  # in the user's folder, and their own .zshrc may still move it.
  if [[ "${HISTFILE-}" == "$__consoleflow_zdotdir"/* ]]; then
    HISTFILE="$CONSOLEFLOW_USER_ZDOTDIR/.zsh_history"
  fi
  ZDOTDIR="$CONSOLEFLOW_USER_ZDOTDIR"
  if [[ "$ZDOTDIR" != "$__consoleflow_zdotdir" && -r "$ZDOTDIR/.zshrc" ]]; then
    builtin source "$ZDOTDIR/.zshrc"
  fi
  CONSOLEFLOW_USER_ZDOTDIR="$ZDOTDIR"
  ZDOTDIR="$__consoleflow_zdotdir"
fi

# Puts ZDOTDIR back to what the user had — unset if they had none — and drops the variables that
# only existed to carry it here. Called from whichever of our files zsh reads last.
__consoleflow_restore_zdotdir() {
  if [[ -n "${CONSOLEFLOW_ZDOTDIR_UNSET-}" && "${CONSOLEFLOW_USER_ZDOTDIR-}" == "$HOME" ]]; then
    builtin unset ZDOTDIR
  elif [[ -n "${CONSOLEFLOW_USER_ZDOTDIR-}" ]]; then
    builtin export ZDOTDIR="$CONSOLEFLOW_USER_ZDOTDIR"
  fi
  builtin unset CONSOLEFLOW_USER_ZDOTDIR CONSOLEFLOW_ZDOTDIR_UNSET __consoleflow_zdotdir
}

if [[ -z "${__consoleflow_hooked-}" ]]; then
  typeset -g __consoleflow_hooked=1
  typeset -g __consoleflow_ran=

  # The working directory as a file URL. Percent-encodes what would break the URL (%, space, #, ?);
  # everything else, non-ASCII included, travels as its raw UTF-8.
  __consoleflow_cwd() {
    emulate -L zsh
    local p="${PWD//\%/%25}"
    p="${p// /%20}"
    p="${p//\#/%23}"
    p="${p//\?/%3F}"
    builtin printf '\033]7;file://%s%s\007' "${HOST-}" "$p"
  }

  # The prompt of the app. Its file says how it looks and is read every time, so what changes in the
  # settings is seen at once. A folder or a branch goes in through `psvar`, which zsh writes as it is:
  # nothing in a name is expanded or run. `%21v`, always empty, is how ours is told from the user's.
  typeset -g __consoleflow_prompt_file="${CONSOLEFLOW_PROMPT-}" __consoleflow_theirs= __consoleflow_right= __consoleflow_at=
  typeset -g __consoleflow_slow=
  builtin unset CONSOLEFLOW_PROMPT
  builtin zmodload zsh/datetime 2>/dev/null

  __consoleflow_git() {
    emulate -L zsh
    local dir="$PWD" head git line far
    local -a all
    while [[ ! -e "$dir/.git" ]]; do
      [[ "$dir" == */* && -n "$dir" && "$dir" != / ]] || return 1
      dir="${dir%/*}"
    done
    git="$dir/.git"
    if [[ -f "$git" ]]; then
      IFS= read -r git < "$git" 2>/dev/null
      git="${git#gitdir: }"
      [[ "$git" == /* ]] || git="$dir/$git"
    fi
    IFS= read -r head < "$git/HEAD" 2>/dev/null
    case "$head" in
      "ref: refs/heads/.invalid") [[ -n "$__consoleflow_p_git" ]] && head="$(command git -C "$dir" symbolic-ref --short HEAD 2>/dev/null)" ;;
      "ref: refs/heads/"*) head="${head#ref: refs/heads/}" ;;
      *) head="${head[1,7]}" ;;
    esac
    [[ -n "$head" ]] || return 1
    __consoleflow_branch="$head"
    __consoleflow_changed= __consoleflow_far= __consoleflow_count=
    # Where looking takes long twice in a row, it is not looked at again: a prompt does not wait for a
    # repository. Once may only be that Git was not in memory.
    if [[ -n "$__consoleflow_p_git" && "$__consoleflow_slow" != *":$dir:"*":$dir:"* ]]; then
      local -F before="${EPOCHREALTIME:-0}"
      if [[ -n "$__consoleflow_p_count" ]]; then
        all=("${(@f)$(GIT_OPTIONAL_LOCKS=0 command git -c core.fsmonitor=false -C "$dir" status --porcelain --branch --ignore-submodules=dirty 2>/dev/null)}")
        (( $#all > 1 )) && __consoleflow_changed=1 __consoleflow_count=$(( $#all - 1 ))
        # `## main...origin/main [ahead 1, behind 2]`: a branch cannot have a space in its name.
        line="$all[1]"
        if [[ "$line" == *" ["* ]]; then
          line="${line##* \[}"
          [[ "$line" == *"ahead "* ]] && far="${line#*ahead }" && __consoleflow_far+=" ↑${far%%[^0-9]*}"
          [[ "$line" == *"behind "* ]] && far="${line#*behind }" && __consoleflow_far+=" ↓${far%%[^0-9]*}"
        fi
      else
        __consoleflow_changed="$(GIT_OPTIONAL_LOCKS=0 command git -c core.fsmonitor=false -C "$dir" status --porcelain --ignore-submodules=dirty 2>/dev/null | command head -c 1)"
      fi
      if (( ${EPOCHREALTIME:-0} - before > 0.4 )); then
        __consoleflow_slow+=":$dir:"
      else
        __consoleflow_slow="${__consoleflow_slow//":$dir:"/}"
      fi
    fi
    return 0
  }

  __consoleflow_prompt() {
    emulate -L zsh
    [[ -n "$__consoleflow_prompt_file" && -r "$__consoleflow_prompt_file" ]] || return
    local -i ret=$1 total slot=21 room
    local -A vals
    builtin source "$__consoleflow_prompt_file"
    if [[ -n "$__consoleflow_p_path" && ":$PATH:" != *":$__consoleflow_p_path:"* ]]; then
      PATH="$__consoleflow_p_path:$PATH"
    fi
    [[ "$PROMPT" == *%21v* ]] || __consoleflow_theirs="$PROMPT"
    local ours=
    case "$__consoleflow_p_mode" in
      always) ours=1 ;;
      stock) case "$__consoleflow_theirs" in "%n@%m %1~ %# " | "%m%# " | "[%n@%m]%~%# ") ours=1 ;; esac ;;
    esac
    if [[ -z "$ours" ]]; then
      [[ "$PROMPT" == *%21v* ]] && PROMPT="$__consoleflow_theirs"
      [[ -n "$__consoleflow_right" ]] && RPROMPT="$__consoleflow_right" __consoleflow_right=
      return
    fi
    [[ -n "${RPROMPT-}" ]] && __consoleflow_right="$RPROMPT" RPROMPT=
    local out="%21v$__consoleflow_p_open" piece value last= name
    local -a parts
    psvar[21]=
    room=$(( ${COLUMNS:-0} > 0 ? COLUMNS - ${__consoleflow_p_rest:-0} : 9999 ))
    for piece in ${=__consoleflow_p_pieces}; do
      value=
      case "$piece" in
        who) value="${(%):-%n@%m}" ;;
        dir)
          value="$PWD"
          [[ "$value" == "$HOME" || "$value" == "$HOME"/* ]] && value="~${value#$HOME}"
          parts=("${(@s:/:)value}")
          [[ -z "$__consoleflow_p_full" ]] && (( $#parts > 3 )) && value="…/$parts[-2]/$parts[-1]"
          [[ "$__consoleflow_p_full" == name && -n "$parts[-1]" ]] && value="$parts[-1]"
          ;;
        git) __consoleflow_git && value="$__consoleflow_branch" ;;
        env) value="${${VIRTUAL_ENV:-${CONDA_DEFAULT_ENV-}}:t}" ;;
        took)
          total=$__consoleflow_took
          (( total >= 60 )) && value="$(( total / 60 )) min $(( total % 60 )) s"
          (( total >= 2 && total < 60 )) && value="$total s"
          ;;
        jobs) value="${(%):-%j}"; [[ "$value" == 0 ]] && value= ;;
        code) (( ret )) && value="$ret" ;;
        clock) value="${(%):-%D{%H:%M\}}" ;;
      esac
      value="${value//[[:cntrl:]]/}"
      [[ -n "$value" ]] || continue
      name=__consoleflow_p_wide_$piece
      vals[$piece]="$value"
      (( room -= ${(P)name:-0} + $#value ))
    done
    # What does not fit is shortened: a line that wraps breaks the drawing. First goes what is missed least.
    [[ -n "${vals[git]-}" && -n "$__consoleflow_changed" ]] && (( room -= 2 + $#__consoleflow_count ))
    [[ -n "${vals[git]-}" ]] && (( room -= $#__consoleflow_far ))
    for piece in clock who jobs env took; do
      (( room < 0 )) && [[ -n "${vals[$piece]-}" ]] || continue
      name=__consoleflow_p_wide_$piece
      (( room += ${(P)name:-0} + ${#vals[$piece]} ))
      vals[$piece]=
    done
    value="${vals[dir]-}"
    if (( room < 0 )) && [[ "$value" == */?* ]]; then
      (( room += $#value ))
      value="${value##*/}"
      (( room -= $#value ))
      vals[dir]="$value"
    fi
    if (( room < 0 )) && [[ -n "${vals[git]-}" ]]; then
      (( room += $#__consoleflow_far + $#__consoleflow_count ))
      __consoleflow_far= __consoleflow_count=
    fi
    for piece in git dir; do
      value="${vals[$piece]-}"
      (( room < 0 && $#value > 6 )) || continue
      total=$(( $#value + room - 1 ))
      (( total < 5 )) && total=5
      (( room += $#value - total - 1 ))
      vals[$piece]="${value[1,total]}…"
    done
    for piece in ${=__consoleflow_p_pieces}; do
      value="${vals[$piece]-}"
      [[ -n "$value" ]] || continue
      (( slot++ ))
      psvar[$slot]="$value"
      if [[ -n "$last" && -n "$__consoleflow_p_sep" ]]; then
        name=__consoleflow_p_from_$last; out+="${(P)name}"
        name=__consoleflow_p_onto_$piece; out+="${(P)name}$__consoleflow_p_sep"
      else
        name=__consoleflow_p_lead_$piece; out+="${(P)name}"
      fi
      name=__consoleflow_p_start_$piece; out+="${(P)name}%${slot}v"
      if [[ "$piece" == git ]]; then
        out+="$__consoleflow_far"
        [[ -n "$__consoleflow_changed" ]] && out+="$__consoleflow_p_dirty$__consoleflow_count"
      fi
      name=__consoleflow_p_end_$piece; out+="${(P)name}"
      last="$piece"
    done
    name=__consoleflow_p_tail_$last; out+="${(P)name-}"
    (( ret )) && out+="$__consoleflow_p_ko" || out+="$__consoleflow_p_ok"
    PROMPT="$out"
  }

  # The last thing of the prompt, inside it: whenever zsh draws it again, after a list of names or a
  # change of width, it says again where what is typed starts.
  typeset -g __consoleflow_typed=$'%{\033]133;B\007%}'

  # Which of the arrows with ⇧ (2), ⌥ (3) and Ctrl (5) nobody has given a meaning: zsh would ring and write the end of
  # their sequence, so the window gives them one. Asked once, after the user's own files.
  __consoleflow_free_keys() {
    typeset -g __consoleflow_keys=vi
    [[ "$(bindkey '^A')" == *beginning-of-line ]] && __consoleflow_keys=emacs
    local mod
    for mod in 2 3 5; do
      [[ "$(bindkey "^[[1;${mod}A")$(bindkey "^[[1;${mod}D")" == *undefined-key*undefined-key ]] && __consoleflow_keys+=$mod
    done
  }

  __consoleflow_precmd() {
    # First, before anything can overwrite it: the status of the command that just ran.
    local ret=$? percent=
    [[ -o prompt_percent ]] && percent=1
    emulate -L zsh
    typeset -gi __consoleflow_took=0
    if [[ -n "$__consoleflow_ran" ]]; then
      __consoleflow_ran=
      [[ -n "$__consoleflow_at" ]] && (( __consoleflow_took = ${EPOCHREALTIME:-0} - __consoleflow_at ))
      builtin printf '\033]133;D;%s\007' "$ret"
    fi
    PROMPT="${PROMPT%"$__consoleflow_typed"}"
    __consoleflow_prompt $ret
    [[ -n "$percent" ]] && PROMPT+="$__consoleflow_typed"
    __consoleflow_cwd
    [[ -n "${__consoleflow_keys-}" ]] || __consoleflow_free_keys
    builtin printf '\033]133;A;keys=%s\007' "$__consoleflow_keys"
    return $ret
  }

  # Not called for an empty Enter, which is exactly why D is gated on it.
  __consoleflow_preexec() {
    emulate -L zsh
    if (( $+commands[base64] && $+commands[tr] )); then
      builtin printf '\033]633;E;'
      builtin printf '%s' "$1" | command base64 | command tr -d '\n'
      builtin printf '\007'
    fi
    builtin printf '\033]133;C\007'
    __consoleflow_ran=1
    __consoleflow_at="${EPOCHREALTIME-}"
  }

  typeset -ga precmd_functions preexec_functions
  precmd_functions+=(__consoleflow_precmd)
  preexec_functions+=(__consoleflow_preexec)
fi

# A non-login shell reads no .zlogin, so this is its last file.
if [[ ! -o login && -n "${CONSOLEFLOW_USER_ZDOTDIR-}" ]]; then
  __consoleflow_restore_zdotdir
fi
