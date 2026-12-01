package main

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/onbloc/adena-wallet/misc/adena-mcp/pkg/peercred"
)

func TestNewerVersion(t *testing.T) {
	t.Parallel()

	cases := []struct {
		release, installed string
		want               bool
	}{
		{"0.2.0", "0.1.9", true},
		{"0.1.10", "0.1.9", true},
		{"1.0.0", "1.0.0-rc.1", true},
		{"0.1.0", "", true},
		{"0.1.0", "0.1.0", false},
		{"0.1.0", "0.2.0", false},
		{"1.0.0-rc.1", "1.0.0", false},
		{"dev", "0.1.0", false},
		{"dev", "", false},
		{"0.2.0", "adena-mcp-v0.1.0-3-gabc", false},
		{"0.1.0-qa.20261202000000", "0.1.0-qa.20261201000000", true},
		{"0.1.0-qa.20261201000000", "0.1.0-qa.20261202000000", false},
		{"0.1.0-qa.10", "0.1.0-qa.9", true},
		{"0.1.0-rc.20261201000000", "0.1.0-qa.20261209000000", true},
		{"0.1.0-qa.20261209000000", "0.1.0-rc.20261201000000", false},
		{"0.1.0", "0.1.0-rc.20261201000000", true},
		{"0.1.0-rc.1", "0.1.0-rc.1", false},
		{"0.1.0-rc.1.1", "0.1.0-rc.1", true},
		{"0.1.0-rc.1+build.5", "0.1.0-rc.1", false},
	}

	for _, c := range cases {
		if got := newerVersion(c.release, c.installed); got != c.want {
			t.Errorf("newerVersion(%q, %q) = %v, want %v", c.release, c.installed, got, c.want)
		}
	}
}

func TestVerifyHostAcceptsOnlyTheManagedHost(t *testing.T) {
	t.Parallel()

	agentHome := t.TempDir()
	h := hostInstaller{agentHome: agentHome}

	managed := filepath.Join(agentHome, "bin", hostFileName())
	if err := os.MkdirAll(filepath.Dir(managed), 0o700); err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(managed, nil, 0o700); err != nil {
		t.Fatal(err)
	}

	if err := h.VerifyHost(&peercred.Process{PID: 1, Exe: managed}); err != nil {
		t.Fatalf("the managed host must be accepted: %v", err)
	}

	for _, p := range []*peercred.Process{{PID: 2, Exe: "/usr/bin/python3"}, {PID: 3}} {
		if err := h.VerifyHost(p); err == nil {
			t.Fatalf("%+v must be refused", p)
		}
	}
}

func TestVerifyHostAcceptsAHostAnUpgradeReplaced(t *testing.T) {
	t.Parallel()

	agentHome := t.TempDir()
	h := hostInstaller{agentHome: agentHome}

	bin := filepath.Join(agentHome, "bin")
	if err := os.MkdirAll(bin, 0o700); err != nil {
		t.Fatal(err)
	}

	retired := filepath.Join(bin, hostFileName()+".old.123.1800000000000000000")
	if err := h.VerifyHost(&peercred.Process{PID: 1, Exe: retired}); err != nil {
		t.Fatalf("a host moved aside by an upgrade must be accepted: %v", err)
	}

	if runtime.GOOS == "linux" {
		replaced := filepath.Join(bin, hostFileName()) + " (deleted)"
		if err := h.VerifyHost(&peercred.Process{PID: 1, Exe: replaced}); err != nil {
			t.Fatalf("a host replaced while running must be accepted: %v", err)
		}
	}

	for _, exe := range []string{
		filepath.Join(t.TempDir(), hostFileName()+".old.123.1"),
		filepath.Join(bin, "other.old.123.1"),
	} {
		if err := h.VerifyHost(&peercred.Process{PID: 2, Exe: exe}); err == nil {
			t.Fatalf("%s must be refused", exe)
		}
	}
}
