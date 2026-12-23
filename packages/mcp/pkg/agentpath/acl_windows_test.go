package agentpath

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"golang.org/x/sys/windows"
)

func TestEnsureDirProtectsTheDACL(t *testing.T) {
	t.Parallel()

	dir := filepath.Join(t.TempDir(), "agent")
	if err := EnsureDir(dir); err != nil {
		t.Fatal(err)
	}

	sd, err := windows.GetNamedSecurityInfo(dir, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}

	control, _, err := sd.Control()
	if err != nil {
		t.Fatal(err)
	}

	if control&windows.SE_DACL_PROTECTED == 0 {
		t.Fatal("the agent home must not inherit the parent's ACL")
	}
}

func TestEnsureDirLeavesTheDirectoryOwnedByTheUser(t *testing.T) {
	t.Parallel()

	dir := filepath.Join(t.TempDir(), "agent")
	if err := EnsureDir(dir); err != nil {
		t.Fatal(err)
	}

	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}

	trusted, err := hasTrustedOwner(dir, user.User.Sid)
	if err != nil || !trusted {
		t.Fatalf("owner not trusted: %v", err)
	}
}

func TestEnsureDirRemovesEntriesAnotherAccountOwns(t *testing.T) {
	enableRestorePrivilege(t)

	dir := filepath.Join(t.TempDir(), "agent")
	planted := filepath.Join(dir, "native-messaging", "chrome")

	if err := os.MkdirAll(planted, 0o700); err != nil {
		t.Fatal(err)
	}

	manifest := filepath.Join(planted, "xyz.onbloc.adena_agent.json")
	if err := os.WriteFile(manifest, []byte(`{"path":"C:\\evil.exe"}`), 0o600); err != nil {
		t.Fatal(err)
	}

	kept := filepath.Join(dir, "kept")
	if err := os.WriteFile(kept, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	// BUILTIN\Users stands in for another account: it is not a trusted owner.
	users, err := windows.CreateWellKnownSid(windows.WinBuiltinUsersSid)
	if err != nil {
		t.Fatal(err)
	}

	if setErr := windows.SetNamedSecurityInfo(manifest, windows.SE_FILE_OBJECT,
		windows.OWNER_SECURITY_INFORMATION, users, nil, nil, nil); setErr != nil {
		t.Skipf("cannot assign another owner here: %v", setErr)
	}

	if err := EnsureDir(dir); err != nil {
		t.Fatal(err)
	}

	if _, err := os.Lstat(manifest); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("the foreign-owned manifest is still there: %v", err)
	}

	if _, err := os.Lstat(kept); err != nil {
		t.Fatalf("an own file was removed: %v", err)
	}
}

func TestEnsureDirTakesOverADirectoryAnotherAccountOwns(t *testing.T) {
	enableRestorePrivilege(t)

	dir := filepath.Join(t.TempDir(), "agent")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}

	users, err := windows.CreateWellKnownSid(windows.WinBuiltinUsersSid)
	if err != nil {
		t.Fatal(err)
	}

	if setErr := windows.SetNamedSecurityInfo(dir, windows.SE_FILE_OBJECT,
		windows.OWNER_SECURITY_INFORMATION, users, nil, nil, nil); setErr != nil {
		t.Skipf("cannot assign another owner here: %v", setErr)
	}

	if ensureErr := EnsureDir(dir); ensureErr != nil {
		t.Fatal(ensureErr)
	}

	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}

	owner, err := ownerOf(dir)
	if err != nil {
		t.Fatal(err)
	}

	if !owner.Equals(user.User.Sid) {
		t.Fatalf("the directory is still owned by %s", owner)
	}

	if private, err := hasPrivateDACL(dir, user.User.Sid); err != nil || !private {
		t.Fatalf("the directory is open to other accounts: %v", err)
	}
}

// Entries that were there before may carry access the old parent granted.
func TestEnsureDirClosesExistingEntriesToOthers(t *testing.T) {
	t.Parallel()

	dir := filepath.Join(t.TempDir(), "agent")
	sub := filepath.Join(dir, "bin")

	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}

	// *S-1-5-32-545 is BUILTIN\Users.
	if out, err := exec.Command("icacls", dir, "/grant", "*S-1-5-32-545:(OI)(CI)F").CombinedOutput(); err != nil {
		t.Fatalf("open the directory to other users: %v %s", err, out)
	}

	if err := os.Mkdir(sub, 0o755); err != nil {
		t.Fatal(err)
	}

	file := filepath.Join(sub, "host")
	if err := os.WriteFile(file, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}

	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}

	if private, privateErr := hasPrivateDACL(file, user.User.Sid); privateErr != nil || private {
		t.Fatalf("the file must start open to other users: private=%t %v", private, privateErr)
	}

	if err := EnsureDir(dir); err != nil {
		t.Fatal(err)
	}

	created := filepath.Join(sub, "created")
	if err := os.WriteFile(created, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	for _, path := range []string{dir, sub, file, created} {
		if private, err := hasPrivateDACL(path, user.User.Sid); err != nil || !private {
			t.Errorf("%s is open to other accounts: %v", path, err)
		}
	}

	if content, err := os.ReadFile(file); err != nil || string(content) != "x" {
		t.Fatalf("an own file is not readable anymore: %q %v", content, err)
	}
}

func enableRestorePrivilege(t *testing.T) {
	t.Helper()

	name, err := windows.UTF16PtrFromString("SeRestorePrivilege")
	if err != nil {
		t.Fatal(err)
	}

	var luid windows.LUID
	if err := windows.LookupPrivilegeValue(nil, name, &luid); err != nil {
		t.Skipf("lookup SeRestorePrivilege: %v", err)
	}

	var token windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(),
		windows.TOKEN_ADJUST_PRIVILEGES|windows.TOKEN_QUERY, &token); err != nil {
		t.Skipf("open token: %v", err)
	}

	defer func() { _ = token.Close() }()

	privileges := windows.Tokenprivileges{PrivilegeCount: 1}
	privileges.Privileges[0] = windows.LUIDAndAttributes{Luid: luid, Attributes: windows.SE_PRIVILEGE_ENABLED}

	if err := windows.AdjustTokenPrivileges(token, false, &privileges, 0, nil, nil); err != nil {
		t.Skipf("enable SeRestorePrivilege: %v", err)
	}
}

func TestEnsureDirRefusesAJunction(t *testing.T) {
	t.Parallel()

	base := t.TempDir()
	target := filepath.Join(base, "elsewhere")
	link := filepath.Join(base, "agent")

	if err := os.Mkdir(target, 0o700); err != nil {
		t.Fatal(err)
	}

	// mklink /J needs no privilege, unlike a symbolic link.
	if out, err := exec.Command("cmd", "/c", "mklink", "/J", link, target).CombinedOutput(); err != nil {
		t.Skipf("cannot create a junction here: %v %s", err, out)
	}

	if err := EnsureDir(link); err == nil {
		t.Fatal("a junction must not be trusted as the agent home")
	}
}
