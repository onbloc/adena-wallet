//go:build linux || darwin

package peercred

import (
	"os"
	"path/filepath"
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

	dir := t.TempDir()
	launcherJS := filepath.Join(dir, "node_modules", "@adena-wallet", "mcp", "bin", "adena-mcp.js")
	link := filepath.Join(dir, "node_modules", ".bin", "launcher")

	if err := os.MkdirAll(filepath.Dir(launcherJS), 0o755); err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(launcherJS, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	if err := os.MkdirAll(filepath.Dir(link), 0o755); err != nil {
		t.Fatal(err)
	}

	if err := os.Symlink(launcherJS, link); err != nil {
		t.Fatal(err)
	}

	for script, want := range map[string]bool{
		"/tmp/_npx/abc/node_modules/.bin/adena-mcp": true,
		"/usr/lib/node_modules/npm/bin/npx-cli.js":  true,
		link: true,
		"/usr/lib/node_modules/@google/gemini-cli/dist/index.js": false,
		"/opt/homebrew/bin/claude":                               false,
	} {
		if got := isRunnerScript(script); got != want {
			t.Errorf("%s: got %v, want %v", script, got, want)
		}
	}
}
