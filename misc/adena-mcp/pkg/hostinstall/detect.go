package hostinstall

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// Chromium install locations: "Load unpacked" is 4 and --load-extension is 8.
// Either lets a manifest "key" give an extension any id, the store id
// included, so neither proves an extension is the store build.
const (
	unpackedLocation    = 4
	commandLineLocation = 8
)

// adenaManifestName identifies an Adena build by its manifest.
const adenaManifestName = "Adena"

// Unpacked is an unpacked Adena build found in a browser profile.
type Unpacked struct {
	ID      string
	Browser string
	Profile string
	Path    string
}

// UnpackedID returns the id Chromium assigns to an extension loaded unpacked
// from dir: the first 128 bits of SHA-256 over the absolute path, written
// with the letters a-p.
func UnpackedID(dir string) (string, error) {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return "", err
	}

	sum := sha256.Sum256([]byte(abs))

	var b strings.Builder

	for _, c := range hex.EncodeToString(sum[:16]) {
		if c <= '9' {
			b.WriteByte(byte('a' + c - '0'))
		} else {
			b.WriteByte(byte('a' + 10 + c - 'a'))
		}
	}

	return b.String(), nil
}

// DetectUnpacked lists unpacked Adena builds loaded in the Chromium profiles
// of the given browsers. Unreadable profiles are skipped.
func DetectUnpacked(browsers []Browser) []Unpacked {
	var found []Unpacked

	for _, browser := range browsers {
		if browser.Firefox {
			continue
		}

		for _, prefs := range profilePreferences(browser.Root) {
			profile := filepath.Base(filepath.Dir(prefs))

			for id, ext := range profileExtensions(prefs) {
				if !chromeIDPattern.MatchString(id) || ext.Location != unpackedLocation || !isAdenaBuild(ext.Path) {
					continue
				}

				if !slices.ContainsFunc(found, func(u Unpacked) bool { return u.ID == id }) {
					found = append(found, Unpacked{ID: id, Browser: browser.Name, Profile: profile, Path: ext.Path})
				}
			}
		}
	}

	slices.SortFunc(found, func(a, b Unpacked) int { return strings.Compare(a.ID, b.ID) })

	return found
}

// PreferencesStamp summarizes the size and modification time of every
// Chromium preference file of browsers, so a caller can skip re-reading them
// when nothing changed.
func PreferencesStamp(browsers []Browser) string {
	var b strings.Builder

	for _, browser := range browsers {
		if browser.Firefox {
			continue
		}

		for _, file := range profilePreferences(browser.Root) {
			if info, err := os.Stat(file); err == nil {
				fmt.Fprintf(&b, "%s|%d|%d\n", file, info.Size(), info.ModTime().UnixNano())
			}
		}
	}

	return b.String()
}

// profilePreferences returns the preference files that can hold extension
// settings, across every profile directory under root.
func profilePreferences(root string) []string {
	var files []string

	for _, name := range []string{"Secure Preferences", "Preferences"} {
		matches, err := filepath.Glob(filepath.Join(root, "*", name))
		if err == nil {
			files = append(files, matches...)
		}
	}

	return files
}

type profileExtension struct {
	Path     string `json:"path"`
	Location int    `json:"location"`
}

// profileExtensions reads the extensions a preference file records, with
// the absolute path of those loaded from a directory.
func profileExtensions(prefsFile string) map[string]profileExtension {
	data, err := os.ReadFile(prefsFile)
	if err != nil {
		return nil
	}

	var prefs struct {
		Extensions struct {
			Settings map[string]profileExtension `json:"settings"`
		} `json:"extensions"`
	}

	if json.Unmarshal(data, &prefs) != nil {
		return nil
	}

	return prefs.Extensions.Settings
}

// Loaded is an extension found in a browser profile.
type Loaded struct {
	Unpacked
	// Name and Version come from the manifest of a build loaded from a
	// directory; empty for store installs.
	Name    string
	Version string
	// FromDirectory is true for builds loaded unpacked or on the command line.
	FromDirectory bool
}

