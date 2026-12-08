package tools

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/gnolang/gno/tm2/pkg/std"

	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/chain"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/config"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/server"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/session"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/sessionkey"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/pkg/bridge"
)

const spendDenom = "ugnot"

func registerCreateSession(r *server.Registry, d *Deps) {
	r.Add(&server.Tool{
		Name: "create_session",
		Description: "Creates a session key and asks the user to authorize it in Adena. The user " +
			"reviews and signs the session with their master account. The key has no seed phrase, " +
			"exists only in this server's locked memory and is never shown to anyone, so it is lost " +
			"when the server restarts. Blocks until the user approves or rejects. Keep allow_paths " +
			"narrow, the spend limit low and the lifetime short. spend_limit also pays gas for every write.",
		InputSchema: objectSchema(map[string]any{
			"allow_paths": map[string]any{
				"type":     "array",
				"items":    map[string]any{"type": "string"},
				"minItems": 1,
				"maxItems": 8,
				"description": `Message types the session may sign: "vm/exec:<realm path>" for calls to one realm ` +
					`(a full path such as gno.land/r/demo/counter) and its sub-paths, and "bank/send". "vm/run" ` +
					`only if the user allows script sessions in Adena (vm_run_allowed in get_status): a script can ` +
					`call any realm as the user. Adena refuses "*", "vm/exec" without a path, paths broader than ` +
					`one realm and "bank/multisend".`,
			},
			"spend_limit": stringProp(`One ugnot amount the session may spend per period, gas fees included, e.g. ` +
				`"5000000ugnot". Over the session's lifetime it may spend spend_limit times the number of periods, ` +
				`and that total cannot exceed the maximum the user set in Adena (max_spend_limit in get_status). ` +
				"Default: " + config.DefaultSpendLimit + " or that maximum, whichever is lower."),
			"spend_period": map[string]any{
				"type":    "integer",
				"minimum": 0,
				"description": "Seconds after which the spend limit resets; 0 (default, recommended) makes " +
					"spend_limit the cap for the whole session. A period multiplies what the session may spend.",
			},
			"expires_in": stringProp(`Session lifetime as a Go duration, e.g. "30m" or "2h". ` +
				"Default 1h, at most 168h."),
		}, "allow_paths"),
		Annotations: server.Annotations{OpenWorld: true},
		Handler: func(ctx context.Context, args map[string]any) (server.Result, error) {
			return sessionCreateHandler(ctx, d, args)
		},
	})
}

type createArgs struct {
	spendLimit  string
	allowPaths  []string
	spendPeriod int64
	expiresIn   time.Duration
}

func parseCreateArgs(args map[string]any) (createArgs, error) {
	allowPaths, err := server.StringSliceArg(args, "allow_paths")
	if err != nil {
		return createArgs{}, err
	}

	if len(allowPaths) == 0 {
		return createArgs{}, server.InvalidArg("allow_paths", "at least one entry is required")
	}

	spendLimit, err := server.StringArg(args, "spend_limit")
	if err != nil {
		return createArgs{}, err
	}

	if spendLimit != "" {
		if coin, parseErr := std.ParseCoin(spendLimit); parseErr != nil || coin.Denom != spendDenom || !coin.IsPositive() {
			return createArgs{}, server.InvalidArg("spend_limit", `must be one positive ugnot amount such as "5000000ugnot"`)
		}
	}

	spendPeriod, err := server.IntArg(args, "spend_period", 0)
	if err != nil {
		return createArgs{}, err
	}

	if spendPeriod < 0 {
		return createArgs{}, server.InvalidArg("spend_period", "must not be negative")
	}

	expiresIn := config.DefaultSessionTTL

	raw, err := server.StringArg(args, "expires_in")
	if err != nil {
		return createArgs{}, err
	}

	if raw != "" {
		expiresIn, err = time.ParseDuration(raw)
		if err != nil || expiresIn <= 0 {
			return createArgs{}, server.InvalidArg("expires_in", "must be a positive duration such as 1h")
		}
	}

	if expiresIn > config.MaxSessionTTL {
		return createArgs{}, server.InvalidArg("expires_in", "must be at most "+config.MaxSessionTTL.String())
	}

	return createArgs{
		allowPaths:  allowPaths,
		spendLimit:  spendLimit,
		spendPeriod: spendPeriod,
		expiresIn:   expiresIn,
	}, nil
}

