package tools

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/gnolang/gno/tm2/pkg/std"

	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/chain"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/server"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/session"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/pkg/hostinstall"
)

const (
	verifyAttempts   = 3
	verifyRetryDelay = time.Second
	verifyTimeout    = 30 * time.Second
)

// errSessionMissing means Adena reported the session as approved but the chain
// has none for this server's key.
var errSessionMissing = errors.New("no session for this key on chain")

// sessionMismatchError lists how the approved session differs from the request.
type sessionMismatchError struct {
	onChain *chain.Session
	fields  []string
}

func (m *sessionMismatchError) Error() string {
	return "the session on chain differs from the request: " + strings.Join(m.fields, "; ")
}

// unverifiedError means the chain could not be read; the session signs nothing
// until a later check succeeds.
type unverifiedError struct{ err error }

func (u *unverifiedError) Error() string { return u.err.Error() }

func (u *unverifiedError) Unwrap() error { return u.err }

// rpcError means the RPC Adena reported cannot be trusted to check or sign.
type rpcError struct{ reason string }

func (e *rpcError) Error() string { return e.reason }

// verifiedKeys maps a session address to the network it was confirmed on.
type verifiedKeys struct {
	networks map[string]string
	mu       sync.Mutex
}

func (v *verifiedKeys) set(address, network string) {
	v.mu.Lock()
	defer v.mu.Unlock()

	if v.networks == nil {
		v.networks = make(map[string]string)
	}

	v.networks[address] = network
}

func (v *verifiedKeys) get(address string) (string, bool) {
	v.mu.Lock()
	defer v.mu.Unlock()

	network, ok := v.networks[address]

	return network, ok
}

func networkOf(record *session.Record) string {
	return record.ChainID + " " + record.RPCURL
}

// checkRPCURL accepts https, or http to a node on this machine.
func checkRPCURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return &rpcError{reason: fmt.Sprintf("the network's RPC URL %q is not valid", raw)}
	}

	if u.Scheme == "https" || (u.Scheme == "http" && isLoopback(u.Hostname())) {
		return nil
	}

	return &rpcError{reason: fmt.Sprintf("the network's RPC URL %q is not https; sessions use only https RPCs "+
		"or a node on this machine", raw)}
}

func isLoopback(host string) bool {
	if host == "localhost" {
		return true
	}

	ip := net.ParseIP(host)

	return ip != nil && ip.IsLoopback()
}

// verifyOnChain checks that the session the user approved is the one this
// server asked for: this key, scope, budget and expiry, on the chain Adena
// named. A difference means the request was changed on its way to Adena.
func verifyOnChain(ctx context.Context, d *Deps, record *session.Record) error {
	if err := checkRPCURL(record.RPCURL); err != nil {
		return err
	}

	// Its own deadline, so a slow approval does not cut the check short.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), verifyTimeout)
	defer cancel()

	var (
		network string
		onChain *chain.Session
		err     error
	)

	for attempt := range verifyAttempts {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return &unverifiedError{err: ctx.Err()}
			case <-time.After(d.verifyDelay()):
			}
		}

		network, err = d.Chain.NetworkID(ctx, record.RPCURL)
		if err != nil {
			continue
		}

		// Checked first: on another chain the session is simply absent.
		if network != record.ChainID {
			return &rpcError{reason: fmt.Sprintf("the RPC %q serves chain %q, not %q", record.RPCURL, network, record.ChainID)}
		}

		// A lagging node may not show a just-committed session yet, so a
		// missing session is retried too.
		onChain, err = d.Chain.SessionAccount(ctx, record.RPCURL, record.MasterAddress, record.SessionAddress)
		if err == nil {
			break
		}
	}

	switch {
	case errors.Is(err, chain.ErrSessionNotFound):
		return errSessionMissing
	case err != nil:
		return &unverifiedError{err: err}
	}

	if fields := mismatchedFields(onChain, record); len(fields) > 0 {
		return &sessionMismatchError{onChain: onChain, fields: fields}
	}

	d.verified.set(record.SessionAddress, networkOf(record))

	return nil
}

