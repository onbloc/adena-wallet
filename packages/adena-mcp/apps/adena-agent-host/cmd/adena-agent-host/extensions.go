package main

import (
	"bufio"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"
	"unicode"

	"github.com/onbloc/adena-wallet/packages/adena-mcp/pkg/agentpath"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/pkg/hostinstall"
)

// extensionSetup edits the allowed extension list of the agent home.
type extensionSetup struct {
	in      *bufio.Reader
	out     io.Writer
	home    string
	agent   string
	list    hostinstall.Extensions
	changed bool
	// interactive is true when a person answers on stdin.
	interactive bool
	cautioned   bool
}

func newExtensionSetup() (*extensionSetup, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, fmt.Errorf("resolve user home: %w", err)
	}

	agentHome, err := agentpath.Home()
	if err != nil {
		return nil, err
	}

	list, err := hostinstall.LoadExtensions(agentHome)
	if err != nil {
		return nil, err
	}

	return &extensionSetup{
		in:          bufio.NewReader(os.Stdin),
		out:         os.Stdout,
		home:        home,
		agent:       agentHome,
		list:        list,
		interactive: isTerminal(os.Stdin),
	}, nil
}

func (s *extensionSetup) add(id, source string) error {
	added, err := s.list.Add(id, source, time.Now())
	if err != nil {
		return err
	}

	if added {
		s.changed = true
		fmt.Fprintf(s.out, "allowed %s (%s)\n", id, source)
		s.caution()
		s.describeLoaded(id, "  ")
	}

	return nil
}

// caution says once that an allowed build is trusted with every agent
// request, and that its name proves nothing.
func (s *extensionSetup) caution() {
	if s.cautioned {
		return
	}

	s.cautioned = true

	fmt.Fprintln(s.out, "  Allow only an Adena build you loaded yourself and checked in chrome://extensions "+
		"(Developer mode): the host hands it every agent request, and any extension can call itself Adena.")
}

// describeLoaded says where a Chromium id is loaded and what its manifest says.
func (s *extensionSetup) describeLoaded(id, indent string) {
	if family, err := hostinstall.FamilyOf(id); err != nil || family != hostinstall.FamilyChrome {
		return
	}

	browsers, err := hostinstall.Browsers(runtime.GOOS, s.home)
	if err != nil {
		return
	}

	found := hostinstall.FindExtension(browsers, id)
	if len(found) == 0 {
		fmt.Fprintf(s.out, "%snot loaded in any browser profile found here\n", indent)

		return
	}

	for _, l := range found {
		fmt.Fprintf(s.out, "%s%s\n", indent, l.Describe())

		if l.FromDirectory && l.Name != "Adena" {
			fmt.Fprintf(s.out, "%swarning: this build's manifest is named %q, not Adena\n", indent, l.Name)
		}
	}
}

// warnImpostors reports builds loaded from a directory under the store id,
// which the host refuses to serve.
func (s *extensionSetup) warnImpostors() {
	browsers, err := hostinstall.Browsers(runtime.GOOS, s.home)
	if err != nil {
		return
	}

	for _, l := range hostinstall.StoreImpostors(browsers) {
		fmt.Fprintf(s.out, "warning: the store build's id is used by an extension loaded from a directory "+
			"(%s). The store build is never loaded that way, so it may be posing as Adena; the host refuses "+
			"that id until it is removed in chrome://extensions\n", l.Describe())
	}
}

func (s *extensionSetup) addPaths(paths []string) error {
	allowed, err := hostinstall.AllowedChromeIDs(runtime.GOOS, s.home, nil, paths, false)
	if err != nil {
		return err
	}

	for _, found := range allowed.Detected {
		if err := s.add(found.ID, found.Path); err != nil {
			return err
		}
	}

	return nil
}

