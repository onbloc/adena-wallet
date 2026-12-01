package peercred

import (
	"bytes"
	"encoding/binary"
	"errors"
	"strconv"

	"golang.org/x/sys/unix"
)

// peerCredentials returns the peer's uid and pid.
func peerCredentials(fd int) (int, int, error) {
	cred, err := unix.GetsockoptXucred(fd, unix.SOL_LOCAL, unix.LOCAL_PEERCRED)
	if err != nil {
		return 0, 0, err
	}

	pid, err := unix.GetsockoptInt(fd, unix.SOL_LOCAL, unix.LOCAL_PEERPID)
	if err != nil {
		return 0, 0, err
	}

	return int(cred.Uid), pid, nil
}

// Executable reads the executable path from kern.procargs2, which starts
// with argc followed by the NUL-terminated path.
func Executable(pid int) (string, error) {
	data, err := unix.SysctlRaw("kern.procargs2", pid)
	if err != nil {
		return "", err
	}

	if len(data) < 5 {
		return "", errors.New("short kern.procargs2")
	}

	path, _, found := bytes.Cut(data[4:], []byte{0})
	if !found || len(path) == 0 {
		return "", errors.New("no executable path in kern.procargs2")
	}

	return string(path), nil
}

func startTimeOf(pid int) (string, error) {
	info, err := unix.SysctlKinfoProc("kern.proc.pid", pid)
	if err != nil {
		return "", err
	}

	start := info.Proc.P_starttime

	return strconv.FormatInt(start.Sec, 10) + "." + strconv.FormatInt(int64(start.Usec), 10), nil
}

// Parent returns the parent process id of pid.
func Parent(pid int) (int, error) {
	info, err := unix.SysctlKinfoProc("kern.proc.pid", pid)
	if err != nil {
		return 0, err
	}

	return int(info.Eproc.Ppid), nil
}

// Args returns the command line of pid from kern.procargs2: argc, the
// executable path, padding, then argc NUL-terminated arguments.
func Args(pid int) ([]string, error) {
	data, err := unix.SysctlRaw("kern.procargs2", pid)
	if err != nil {
		return nil, err
	}

	if len(data) < 4 {
		return nil, errors.New("short kern.procargs2")
	}

	argc := int(binary.LittleEndian.Uint32(data[:4]))
	rest := data[4:]

	end := bytes.IndexByte(rest, 0)
	if end < 0 {
		return nil, errors.New("no executable path in kern.procargs2")
	}

	rest = bytes.TrimLeft(rest[end:], "\x00")
	args := make([]string, 0, min(argc, bytes.Count(rest, []byte{0})+1))

	for len(args) < argc && len(rest) > 0 {
		arg, tail, _ := bytes.Cut(rest, []byte{0})
		args = append(args, string(arg))
		rest = tail
	}

	return args, nil
}
