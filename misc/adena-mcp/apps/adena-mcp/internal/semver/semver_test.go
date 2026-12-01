package semver

import "testing"

func TestNewer(t *testing.T) {
	t.Parallel()

	cases := []struct {
		release, installed string
		want               bool
	}{
		{"0.2.0", "0.1.9", true},
		{"0.1.10", "0.1.9", true},
		{"1.0.0", "1.0.0-rc.1", true},
		{"0.1.0", "", true},
		{"0.1.0", "0.1.0", false},
		{"0.1.0", "0.2.0", false},
		{"1.0.0-rc.1", "1.0.0", false},
		{"dev", "0.1.0", false},
		{"dev", "", false},
		{"0.2.0", "adena-mcp-v0.1.0-3-gabc", false},
		{"0.1.0-qa.20261202000000", "0.1.0-qa.20261201000000", true},
		{"0.1.0-qa.20261201000000", "0.1.0-qa.20261202000000", false},
		{"0.1.0-qa.10", "0.1.0-qa.9", true},
		{"0.1.0-rc.20261201000000", "0.1.0-qa.20261209000000", true},
		{"0.1.0-qa.20261209000000", "0.1.0-rc.20261201000000", false},
		{"0.1.0", "0.1.0-rc.20261201000000", true},
		{"0.1.0-rc.1", "0.1.0-rc.1", false},
		{"0.1.0-rc.1.1", "0.1.0-rc.1", false},
		{"0.1.0-qa.1796096202", "0.1.0-3-gabc123", false},
		{"0.1.0-3-gabc123", "0.1.0-qa.1796096202", false},
		{"0.1.0-rc.1+build.5", "0.1.0-rc.1", false},
	}

	for _, c := range cases {
		if got := Newer(c.release, c.installed); got != c.want {
			t.Errorf("Newer(%q, %q) = %v, want %v", c.release, c.installed, got, c.want)
		}
	}
}

func TestChannel(t *testing.T) {
	t.Parallel()

	cases := map[string]string{
		"0.2.0":                   "latest",
		"0.2.1-qa.1796117400":     "qa",
		"0.2.1-rc.1796117400":     "rc",
		"0.2.1-beta.1":            "",
		"0.1.0-3-gabc123":         "",
		"dev":                     "",
		"0.2.1-rc.1796117400+abc": "rc",
	}

	for v, want := range cases {
		if got := Channel(v); got != want {
			t.Errorf("Channel(%q) = %q, want %q", v, got, want)
		}
	}
}
