package peercred

import (
	"path"
	"strings"
	"unicode"
)

const maxLauncherDepth = 6

// Shells, package runners and adena-mcp itself (the Windows protected relaunch
// is a child of adena-mcp) only start another program.
var passThrough = map[string]bool{
	"npm": true, "npx": true, "pnpm": true, "pnpx": true, "yarn": true, "bunx": true, "uv": true, "uvx": true,
	"sh": true, "bash": true, "zsh": true, "dash": true, "fish": true, "cmd": true, "powershell": true,
	"pwsh": true, "env": true, "adena-mcp": true,
}

// processTree is the OS lookups Launcher walks with, replaced in tests.
type processTree struct {
	parent     func(int) (int, error)
	executable func(int) (string, error)
	args       func(int) ([]string, error)
}

var osTree = processTree{parent: Parent, executable: Executable, args: Args}

// Launcher returns the nearest ancestor of pid that is not a shell, a package
// runner or the adena-mcp launcher: the program that started an agent. A
// node ancestor running some other script is reported as node and that
// script, since node-based clients such as Gemini CLI run that way. It is
// best effort and empty when unknown, and like Executable it reports what the
// OS records, which a process of the same user can sometimes alter.
func Launcher(pid int) string {
	return osTree.launcher(pid)
}

func (tree processTree) launcher(pid int) string {
	for range maxLauncherDepth {
		parent, err := tree.parent(pid)
		if err != nil || parent <= 1 || parent == pid {
			return ""
		}

		exe, err := tree.executable(parent)
		if err != nil || exe == "" {
			return ""
		}

		pid = parent

		switch name := programName(exe); {
		case passThrough[name]:
			continue
		case name == "node":
			if script, runner := tree.nodeScript(parent); !runner {
				return cleanLauncher(strings.TrimSpace(exe + " " + script))
			}
		default:
			return cleanLauncher(exe)
		}
	}

	return ""
}

// programName is the lower-case base name of exe without its extension, for
// Windows and Unix paths alike.
func programName(exe string) string {
	base := exe[strings.LastIndexAny(exe, `/\`)+1:]

	return strings.ToLower(strings.TrimSuffix(base, path.Ext(base)))
}

// Node options that take the next argument as their value, and those whose
// value is inline code rather than a script.
var (
	nodeValueFlags = map[string]bool{
		"-r": true, "--require": true, "--import": true, "--loader": true, "--experimental-loader": true,
		"-C": true, "--conditions": true, "--env-file": true, "--title": true,
	}
	nodeCodeFlags = map[string]bool{"-e": true, "--eval": true, "-p": true, "--print": true}
)

// nodeScript returns the script a node process runs and whether it is a
// package runner (npm, npx) or the adena-mcp launcher. Without the command
// line, node is taken for a runner. With a command line but no
// script, such as inline code or a title that replaced argv, node itself is
// reported rather than skipped.
func (tree processTree) nodeScript(pid int) (string, bool) {
	args, err := tree.args(pid)
	if err != nil {
		return "", true
	}

	for i := 1; i < len(args); i++ {
		arg := args[i]

		switch {
		case nodeCodeFlags[arg]:
			return "", false
		case nodeValueFlags[arg]:
			i++

			continue
		case strings.HasPrefix(arg, "-"), isNumber(arg):
			// A bare number is the value of an option given as "--opt value".
			continue
		}

		return arg, isRunnerScript(arg)
	}

	return "", false
}

// isRunnerScript recognizes package runners and the adena-mcp launcher by the
// script's own path. npx runs the launcher through node_modules/.bin/adena-mcp,
// whose name already says so, so no link is followed: argv paths come from
// another process and may sit on a slow or protected filesystem.
func isRunnerScript(script string) bool {
	lower := strings.ToLower(strings.ReplaceAll(script, `\`, "/"))
	base := strings.TrimSuffix(path.Base(lower), path.Ext(lower))

	for _, runner := range []string{"npm", "npx", "pnpm", "yarn"} {
		if strings.Contains(base, runner) {
			return true
		}
	}

	return base == "adena-mcp" || strings.Contains(lower, "/@adena-wallet/mcp/")
}

func isNumber(arg string) bool {
	return arg != "" && strings.Trim(arg, "0123456789") == ""
}

// maxLauncherLength bounds the reported launcher, which carries argv text.
const maxLauncherLength = 512

// cleanLauncher drops control and format characters from the text another
// process wrote and bounds its length.
func cleanLauncher(text string) string {
	cleaned := strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) || r == '\u2028' || r == '\u2029' {
			return -1
		}

		return r
	}, text)

	if len(cleaned) > maxLauncherLength {
		cleaned = strings.ToValidUTF8(cleaned[:maxLauncherLength], "")
	}

	return cleaned
}