// review offers each detected unpacked Adena build that is not allowed yet.
// A build is recognized only by its manifest name, so none is allowed
// without the user's answer or -allow-detected.
func (s *extensionSetup) review(allowAll bool) error {
	browsers, err := hostinstall.Browsers(runtime.GOOS, s.home)
	if err != nil {
		return err
	}

	for _, u := range s.list.Unregistered(hostinstall.DetectUnpacked(browsers)) {
		if s.interactive && !allowAll {
			s.caution()
		}

		allow := allowAll
		if !allow && s.interactive {
			allow = s.confirm(fmt.Sprintf("Allow the unpacked Adena build %s from %s to use the agent host?",
				u.ID, u.Describe()))
		}

		if !allow {
			fmt.Fprintf(s.out, "not allowed: unpacked build %s from %s; allow it with: extensions add %s\n",
				u.ID, u.Describe(), u.ID)

			continue
		}

		if err := s.add(u.ID, u.Describe()); err != nil {
			return err
		}
	}

	return nil
}

func (s *extensionSetup) confirm(question string) bool {
	fmt.Fprintf(s.out, "%s [y/N] ", question)

	answer, err := s.in.ReadString('\n')
	if err != nil && !errors.Is(err, io.EOF) {
		return false
	}

	answer = strings.ToLower(strings.TrimSpace(answer))

	return answer == "y" || answer == "yes"
}

func (s *extensionSetup) save() error {
	if !s.changed {
		return nil
	}

	return hostinstall.SaveExtensions(s.agent, s.list)
}

// register writes the manifests for hostPath with the allowed list.
func (s *extensionSetup) register(hostPath string) ([]string, error) {
	return hostinstall.Install(hostinstall.Options{
		HostPath:            hostPath,
		ChromeExtensionIDs:  s.list.ChromeIDs(),
		FirefoxExtensionIDs: s.list.FirefoxIDs(),
		UserHome:            s.home,
		GOOS:                runtime.GOOS,
		AgentHome:           s.agent,
	})
}

// resync rewrites installed manifests after the list changed.
func (s *extensionSetup) resync() error {
	paths := hostinstall.InstalledHostPaths(runtime.GOOS, s.home)
	if len(paths) == 0 {
		fmt.Fprintf(s.out, "the agent host is not installed yet; the list applies once it is (%s)\n",
			hostinstall.SetupCommand(version, ""))

		return nil
	}

	written, err := s.register(paths[0])
	s.report(written)

	return err
}

// report lists the manifests written per browser and the allowed ids, and
// says where the list lives, since a manifest edited by hand is rewritten.
func (s *extensionSetup) report(written []string) {
	fmt.Fprintln(s.out, "Agent host manifests:")

	if browsers, err := hostinstall.Browsers(runtime.GOOS, s.home); err == nil {
		for _, b := range browsers {
			path := hostinstall.ManifestPath(b)
			if slices.Contains(written, path) {
				fmt.Fprintf(s.out, "  %-15s %s\n", b.Name, path)
			} else {
				fmt.Fprintf(s.out, "  %-15s not found, skipped\n", b.Name)
			}
		}
	}

	s.print()
	s.warnImpostors()
	fmt.Fprintf(s.out, "The allowed ids are kept in %s. Every setup and adena-mcp start rewrites the "+
		"manifests from it, so a manifest edited by hand is overwritten; change the list with "+
		"\"extensions add <id>\" or \"setup --extension-id <id>\".\n",
		filepath.Join(s.agent, hostinstall.ExtensionsFile))
}

func (s *extensionSetup) print() {
	fmt.Fprintln(s.out, "Chromium extension ids allowed to start the agent host:")

	for _, id := range s.list.ChromeIDs() {
		fmt.Fprintf(s.out, "  %s  %s\n", id, s.source(id))

		if id != hostinstall.AdenaChromeExtensionID {
			s.describeLoaded(id, "      ")
		}
	}

	fmt.Fprintln(s.out, "Firefox add-on ids:")

	for _, id := range s.list.FirefoxIDs() {
		fmt.Fprintf(s.out, "  %s  %s\n", id, s.source(id))
	}
}