func sessionCreateHandler(ctx context.Context, d *Deps, args map[string]any) (server.Result, error) {
	in, err := parseCreateArgs(args)
	if err != nil {
		return server.Result{}, err
	}

	if protectionErr := d.requireKeyProtection(); protectionErr != nil {
		return server.Result{}, protectionErr
	}

	approvalCtx, cancel := context.WithTimeout(ctx, d.Config.ApprovalTimeout)
	defer cancel()

	var account bridge.Account
	if callErr := d.Bridge.Call(approvalCtx, bridge.MethodGetAccount, agentParams(ctx), &account); callErr != nil {
		return server.Result{}, readError(callErr)
	}

	if rpcErr := checkRPCURL(account.RPCURL); rpcErr != nil {
		return server.Result{}, &server.ToolError{Code: "session_rpc_untrusted", Message: rpcErr.Error()}
	}

	if in.spendLimit == "" {
		in.spendLimit = defaultSpendLimit(approvalCtx, d, agentParams(ctx))
	}

	key, err := sessionkey.Generate()
	if err != nil {
		return server.Result{}, err
	}

	now := d.Now()

	record, err := authorizeKey(approvalCtx, d, key, &account, in, now, agentName(ctx))
	if err != nil {
		key.Destroy()

		if outcomeUnknown(err) {
			return server.Result{}, keepUnknownSession(d, &record, err)
		}

		return server.Result{}, err
	}

	var (
		warning    string
		unverified *unverifiedError
	)

	verifyErr := verifyOnChain(approvalCtx, d, &record)

	switch {
	case errors.As(verifyErr, &unverified):
		warning = fmt.Sprintf("Could not confirm the session on chain (%v); it signs nothing until a check "+
			"succeeds, which send_transaction and sign_transaction retry.", unverified.err)
	case verifyErr != nil:
		key.Destroy()

		return server.Result{}, rejectUnverified(d, &record, verifyErr, false)
	}

	d.Keys.Put(key)

	if err := d.Store.Put(record); err != nil {
		// Without a record the key can never be selected or revoked here.
		d.Keys.Destroy(record.SessionAddress)

		return server.Result{}, fmt.Errorf("the session is live on chain but could not be saved, so its key "+
			"was destroyed; revoke %s in Adena > Manage Sessions: %w", record.SessionAddress, err)
	}

	var b strings.Builder

	fmt.Fprintf(&b, "Session %s authorized by %s on %s.\n", record.SessionAddress, record.MasterAddress, record.ChainID)
	fmt.Fprintf(&b, "Allow paths: %v. Spend limit: %s. Expires: %s.\n",
		record.AllowPaths, record.SpendLimit, formatTime(record.ExpiresAt))

	if warning != "" {
		b.WriteString(warning + "\n")
	}

	b.WriteString("send_transaction and sign_transaction now sign with this session; call revoke_session when done.\n")

	return server.Result{Text: b.String(), StructuredContent: d.publicRecord(&record)}, nil
}

