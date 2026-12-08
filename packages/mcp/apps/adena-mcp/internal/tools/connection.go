package tools

import (
	"context"
	"errors"

	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/server"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/pkg/bridge"
)

// requireLiveConnection asks Adena, before each session signature, whether
// this process is still connected to master, the session's account. Turning
// the agent connection off or removing the agent under Connected Apps then
// pauses that account's sessions at once, although they stay valid on chain
// until revoked or expired. The token cannot change during the check, so the
// grant Adena verifies is the one issued for the account compared here.
func requireLiveConnection(ctx context.Context, d *Deps, master string) error {
	return d.connected.whileBound(func(connected string) error {
		// A connection approved for another account must not keep this one's
		// sessions signing.
		if connected != master {
			return &server.ToolError{
				Code: "not_connected",
				Message: "this agent is not connected to " + master + ", the session's account, so that " +
					"session is paused. Ask the user before calling connect_wallet for it",
			}
		}

		return liveStatus(ctx, d)
	})
}

func liveStatus(ctx context.Context, d *Deps) error {
	callCtx, cancel := context.WithTimeout(ctx, statusTimeout)
	defer cancel()

	var status bridge.Status

	err := d.Bridge.Call(callCtx, bridge.MethodGetStatus, agentParams(ctx), &status)
	if err != nil {
		var remote *bridge.Error
		if errors.As(err, &remote) && remote.Code == bridge.CodeHostUnavailable {
			return &server.ToolError{
				Code: "adena_unreachable",
				Message: "sessions sign only while Adena runs with the agent connection on, so it can stop " +
					"them: ask the user to open the browser with Adena and go to Settings > AI Agent " +
					"Connection, turning it on if it is off or choosing Continue setup if " +
					"it is already on. Turning it off does not revoke sessions on chain",
			}
		}

		return readError(err)
	}

	if !status.HasWallet || !status.Connected {
		return &server.ToolError{
			Code: "not_connected",
			Message: "Adena no longer has this agent connected (the agent connection was turned off or the " +
				"agent was removed under Connected Apps), so its sessions are paused. Ask the user before " +
				"calling connect_wallet again",
		}
	}

	return nil
}
