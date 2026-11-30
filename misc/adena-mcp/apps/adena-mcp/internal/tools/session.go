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

	"github.com/onbloc/adena-wallet/misc/adena-mcp/apps/adena-mcp/internal/chain"
	"github.com/onbloc/adena-wallet/misc/adena-mcp/apps/adena-mcp/internal/config"
	"github.com/onbloc/adena-wallet/misc/adena-mcp/apps/adena-mcp/internal/server"
	"github.com/onbloc/adena-wallet/misc/adena-mcp/apps/adena-mcp/internal/session"
	"github.com/onbloc/adena-wallet/misc/adena-mcp/apps/adena-mcp/internal/sessionkey"
	"github.com/onbloc/adena-wallet/misc/adena-mcp/pkg/bridge"
)

const spendDenom = "ugnot"

func registerCreateSession(r *server.Registry, d *Deps) {
	r.Add(&server.Tool{
		Name: "create_session",
		Description: "Creates a session key and asks the user to authorize it in Adena. The user " +
			"reviews and signs the session with their master account. The key has no seed phrase, " +
			"exists only in this server's locked memory and is never shown to anyone, so it is lost " +
			"when the server restarts. Blocks until the user approves or rejects. Size the session to " +
			"what the user intends to do in this conversation, not only the next call: every realm they " +
			"will use, the GNOT they expect to spend and how long they will work; ask the user when that " +
			"is unclear. If a held session already covers allow_paths (with at least the requested " +
			"spend_limit), it is returned without a new approval. spend_limit also pays gas for every write.",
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
			"expires_in": stringProp(`Session lifetime as a Go duration, e.g. "2h" or "24h", matching how ` +
				"long the user will work with it. Default 1h, at most 168h."),
			"new": map[string]any{
				"type": "boolean",
				"description": "Create a new session even if a held one already covers allow_paths, for " +
					"example when the user wants a later expiry.",
			},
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
	forceNew    bool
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

	forceNew, err := server.BoolArg(args, "new", false)
	if err != nil {
		return createArgs{}, err
	}

	return createArgs{
		allowPaths:  allowPaths,
		spendLimit:  spendLimit,
		spendPeriod: spendPeriod,
		expiresIn:   expiresIn,
		forceNew:    forceNew,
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
		return server.Result{}, bridgeError(callErr)
	}

	if !in.forceNew {
		if result, found, reuseErr := reuseSession(approvalCtx, d, &account, in); reuseErr != nil || found {
			return result, reuseErr
		}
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

		return server.Result{}, err
	}

	warning, verifyErr := verifyOnChain(approvalCtx, d, &record)
	if verifyErr != nil {
		key.Destroy()

		return server.Result{}, rejectUnverified(d, &record, verifyErr)
	}

	d.Keys.Put(key)

	if err := d.Store.Put(record); err != nil {
		return server.Result{}, fmt.Errorf("the session is live on chain but could not be saved: %w", err)
	}

	var b strings.Builder

	fmt.Fprintf(&b, "Session %s authorized by %s on %s.\n", record.SessionAddress, record.MasterAddress, record.ChainID)
	fmt.Fprintf(&b, "Allow paths: %v. Spend limit: %s. Expires: %s.\n",
		record.AllowPaths, record.SpendLimit, formatTime(record.ExpiresAt))

	if warning != "" {
		b.WriteString(warning + "\n")
	}

	b.WriteString("send_transaction and sign_transaction now sign with this session. Keep using it for the " +
		"user's follow-up work; revoke it when the user is done with it.\n")

	return server.Result{Text: b.String(), StructuredContent: d.publicRecord(&record)}, nil
}

// reuseSession returns the newest held session of this agent on the account's
// network that already covers the request, so the user is not asked again.
func reuseSession(ctx context.Context, d *Deps, account *bridge.Account, in createArgs) (server.Result, bool, error) {
	records, err := d.agentRecords(ctx)
	if err != nil {
		return server.Result{}, false, err
	}

	for i := range records {
		r := &records[i]
		if !d.usable(r) || r.MasterAddress != account.Address || r.ChainID != account.ChainID ||
			!r.CoversAll(in.allowPaths) || !coversSpendLimit(r, in.spendLimit) {
			continue
		}

		entry := d.publicRecord(r)
		remaining := ""

		// The chain knows what the session spent; without it, reuse it anyway.
		if onChain, queryErr := d.Chain.SessionAccount(ctx, r.RPCURL, r.MasterAddress, r.SessionAddress); queryErr == nil {
			addSpend(entry, onChain, d.Now())

			if spendRemaining(onChain, d.Now()) == 0 {
				continue
			}

			remaining = entry["spend_remaining"].(string)
		}

		entry["reused"] = true

		var b strings.Builder

		fmt.Fprintf(&b, "Reusing session %s: it already covers %v. No new approval was needed.\n",
			r.SessionAddress, in.allowPaths)
		fmt.Fprintf(&b, "Allow paths: %v. Spend limit: %s", r.AllowPaths, r.SpendLimit)

		if remaining != "" {
			fmt.Fprintf(&b, " (%s left)", remaining)
		}

		fmt.Fprintf(&b, ". Expires: %s.\n", formatTime(r.ExpiresAt))
		b.WriteString("Pass new=true only if the user wants a different expiry or limit.\n")

		return server.Result{Text: b.String(), StructuredContent: entry}, true, nil
	}

	return server.Result{}, false, nil
}

// coversSpendLimit reports whether the session allows at least the requested
// amount per period; an omitted request is covered by any limit.
func coversSpendLimit(r *session.Record, requested string) bool {
	if requested == "" {
		return true
	}

	want, err := std.ParseCoin(requested)
	if err != nil {
		return false
	}

	have, err := std.ParseCoin(r.SpendLimit)
	if err != nil || have.Denom != want.Denom {
		return false
	}

	return !have.IsLT(want)
}

// spendRemaining is what the session may still spend in its current period.
func spendRemaining(s *chain.Session, now time.Time) int64 {
	limit := s.SpendLimit.AmountOf(spendDenom)
	if s.SpendPeriod > 0 && now.Unix() >= s.SpendReset+s.SpendPeriod {
		return limit
	}

	if used := s.SpendUsed.AmountOf(spendDenom); used < limit {
		return limit - used
	}

	return 0
}

func addSpend(entry map[string]any, s *chain.Session, now time.Time) {
	entry["spend_used"] = fmt.Sprintf("%d%s", s.SpendUsed.AmountOf(spendDenom), spendDenom)
	entry["spend_remaining"] = fmt.Sprintf("%d%s", spendRemaining(s, now), spendDenom)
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
		return session.Record{}, bridgeError(callErr)
	}

	// The network that authorized the session, which Adena reports with the
	// result; get_account ran earlier and the user may have switched since.
	authorized := bridge.Account{Address: tx.MasterAddress, ChainID: tx.ChainID, RPCURL: tx.RPCURL}
	if authorized.Address == "" || authorized.ChainID == "" || authorized.RPCURL == "" {
		authorized = *account
	}

	return session.Record{
		SessionAddress:   key.Address(),
		SessionPublicKey: publicKey,
		MasterAddress:    authorized.Address,
		ChainID:          authorized.ChainID,
		RPCURL:           authorized.RPCURL,
		AllowPaths:       in.allowPaths,
		SpendLimit:       in.spendLimit,
		SpendPeriod:      in.spendPeriod,
		ExpiresAt:        expiresAt,
		CreatedAt:        now.Unix(),
		TxHash:           tx.TxHash,
		AgentName:        agent,
		Status:           session.StatusActive,
	}, nil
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
			"holds the key and can sign with it. With refresh=true each session is looked up on chain: " +
			"spend_used and spend_remaining are reported, and sessions the chain no longer knows (revoked " +
			"or expired) are marked. Check it before create_session to reuse a session.",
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
			account, onChain, queryErr := querySession(ctx, d, r)

			switch {
			case queryErr != nil:
				entry["chain_error"] = queryErr.Error()
			case onChain:
				addSpend(entry, account, d.Now())
			case r.Status == session.StatusActive:
				r.Status = session.StatusRevoked
				if putErr := d.Store.Put(*r); putErr != nil {
					return server.Result{}, putErr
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

// querySession returns the chain's record of the session and whether the
// chain still holds it.
func querySession(ctx context.Context, d *Deps, r *session.Record) (*chain.Session, bool, error) {
	account, err := d.Chain.SessionAccount(ctx, r.RPCURL, r.MasterAddress, r.SessionAddress)
	if errors.Is(err, chain.ErrSessionNotFound) {
		return nil, false, nil
	}

	return account, err == nil, err
}

func registerRevokeSession(r *server.Registry, d *Deps) {
	r.Add(&server.Tool{
		Name: "revoke_session",
		Description: "Asks the user to revoke a session in Adena, then destroys the session key. " +
			"Call it when the user is done with the session or asks to revoke it, not after every task: " +
			"a held session serves follow-up work without another approval. Blocks until the user " +
			"approves or rejects. Works for sessions whose key was lost in a restart too. With " +
			"forget_only=true the record and key are dropped without asking, for sessions already " +
			"revoked or expired on chain.",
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
		if err := confirmRevoked(&record, &tx); err != nil {
			return server.Result{}, err
		}
	}

	d.Keys.Destroy(address)

	if err := d.Store.Delete(address); err != nil {
		return server.Result{}, err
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
// committed on the session's own account and chain.
func confirmRevoked(record *session.Record, tx *bridge.SessionTxResult) error {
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
	default:
		return nil
	}
}
