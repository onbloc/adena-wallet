package hostinstall

import "regexp"

// NPMPackage installs the host and runs adena-mcp.
const NPMPackage = "@adena-wallet/mcp"

var channelBuild = regexp.MustCompile(`^\d+\.\d+\.\d+-(qa|rc)\.\d+$`)

// PackageSpec names the npm package for the channel of version: a qa or rc
// build points at its dist-tag, anything else at the release.
func PackageSpec(version string) string {
	if m := channelBuild.FindStringSubmatch(version); m != nil {
		return NPMPackage + "@" + m[1]
	}

	return NPMPackage + "@latest"
}

// SetupCommand is the command that installs the host for the channel of
// version, allowing extensionID besides the store build when it is set.
func SetupCommand(version, extensionID string) string {
	command := "npx -y " + PackageSpec(version) + " setup"
	if extensionID != "" {
		command += " --extension-id " + extensionID
	}

	return command
}
