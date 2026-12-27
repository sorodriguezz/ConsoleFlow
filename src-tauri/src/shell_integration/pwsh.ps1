# ConsoleFlow shell integration for PowerShell — pwsh 7 and Windows PowerShell 5.1 alike.
#
# ConsoleFlow starts PowerShell with `-NoExit -Command` and reads this file into a script block rather
# than running it as a script, so the profile has already loaded, nothing in the user's home is
# written, and an execution policy of Restricted does not turn the integration into a red error.
#
# The hooks print OSC escape sequences the terminal pane reads and never draws:
#
#   ESC ] 133 ; A BEL             a prompt is about to be drawn
#   ESC ] 133 ; B BEL             the prompt ends here: what is typed starts
#   ESC ] 633 ; E ; <b64> BEL     the command line about to run, base64 of its UTF-8
#   ESC ] 133 ; C BEL             the command's output starts
#   ESC ] 133 ; D ; <code> BEL    a command finished, with its exit status
#   ESC ] 7 ; file://<host><path> BEL   the working directory (file:///C:/… on Windows)
#
# Per prompt the order is D (only when a command actually ran), then 7, then A. [char]27 and
# [char]7 rather than `e and `a, which Windows PowerShell 5.1 does not have. C and E need
# PSReadLine, which is what draws the line being typed; without it a prompt still gets D, 7 and A.

