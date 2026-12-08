package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/onbloc/adena-wallet/packages/adena-mcp/pkg/hostinstall"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/pkg/peercred"
)

// callerExtensionID reads the extension that started the host from the
// browser's arguments: the caller origin for Chromium, the manifest path and
// extension id for Firefox.
func callerExtensionID(args []string) string {
	if len(args) == 0 {
		return ""
	}

	if id, ok := strings.CutPrefix(args[0], "chrome-extension://"); ok {
		return strings.TrimSuffix(id, "/")
	}

	if len(args) >= 2 && !strings.HasPrefix(args[1], "-") {
		return args[1]
	}

	return ""
}

// browserName names the browser that started the host, best effort: the
// executable of the nearest ancestor that is not a shell.
func browserName() string {
	pid := os.Getppid()

	for range 2 {
		exe, err := peercred.Executable(pid)
		if err != nil {
			return ""
		}

		name := strings.TrimSuffix(filepath.Base(exe), filepath.Ext(exe))
		if !isShell(name) {
			return name
		}

		if pid, err = parentOf(pid); err != nil {
			return ""
		}
	}

	return ""
}

func isShell(name string) bool {
	switch strings.ToLower(name) {
	case "cmd", "sh", "bash", "zsh", "dash":
		return true
	}

	return false
}

// refuseStoreImpostor refuses a caller using the store build's id while a
// build loaded from a directory holds that id in some profile: either could
// be the caller, and that build may be any extension with a copied key.
func refuseStoreImpostor(caller string) error {
	if caller != hostinstall.AdenaChromeExtensionID {
		return nil
	}

	home, err := os.UserHomeDir()
	if err != nil {
		return nil //nolint:nilerr // without a home there are no profiles to check
	}

	browsers, err := hostinstall.Browsers(runtime.GOOS, home)
	if err != nil {
		return nil //nolint:nilerr // unsupported OS: nothing to check
	}

	impostors := hostinstall.StoreImpostors(browsers)
	if len(impostors) == 0 {
		return nil
	}

	where := make([]string, 0, len(impostors))
	for _, l := range impostors {
		where = append(where, l.Describe())
	}

	return fmt.Errorf("%w: the store build's id %s is also used by an extension loaded from a directory "+
		"(%s); the store build is never loaded that way, so it may be another extension posing as Adena. "+
		"Remove it in chrome://extensions", errStoreImpostor, caller, strings.Join(where, "; "))
}

// errStoreImpostor marks a refusal because of a build posing as the store one.
var errStoreImpostor = errors.New("refusing the store build's id")
