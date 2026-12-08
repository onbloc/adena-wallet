//go:build linux || darwin

package peercred

import (
	"os"
	"strings"
	"testing"
)

func TestParentOfThisProcess(t *testing.T) {
	t.Parallel()

	parent, err := Parent(os.Getpid())
	if err != nil {
		t.Fatal(err)
	}

	if parent != os.Getppid() {
		t.Fatalf("got %d, want %d", parent, os.Getppid())
	}
}

func TestLauncherIsNotThisProcess(t *testing.T) {
	t.Parallel()

	self, err := Executable(os.Getpid())
	if err != nil {
		t.Fatal(err)
	}

	if got := Launcher(os.Getpid()); got == self {
		t.Fatalf("the launcher is an ancestor, got this process %s", got)
	}
}

func TestArgsOfThisProcess(t *testing.T) {
	t.Parallel()

	args, err := Args(os.Getpid())
	if err != nil {
		t.Fatal(err)
	}

	if len(args) != len(os.Args) || args[len(args)-1] != os.Args[len(os.Args)-1] {
		t.Fatalf("got %q, want %q", args, os.Args)
	}
}

func TestIsRunnerScript(t *testing.T) {
	t.Parallel()

	for script, want := range map[string]bool{
		"/tmp/_npx/abc/node_modules/.bin/adena-mcp":                 true,
		"/usr/lib/node_modules/npm/bin/npx-cli.js":                  true,
		"/home/u/.yarn/releases/yarn-4.5.0.cjs":                     true,
		"/usr/lib/node_modules/@adena-wallet/mcp/bin/adena-mcp.js":  true,
		"/usr/lib/node_modules/@adena-wallet/mcp-extra/bin/tool.js": false,
		"/usr/lib/node_modules/@google/gemini-cli/dist/index.js":    false,
		"/opt/homebrew/bin/claude":                                  false,
	} {
		if got := isRunnerScript(script); got != want {
			t.Errorf("%s: got %v, want %v", script, got, want)
		}
	}
}

func TestCleanLauncher(t *testing.T) {
	t.Parallel()

	if got := cleanLauncher("node /a\n\u202eb\u2028c"); got != "node /abc" {
		t.Fatalf("got %q", got)
	}

	if got := cleanLauncher(strings.Repeat("x", 2000)); len(got) != maxLauncherLength {
		t.Fatalf("got %d bytes", len(got))
	}
}
