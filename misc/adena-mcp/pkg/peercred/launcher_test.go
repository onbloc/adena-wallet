//go:build linux || darwin

package peercred

import (
	"os"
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
