package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/onbloc/adena-wallet/packages/mcp/apps/adena-mcp/internal/semver"
	"github.com/onbloc/adena-wallet/packages/mcp/apps/adena-mcp/internal/tools"
	"github.com/onbloc/adena-wallet/packages/mcp/pkg/hostinstall"
	"github.com/onbloc/adena-wallet/packages/mcp/pkg/peercred"
)

// hostBinEnv points at the adena-agent-host binary when it is not next to
// adena-mcp, which is where both the npm package and make build-all put it.
const (
	hostBinEnv     = "ADENA_AGENT_HOST_BIN"
	hostBinaryName = "adena-agent-host"
	goosWindows    = "windows"
	versionTimeout = 5 * time.Second
)

// hostInstaller registers and maintains the agent host for adena-mcp.
type hostInstaller struct {
	agentHome string
}

func (h hostInstaller) Installed() bool {
	home, err := os.UserHomeDir()
	if err != nil {
		return false
	}

	return len(hostinstall.Installed(runtime.GOOS, home)) > 0
}

// Install copies the host under the agent home, so the manifest never points
// into a transient directory such as the npx cache, and registers it for the
// store builds and the ids the user allowed.
func (h hostInstaller) Install() ([]string, error) {
	src, err := hostBinary()
	if err != nil {
		return nil, err
	}

	target, err := hostinstall.CopyHost(src, h.binDir())
	if err != nil {
		return nil, err
	}

	return h.register(target)
}

// register writes the manifests for hostPath. Detected unpacked builds are
// never added here: an agent-triggered install must not trust an extension
// for being named "Adena". Only ids the user added are.
func (h hostInstaller) register(hostPath string) ([]string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, fmt.Errorf("resolve user home: %w", err)
	}

	list, err := hostinstall.LoadExtensions(h.agentHome)
	if err != nil {
		return nil, err
	}

	return hostinstall.Install(hostinstall.Options{
		HostPath:            hostPath,
		ChromeExtensionIDs:  list.ChromeIDs(),
		FirefoxExtensionIDs: list.FirefoxIDs(),
		UserHome:            home,
		GOOS:                runtime.GOOS,
		AgentHome:           h.agentHome,
	})
}

// Sync keeps an installed host current: it upgrades the copy in the agent
// home when this release ships a newer one, and rewrites the manifests from
// the allowed extension list, which also covers browsers installed since.
// It changes nothing while the host is not installed; connect_wallet does
// that on demand.
func (h hostInstaller) Sync(ctx context.Context, log *slog.Logger) {
	home, err := os.UserHomeDir()
	if err != nil {
		return
	}

	paths := hostinstall.InstalledHostPaths(runtime.GOOS, home)
	if len(paths) == 0 {
		return
	}

	// A development host registered from elsewhere is left where it is.
	hostPath := paths[0]
	managed := filepath.Join(h.binDir(), filepath.Base(hostPath))

	if samePath(hostPath, managed) {
		if upgraded, upgradeErr := h.upgrade(ctx, managed); upgradeErr != nil {
			log.Warn("could not upgrade the agent host", "error", upgradeErr)
		} else if upgraded {
			log.Info("upgraded the agent host", "path", managed, "version", version)
		}
	}

	if _, regErr := h.register(hostPath); regErr != nil {
		log.Warn("could not update the agent host registration", "error", regErr)
	}
}

// upgrade replaces target with the bundled host when this release is newer,
// or when this qa or rc build differs from it.
func (h hostInstaller) upgrade(ctx context.Context, target string) (bool, error) {
	installed, err := binaryVersion(ctx, target)
	if err != nil {
		return false, err
	}

	if !shouldReplaceHost(version, installed) {
		return false, nil
	}

	src, err := hostBinary()
	if err != nil {
		return false, err
	}

	if _, err := hostinstall.CopyHost(src, filepath.Dir(target)); err != nil {
		return false, err
	}

	return true, nil
}

// Hints describe unpacked Adena builds in the user's browsers that may not
// start the host, with the command that allows one.
func (h hostInstaller) Hints() []string {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil
	}

	browsers, err := hostinstall.Browsers(runtime.GOOS, home)
	if err != nil {
		return nil
	}

	list, err := hostinstall.LoadExtensions(h.agentHome)
	if err != nil {
		return []string{err.Error()}
	}

	hints := make([]string, 0, 2)

	// Only the browser and profile: an impostor writes its own name and path.
	for _, l := range hostinstall.StoreImpostors(browsers) {
		hints = append(hints, fmt.Sprintf("An extension loaded from a directory in %s uses the store build's id. "+
			"The store build is never loaded that way, so it may be posing as Adena, and the host refuses that "+
			"id until the user removes it in chrome://extensions. Ask the user to check it.", l.Where()))
	}

	for _, u := range list.Unregistered(hostinstall.DetectUnpacked(browsers)) {
		hints = append(hints, fmt.Sprintf("An unpacked build calling itself Adena, id %s in %s, is not allowed "+
			"to use the agent host. If the user loaded that build themselves, have them run: %s",
			u.ID, u.Where(), hostinstall.SetupCommand(version, u.ID)))
	}

	return hints
}

