// Package semver compares adena-mcp versions: releases X.Y.Z and the qa and
// rc builds X.Y.Z-qa.<unix seconds> and X.Y.Z-rc.<unix seconds>.
package semver

import (
	"strconv"
	"strings"
)

// Channel returns "qa" or "rc" for a published qa or rc build, "latest" for a
// release, and "" for anything else, such as a development build.
func Channel(v string) string {
	parsed, ok := parse(v)

	switch {
	case !ok:
		return ""
	case parsed.pre == "":
		return "latest"
	case isChannelPrerelease(parsed.pre):
		channel, _, _ := strings.Cut(parsed.pre, ".")

		return channel
	default:
		return ""
	}
}

// IsChannelBuild reports a published qa or rc version.
func IsChannelBuild(v string) bool {
	channel := Channel(v)

	return channel == "qa" || channel == "rc"
}

// Newer reports whether next is a newer version than current. An empty
// current counts as older; development builds and other prereleases (git
// describe output) are never newer or older than anything.
func Newer(next, current string) bool {
	n, ok := parse(next)
	if !ok {
		return false
	}

	if current == "" {
		return true
	}

	c, ok := parse(current)
	if !ok {
		return false
	}

	for i := range 3 {
		if n.parts[i] != c.parts[i] {
			return n.parts[i] > c.parts[i]
		}
	}

	// A release is newer than its own prereleases (1.0.0-qa.1 < 1.0.0-rc.1 < 1.0.0).
	switch {
	case n.pre == "" || c.pre == "":
		return n.pre == "" && c.pre != ""
	case !isChannelPrerelease(n.pre) || !isChannelPrerelease(c.pre):
		return false
	default:
		return comparePrerelease(n.pre, c.pre) > 0
	}
}

func isChannelPrerelease(pre string) bool {
	channel, number, found := strings.Cut(pre, ".")

	return found && (channel == "qa" || channel == "rc") && isNumeric(number)
}

// comparePrerelease orders prerelease strings by semver: dot-separated
// identifiers compared in turn, numeric ones by value and below alphanumeric
// ones, and a longer list above its own prefix.
func comparePrerelease(a, b string) int {
	left, right := strings.Split(a, "."), strings.Split(b, ".")

	for i := 0; i < len(left) && i < len(right); i++ {
		if c := compareIdentifier(left[i], right[i]); c != 0 {
			return c
		}
	}

	return len(left) - len(right)
}

func compareIdentifier(a, b string) int {
	aNum, bNum := isNumeric(a), isNumeric(b)

	switch {
	case aNum && bNum:
		// Without leading zeros, a longer number is larger; no overflow for
		// timestamps.
		if len(a) != len(b) {
			return len(a) - len(b)
		}

		return strings.Compare(a, b)
	case aNum:
		return -1
	case bNum:
		return 1
	default:
		return strings.Compare(a, b)
	}
}

func isNumeric(s string) bool {
	if s == "" {
		return false
	}

	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}

	return true
}

type semver struct {
	pre   string
	parts [3]int
}

func parse(v string) (semver, bool) {
	v, _, _ = strings.Cut(strings.TrimPrefix(v, "v"), "+")
	core, pre, _ := strings.Cut(v, "-")

	fields := strings.Split(core, ".")
	if len(fields) != 3 {
		return semver{}, false
	}

	var out semver

	for i, field := range fields {
		n, err := strconv.Atoi(field)
		if err != nil || n < 0 {
			return semver{}, false
		}

		out.parts[i] = n
	}

	out.pre = pre

	return out, true
}
