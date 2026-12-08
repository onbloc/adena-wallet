package tools

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/server"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/update"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/pkg/bridge"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/pkg/hostinstall"
)

// Setup states reported by get_status, in the order a user resolves them.
const (
	stateHostNotInstalled = "host_not_installed"
	stateHostUntrusted    = "host_untrusted"
	stateAdenaUnreachable = "adena_unreachable"
	stateNoWallet         = "no_wallet"
	stateLocked           = "locked"
	stateNotConnected     = "not_connected"
	stateReady            = "ready"
)

// setupStep tells the agent what to do in state, and what only the user can.
func setupStep(d *Deps, state string) string {
	setup := hostinstall.SetupCommand(d.Version, "")
	devSetup := hostinstall.SetupCommand(d.Version, "<extension id>")

	switch state {
	case stateHostNotInstalled:
		return "The Adena agent host is not installed. Call connect_wallet to install it, or have the user run: " +
			setup + " (for a development or QA build of Adena: " + devSetup + ")"
	case stateHostUntrusted:
		return "The agent socket is served by a program other than the installed Adena agent host. Ask the " +
			"user to stop it and run: " + setup
	case stateAdenaUnreachable:
		return "Adena is not reachable through the agent host. " + registrationText(d, devSetup) +
			" The user then opens the browser with Adena and goes to Settings > AI Agent Connection: if it " +
			"is off, they turn it on; if it is already on, they choose Continue setup. The setup page shows " +
			"which step is blocked."
	case stateNoWallet:
		return "Adena has no wallet yet. Ask the user to create or import one in Adena."
	case stateLocked:
		return "Adena is locked. Only the user can unlock it."
	case stateNotConnected:
		return "This agent is not connected to Adena yet. When the user asks, call connect_wallet; only the " +
			"user can unlock Adena and approve the connection in its popup."
	default:
		return ""
	}
}

// appliesTo reports whether a saved id belongs in manifest m: Chromium ids
// in Chromium manifests, add-on ids in Firefox ones.
func appliesTo(m HostManifest, id string) bool {
	family, err := hostinstall.FamilyOf(id)
	if err != nil {
		return false
	}

	return (family == hostinstall.FamilyFirefox) == m.Firefox
}

// registrationText reports which Adena builds each installed manifest
// allows, so the agent can tell a development build that is not allowed.
func registrationText(d *Deps, devSetup string) string {
	reg := d.Host.Registration()
	if len(reg.Manifests) == 0 {
		return "The agent host has no browser manifest; have the user run: " + devSetup + "."
	}

	var b strings.Builder

	b.WriteString("Installed host manifests:")

	stale := false

	for _, m := range reg.Manifests {
		if m.Error != "" {
			fmt.Fprintf(&b, " %s could not be read (%s), so what it allows is unknown;", m.Path, m.Error)

			continue
		}

		fmt.Fprintf(&b, " %s allows %s;", m.Path, strings.Join(m.AllowedIDs, ", "))

		for _, id := range reg.ConfiguredIDs {
			if appliesTo(m, id) && !slices.Contains(m.AllowedIDs, id) {
				stale = true
			}
		}
	}

	if stale {
		b.WriteString(" a manifest does not yet allow every saved id, so the last setup did not reach it;")
	}

	fmt.Fprintf(&b, " A development or QA build of Adena has its own id, shown in chrome://extensions with "+
		"Developer mode on. If the manifest of the user's browser does not allow that id, have the user "+
		"run: %s.", devSetup)

	return b.String()
}

func registerGetStatus(r *server.Registry, d *Deps) {
	r.Add(&server.Tool{
		Name: "get_status",
		Description: "Reports whether the agent can use Adena: host installed, Adena reachable, wallet " +
			"present, unlocked and connected to this agent. When everything is ready it also returns the " +
			"account, network and held sessions; otherwise it returns the next setup step. Call it first.",
		InputSchema: objectSchema(map[string]any{}),
		Annotations: server.Annotations{ReadOnly: true, Idempotent: true},
		Handler: func(ctx context.Context, _ map[string]any) (server.Result, error) {
			return getStatus(ctx, d)
		},
	})
}

// walletState probes the host and the extension and returns the first setup
// state that blocks the agent, along with the extension status when known.
func walletState(ctx context.Context, d *Deps) (string, *bridge.Status, error) {
	callCtx, cancel := context.WithTimeout(ctx, statusTimeout)
	defer cancel()

	var status bridge.Status

	err := d.Bridge.Call(callCtx, bridge.MethodGetStatus, agentParams(ctx), &status)
	if err != nil {
		var remote *bridge.Error
		if errors.As(err, &remote) && remote.Code == bridge.CodeHostUntrusted {
			return stateHostUntrusted, nil, nil
		}

		if !errors.As(err, &remote) || remote.Code != bridge.CodeHostUnavailable {
			return "", nil, readError(err)
		}

		if !d.Host.Installed() {
			return stateHostNotInstalled, nil, nil
		}

		return stateAdenaUnreachable, nil, nil
	}

	// Adena reports the lock state only to a connected agent.
	switch {
	case !status.HasWallet:
		return stateNoWallet, &status, nil
	case !status.Connected:
		return stateNotConnected, &status, nil
	case status.Locked:
		return stateLocked, &status, nil
	default:
		return stateReady, &status, nil
	}
}