if (-not $global:__ConsoleFlowLoaded) {
    $global:__ConsoleFlowLoaded = $true
    $global:__ConsoleFlowEsc = [string][char]27
    $global:__ConsoleFlowBel = [string][char]7
    $global:__ConsoleFlowOriginalPrompt = $function:prompt
    $global:__ConsoleFlowLastHistoryId = -1
    $__consoleflowLast = Get-History -Count 1
    if ($__consoleflowLast) { $global:__ConsoleFlowLastHistoryId = $__consoleflowLast.Id }
    Remove-Variable -Name __consoleflowLast -ErrorAction SilentlyContinue

    function global:__ConsoleFlow-Cwd {
        if ($PWD.Provider.Name -ne 'FileSystem') { return '' }
        $p = $PWD.ProviderPath -replace '\\', '/'
        $hostName = ''
        if ($p -match '^//') {
            # \\server\share: the server is the URL's host.
            $p = $p.Substring(1)
        } elseif ($p -match '^[A-Za-z]:') {
            $p = '/' + $p
        } else {
            $hostName = [Environment]::MachineName
        }
        $p = $p.Replace('%', '%25').Replace(' ', '%20').Replace('#', '%23').Replace('?', '%3F')
        return "$($global:__ConsoleFlowEsc)]7;file://$hostName$p$($global:__ConsoleFlowBel)"
    }

    # The prompt of the app. Its file says how it looks and is read again when it changes, so what is
    # chosen in the settings is seen at once. A name is only ever joined to a string: nothing in it runs.
    $global:__ConsoleFlowPromptFile = $env:CONSOLEFLOW_PROMPT
    Remove-Item Env:CONSOLEFLOW_PROMPT -ErrorAction SilentlyContinue
    $global:__ConsoleFlowP = @{}
    $global:__ConsoleFlowPRead = $null
    $global:__ConsoleFlowSlow = @{}
    # The one PowerShell comes with, in every version, is this expression and little else.
    $global:__ConsoleFlowStock = "$($global:__ConsoleFlowOriginalPrompt)".Contains('$($executionContext.SessionState.Path.CurrentLocation)$(') -and "$($global:__ConsoleFlowOriginalPrompt)".Length -lt 500

    function global:__ConsoleFlow-Git {
        $dir = $PWD.ProviderPath
        while ($dir -and -not (Test-Path -LiteralPath ([IO.Path]::Combine($dir, '.git')))) { $dir = [IO.Path]::GetDirectoryName($dir) }
        if (-not $dir) { return $null }
        $git = [IO.Path]::Combine($dir, '.git')
        if ([IO.File]::Exists($git)) { $git = [IO.Path]::Combine($dir, ([IO.File]::ReadAllText($git).Trim() -replace '^gitdir: ', '')) }
        $head = [IO.File]::ReadAllText([IO.Path]::Combine($git, 'HEAD')).Trim()
        if ($head -eq 'ref: refs/heads/.invalid') {
            if (-not $global:__ConsoleFlowP['git']) { return $null }
            $head = & git -C $dir symbolic-ref --short HEAD 2>$null
        } elseif ($head.StartsWith('ref: refs/heads/')) {
            $head = $head.Substring(16)
        } else {
            $head = $head.Substring(0, [Math]::Min(7, $head.Length))
        }
        $changed = $false
        $far = ''
        $count = ''
        # Where looking takes long twice in a row, it is not looked at again: a prompt does not wait for a
        # repository. Once may only be that Git was not in memory.
        if ($global:__ConsoleFlowP['git'] -and [int]$global:__ConsoleFlowSlow[$dir] -lt 2) {
            $watch = [Diagnostics.Stopwatch]::StartNew()
            if ($global:__ConsoleFlowP['count']) {
                $all = @(& git --no-optional-locks -c core.fsmonitor=false -C $dir status --porcelain --branch --ignore-submodules=dirty 2>$null)
                if ($all.Count -gt 1) { $changed = $true; $count = "$($all.Count - 1)" }
                # `## main...origin/main [ahead 1, behind 2]`: a branch cannot have a space in its name.
                if ("$($all[0])" -match ' \[.*ahead (\d+)') { $far += " $([char]0x2191)$($Matches[1])" }
                if ("$($all[0])" -match ' \[.*behind (\d+)') { $far += " $([char]0x2193)$($Matches[1])" }
            } else {
            $changed = [bool](& git --no-optional-locks -c core.fsmonitor=false -C $dir status --porcelain --ignore-submodules=dirty 2>$null | Select-Object -First 1)
            }
            if ($watch.ElapsedMilliseconds -gt 600) { $global:__ConsoleFlowSlow[$dir] = 1 + [int]$global:__ConsoleFlowSlow[$dir] } else { $global:__ConsoleFlowSlow[$dir] = 0 }
        }
        return @{ branch = $head; changed = $changed; far = $far; count = $count }
    }

    # What ours looks like now, or nothing when the one to draw is the user's.
    function global:__ConsoleFlow-Prompt([int]$code, [int]$total) {
        $file = $global:__ConsoleFlowPromptFile
        if (-not $file -or -not [IO.File]::Exists($file)) { return $null }
        $written = [IO.File]::GetLastWriteTimeUtc($file).Ticks
        if ($written -ne $global:__ConsoleFlowPRead) {
            . ([ScriptBlock]::Create([IO.File]::ReadAllText($file)))
            $global:__ConsoleFlowPRead = $written
        }
        $p = $global:__ConsoleFlowP
        $between = [string][IO.Path]::PathSeparator
        if ($p['path'] -and -not "$between$($env:PATH)$between".Contains("$between$($p['path'])$between")) { $env:PATH = $p['path'] + $between + $env:PATH }
        if ($p['mode'] -ne 'always' -and -not ($p['mode'] -eq 'stock' -and $global:__ConsoleFlowStock)) { return $null }
        $out = "$($p['open'])"
        $before = ''
        $kept = @{}
        $gitFar = ''; $gitCount = ''; $gitChanged = $false
        $width = try { [Console]::WindowWidth } catch { 0 }
        $room = if ($width -gt 0) { $width - [int]$p['rest'] } else { 9999 }
        foreach ($piece in $p['pieces'].Split(' ')) {
            $value = ''
            $changed = $false
            $far = ''
            $count = ''
            switch ($piece) {
                'who' { $value = [Environment]::UserName + '@' + [Environment]::MachineName.Split('.')[0] }
                'dir' {
                    $value = if ($PWD.Provider.Name -eq 'FileSystem') { $PWD.ProviderPath } else { "$PWD" }
                    $slash = [string][IO.Path]::DirectorySeparatorChar
                    if ($value -eq $HOME -or $value.StartsWith($HOME + $slash)) { $value = '~' + $value.Substring($HOME.Length) }
                    $parts = $value.Split($slash)
                    if (-not $p['full'] -and $parts.Count -gt 3) { $value = [char]0x2026 + $slash + $parts[-2] + $slash + $parts[-1] }
                    if ($p['full'] -eq 'name' -and $parts[-1]) { $value = $parts[-1] }
                }
                'git' {
                    if ($PWD.Provider.Name -eq 'FileSystem') {
                        try { $git = __ConsoleFlow-Git } catch { $git = $null }
                        if ($git) { $value = $git.branch; $changed = $git.changed; $far = $git.far; $count = $git.count }
                    }
                }
                'env' {
                    $value = if ($env:VIRTUAL_ENV) { $env:VIRTUAL_ENV } else { $env:CONDA_DEFAULT_ENV }
                    if ($value) { $value = ($value -split '[\\/]')[-1] }
                }
                'took' {
                    if ($total -ge 60) { $value = "$([Math]::Floor($total / 60)) min $($total % 60) s" } elseif ($total -ge 2) { $value = "$total s" }
                }
                'jobs' { $running = @(Get-Job -State Running).Count; if ($running) { $value = "$running" } }
                'code' { if ($code) { $value = "$code" } }
                'clock' { $value = [DateTime]::Now.ToString('HH:mm', [Globalization.CultureInfo]::InvariantCulture) }
            }
            $value = $value -replace '\p{Cc}', ''
            if (-not $value) { continue }
            $kept[$piece] = $value
            $room -= [int]$p["wide_$piece"] + $value.Length
            if ($piece -eq 'git') {
                $room -= $far.Length + $count.Length
                if ($changed) { $room -= 2 }
                $gitFar = $far; $gitCount = $count; $gitChanged = $changed
            }
        }
        # What does not fit is shortened: a line that wraps breaks the drawing. First goes what is missed least.
        foreach ($piece in 'clock', 'who', 'jobs', 'env', 'took', 'dir', 'far', 'git', 'dir') {
            if ($room -ge 0) { break }
            $of = if ($piece -eq 'far') { 'git' } else { $piece }
            $value = $kept[$of]
            if (-not $value) { continue }
            if ($piece -eq 'far') {
                $room += $gitFar.Length + $gitCount.Length
                $gitFar = ''; $gitCount = ''
            } elseif ($piece -in 'dir', 'git') {
                $name = if ($piece -eq 'dir') { $value.Split([IO.Path]::DirectorySeparatorChar)[-1] } else { $value }
                $short = if ($name -and $name -ne $value) { $name } elseif ($value.Length -gt 6) { $value.Substring(0, [Math]::Max(5, $value.Length + $room - 1)) + [char]0x2026 } else { $value }
                $room += $value.Length - $short.Length
                $kept[$piece] = $short
            } else {
                $room += [int]$p["wide_$piece"] + $value.Length
                $kept.Remove($piece)
            }
        }
        foreach ($piece in $p['pieces'].Split(' ')) {
            $value = $kept[$piece]
            if (-not $value) { continue }
            $changed = $false
            $far = ''
            $count = ''
            if ($piece -eq 'git') { $changed = $gitChanged; $far = $gitFar; $count = $gitCount }
            if ($before -and $p['sep']) { $out += $p["from_$before"] + $p["onto_$piece"] + $p['sep'] } else { $out += $p["lead_$piece"] }
            $out += $p["start_$piece"] + $value + $far
            if ($changed) { $out += $p['dirty'] + $count }
            $out += $p["end_$piece"]
            $before = $piece
        }
        if ($before) { $out += $p["tail_$before"] }
        if ($code) { return $out + $p['ko'] }
        return $out + $p['ok']
    }

    function global:prompt {
        # First, before anything else runs: how the last command went.
        $succeeded = $global:?
        $lastExit = $global:LASTEXITCODE
        $marks = ''
        $code = 0
        $total = 0
        $last = Get-History -Count 1
        if ($last -and $last.Id -ne $global:__ConsoleFlowLastHistoryId) {
            # A new history entry is a command that really ran; an empty Enter adds none.
            $global:__ConsoleFlowLastHistoryId = $last.Id
            $total = [Math]::Floor(($last.EndExecutionTime - $last.StartExecutionTime).TotalSeconds)
            if ($succeeded) { $code = 0 } elseif ($lastExit) { $code = $lastExit } else { $code = 1 }
            $marks += "$($global:__ConsoleFlowEsc)]133;D;$code$($global:__ConsoleFlowBel)"
        }
        $ours = try { __ConsoleFlow-Prompt $code $total } catch { $null }
        $marks += __ConsoleFlow-Cwd
        $marks += "$($global:__ConsoleFlowEsc)]133;A$($global:__ConsoleFlowBel)"
        # The user's prompt sees what it would have seen: $LASTEXITCODE as it was, and $? false
        # again when the command failed (a silenced error is the only way to set it).
        $global:LASTEXITCODE = $lastExit
        # Where the prompt ends and what is typed starts.
        $typed = "$($global:__ConsoleFlowEsc)]133;B$($global:__ConsoleFlowBel)"
        if ($ours) { return $marks + $ours + $typed }
        if (-not $succeeded) { Write-Error 'failure' -ErrorAction Ignore }
        $original = if ($global:__ConsoleFlowOriginalPrompt) { & $global:__ConsoleFlowOriginalPrompt } else { "PS $($executionContext.SessionState.Path.CurrentLocation)> " }
        $global:LASTEXITCODE = $lastExit
        return $marks + ($original -join '') + $typed
    }

    # C and E at the moment PSReadLine hands a finished line over — after a multi-line entry is
    # complete, unlike an Enter key handler, which fires on every continuation line too.
    try {
        if ((Get-Module -Name PSReadLine) -and (Get-Command -Name PSConsoleHostReadLine -CommandType Function -ErrorAction SilentlyContinue)) {
            $global:__ConsoleFlowOriginalReadLine = (Get-Command -Name PSConsoleHostReadLine -CommandType Function).ScriptBlock
            function global:PSConsoleHostReadLine {
                # PSReadLine reads $? on entry to colour an error prompt; hand it the real one.
                $succeeded = $?
                if (-not $succeeded) { Write-Error 'failure' -ErrorAction Ignore }
                $line = & $global:__ConsoleFlowOriginalReadLine
                if ($line -and $line.Trim()) {
                    $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$line))
                    [Console]::Write("$($global:__ConsoleFlowEsc)]633;E;$b64$($global:__ConsoleFlowBel)$($global:__ConsoleFlowEsc)]133;C$($global:__ConsoleFlowBel)")
                }
                $line
            }
        }
    } catch {}
}
