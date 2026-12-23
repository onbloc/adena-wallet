package agentpath

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"unsafe"

	"golang.org/x/sys/windows"
)

var procGetKernelObjectSecurity = windows.NewLazySystemDLL("advapi32.dll").NewProc("GetKernelObjectSecurity")

// fullAccess is FILE_ALL_ACCESS.
const fullAccess = windows.STANDARD_RIGHTS_REQUIRED | windows.SYNCHRONIZE | 0x1ff

// restrictDir gives dir a protected DACL that grants full control to the
// current user and SYSTEM only, inherited by everything created below it, such
// as the socket and sessions.json, and applies the same to what is there.
func restrictDir(dir string) error {
	if err := refuseReparsePoint(dir); err != nil {
		return err
	}

	token, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return fmt.Errorf("read process user: %w", err)
	}

	user := token.User.Sid

	// An owner keeps the implicit right to rewrite the DACL, so a directory
	// owned by another account is taken over before it is trusted.
	trusted, err := hasTrustedOwner(dir, user)
	if err != nil {
		return err
	}

	if setErr := setPrivateDACL(dir, user, true, !trusted); setErr != nil {
		return fmt.Errorf("restrict %s: %w", dir, setErr)
	}

	// Checked again now that no other account can swap the directory.
	if linkErr := refuseReparsePoint(dir); linkErr != nil {
		return linkErr
	}

	if trusted, err = hasTrustedOwner(dir, user); err != nil {
		return err
	}

	if !trusted {
		return fmt.Errorf("%s is owned by another account; remove it or choose another ADENA_AGENT_HOME", dir)
	}

	return secureEntries(dir, user)
}

// setPrivateDACL replaces the DACL of path, not followed if it is a link, with
// a protected one for user and SYSTEM, and makes user the owner if takeOwner.
//
// It does not use Set(Named)SecurityInfo: those open the process token, which
// the protected adena-mcp process of a standard user may not do.
func setPrivateDACL(path string, user *windows.SID, isDir, takeOwner bool) error {
	system, err := windows.CreateWellKnownSid(windows.WinLocalSystemSid)
	if err != nil {
		return fmt.Errorf("system sid: %w", err)
	}

	inheritance := uint32(windows.NO_INHERITANCE)
	if isDir {
		inheritance = windows.SUB_CONTAINERS_AND_OBJECTS_INHERIT
	}

	entries := make([]windows.EXPLICIT_ACCESS, 0, 2)
	for _, sid := range []*windows.SID{user, system} {
		entries = append(entries, windows.EXPLICIT_ACCESS{
			AccessPermissions: fullAccess,
			AccessMode:        windows.GRANT_ACCESS,
			Inheritance:       inheritance,
			Trustee: windows.TRUSTEE{
				TrusteeForm:  windows.TRUSTEE_IS_SID,
				TrusteeType:  windows.TRUSTEE_IS_UNKNOWN,
				TrusteeValue: windows.TrusteeValueFromSID(sid),
			},
		})
	}

	acl, err := windows.ACLFromEntries(entries, nil)
	if err != nil {
		return fmt.Errorf("build dacl: %w", err)
	}

	sd, err := windows.NewSecurityDescriptor()
	if err != nil {
		return fmt.Errorf("security descriptor: %w", err)
	}

	if daclErr := sd.SetDACL(acl, true, false); daclErr != nil {
		return fmt.Errorf("security descriptor dacl: %w", daclErr)
	}

	access := uint32(windows.WRITE_DAC)
	info := windows.SECURITY_INFORMATION(windows.DACL_SECURITY_INFORMATION | windows.PROTECTED_DACL_SECURITY_INFORMATION)

	if takeOwner {
		access |= windows.WRITE_OWNER
		info |= windows.OWNER_SECURITY_INFORMATION

		if ownerErr := sd.SetOwner(user, false); ownerErr != nil {
			return fmt.Errorf("security descriptor owner: %w", ownerErr)
		}
	}

	handle, err := openEntry(path, access)
	if err != nil {
		return err
	}

	defer windows.CloseHandle(handle) //nolint:errcheck // nothing to do if closing fails

	err = windows.SetKernelObjectSecurity(handle, info, sd)

	// The descriptor and the entries hold these where Go does not see them.
	runtime.KeepAlive(acl)
	runtime.KeepAlive(user)
	runtime.KeepAlive(system)

	return err
}

// refuseReparsePoint keeps a junction or symbolic link from redirecting a
// directory the browser runs the host from.
func refuseReparsePoint(path string) error {
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return err
	}

	attributes, err := windows.GetFileAttributes(name)
	if err != nil {
		return fmt.Errorf("read attributes of %s: %w", path, err)
	}

	if attributes&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 {
		return fmt.Errorf("%s is a link or junction; remove it or choose another %s", path, HomeEnv)
	}

	return nil
}