func (s *extensionSetup) source(id string) string {
	if id == hostinstall.AdenaChromeExtensionID || id == hostinstall.AdenaFirefoxExtensionID {
		return "(store build, always allowed)"
	}

	for _, e := range append(append([]hostinstall.Extension(nil), s.list.Chrome...), s.list.Firefox...) {
		if e.ID == id {
			// Older lists and hand edits may hold raw text from a directory name.
			return printable(e.Source)
		}
	}

	return ""
}

// checkIDs requires each id to belong to the family of the flag it came with.
func checkIDs(ids []string, family string) error {
	for _, id := range ids {
		got, err := hostinstall.FamilyOf(id)
		if err != nil {
			return err
		}

		if got != family {
			return fmt.Errorf("%q is a %s id, not a %s one; pass it with -%s-extension-id", id, got, family, got)
		}
	}

	return nil
}

// printable drops control characters, so stored text cannot rewrite the
// terminal.
func printable(text string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) || r == '\u2028' || r == '\u2029' {
			return -1
		}

		return r
	}, text)
}

func runInstall(args []string) error {
	flags := flag.NewFlagSet("install", flag.ContinueOnError)

	var chromeIDs, firefoxIDs, extensionPaths stringList

	flags.Var(&chromeIDs, "chrome-extension-id", "Chromium extension id to allow, kept for later installs (repeatable)")
	flags.Var(&firefoxIDs, "firefox-extension-id", "Firefox add-on id to allow besides the store build (repeatable)")
	flags.Var(&extensionPaths, "extension-path", "unpacked Adena build directory to allow (repeatable, not on Windows)")
	detect := flags.Bool("detect", true, "look for unpacked Adena builds loaded in Chromium profiles and offer them")
	allowDetected := flags.Bool("allow-detected", false, "allow every detected unpacked Adena build without asking")
	copyToHome := flags.Bool("copy", false, "copy this host into the agent home's bin directory and register the copy")

	if err := flags.Parse(args); err != nil {
		return err
	}

	// Checked before anything is copied or written.
	if checkErr := checkIDs(chromeIDs, hostinstall.FamilyChrome); checkErr != nil {
		return checkErr
	}

	if checkErr := checkIDs(firefoxIDs, hostinstall.FamilyFirefox); checkErr != nil {
		return checkErr
	}

	if _, pathErr := hostinstall.AllowedChromeIDs(runtime.GOOS, "", nil, extensionPaths, false); pathErr != nil {
		return pathErr
	}

	hostPath, err := installedExecutable()
	if err != nil {
		return err
	}

	if *copyToHome {
		if hostPath, err = copyIntoHome(hostPath); err != nil {
			return err
		}

		fmt.Println("copied the agent host to", hostPath)
	}

	s, err := newExtensionSetup()
	if err != nil {
		return err
	}

	for _, id := range append(chromeIDs, firefoxIDs...) {
		if id == hostinstall.AdenaFirefoxExtensionID {
			continue
		}

		if addErr := s.add(id, "added with install"); addErr != nil {
			return addErr
		}
	}

	if addErr := s.addPaths(extensionPaths); addErr != nil {
		return addErr
	}

	if *detect {
		if reviewErr := s.review(*allowDetected); reviewErr != nil {
			return reviewErr
		}
	}

	if saveErr := s.save(); saveErr != nil {
		return saveErr
	}

	written, err := s.register(hostPath)
	s.report(written)

	if err != nil {
		return err
	}

	fmt.Println("in Adena, turn on Settings > AI Agent Connection, or choose Continue setup " +
		"there if it is already on, and follow its setup page to connect")

	return nil
}

// copyIntoHome copies the host at self into the agent home's bin directory,
// which is checked (and on Windows taken over) before anything is written to
// it, so the browser never runs a file from the npx cache or a directory
// another account controls. The npm launcher runs the packaged host for this
// instead of running a copy it made itself.
func copyIntoHome(self string) (string, error) {
	agentHome, err := agentpath.Home()
	if err != nil {
		return "", err
	}

	if err := agentpath.EnsureDir(agentHome); err != nil {
		return "", err
	}

	return hostinstall.CopyHost(self, filepath.Join(agentHome, "bin"))
}