// addressLocks serializes the verification and removal of one session, so a
// failed check never writes back a record that revoke_session just deleted.
type addressLocks struct{ locks sync.Map }

func (l *addressLocks) lock(address string) func() {
	mu, _ := l.locks.LoadOrStore(address, &sync.Mutex{})
	m, _ := mu.(*sync.Mutex)
	m.Lock()

	return m.Unlock
}

// ensureVerified lets a key sign only on the network it was confirmed on,
// checking the chain first if it never was.
func ensureVerified(ctx context.Context, d *Deps, record *session.Record) error {
	unlock := d.sessionLocks.lock(record.SessionAddress)
	defer unlock()

	if network, ok := d.verified.get(record.SessionAddress); ok {
		if network == networkOf(record) {
			return nil
		}

		return &server.ToolError{
			Code: "session_network_changed",
			Message: "the stored network of session " + record.SessionAddress + " no longer matches the one " +
				"it was confirmed on, so it does not sign; revoke it with revoke_session",
		}
	}

	err := verifyOnChain(ctx, d, record)

	var unverified *unverifiedError

	switch {
	case err == nil:
		return nil
	case errors.As(err, &unverified):
		return &server.ToolError{
			Code: "session_unverified",
			Message: fmt.Sprintf("session %s is not confirmed on chain yet (%v), so it does not sign; try "+
				"again once the network is reachable", record.SessionAddress, unverified.err),
		}
	}

	d.Keys.Destroy(record.SessionAddress)

	if _, getErr := d.Store.Get(record.SessionAddress); getErr != nil {
		if errors.Is(getErr, session.ErrNotFound) {
			return &server.ToolError{Code: "session_unknown", Message: "session " + record.SessionAddress + " was removed"}
		}

		return getErr
	}

	// Only a session never confirmed on chain gets here, so a missing one may
	// have been revoked by the user or changed on its way to Adena. The record
	// stays as it is; get_sessions with refresh=true settles it.
	if errors.Is(err, errSessionMissing) {
		return &server.ToolError{
			Code: "session_not_found",
			Message: "the chain has no session for key " + record.SessionAddress + ", which was never " +
				"confirmed on chain, so the key was destroyed. If the user revoked it in Adena, nothing is " +
				"wrong; once get_sessions refresh=true reports it not on chain, remove it with revoke_session " +
				"forget_only=true, and create a new session. Otherwise the " +
				"request may have been changed on its way to " +
				"Adena: have the user check Adena > Manage Sessions and reinstall the agent host (" +
				hostinstall.SetupCommand(d.Version, "") + ")",
			Extra: map[string]any{"session_address": record.SessionAddress},
		}
	}

	return rejectUnverified(d, record, err, true)
}

func (d *Deps) verifyDelay() time.Duration {
	if d.VerifyRetryDelay > 0 {
		return d.VerifyRetryDelay
	}

	return verifyRetryDelay
}

func mismatchedFields(onChain *chain.Session, record *session.Record) []string {
	var fields []string

	if got := onChain.MasterAddress.String(); got != record.MasterAddress {
		fields = append(fields, fmt.Sprintf("master %s, requested %s", got, record.MasterAddress))
	}

	if !samePaths(onChain.AllowPaths, record.AllowPaths) {
		fields = append(fields, fmt.Sprintf("allow_paths %v, requested %v", onChain.AllowPaths, record.AllowPaths))
	}

	if got, want := onChain.SpendLimit.String(), normalizeCoins(record.SpendLimit); got != want {
		fields = append(fields, fmt.Sprintf("spend_limit %s, requested %s", got, want))
	}

	if onChain.SpendPeriod != record.SpendPeriod {
		fields = append(fields, fmt.Sprintf("spend_period %d, requested %d", onChain.SpendPeriod, record.SpendPeriod))
	}

	if onChain.ExpiresAt != record.ExpiresAt {
		fields = append(fields, fmt.Sprintf("expires_at %d, requested %d", onChain.ExpiresAt, record.ExpiresAt))
	}

	return fields
}