// secureEntries deletes whatever below dir another account owns. Taking over
// dir does not take over what is inside: an owner keeps rewriting rights on
// its own files and directories, and Windows lets it reach them by path even
// through a directory it can no longer list. Everything in the agent home is
// recreated by adena-mcp or the installer, so removing it is safe. Entries that
// stay get the private DACL, since they may still carry a former parent's.
func secureEntries(dir string, user *windows.SID) error {
	return filepath.WalkDir(dir, func(path string, entry fs.DirEntry, walkErr error) error {
		if path == dir {
			return walkErr
		}

		err := walkErr
		removed := false

		if err == nil {
			removed, err = secureEntry(path, entry.IsDir(), user)
		}

		// Another server or installer may replace its files meanwhile.
		if errors.Is(err, fs.ErrNotExist) {
			err = nil
		}

		if err == nil && removed && entry.IsDir() {
			return filepath.SkipDir
		}

		return err
	})
}

// secureEntry reports whether it removed the entry.
func secureEntry(path string, isDir bool, user *windows.SID) (bool, error) {
	trusted, err := hasTrustedOwner(path, user)
	if err != nil {
		return false, err
	}

	if !trusted {
		if removeErr := os.RemoveAll(path); removeErr != nil {
			return false, fmt.Errorf("%s is owned by another account and cannot be removed: %w", path, removeErr)
		}

		return true, nil
	}

	private, err := hasPrivateDACL(path, user)
	if err != nil || private {
		return false, err
	}

	if setErr := setPrivateDACL(path, user, isDir, false); setErr != nil {
		return false, fmt.Errorf("restrict %s: %w", path, setErr)
	}

	return false, nil
}

// hasTrustedOwner reports whether path belongs to user, SYSTEM or the
// Administrators group, which elevated processes create objects for.
func hasTrustedOwner(path string, user *windows.SID) (bool, error) {
	owner, err := ownerOf(path)
	if err != nil {
		return false, err
	}

	if owner.Equals(user) {
		return true, nil
	}

	for _, known := range []windows.WELL_KNOWN_SID_TYPE{windows.WinLocalSystemSid, windows.WinBuiltinAdministratorsSid} {
		sid, sidErr := windows.CreateWellKnownSid(known)
		if sidErr != nil {
			return false, fmt.Errorf("well-known sid: %w", sidErr)
		}

		if owner.Equals(sid) {
			return true, nil
		}
	}

	return false, nil
}

// hasPrivateDACL reports whether path grants access to user, and to no one
// else but SYSTEM.
func hasPrivateDACL(path string, user *windows.SID) (bool, error) {
	sd, err := securityOf(path, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return false, err
	}

	// A missing DACL grants everyone full access.
	dacl, _, err := sd.DACL()
	if errors.Is(err, windows.ERROR_OBJECT_NOT_FOUND) || (err == nil && dacl == nil) {
		return false, nil
	}

	if err != nil {
		return false, fmt.Errorf("read dacl of %s: %w", path, err)
	}

	system, err := windows.CreateWellKnownSid(windows.WinLocalSystemSid)
	if err != nil {
		return false, fmt.Errorf("system sid: %w", err)
	}

	userGranted := false

	for i := range uint32(dacl.AceCount) {
		var ace *windows.ACCESS_ALLOWED_ACE
		if aceErr := windows.GetAce(dacl, i, &ace); aceErr != nil {
			return false, fmt.Errorf("read ace %d of %s: %w", i, path, aceErr)
		}

		if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE {
			return false, nil
		}

		sid := (*windows.SID)(unsafe.Pointer(&ace.SidStart))

		switch {
		case sid.Equals(user):
			userGranted = true
		case !sid.Equals(system):
			return false, nil
		}
	}

	return userGranted, nil
}

func ownerOf(path string) (*windows.SID, error) {
	sd, err := securityOf(path, windows.OWNER_SECURITY_INFORMATION)
	if err != nil {
		return nil, err
	}

	owner, _, err := sd.Owner()
	if err != nil {
		return nil, fmt.Errorf("read owner of %s: %w", path, err)
	}

	return owner, nil
}

// securityOf avoids GetSecurityInfo for the reason setPrivateDACL gives.
func securityOf(path string, info windows.SECURITY_INFORMATION) (*windows.SECURITY_DESCRIPTOR, error) {
	handle, err := openEntry(path, windows.READ_CONTROL)
	if err != nil {
		return nil, err
	}

	defer windows.CloseHandle(handle) //nolint:errcheck // nothing to do if closing a query handle fails

	size := uint32(512)

	for {
		buf := make([]byte, size)

		ok, _, callErr := procGetKernelObjectSecurity.Call(uintptr(handle), uintptr(info),
			uintptr(unsafe.Pointer(&buf[0])), uintptr(size), uintptr(unsafe.Pointer(&size)))
		if ok != 0 {
			return (*windows.SECURITY_DESCRIPTOR)(unsafe.Pointer(&buf[0])), nil
		}

		if !errors.Is(callErr, windows.ERROR_INSUFFICIENT_BUFFER) || int(size) <= len(buf) {
			return nil, fmt.Errorf("read security of %s: %w", path, callErr)
		}
	}
}

// openEntry opens the entry itself, so links and AF_UNIX socket files, which
// are reparse points, are not followed.
func openEntry(path string, access uint32) (windows.Handle, error) {
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return 0, err
	}

	handle, err := windows.CreateFile(name, access,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, nil, windows.OPEN_EXISTING,
		windows.FILE_FLAG_OPEN_REPARSE_POINT|windows.FILE_FLAG_BACKUP_SEMANTICS, 0)
	if err != nil {
		return 0, fmt.Errorf("open %s: %w", path, err)
	}

	return handle, nil
}
