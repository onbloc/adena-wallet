package peercred

import (
	"path/filepath"
	"strings"
)

const maxLauncherDepth = 6

// Programs that only start another one: npx and the npm launcher run on node,
// and clients may go through a shell.
var passThrough = map[string]bool{
	"node": true, "npm": true, "npx": true, "sh": true, "bash": true, "zsh": true, "dash": true,
	"fish": true, "cmd": true, "powershell": true, "pwsh": true, "env": true, "uv": true,
}

// Launcher returns the executable of the nearest ancestor of pid that is not
// a shell or package runner: the program that started an agent through npx.
// It is best effort and empty when unknown. Like Executable, it reports what
// the OS records, which a process of the same user can sometimes alter.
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

		name := strings.ToLower(strings.TrimSuffix(filepath.Base(exe), filepath.Ext(exe)))
		if !passThrough[name] {
			return exe
		}

		pid = parent
	}

	return ""
}