func getStatus(ctx context.Context, d *Deps) (server.Result, error) {
	notice := checkUpdate(ctx, d)

	result, err := walletStatus(ctx, d)
	if err != nil {
		return server.Result{}, err
	}

	if n := <-notice; n != nil {
		result.StructuredContent["update"] = n
		result.Text += "Update: " + n.Action + "\n"
	}

	return result, nil
}

// checkUpdate looks for a newer build while the wallet is probed.
func checkUpdate(ctx context.Context, d *Deps) <-chan *update.Notice {
	out := make(chan *update.Notice, 1)

	if d.Updates == nil {
		out <- nil

		return out
	}

	go func() { out <- d.Updates.Check(ctx) }()

	return out
}

func walletStatus(ctx context.Context, d *Deps) (server.Result, error) {
	state, status, err := walletState(ctx, d)
	if err != nil {
		return server.Result{}, err
	}

	structured := map[string]any{
		"state":          state,
		"host_installed": state != stateHostNotInstalled,
		"reachable":      status != nil,
		"agent_name":     agentName(ctx),
		"key_protection": d.keyProtection(),
	}

	if status != nil {
		addWalletStatus(status, structured)
		addHostInfo(ctx, d, structured)
	}

	if state == stateAdenaUnreachable {
		reg := d.Host.Registration()
		structured["host_manifests"] = reg.Manifests
		structured["configured_extension_ids"] = reg.ConfiguredIDs
	}

	if state != stateReady {
		step := setupStep(d, state)

		if state == stateHostNotInstalled || state == stateAdenaUnreachable {
			if hints := d.Host.Hints(); len(hints) > 0 {
				structured["hints"] = hints
				step += "\n" + strings.Join(hints, "\n")
			}
		}

		structured["next_step"] = step

		return server.Result{
			Text:              fmt.Sprintf("State: %s.\n%s\n", state, step),
			StructuredContent: structured,
		}, nil
	}

	accountCtx, cancel := context.WithTimeout(ctx, statusTimeout)
	defer cancel()

	var account bridge.Account
	if callErr := d.Bridge.Call(accountCtx, bridge.MethodGetAccount, agentParams(ctx), &account); callErr != nil {
		return server.Result{}, readError(callErr)
	}

	sessions, err := d.publicRecords(ctx)
	if err != nil {
		return server.Result{}, err
	}

	structured["account"] = account
	structured["sessions"] = sessions

	var b strings.Builder

	fmt.Fprintf(&b, "State: ready. Account %s on %q (%q).\n", account.Address, account.ChainID, account.RPCURL)

	if browser, ok := structured["browser"].(string); ok {
		fmt.Fprintf(&b, "Adena in %s serves this agent.\n", browser)
	}

	if status.MasterRequestsAllowed {
		b.WriteString("Master account requests (signer=wallet): allowed.\n")
	} else {
		b.WriteString("Master account requests (signer=wallet): turned off by the user; use sessions.\n")
	}

	if status.MaxSpendLimit != "" {
		fmt.Fprintf(&b, "Most a session may spend over its whole lifetime, gas included: %s.\n", status.MaxSpendLimit)
	}

	if status.VMRunAllowed != nil && !*status.VMRunAllowed {
		b.WriteString("Sessions with vm/run (scripts): turned off by the user; use vm/exec:<realm path>.\n")
	}

	fmt.Fprintf(&b, "Sessions held: %d.\n", len(sessions))

	for _, s := range sessions {
		fmt.Fprintf(&b, "- %s usable=%v allow_paths=%v expires %v\n",
			s["session_address"], s["usable"], s["allow_paths"], s["expires_at"])
	}

	return server.Result{Text: b.String(), StructuredContent: structured}, nil
}

// addWalletStatus reports what Adena told; lock state and settings reach only
// a connected agent.
func addWalletStatus(status *bridge.Status, structured map[string]any) {
	structured["has_wallet"] = status.HasWallet
	structured["connected"] = status.Connected
	structured["adena_version"] = status.Version

	if !status.Connected {
		return
	}

	structured["locked"] = status.Locked
	structured["master_requests_allowed"] = status.MasterRequestsAllowed

	if status.MaxSpendLimit != "" {
		structured["max_spend_limit"] = status.MaxSpendLimit
	}

	if status.VMRunAllowed != nil {
		structured["vm_run_allowed"] = *status.VMRunAllowed
	}
}

// addHostInfo names the browser whose Adena answers, so the user knows which
// wallet the agent uses when several browsers run Adena.
func addHostInfo(ctx context.Context, d *Deps, structured map[string]any) {
	callCtx, cancel := context.WithTimeout(ctx, statusTimeout)
	defer cancel()

	var info bridge.HostInfo
	if d.Bridge.Call(callCtx, bridge.MethodHostInfo, nil, &info) != nil {
		return
	}

	if info.Browser != "" {
		structured["browser"] = info.Browser
	}

	if info.ExtensionID != "" {
		structured["extension_id"] = info.ExtensionID
	}
}
