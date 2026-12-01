package main

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/onbloc/adena-wallet/misc/adena-mcp/pkg/hostinstall"
)

func TestRefuseStoreImpostor(t *testing.T) {
	if runtime.GOOS != "linux" && runtime.GOOS != "darwin" {
		t.Skip("profile layout under HOME is tested on Unix")
	}

	home := t.TempDir()
	t.Setenv("HOME", home)

	if err := refuseStoreImpostor(hostinstall.AdenaChromeExtensionID); err != nil {
		t.Fatalf("no impostor loaded: %v", err)
	}

	browsers, err := hostinstall.Browsers(runtime.GOOS, home)
	if err != nil {
		t.Fatal(err)
	}

	fake := filepath.Join(home, "fake")
	prefs := filepath.Join(browsers[0].Root, "Default", "Preferences")

	for path, content := range map[string]string{
		filepath.Join(fake, "manifest.json"): `{"name":"Adena","version":"1.0"}`,
		prefs: `{"extensions":{"settings":{"` + hostinstall.AdenaChromeExtensionID +
			`":{"location":4,"path":"` + fake + `"}}}}`,
	} {
		if mkdirErr := os.MkdirAll(filepath.Dir(path), 0o700); mkdirErr != nil {
			t.Fatal(mkdirErr)
		}

		if writeErr := os.WriteFile(path, []byte(content), 0o600); writeErr != nil {
			t.Fatal(writeErr)
		}
	}

	err = refuseStoreImpostor(hostinstall.AdenaChromeExtensionID)
	if err == nil || !strings.Contains(err.Error(), fake) {
		t.Fatalf("got %v, want a refusal naming %s", err, fake)
	}

	if err := refuseStoreImpostor("abcdefghijklmnopabcdefghijklmnop"); err != nil {
		t.Fatalf("other ids are not checked here: %v", err)
	}
}