// Registration reports the ids each installed manifest allows, read from the
// manifest itself, and the saved list they are written from.
func (h hostInstaller) Registration() tools.HostRegistration {
	home, err := os.UserHomeDir()
	if err != nil {
		return tools.HostRegistration{}
	}

	firefox := map[string]bool{}

	if browsers, browsersErr := hostinstall.Browsers(runtime.GOOS, home); browsersErr == nil {
		for _, b := range browsers {
			firefox[hostinstall.ManifestPath(b)] = b.Firefox
		}
	}

	var reg tools.HostRegistration

	for _, path := range hostinstall.Installed(runtime.GOOS, home) {
		m := tools.HostManifest{Path: path, Firefox: firefox[path]}

		ids, readErr := hostinstall.ManifestAllowedIDs(path)
		if readErr != nil {
			m.Error = readErr.Error()
		} else {
			m.AllowedIDs = ids
		}

		reg.Manifests = append(reg.Manifests, m)
	}

	if list, listErr := hostinstall.LoadExtensions(h.agentHome); listErr == nil {
		reg.ConfiguredIDs = append(list.ChromeIDs(), list.FirefoxIDs()...)
	}

	return reg
}

// VerifyHost accepts only a socket served by a host executable that a
// browser manifest names, so another program on the path is refused before a
// request reaches it.
func (h hostInstaller) VerifyHost(p *peercred.Process) error {
	if p.Exe == "" {
		return errors.New("the serving process could not be identified")
	}

	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}

	exe := runningPath(p.Exe)

	allowed := append(hostinstall.InstalledHostPaths(runtime.GOOS, home), filepath.Join(h.binDir(), hostFileName()))
	for _, path := range allowed {
		if samePath(exe, path) {
			return nil
		}
	}

	if h.isRetiredHost(exe) {
		return nil
	}

	return fmt.Errorf("it is %s (pid %d)", p.Exe, p.PID)
}

// runningPath is where a running executable was started from. Linux reports a
// file replaced since then with a " (deleted)" suffix, as after an upgrade.
func runningPath(exe string) string {
	if runtime.GOOS == "linux" {
		return strings.TrimSuffix(exe, " (deleted)")
	}

	return exe
}

// isRetiredHost reports a host an upgrade moved aside in the agent home's bin
// directory while it kept running (Windows cannot replace a running file).
func (h hostInstaller) isRetiredHost(exe string) bool {
	name := filepath.Base(exe)
	prefix := hostFileName() + ".old."

	if runtime.GOOS == goosWindows {
		name, prefix = strings.ToLower(name), strings.ToLower(prefix)
	}

	return strings.HasPrefix(name, prefix) && samePath(filepath.Dir(exe), h.binDir())
}

func (h hostInstaller) binDir() string {
	return filepath.Join(h.agentHome, "bin")
}

func hostFileName() string {
	if runtime.GOOS == goosWindows {
		return hostBinaryName + ".exe"
	}

	return hostBinaryName
}

func samePath(a, b string) bool {
	if resolved, err := filepath.EvalSymlinks(a); err == nil {
		a = resolved
	}

	if resolved, err := filepath.EvalSymlinks(b); err == nil {
		b = resolved
	}

	if runtime.GOOS == goosWindows {
		return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
	}

	return filepath.Clean(a) == filepath.Clean(b)
}

// binaryVersion is empty for a host that does not run or report a version.
func binaryVersion(ctx context.Context, path string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, versionTimeout)
	defer cancel()

	// A file, because the protected Windows server may not create pipes.
	file, err := os.CreateTemp("", "adena-host-version-*")
	if err != nil {
		return "", fmt.Errorf("read the installed host version: %w", err)
	}

	defer func() {
		_ = file.Close()
		_ = os.Remove(file.Name())
	}()

	cmd := exec.CommandContext(ctx, path, "version")
	cmd.Stdout = file

	if runErr := cmd.Run(); runErr != nil {
		if ctx.Err() != nil {
			return "", fmt.Errorf("read the installed host version: %w", ctx.Err())
		}

		return "", nil
	}

	out, err := os.ReadFile(file.Name())
	if err != nil {
		return "", fmt.Errorf("read the installed host version: %w", err)
	}

	return strings.TrimSpace(string(out)), nil
}

// shouldReplaceHost keeps a qa or rc server and its host from the same build,
// even after moving between channels; a release replaces only an older host.
// Development builds never replace a host.
func shouldReplaceHost(running, installed string) bool {
	if semver.IsChannelBuild(running) {
		return installed != running
	}

	return semver.Newer(running, installed)
}

func hostBinary() (string, error) {
	if path := os.Getenv(hostBinEnv); path != "" {
		return path, nil
	}

	executable, err := os.Executable()
	if err != nil {
		return "", fmt.Errorf("resolve executable: %w", err)
	}

	resolved, err := filepath.EvalSymlinks(executable)
	if err != nil {
		return "", fmt.Errorf("resolve executable: %w", err)
	}

	candidate := filepath.Join(filepath.Dir(resolved), hostFileName())
	if _, statErr := os.Stat(candidate); statErr != nil {
		return "", errors.New(hostBinaryName + " was not found next to adena-mcp; set " + hostBinEnv)
	}

	return candidate, nil
}
