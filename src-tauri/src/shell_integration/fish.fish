# ConsoleFlow shell integration for fish.
#
# ConsoleFlow starts fish with `--init-command 'source <this file>'`, which fish runs after the user's
# config.fish and before the first prompt, so their configuration is read exactly as it always is
# and nothing in their home is written.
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
# Per prompt the order is D (only when a command actually ran), then 7, then A: fish_postexec
# fires before fish_prompt. Event handlers cannot change the $status the prompt sees.

if not set -q __consoleflow_fish_loaded
    set -g __consoleflow_fish_loaded 1
    set -g __consoleflow_ran 0

    function __consoleflow_preexec --on-event fish_preexec
        # Older fish fires this for an empty line too; that is not a command running.
        set -l typed (string trim -- "$argv[1]")
        if test -z "$typed"
            return
        end
        if command -sq base64; and command -sq tr
            printf '\e]633;E;'
            printf '%s' "$argv[1]" | command base64 | command tr -d '\n'
            printf '\a'
        end
        printf '\e]133;C\a'
        set -g __consoleflow_ran 1
    end

    function __consoleflow_postexec --on-event fish_postexec
        set -l code $status
        if test "$__consoleflow_ran" = 1
            set -g __consoleflow_ran 0
            printf '\e]133;D;%s\a' $code
        end
    end

    function __consoleflow_prompt --on-event fish_prompt
        # %, space, # and ? would break the URL; everything else travels as raw UTF-8.
        set -l p (string replace -a '%' '%25' -- $PWD | string replace -a ' ' '%20' | string replace -a '#' '%23' | string replace -a '?' '%3F')
        set -l host ''
        if set -q hostname
            set host $hostname
        end
        printf '\e]7;file://%s%s\a' "$host" "$p"
        printf '\e]133;A\a'
    end

    # The prompt of the app. Its file says how it looks and is read every time, so what changes in the
    # settings is seen at once. The one there was is kept, and it is the one drawn unless ours is asked for.
    set -g __consoleflow_prompt_file "$CONSOLEFLOW_PROMPT"
    set -e CONSOLEFLOW_PROMPT
    set -g __consoleflow_slow
    set -g __consoleflow_slow_once
    set -g __consoleflow_stock 0
    if functions -q fish_prompt
        string match -qr '(^|/)(embedded:|share/fish/)functions/fish_prompt\.fish$' -- (functions --details fish_prompt)[1]
        and set -g __consoleflow_stock 1
        functions -c fish_prompt __consoleflow_theirs
    else
        set -g __consoleflow_stock 1
        function __consoleflow_theirs
            printf '%s> ' (prompt_pwd)
        end
    end

    function __consoleflow_status
        return $argv[1]
    end

    function __consoleflow_git
        set -l dir $PWD
        while not test -e "$dir/.git"
            if test -z "$dir" -o "$dir" = /
                return 1
            end
            set dir (string replace -r '/[^/]*$' '' -- $dir)
        end
        set -l git "$dir/.git"
        if test -f "$git"
            read -l line <"$git"
            set git (string replace 'gitdir: ' '' -- $line)
            string match -q '/*' -- $git
            or set git "$dir/$git"
        end
        test -r "$git/HEAD"
        or return 1
        read -l head <"$git/HEAD"
        if test "$head" = 'ref: refs/heads/.invalid'
            set head ''
            test -n "$__consoleflow_p_git"
            and set head (command git -C "$dir" symbolic-ref --short HEAD 2>/dev/null)
        else if string match -q 'ref: refs/heads/*' -- $head
            set head (string replace 'ref: refs/heads/' '' -- $head)
        else
            set head (string sub -l 7 -- $head)
        end
        test -n "$head"
        or return 1
        set -g __consoleflow_branch $head
        set -g __consoleflow_changed ''
        set -g __consoleflow_far ''
        set -g __consoleflow_count ''
        # Where looking takes long twice in a row, it is not looked at again: a prompt does not wait for a
        # repository. Once may only be that Git was not in memory.
        if test -n "$__consoleflow_p_git"; and not contains -- "$dir" $__consoleflow_slow
            set -l before (command date +%s)
            if test -n "$__consoleflow_p_count"
                set -l all (GIT_OPTIONAL_LOCKS=0 command git -c core.fsmonitor=false -C "$dir" status --porcelain --branch --ignore-submodules=dirty 2>/dev/null)
                if test (count $all) -gt 1
                    set -g __consoleflow_changed 1
                    set -g __consoleflow_count (math (count $all) - 1)
                end
                # `## main...origin/main [ahead 1, behind 2]`: a branch cannot have a space in its name.
                set -l far (string match -r ' \[.*ahead (\d+)' -- "$all[1]")[2]
                test -n "$far"
                and set -g __consoleflow_far " ↑$far"
                set far (string match -r ' \[.*behind (\d+)' -- "$all[1]")[2]
                test -n "$far"
                and set -g __consoleflow_far "$__consoleflow_far ↓$far"
            else
                set -g __consoleflow_changed (GIT_OPTIONAL_LOCKS=0 command git -c core.fsmonitor=false -C "$dir" status --porcelain --ignore-submodules=dirty 2>/dev/null | command head -c 1)
            end
            set -l once (contains -i -- "$dir" $__consoleflow_slow_once)
            if test (math (command date +%s) - $before) -lt 2
                test -n "$once"
                and set -e __consoleflow_slow_once[$once]
            else if test -n "$once"
                set -ga __consoleflow_slow "$dir"
            else
                set -ga __consoleflow_slow_once "$dir"
            end
        end
        return 0
    end

    function __consoleflow_draw
        set -l code $argv[1]
        set -l total (math -s0 "$argv[2] / 1000")
        set -l last ''
        printf '%s' "$__consoleflow_p_open"
        set -l room 9999
        test "$COLUMNS" -gt 0 2>/dev/null
        and set room (math $COLUMNS - $__consoleflow_p_rest)
        for piece in (string split ' ' -- $__consoleflow_p_pieces)
            set -l value ''
            switch $piece
                case who
                    set value "$USER@"(string replace -r '\..*' '' -- "$hostname")
                case dir
                    set value (string replace -r '^'(string escape --style=regex -- $HOME)'(?=/|$)' '~' -- $PWD)
                    set -l parts (string split / -- $value)
                    if test -z "$__consoleflow_p_full" -a (count $parts) -gt 3
                        set value "…/$parts[-2]/$parts[-1]"
                    else if test "$__consoleflow_p_full" = name -a -n "$parts[-1]"
                        set value $parts[-1]
                    end
                case git
                    __consoleflow_git
                    and set value $__consoleflow_branch
                case env
                    set value (string replace -r '.*/' '' -- "$VIRTUAL_ENV")
                    test -n "$value"
                    or set value (string replace -r '.*/' '' -- "$CONDA_DEFAULT_ENV")
                case took
                    if test $total -ge 60
                        set value (math -s0 "$total / 60")" min "(math "$total % 60")" s"
                    else if test $total -ge 2
                        set value "$total s"
                    end
                case jobs
                    set value (jobs -g 2>/dev/null | string match -r '^\d+$' | count)
                    test "$value" = 0
                    and set value ''
                case code
                    test $code -ne 0
                    and set value $code
                case clock
                    set value (command date +%H:%M)
            end
            set value (string replace -ra '[[:cntrl:]]' '' -- "$value")
            set -l kept __consoleflow_v_$piece
            set -g $kept "$value"
            test -n "$value"
            or continue
            set -l wide __consoleflow_p_wide_$piece
            set room (math $room - $$wide - (string length -- "$value"))
            if test $piece = git
                set room (math $room - (string length -- "$__consoleflow_far$__consoleflow_count"))
                test -n "$__consoleflow_changed"
                and set room (math $room - 2)
            end
        end
        # What does not fit is shortened: a line that wraps breaks the drawing. First goes what is missed least.
        for piece in clock who jobs env took dir far git dir
            test $room -lt 0
            or break
            set -l of (string replace far git -- $piece)
            contains -- $of (string split ' ' -- $__consoleflow_p_pieces)
            or continue
            set -l kept __consoleflow_v_$of
            set -l value $$kept
            test -n "$value"
            or continue
            set -l long (string length -- "$value")
            switch $piece
                case far
                    set room (math $room + (string length -- "$__consoleflow_far$__consoleflow_count"))
                    set -g __consoleflow_far ''
                    set -g __consoleflow_count ''
                case dir git
                    set -l short $value
                    if test $piece = dir; and string match -qr '/[^/]' -- $value
                        set short (string replace -r '.*/' '' -- $value)
                    else if test $long -gt 6
                        set short (string sub -l (math "max(5, $long + $room - 1)") -- $value)…
                    end
                    set room (math $room + $long - (string length -- "$short"))
                    set -g $kept $short
                case '*'
                    set -l wide __consoleflow_p_wide_$piece
                    set room (math $room + $$wide + $long)
                    set -g $kept ''
            end
        end
        for piece in (string split ' ' -- $__consoleflow_p_pieces)
            set -l kept __consoleflow_v_$piece
            set -l value $$kept
            test -n "$value"
            or continue
            if test -n "$last" -a -n "$__consoleflow_p_sep"
                set -l from __consoleflow_p_from_$last
                set -l onto __consoleflow_p_onto_$piece
                printf '%s' "$$from" "$$onto" "$__consoleflow_p_sep"
            else
                set -l lead __consoleflow_p_lead_$piece
                printf '%s' "$$lead"
            end
            set -l start __consoleflow_p_start_$piece
            set -l end __consoleflow_p_end_$piece
            printf '%s' "$$start" "$value"
            if test $piece = git
                printf '%s' "$__consoleflow_far"
                test -n "$__consoleflow_changed"
                and printf '%s' "$__consoleflow_p_dirty" "$__consoleflow_count"
            end
            printf '%s' "$$end"
            set last $piece
        end
        if test -n "$last"
            set -l tail __consoleflow_p_tail_$last
            printf '%s' "$$tail"
        end
        if test $code -eq 0
            printf '%s' "$__consoleflow_p_ok"
        else
            printf '%s' "$__consoleflow_p_ko"
        end
    end

    function fish_prompt
        set -l code $status
        set -l took "$CMD_DURATION"
        if test -n "$__consoleflow_prompt_file" -a -r "$__consoleflow_prompt_file"
            source "$__consoleflow_prompt_file"
            if test -n "$__consoleflow_p_path"; and not contains -- "$__consoleflow_p_path" $PATH
                set -gx PATH "$__consoleflow_p_path" $PATH
            end
            if test "$__consoleflow_p_mode" = always
                or test "$__consoleflow_p_mode" = stock -a "$__consoleflow_stock" = 1
                test -n "$took"
                or set took 0
                __consoleflow_draw $code $took
                printf '\e]133;B\a'
                return
            end
        end
        __consoleflow_status $code
        __consoleflow_theirs
        # Where what is typed starts.
        printf '\e]133;B\a'
    end
end
