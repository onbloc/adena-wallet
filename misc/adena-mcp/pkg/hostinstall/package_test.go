package hostinstall

import "testing"

func TestPackageSpec(t *testing.T) {
	t.Parallel()

	for version, want := range map[string]string{
		"0.2.0-qa.1796117400": "@adena-wallet/mcp@qa",
		"0.2.0-rc.1796117400": "@adena-wallet/mcp@rc",
		"0.2.0":               "@adena-wallet/mcp@latest",
		"dev":                 "@adena-wallet/mcp@latest",
		"0.2.0-qa":            "@adena-wallet/mcp@latest",
	} {
		if got := PackageSpec(version); got != want {
			t.Errorf("%s: got %s, want %s", version, got, want)
		}
	}

	if got := SetupCommand("0.2.0-qa.1", "abcdefghijklmnopabcdefghijklmnop"); got !=
		"npx -y @adena-wallet/mcp@qa setup --extension-id abcdefghijklmnopabcdefghijklmnop" {
		t.Errorf("got %s", got)
	}
}
