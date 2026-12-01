package peercred

import (
	"path/filepath"
	"strings"
)

const maxLauncherDepth = 6

// Shells and package runners only start another program.
var passThrough = map[string]bool{
	"npm": true, "npx": true, "sh": true, "bash": true, "zsh": true, "dash": true,
	"fish": true, "cmd": true, "powershell": true, "pwsh": true, "env": true, "uv": true,
}

// Launcher returns the nearest ancestor of pid that is not a shell, a package
// runner or the adena-mcp launcher: the program that started an agent. A
// node ancestor running some other script is reported as node and that
// script, since node-based clients such as Gemini CLI run that way. It is
// best effort and empty when unknown, and like Executable it reports what the
// OS records, which a process of the same user can sometimes alter.
func Launcher(pid int) string {
	for range maxLauncherDepth {
		parent, err := Parent(pid)
		if err != nil || parent <= 1 || parent == pid {
			return ""
		}

		exe, err := Executable(parent)
		if err != nil || exe == "" {
			return ""
		}

		pid = parent

		switch name := strings.ToLower(strings.TrimSuffix(filepath.Base(exe), filepath.Ext(exe))); {
		case passThrough[name]:
			continue
		case name == "node":
			if script, runner := nodeScript(parent); !runner {
				return strings.TrimSpace(exe + " " + script)
			}
		default:
			return exe
		}
	}

	return ""
}

// nodeScript returns the script a node process runs and whether it is a
// package runner (npm, npx) or the adena-mcp launcher. Without the command
// line, node is taken for a runner.
func nodeScript(pid int) (string, bool) {
	args, err := Args(pid)
	if err != nil {
		return "", true
	}

	for _, arg := range args[min(1, len(args)):] {
		if strings.HasPrefix(arg, "-") {
			continue
		}

		lower := strings.ToLower(filepath.ToSlash(arg))
		base := filepath.Base(lower)
		runner := strings.Contains(base, "npm") || strings.Contains(base, "npx") ||
			strings.Contains(lower, "@adena-wallet/mcp") || base == "adena-mcp.js"

		return arg, runner
	}

	return "", true
}