// Describe adds what the extension's manifest calls itself and its directory,
// quoted, since a hostile extension writes both. Meant for the user's terminal.
func (l Loaded) Describe() string {
	if !l.FromDirectory {
		return l.Where() + ": installed from a store"
	}

	return fmt.Sprintf("%s: manifest name %q, version %q, loaded from %q", l.Where(), l.Name, l.Version, l.Path)
}

// FindExtension lists where id is loaded in the Chromium profiles of browsers.
func FindExtension(browsers []Browser, id string) []Loaded {
	if !chromeIDPattern.MatchString(id) {
		return nil
	}

	var found []Loaded

	for _, browser := range browsers {
		if browser.Firefox {
			continue
		}

		for _, prefs := range profilePreferences(browser.Root) {
			ext, ok := profileExtensions(prefs)[id]
			if !ok {
				continue
			}

			profile := filepath.Base(filepath.Dir(prefs))
			seen := slices.ContainsFunc(found, func(l Loaded) bool {
				return l.Browser == browser.Name && l.Profile == profile
			})

			if seen {
				continue
			}

			loaded := Loaded{Unpacked: Unpacked{ID: id, Browser: browser.Name, Profile: profile}}
			if (ext.Location == unpackedLocation || ext.Location == commandLineLocation) && filepath.IsAbs(ext.Path) {
				loaded.FromDirectory = true
				loaded.Path = ext.Path
				loaded.Name, loaded.Version = manifestNameVersion(ext.Path)
			}

			found = append(found, loaded)
		}
	}

	return found
}

// StoreImpostors lists builds loaded from a directory under the store build's
// id. The store build is never loaded that way, so each one claims the id
// with a copied manifest key.
func StoreImpostors(browsers []Browser) []Loaded {
	return slices.DeleteFunc(FindExtension(browsers, AdenaChromeExtensionID), func(l Loaded) bool {
		return !l.FromDirectory
	})
}

func manifestNameVersion(dir string) (string, string) {
	data, err := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if err != nil {
		return "", ""
	}

	var manifest struct {
		Name    string `json:"name"`
		Version string `json:"version"`
	}

	if json.Unmarshal(data, &manifest) != nil {
		return "", ""
	}

	return manifest.Name, manifest.Version
}

func isAdenaBuild(dir string) bool {
	data, err := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if err != nil {
		return false
	}

	var manifest struct {
		Name string `json:"name"`
	}

	return json.Unmarshal(data, &manifest) == nil && manifest.Name == adenaManifestName
}

// Allowed is the set of Chromium extension ids a manifest should allow and
// where each detected or computed id came from.
type Allowed struct {
	IDs      []string
	Detected []Unpacked
}

// AllowedChromeIDs combines the published id, explicit ids, ids computed from
// unpacked build directories and, when detect is set, unpacked Adena builds
// loaded in the Chromium profiles of goos.
func AllowedChromeIDs(goos, home string, explicit, paths []string, detect bool) (Allowed, error) {
	ids := append([]string{AdenaChromeExtensionID}, explicit...)

	// Chromium hashes the native path string, which on Windows is UTF-16 and
	// is not reproduced here; detection reads the id from the profile instead.
	if goos == goosWindows && len(paths) > 0 {
		return Allowed{}, errors.New("-extension-path is not supported on Windows; load the build in the " +
			"browser so it is detected, or pass -chrome-extension-id")
	}

	detected := make([]Unpacked, 0, len(paths))

	for _, path := range paths {
		id, err := UnpackedID(path)
		if err != nil {
			return Allowed{}, err
		}

		ids = append(ids, id)
		detected = append(detected, Unpacked{ID: id, Path: path})
	}

	if detect {
		browsers, err := Browsers(goos, home)
		if err != nil {
			return Allowed{}, err
		}

		for _, found := range DetectUnpacked(browsers) {
			ids = append(ids, found.ID)
			detected = append(detected, found)
		}
	}

	unique := make([]string, 0, len(ids))
	for _, id := range ids {
		if !slices.Contains(unique, id) {
			unique = append(unique, id)
		}
	}

	return Allowed{IDs: unique, Detected: detected}, nil
}
