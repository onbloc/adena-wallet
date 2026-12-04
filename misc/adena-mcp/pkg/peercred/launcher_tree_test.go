package peercred

import (
	"errors"
	"testing"
)

type fakeProcess struct {
	exe    string
	args   []string
	parent int
}

func fakeTree(procs map[int]fakeProcess) processTree {
	return processTree{
		parent: func(pid int) (int, error) { return procs[pid].parent, nil },
		executable: func(pid int) (string, error) {
			if p, ok := procs[pid]; ok {
				return p.exe, nil
			}

			return "", errors.New("no such process")
		},
		args: func(pid int) ([]string, error) {
			if p := procs[pid]; p.args != nil {
				return p.args, nil
			}

			return nil, errors.New("no command line")
		},
	}
}

func TestLauncherSkipsTheWindowsProtectedRelaunch(t *testing.T) {
	t.Parallel()

	// Claude Code (node) -> npx (node) -> adena-mcp.exe -> protected adena-mcp.exe.
	tree := fakeTree(map[int]fakeProcess{
		10: {exe: `C:\nodejs\node.exe`, args: []string{"node", `C:\npm\claude-code\cli.js`}, parent: 2},
		20: {exe: `C:\nodejs\node.exe`, args: []string{"node", `C:\nodejs\node_modules\npm\bin\npx-cli.js`}, parent: 10},
		30: {exe: `C:\npx\@adena-wallet\mcp-win32-x64\bin\adena-mcp.exe`, parent: 20},
		40: {exe: `C:\npx\@adena-wallet\mcp-win32-x64\bin\adena-mcp.exe`, parent: 30},
	})

	if got, want := tree.launcher(40), `C:\nodejs\node.exe C:\npm\claude-code\cli.js`; got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}