func authorizeKey(
	ctx context.Context,
	d *Deps,
	key *sessionkey.Key,
	account *bridge.Account,
	in createArgs,
	now time.Time,
	agent string,
) (session.Record, error) {
	publicKey := base64.StdEncoding.EncodeToString(key.PublicKey())
	expiresAt := now.Add(in.expiresIn).Unix()

	requested := session.Record{
		SessionAddress:   key.Address(),
		SessionPublicKey: publicKey,
		MasterAddress:    account.Address,
		ChainID:          account.ChainID,
		RPCURL:           account.RPCURL,
		AllowPaths:       in.allowPaths,
		SpendLimit:       in.spendLimit,
		SpendPeriod:      in.spendPeriod,
		ExpiresAt:        expiresAt,
		CreatedAt:        now.Unix(),
		AgentName:        agent,
		Status:           session.StatusActive,
	}

	var tx bridge.SessionTxResult
	if callErr := d.Bridge.Call(ctx, bridge.MethodCreateSession, bridge.CreateSessionParams{
		SessionPublicKey: publicKey,
		AllowPaths:       in.allowPaths,
		SpendLimit:       in.spendLimit,
		SpendPeriod:      in.spendPeriod,
		ExpiresAt:        expiresAt,
		AgentName:        agent,
		MasterAddress:    account.Address,
		ChainID:          account.ChainID,
	}, &tx); callErr != nil {
		return requested, bridgeError(callErr)
	}

	// The network that authorized the session, which Adena reports with the
	// result; get_account ran earlier and the user may have switched since.
	authorized := bridge.Account{Address: tx.MasterAddress, ChainID: tx.ChainID, RPCURL: tx.RPCURL}
	if authorized.Address == "" || authorized.ChainID == "" || authorized.RPCURL == "" {
		authorized = *account
	}

	record := requested
	record.MasterAddress = authorized.Address
	record.ChainID = authorized.ChainID
	record.RPCURL = authorized.RPCURL
	record.TxHash = tx.TxHash

	return record, nil
}

// outcomeUnknown reports a create request that Adena may have committed
// although no result came back.
func outcomeUnknown(err error) bool {
	var toolErr *server.ToolError

	return errors.As(err, &toolErr) &&
		(toolErr.Code == bridge.CodeExtensionGone || toolErr.Code == codeApprovalTimeout)
}

// keepUnknownSession saves the requested session without its key, so
// get_sessions refresh=true can find it on chain and revoke_session remove it.
func keepUnknownSession(d *Deps, record *session.Record, cause error) error {
	var toolErr *server.ToolError
	if !errors.As(cause, &toolErr) || record.SessionAddress == "" {
		return cause
	}

	if err := d.Store.Put(*record); err != nil {
		return cause
	}

	return &server.ToolError{
		Code: toolErr.Code,
		Message: toolErr.Message + ". The requested session is " + record.SessionAddress + "; its key was " +
			"destroyed, so it can never sign. If get_sessions refresh=true finds it on chain, remove it " +
			"with revoke_session",
	}
}

// defaultSpendLimit keeps the default within the user's maximum, so a request
// without spend_limit is not refused by Adena.
func defaultSpendLimit(ctx context.Context, d *Deps, params bridge.AgentParams) string {
	fallback, err := std.ParseCoin(config.DefaultSpendLimit)
	if err != nil {
		return config.DefaultSpendLimit
	}

	var status bridge.Status
	if d.Bridge.Call(ctx, bridge.MethodGetStatus, params, &status) != nil || status.MaxSpendLimit == "" {
		return config.DefaultSpendLimit
	}

	maximum, err := std.ParseCoin(status.MaxSpendLimit)
	if err != nil || maximum.Denom != fallback.Denom || !maximum.IsLT(fallback) {
		return config.DefaultSpendLimit
	}

	return maximum.String()
}

func registerGetSessions(r *server.Registry, d *Deps) {
	r.Add(&server.Tool{
		Name: "get_sessions",
		Description: "Lists the sessions this agent created. key_held tells whether this server process " +
			"holds the key and can sign with it. With refresh=true each session is looked up on chain, " +
			"and sessions the chain no longer knows (revoked or expired) are marked.",
		InputSchema: objectSchema(map[string]any{
			"refresh": map[string]any{"type": "boolean", "description": "Check each session on chain."},
		}),
		Annotations: server.Annotations{ReadOnly: true, Idempotent: true, OpenWorld: true},
		Handler: func(ctx context.Context, args map[string]any) (server.Result, error) {
			return getSessionsHandler(ctx, d, args)
		},
	})
}

