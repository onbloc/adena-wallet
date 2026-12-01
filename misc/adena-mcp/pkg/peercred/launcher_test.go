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