func samePaths(a, b []string) bool {
	x, y := slices.Clone(a), slices.Clone(b)
	slices.Sort(x)
	slices.Sort(y)

	return slices.Equal(slices.Compact(x), slices.Compact(y))
}

func normalizeCoins(raw string) string {
	coins, err := std.ParseCoins(raw)
	if err != nil {
		return raw
	}

	return coins.String()
}

// rejectUnverified reports a session that failed verification. A mismatched
// session is kept without its key, so revoke_session can still remove it.
// saveRejected records a session the key of which was destroyed. A stored one
// is updated only if it still exists, so a concurrent revoke is not undone.
func saveRejected(d *Deps, record *session.Record, stored bool) error {
	if !stored {
		return d.Store.Put(*record)
	}

	// Only what the chain reported; the stored status may be newer.
	_, err := d.Store.Update(record.SessionAddress, func(r *session.Record) {
		r.AllowPaths, r.SpendLimit = record.AllowPaths, record.SpendLimit
		r.SpendPeriod, r.ExpiresAt = record.SpendPeriod, record.ExpiresAt
	})

	return err
}

func rejectUnverified(d *Deps, record *session.Record, err error, stored bool) error {
	var mismatch *sessionMismatchError
	if errors.As(err, &mismatch) {
		record.AllowPaths = mismatch.onChain.AllowPaths
		record.SpendLimit = mismatch.onChain.SpendLimit.String()
		record.SpendPeriod = mismatch.onChain.SpendPeriod
		record.ExpiresAt = mismatch.onChain.ExpiresAt

		toolErr := &server.ToolError{
			Code: "session_mismatch",
			Message: mismatch.Error() + ". The request was changed between this server and Adena, so " +
				"the key was destroyed. Call revoke_session for " + record.SessionAddress + ", and have the " +
				"user check Adena > Manage Sessions and the agent host installation",
			Extra: map[string]any{"session_address": record.SessionAddress},
		}

		if saveErr := saveRejected(d, record, stored); saveErr != nil {
			toolErr.Message += fmt.Sprintf(" (it could not be recorded for revoke_session: %v; revoke it in Adena)", saveErr)
		}

		return toolErr
	}

	var badRPC *rpcError
	if errors.As(err, &badRPC) {
		toolErr := &server.ToolError{
			Code: "session_rpc_untrusted",
			Message: badRPC.Error() + ", so the session key was destroyed. Call revoke_session for " +
				record.SessionAddress + ", or revoke it in Adena > Manage Sessions",
			Extra: map[string]any{"session_address": record.SessionAddress},
		}

		if saveErr := saveRejected(d, record, stored); saveErr != nil {
			toolErr.Message += fmt.Sprintf(" (it could not be recorded for revoke_session: %v)", saveErr)
		}

		return toolErr
	}

	if errors.Is(err, errSessionMissing) {
		toolErr := &server.ToolError{
			Code: "session_not_found",
			Message: "Adena reported the session as approved, but the chain shows no session for this " +
				"server's key " + record.SessionAddress + ", so the key was destroyed. If it appears later, " +
				"revoke it with revoke_session. If the user did not approve this request, it may have been " +
				"changed on its way to Adena: have them revoke any session they do not recognize in Adena > " +
				"Manage Sessions and reinstall the agent host (" + hostinstall.SetupCommand(d.Version, "") + ")",
			Extra: map[string]any{"session_address": record.SessionAddress},
		}

		if saveErr := saveRejected(d, record, stored); saveErr != nil {
			toolErr.Message += fmt.Sprintf(" (it could not be recorded for revoke_session: %v)", saveErr)
		}

		return toolErr
	}

	return err
}