func getSessionsHandler(ctx context.Context, d *Deps, args map[string]any) (server.Result, error) {
	refresh, err := server.BoolArg(args, "refresh", false)
	if err != nil {
		return server.Result{}, err
	}

	records, err := d.agentRecords(ctx)
	if err != nil {
		return server.Result{}, err
	}

	out := make([]map[string]any, 0, len(records))

	for i := range records {
		r := &records[i]
		entry := d.publicRecord(r)

		if refresh {
			// An expired key can never sign again; dropping it changes nothing
			// on chain, so the record and its status stay for revoke_session.
			if r.Expired(d.Now()) {
				d.Keys.Destroy(r.SessionAddress)

				entry = d.publicRecord(r)
			}

			onChain, queryErr := querySession(ctx, d, r)

			switch {
			case queryErr != nil:
				// Unknown, so on_chain is left out rather than reported false.
				entry["chain_error"] = queryErr.Error()

				out = append(out, entry)

				continue
			case onChain && r.Expired(d.Now()):
				entry["note"] = "expired but still on chain, where it counts toward the account's session " +
					"limit; remove it with revoke_session (not forget_only)"
			case !onChain && r.Status == session.StatusActive:
				r.Status = session.StatusRevoked

				unlock := d.sessionLocks.lock(r.SessionAddress)
				d.Keys.Destroy(r.SessionAddress)
				// A record revoked meanwhile is not written back.
				_, updateErr := d.Store.Update(r.SessionAddress, func(stored *session.Record) {
					stored.Status = session.StatusRevoked
				})

				unlock()

				if updateErr != nil {
					return server.Result{}, updateErr
				}

				entry = d.publicRecord(r)
			}

			entry["on_chain"] = onChain
		}

		out = append(out, entry)
	}

	text, err := json.MarshalIndent(out, "", "  ")
	if err != nil {
		return server.Result{}, fmt.Errorf("encode sessions: %w", err)
	}

	return server.Result{Text: string(text), StructuredContent: map[string]any{"sessions": out}}, nil
}

// querySession reports whether the chain still holds the session.
// querySession reports whether the chain holds an active session; a missing
// one is retried (sessionGone) before it counts as gone.
func querySession(ctx context.Context, d *Deps, r *session.Record) (bool, error) {
	if r.Status != session.StatusActive {
		_, err := d.Chain.SessionAccount(ctx, r.RPCURL, r.MasterAddress, r.SessionAddress)
		if errors.Is(err, chain.ErrSessionNotFound) {
			return false, confirmNetwork(ctx, d, r)
		}

		return err == nil, err
	}

	gone, err := sessionGone(ctx, d, r)
	if err != nil {
		return false, err
	}

	return !gone, nil
}

// sessionGone reports whether the chain no longer holds a session: missing on
// every lookup, since a lagging node may not show a just-committed session
// yet. Expiry is not absence: an expired session stays on chain, and counts
// toward the account's session limit, until it is revoked.
func sessionGone(ctx context.Context, d *Deps, r *session.Record) (bool, error) {
	var err error

	for attempt := range verifyAttempts {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return false, ctx.Err()
			case <-time.After(d.verifyDelay()):
			}
		}

		_, err = d.Chain.SessionAccount(ctx, r.RPCURL, r.MasterAddress, r.SessionAddress)
		if !errors.Is(err, chain.ErrSessionNotFound) {
			break
		}
	}

	if errors.Is(err, chain.ErrSessionNotFound) {
		return true, confirmNetwork(ctx, d, r)
	}

	return false, err
}

// confirmNetwork checks that the session's RPC still serves its chain, so an
// absence seen elsewhere does not drop a live session.
func confirmNetwork(ctx context.Context, d *Deps, r *session.Record) error {
	network, err := d.Chain.NetworkID(ctx, r.RPCURL)
	if err != nil {
		return err
	}

	if network != r.ChainID {
		return &rpcError{reason: fmt.Sprintf("the RPC %q serves chain %q, not %q", r.RPCURL, network, r.ChainID)}
	}

	return nil
}