// installedExecutable returns this host's path, after securing the agent home
// when the host lives there: browsers run what is registered.
func installedExecutable() (string, error) {
	executable, err := os.Executable()
	if err != nil {
		return "", fmt.Errorf("resolve executable: %w", err)
	}

	hostPath, err := filepath.EvalSymlinks(executable)
	if err != nil {
		return "", fmt.Errorf("resolve executable: %w", err)
	}

	agentHome, err := agentpath.Home()
	if err != nil {
		return "", err
	}

	if pathWithin(hostPath, agentHome) {
		for _, dir := range []string{agentHome, filepath.Dir(hostPath)} {
			if dirErr := agentpath.EnsureDir(dir); dirErr != nil {
				return "", dirErr
			}
		}

		if _, statErr := os.Stat(hostPath); statErr != nil {
			return "", fmt.Errorf("the host binary is gone after securing %s; run install-host again: %w", agentHome, statErr)
		}
	}

	return hostPath, nil
}

// pathWithin reports whether path lies below dir; Windows paths ignore case.
func pathWithin(path, dir string) bool {
	prefix := filepath.Clean(dir) + string(filepath.Separator)
	if runtime.GOOS == "windows" {
		return strings.HasPrefix(strings.ToLower(filepath.Clean(path)), strings.ToLower(prefix))
	}

	return strings.HasPrefix(filepath.Clean(path), prefix)
}

func runExtensions(args []string) error {
	s, err := newExtensionSetup()
	if err != nil {
		return err
	}

	command := "list"
	if len(args) > 0 {
		command, args = args[0], args[1:]
	}

	switch command {
	case "list":
		s.print()
		s.warnImpostors()

		return s.review(false)
	case "add":
		return s.runAdd(args)
	case "remove":
		return s.runRemove(args)
	case "detect":
		flags := flag.NewFlagSet("extensions detect", flag.ContinueOnError)
		allow := flags.Bool("allow", false, "allow every detected build without asking")

		if err := flags.Parse(args); err != nil {
			return err
		}

		if err := s.review(*allow); err != nil {
			return err
		}

		return s.finish()
	default:
		return fmt.Errorf("unknown extensions command %q; use list, add, remove or detect", command)
	}
}

func (s *extensionSetup) runAdd(args []string) error {
	flags := flag.NewFlagSet("extensions add", flag.ContinueOnError)

	var paths stringList

	flags.Var(&paths, "path", "unpacked Adena build directory (repeatable, not on Windows)")

	if err := flags.Parse(args); err != nil {
		return err
	}

	if flags.NArg() == 0 && len(paths) == 0 {
		return errors.New("usage: extensions add <extension id>... | -path <unpacked build dir>")
	}

	for _, id := range flags.Args() {
		if err := s.add(id, "added by hand"); err != nil {
			return err
		}
	}

	if err := s.addPaths(paths); err != nil {
		return err
	}

	return s.finish()
}

func (s *extensionSetup) runRemove(ids []string) error {
	if len(ids) == 0 {
		return errors.New("usage: extensions remove <extension id> [<extension id> ...]")
	}

	for _, id := range ids {
		if id == hostinstall.AdenaChromeExtensionID || id == hostinstall.AdenaFirefoxExtensionID {
			return fmt.Errorf("%s is the store build and is always allowed", id)
		}

		if s.list.Remove(id) {
			s.changed = true
			fmt.Fprintln(s.out, "removed", id)
		} else {
			fmt.Fprintln(s.out, "not listed:", id)
		}
	}

	return s.finish()
}

func (s *extensionSetup) finish() error {
	if !s.changed {
		return nil
	}

	if err := s.save(); err != nil {
		return err
	}

	return s.resync()
}
