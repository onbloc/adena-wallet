package peercred

import (
	"errors"
	"fmt"
	"math"
	"net"
	"strconv"
	"unsafe"

	"golang.org/x/sys/windows"
)

// sioAFUnixGetPeerPID is SIO_AF_UNIX_GETPEERPID from afunix.h.
const sioAFUnixGetPeerPID = windows.IOC_OUT | windows.IOC_VENDOR | 256

// Of identifies the process on the other end of conn and refuses one running
// as another user.
func Of(conn net.Conn) (*Process, error) {
	unixConn, ok := conn.(*net.UnixConn)
	if !ok {
		return nil, errors.New("not a unix socket connection")
	}

	raw, err := unixConn.SyscallConn()
	if err != nil {
		return nil, err
	}

	var (
		pid    uint32
		ioErr  error
		output uint32
	)

	if controlErr := raw.Control(func(fd uintptr) {
		ioErr = windows.WSAIoctl(windows.Handle(fd), sioAFUnixGetPeerPID, nil, 0,
			(*byte)(unsafe.Pointer(&pid)), uint32(unsafe.Sizeof(pid)), &output, nil, 0)
	}); controlErr != nil {
		return nil, controlErr
	}

	if ioErr != nil {
		return nil, fmt.Errorf("read peer pid: %w", ioErr)
	}

	process, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return nil, fmt.Errorf("open peer process: %w", err)
	}

	defer windows.CloseHandle(process) //nolint:errcheck // nothing to do if closing a query handle fails

	if err := requireSameUser(pid, process); err != nil {
		return nil, err
	}

	peer := &Process{PID: int(pid)}

	// With the pid, the creation time identifies this process.
	var creation, exit, kernel, user windows.Filetime
	if timesErr := windows.GetProcessTimes(process, &creation, &exit, &kernel, &user); timesErr == nil {
		peer.Start = strconv.FormatInt(creation.Nanoseconds(), 10)
	}

	if exe, exeErr := imageName(process); exeErr == nil {
		peer.Exe = exe
	}

	return peer, nil
}

// SameUser reports an error unless process pid runs as the current user.
func SameUser(pid int) error {
	if pid <= 0 || pid > math.MaxUint32 {
		return fmt.Errorf("invalid pid %d", pid)
	}

	id := uint32(pid)

	process, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, id)
	if err != nil {
		return fmt.Errorf("open peer process: %w", err)
	}

	defer windows.CloseHandle(process) //nolint:errcheck // nothing to do if closing a query handle fails

	return requireSameUser(id, process)
}

func requireSameUser(pid uint32, process windows.Handle) error {
	peer, err := tokenUser(process)
	if errors.Is(err, windows.ERROR_ACCESS_DENIED) {
		// adena-mcp's protected server closes its token to other processes,
		// and sets its process owner to its user instead.
		peer, err = processOwner(pid)
	}

	if err != nil {
		return err
	}

	self, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return fmt.Errorf("read own user: %w", err)
	}

	if !peer.Equals(self.User.Sid) {
		return fmt.Errorf("peer runs as %s", peer.String())
	}

	return nil
}

func tokenUser(process windows.Handle) (*windows.SID, error) {
	var token windows.Token
	if err := windows.OpenProcessToken(process, windows.TOKEN_QUERY, &token); err != nil {
		return nil, fmt.Errorf("open peer token: %w", err)
	}

	defer func() { _ = token.Close() }()

	user, err := token.GetTokenUser()
	if err != nil {
		return nil, fmt.Errorf("read peer user: %w", err)
	}

	return user.User.Sid.Copy()
}

func processOwner(pid uint32) (*windows.SID, error) {
	process, err := windows.OpenProcess(windows.READ_CONTROL, false, pid)
	if err != nil {
		return nil, fmt.Errorf("open peer process for its owner: %w", err)
	}

	defer windows.CloseHandle(process) //nolint:errcheck // nothing to do if closing a query handle fails

	sd, err := windows.GetSecurityInfo(process, windows.SE_KERNEL_OBJECT, windows.OWNER_SECURITY_INFORMATION)
	if err != nil {
		return nil, fmt.Errorf("read peer owner: %w", err)
	}

	owner, _, err := sd.Owner()
	if err != nil {
		return nil, fmt.Errorf("read peer owner: %w", err)
	}

	return owner.Copy()
}

// Executable returns the executable path of pid.
func Executable(pid int) (string, error) {
	if pid <= 0 || pid > math.MaxUint32 {
		return "", fmt.Errorf("invalid pid %d", pid)
	}

	process, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return "", fmt.Errorf("open process: %w", err)
	}

	defer windows.CloseHandle(process) //nolint:errcheck // nothing to do if closing a query handle fails

	return imageName(process)
}

// Parent returns the parent process id of pid.
func Parent(pid int) (int, error) {
	snapshot, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return 0, fmt.Errorf("process snapshot: %w", err)
	}

	defer windows.CloseHandle(snapshot) //nolint:errcheck // nothing to do if closing a snapshot fails

	var entry windows.ProcessEntry32

	entry.Size = uint32(unsafe.Sizeof(entry))

	for err = windows.Process32First(snapshot, &entry); err == nil; err = windows.Process32Next(snapshot, &entry) {
		if int(entry.ProcessID) == pid {
			return int(entry.ParentProcessID), nil
		}
	}

	return 0, fmt.Errorf("process %d not found", pid)
}

func imageName(process windows.Handle) (string, error) {
	size := uint32(windows.MAX_LONG_PATH)
	buf := make([]uint16, size)

	if err := windows.QueryFullProcessImageName(process, 0, &buf[0], &size); err != nil {
		return "", err
	}

	return windows.UTF16ToString(buf[:size]), nil
}

// maxCommandLineBytes bounds the command line read from another process.
const maxCommandLineBytes = 64 << 10

// Args returns the command line of pid, split the way the C runtime does.
func Args(pid int) ([]string, error) {
	if pid <= 0 || pid > math.MaxUint32 {
		return nil, fmt.Errorf("invalid pid %d", pid)
	}

	process, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return nil, fmt.Errorf("open process: %w", err)
	}

	defer windows.CloseHandle(process) //nolint:errcheck // nothing to do if closing a query handle fails

	var size uint32

	err = windows.NtQueryInformationProcess(process, windows.ProcessCommandLineInformation, nil, 0, &size)
	if !errors.Is(err, windows.STATUS_INFO_LENGTH_MISMATCH) || size < uint32(unsafe.Sizeof(windows.NTUnicodeString{})) ||
		size > maxCommandLineBytes {
		return nil, fmt.Errorf("query command line size: %w", err)
	}

	// uint64 elements keep the UNICODE_STRING header aligned.
	words := (size + 7) / 8
	buf := make([]uint64, words)

	err = windows.NtQueryInformationProcess(process, windows.ProcessCommandLineInformation,
		unsafe.Pointer(&buf[0]), words*8, &size)
	if err != nil {
		return nil, fmt.Errorf("query command line: %w", err)
	}

	commandLine := (*windows.NTUnicodeString)(unsafe.Pointer(&buf[0])).String()

	return windows.DecomposeCommandLine(commandLine)
}