func registerRevokeSession(r *server.Registry, d *Deps) {
	r.Add(&server.Tool{
		Name: "revoke_session",
		Description: "Asks the user to revoke a session in Adena, then destroys the session key. " +
			"Call it when the task is done. Blocks until the user approves or rejects. Works for " +
			"sessions whose key was lost in a restart too. With forget_only=true the record and key " +
			"are dropped without asking, for sessions get_sessions refresh=true reports as not on chain. " +
			"An expired session stays on chain and counts toward the account's session limit until it " +
			"is revoked, so revoke it normally.",
		InputSchema: objectSchema(map[string]any{
			"session_address": stringProp("Address of the session, from create_session or get_sessions."),
			"forget_only":     map[string]any{"type": "boolean", "description": "Only delete the local key."},
		}, "session_address"),
		Annotations: server.Annotations{Destructive: true, OpenWorld: true},
		Handler: func(ctx context.Context, args map[string]any) (server.Result, error) {
			return sessionRevokeHandler(ctx, d, args)
		},
	})
}

func sessionRevokeHandler(ctx context.Context, d *Deps, args map[string]any) (server.Result, error) {
	address, err := server.RequiredStringArg(args, "session_address")
	if err != nil {
		return server.Result{}, err
	}

	forgetOnly, err := server.BoolArg(args, "forget_only", false)
	if err != nil {
		return server.Result{}, err
	}

	record, err := d.agentRecord(ctx, address)
	if err != nil {
		return server.Result{}, &server.ToolError{
			Code:    "session_unknown",
			Message: "this server holds no session " + address + "; get_sessions shows the ones it holds",
		}
	}

	var tx bridge.SessionTxResult

	if !forgetOnly {
		approvalCtx, cancel := context.WithTimeout(ctx, d.Config.ApprovalTimeout)
		defer cancel()

		if callErr := d.Bridge.Call(approvalCtx, bridge.MethodRevokeSession, bridge.RevokeSessionParams{
			SessionPublicKey: record.SessionPublicKey,
			AgentName:        agentName(ctx),
			MasterAddress:    record.MasterAddress,
			ChainID:          record.ChainID,
		}, &tx); callErr != nil {
			return server.Result{}, bridgeError(callErr)
		}
	}

	if !forgetOnly {
		if err := confirmRevoked(ctx, d, &record, &tx); err != nil {
			return server.Result{}, err
		}
	}

	unlock := d.sessionLocks.lock(address)
	d.Keys.Destroy(address)
	deleteErr := d.Store.Delete(address)

	unlock()

	if deleteErr != nil {
		return server.Result{}, deleteErr
	}

	text := fmt.Sprintf("Session %s revoked by %s and its key destroyed.", address, record.MasterAddress)
	if forgetOnly {
		text = fmt.Sprintf("Session %s forgotten locally; nothing was sent to the chain.", address)
	}

	return server.Result{
		Text: text,
		StructuredContent: map[string]any{
			"session_address": address,
			"revoked":         !forgetOnly,
			"tx_hash":         tx.TxHash,
		},
	}, nil
}

// confirmRevoked keeps the key and record unless Adena reports the revoke as
// committed on the session's own account and chain, and, when Adena used
// another RPC, the session's own network no longer holds it.
func confirmRevoked(ctx context.Context, d *Deps, record *session.Record, tx *bridge.SessionTxResult) error {
	switch {
	case tx.ChainID != record.ChainID || tx.MasterAddress != record.MasterAddress:
		return &server.ToolError{
			Code: "revoke_unconfirmed",
			Message: fmt.Sprintf("Adena revoked on %s as %s, but the session belongs to %s on %s; the key is "+
				"kept. Check get_sessions with refresh=true", tx.ChainID, tx.MasterAddress, record.MasterAddress,
				record.ChainID),
		}
	case tx.CommittedHeight() == 0:
		return &server.ToolError{
			Code: "revoke_unconfirmed",
			Message: "Adena did not report the revoke as committed; the key is kept. Check get_sessions " +
				"with refresh=true before revoking again",
		}
	case tx.RPCURL != record.RPCURL:
		if gone, err := sessionGone(ctx, d, record); err != nil || !gone {
			return &server.ToolError{
				Code: "revoke_unconfirmed",
				Message: fmt.Sprintf("Adena revoked through %s, and the session's network %s does not show "+
					"it gone; the key is kept. Check get_sessions with refresh=true", tx.RPCURL, record.RPCURL),
			}
		}

		return nil
	default:
		return nil
	}
}
