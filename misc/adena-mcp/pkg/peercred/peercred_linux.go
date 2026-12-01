package peercred

import (
	"errors"
	"os"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
)

// peerCredentials returns the peer's uid and pid.
func peerCredentials(fd int) (int, int, error) {
	cred, err := unix.GetsockoptUcred(fd, unix.SOL_SOCKET, unix.SO_PEERCRED)
	if err != nil {
		return 0, 0, err
	}

	return int(cred.Uid), int(cred.Pid), nil
}

// Executable returns the executable path of pid.
func Executable(pid int) (string, error) {
	return os.Readlink("/proc/" + strconv.Itoa(pid) + "/exe")
}

// startTimeOf reads field 22 of /proc/<pid>/stat, the start time in clock
// ticks since boot. Unlike /proc/<pid>/exe it is readable for a non-dumpable
// process.
func startTimeOf(pid int) (string, error) {
	data, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return "", err
	}

	// The command name in field 2 may contain spaces; fields after it do not.
	end := strings.LastIndexByte(string(data), ')')
	if end < 0 {
		return "", errors.New("malformed /proc stat")
	}

	fields := strings.Fields(string(data[end+1:]))

	const startField = 22 - 3 // fields 3.. follow the command name
	if len(fields) <= startField {
		return "", errors.New("short /proc stat")
	}

	return fields[startField], nil
}

// Parent returns the parent process id of pid, field 4 of /proc/<pid>/stat.
func Parent(pid int) (int, error) {
	data, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return 0, err
	}

	end := strings.LastIndexByte(string(data), ')')
	if end < 0 {
		return 0, errors.New("malformed /proc stat")
	}

	fields := strings.Fields(string(data[end+1:]))
	if len(fields) < 2 {
		return 0, errors.New("short /proc stat")
	}

	return strconv.Atoi(fields[1])
}

// Args returns the command line of pid.
func Args(pid int) ([]string, error) {
	data, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/cmdline")
	if err != nil {
		return nil, err
	}

	return strings.Split(strings.TrimRight(string(data), "\x00"), "\x00"), nil
}
