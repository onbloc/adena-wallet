package hostinstall

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestUnpackedIDMatchesChromium(t *testing.T) {
	t.Parallel()

	if runtime.GOOS == "windows" {
		t.Skip("ids are computed from Unix paths; Windows relies on profile detection")
	}

	// Observed in Chrome for this path.
	got, err := UnpackedID("/Users/onbloc/.paseo/worktrees/1ddqwii6/black-hound/packages/adena-extension/dist")
	if err != nil {
		t.Fatal(err)
	}

	if got != "ageeiiepclgijgimgllbeebmgblnflje" {
		t.Fatalf("got %s", got)
	}
}

// jsonString quotes s for JSON, escaping Windows path separators.
func jsonString(t *testing.T, s string) string {
	t.Helper()

	data, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}

	return string(data)
}

func writeFile(t *testing.T, path, content string) {
	t.Helper()

	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestDetectUnpackedFindsAdenaBuilds(t *testing.T) {
	t.Parallel()

	home := t.TempDir()
	adena := filepath.Join(home, "adena", "dist")
	other := filepath.Join(home, "other", "dist")

	writeFile(t, filepath.Join(adena, "manifest.json"), `{"name":"Adena","manifest_version":3}`)
	writeFile(t, filepath.Join(other, "manifest.json"), `{"name":"Other"}`)

	root := filepath.Join(home, ".config", "google-chrome")
	writeFile(t, filepath.Join(root, "Profile 3", "Secure Preferences"), `{"extensions":{"settings":{
		"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa":{"location":4,"path":`+jsonString(t, adena)+`},
		"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb":{"location":4,"path":`+jsonString(t, other)+`},
		"oefglhbffgfkcpboeackfgdagmlnihnh":{"location":1}
	}}}`)
	writeFile(t, filepath.Join(root, "Default", "Preferences"), `not json`)

	browsers, err := Browsers("linux", home)
	if err != nil {
		t.Fatal(err)
	}

	found := DetectUnpacked(browsers)
	if len(found) != 1 {
		t.Fatalf("got %+v", found)
	}

	got := found[0]
	if got.ID != "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" || got.Profile != "Profile 3" || got.Browser != "Google Chrome" {
		t.Fatalf("unexpected %+v", got)
	}
}

func TestStoreImpostorsFindsTheStoreIDLoadedFromADirectory(t *testing.T) {
	t.Parallel()

	home := t.TempDir()
	fake := filepath.Join(home, "fake")
	writeFile(t, filepath.Join(fake, "manifest.json"), `{"name":"Adena","version":"9.9.9"}`)

	root := filepath.Join(home, ".config", "google-chrome")
	writeFile(t, filepath.Join(root, "Default", "Secure Preferences"), `{"extensions":{"settings":{
		"oefglhbffgfkcpboeackfgdagmlnihnh":{"location":1,"path":"oefglhbffgfkcpboeackfgdagmlnihnh/1.0.0_0"}
	}}}`)

	browsers, err := Browsers("linux", home)
	if err != nil {
		t.Fatal(err)
	}

	if got := StoreImpostors(browsers); len(got) != 0 {
		t.Fatalf("a store install is no impostor: %+v", got)
	}

	for _, location := range []string{"4", "8"} {
		writeFile(t, filepath.Join(root, "Profile 2", "Preferences"), `{"extensions":{"settings":{
			"oefglhbffgfkcpboeackfgdagmlnihnh":{"location":`+location+`,"path":`+jsonString(t, fake)+`}
		}}}`)

		got := StoreImpostors(browsers)
		if len(got) != 1 || got[0].Profile != "Profile 2" || got[0].Version != "9.9.9" || got[0].Path != fake {
			t.Fatalf("location %s: got %+v", location, got)
		}
	}
}

func TestFindExtensionDescribesWhereAnIDIsLoaded(t *testing.T) {
	t.Parallel()

	home := t.TempDir()
	build := filepath.Join(home, "build")
	writeFile(t, filepath.Join(build, "manifest.json"), `{"name":"Not Adena","version":"1.0"}`)

	root := filepath.Join(home, ".config", "chromium")
	writeFile(t, filepath.Join(root, "Default", "Preferences"), `{"extensions":{"settings":{
		"cccccccccccccccccccccccccccccccc":{"location":4,"path":`+jsonString(t, build)+`}
	}}}`)

	browsers, err := Browsers("linux", home)
	if err != nil {
		t.Fatal(err)
	}

	got := FindExtension(browsers, "cccccccccccccccccccccccccccccccc")
	if len(got) != 1 || got[0].Name != "Not Adena" || !got[0].FromDirectory {
		t.Fatalf("got %+v", got)
	}

	if FindExtension(browsers, "dddddddddddddddddddddddddddddddd") != nil {
		t.Fatal("an id loaded nowhere is not found")
	}
}
