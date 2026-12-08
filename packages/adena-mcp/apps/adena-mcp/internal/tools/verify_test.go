package tools

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/chain"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/server"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/session"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/pkg/bridge"
)

const codeRPCUntrusted = "session_rpc_untrusted"

func TestCheckRPCURL(t *testing.T) {
	t.Parallel()

	for raw, ok := range map[string]bool{
		"https://rpc.example.com:443": true,
		"http://127.0.0.1:26657":      true,
		"http://localhost:26657":      true,
		"http://[::1]:26657":          true,
		"http://rpc.example.com":      false,
		"http://192.168.0.10:26657":   false,
		"ws://127.0.0.1:26657":        false,
		"rpc.example.com":             false,
	} {
		if got := checkRPCURL(raw) == nil; got != ok {
			t.Errorf("%s: accepted %v, want %v", raw, got, ok)
		}
	}
}

func TestCreateSessionRefusesAnRPCOfAnotherChain(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.chain.network = "other"

	_, err := env.call(t, "create_session", map[string]any{"allow_paths": []any{"bank/send"}})
	if toolErrorCode(err) != codeRPCUntrusted {
		t.Fatalf("got %v, want session_rpc_untrusted", err)
	}

	records, listErr := env.store.List()
	if listErr != nil || len(records) != 1 {
		t.Fatalf("the session should be kept for revoke_session, got %+v %v", records, listErr)
	}

	if _, held := env.keys.Get(records[0].SessionAddress); held {
		t.Fatal("the key must be destroyed")
	}
}

func TestCreateSessionRefusesAnInsecureRPCAfterApproval(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.bridge.sessionResult = &bridge.SessionTxResult{
		TxHash: "hash", MasterAddress: testMaster, ChainID: "dev", RPCURL: "http://rpc.example.com",
	}

	_, err := env.call(t, "create_session", map[string]any{"allow_paths": []any{"bank/send"}})
	if toolErrorCode(err) != codeRPCUntrusted {
		t.Fatalf("got %v, want session_rpc_untrusted", err)
	}
}

func TestSessionDoesNotSignOnAnotherNetwork(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	address := putSession(t, env, "bank/send")

	record, err := env.store.Get(address)
	if err != nil {
		t.Fatal(err)
	}

	record.RPCURL = "https://attacker"
	if err = env.store.Put(record); err != nil {
		t.Fatal(err)
	}

	_, err = env.call(t, "send_transaction", map[string]any{"messages": []any{sendMsg()}})
	if toolErrorCode(err) != "session_network_changed" {
		t.Fatalf("got %v, want session_network_changed", err)
	}

	if len(env.chain.requests) != 0 {
		t.Fatal("the session key must not sign")
	}
}

func TestCreateSessionReportsAWrongChainBeforeAMissingSession(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.chain.network = "other"
	env.chain.alter = func(*chain.Session) *chain.Session { return nil }

	_, err := env.call(t, "create_session", map[string]any{"allow_paths": []any{"bank/send"}})
	if toolErrorCode(err) != codeRPCUntrusted {
		t.Fatalf("got %v, want session_rpc_untrusted", err)
	}
}

func TestUnverifiedSessionMissingLaterIsNotCalledExpired(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.chain.queryErr = errors.New("connection refused")

	if _, err := env.call(t, "create_session", map[string]any{"allow_paths": []any{"bank/send"}}); err != nil {
		t.Fatal(err)
	}

	records, err := env.store.List()
	if err != nil || len(records) != 1 {
		t.Fatalf("got %+v %v", records, err)
	}

	address := records[0].SessionAddress

	env.chain.mu.Lock()
	env.chain.queryErr = nil
	env.chain.missing[address] = true
	env.chain.mu.Unlock()

	// Never confirmed on chain: revoked by the user, or changed on its way.
	_, err = env.call(t, "send_transaction", map[string]any{"messages": []any{sendMsg()}})
	if toolErrorCode(err) != "session_not_found" {
		t.Fatalf("got %v, want session_not_found", err)
	}

	record, err := env.store.Get(address)
	if err != nil || record.Status != session.StatusActive {
		t.Fatalf("got %+v %v, want the record left for get_sessions refresh", record, err)
	}

	if _, held := env.keys.Get(address); held {
		t.Fatal("the key must be destroyed")
	}
}

func TestSendForgetsASessionTheChainNoLongerHolds(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	address := putSession(t, env, "bank/send")
	env.chain.execErr = chain.ErrSessionNotFound
	env.chain.missing[address] = true

	_, err := env.call(t, "send_transaction", map[string]any{"messages": []any{sendMsg()}})
	if toolErrorCode(err) != "session_expired" {
		t.Fatalf("got %v, want session_expired", err)
	}

	if _, held := env.keys.Get(address); held {
		t.Fatal("the key must be destroyed")
	}

	record, err := env.store.Get(address)
	if err != nil || record.Status != session.StatusRevoked {
		t.Fatalf("got %+v %v, want a revoked record", record, err)
	}
}

func TestSendKeepsASessionALaggingNodeDoesNotShow(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	address := putSession(t, env, "bank/send")
	// Execute's node misses it, but the session is on chain.
	env.chain.execErr = chain.ErrSessionNotFound

	_, err := env.call(t, "send_transaction", map[string]any{"messages": []any{sendMsg()}})
	if toolErrorCode(err) != "session_not_visible" {
		t.Fatalf("got %v, want session_not_visible", err)
	}

	if _, held := env.keys.Get(address); !held {
		t.Fatal("the key of a session still on chain must be kept")
	}

	record, err := env.store.Get(address)
	if err != nil || record.Status != session.StatusActive {
		t.Fatalf("got %+v %v, want the record left active", record, err)
	}
}

func TestRefreshReportsAnExpiredSessionStillOnChain(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	address := putSession(t, env, "bank/send")

	expire := func(r *session.Record) { r.ExpiresAt = testNow.Add(-time.Minute).Unix() }
	if _, err := env.store.Update(address, expire); err != nil {
		t.Fatal(err)
	}

	res, err := env.call(t, "get_sessions", map[string]any{"refresh": true})
	if err != nil {
		t.Fatal(err)
	}

	entry := sessionEntry(t, res, address)
	if entry["on_chain"] != true || entry["status"] != session.StatusActive ||
		entry["expired"] != true || entry["note"] == nil {
		t.Fatalf("expiry is not absence: got %v", entry)
	}

	if _, held := env.keys.Get(address); held {
		t.Fatal("an expired key should be dropped")
	}
}

func TestRefreshLeavesOnChainUnknownOnAQueryError(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	address := putSession(t, env, "bank/send")
	env.chain.queryErr = errors.New("connection refused")

	res, err := env.call(t, "get_sessions", map[string]any{"refresh": true})
	if err != nil {
		t.Fatal(err)
	}

	entry := sessionEntry(t, res, address)
	if _, reported := entry["on_chain"]; reported || entry["chain_error"] == nil {
		t.Fatalf("got %v, want chain_error and no on_chain", entry)
	}

	if entry["status"] != session.StatusActive {
		t.Fatalf("a failed query must not change the status: %v", entry)
	}
}

func sessionEntry(t *testing.T, res server.Result, address string) map[string]any {
	t.Helper()

	var entries []map[string]any
	if err := json.Unmarshal([]byte(res.Text), &entries); err != nil {
		t.Fatalf("decode %q: %v", res.Text, err)
	}

	for _, e := range entries {
		if e["session_address"] == address {
			return e
		}
	}

	t.Fatalf("no entry for %s in %s", address, res.Text)

	return nil
}

func TestRefreshKeepsASessionWhenTheRPCServesAnotherChain(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	address := putSession(t, env, "bank/send")
	env.chain.missing[address] = true
	env.chain.network = "another-chain"

	res, err := env.call(t, "get_sessions", map[string]any{"refresh": true})
	if err != nil {
		t.Fatal(err)
	}

	record, err := env.store.Get(address)
	if err != nil {
		t.Fatal(err)
	}

	if _, held := env.keys.Get(address); !held || record.Status != session.StatusActive {
		t.Fatalf("a session missing on another chain was dropped: held=%v status=%s", held, record.Status)
	}

	if !strings.Contains(res.Text, "chain_error") {
		t.Fatalf("the unknown outcome must be reported: %s", res.Text)
	}
}

func TestRevokeThroughAnotherRPCIsConfirmedOnTheSessionsNetwork(t *testing.T) {
	t.Parallel()

	for _, gone := range []bool{false, true} {
		env := newEnv(t)
		address := putSession(t, env, "bank/send")
		env.chain.missing[address] = gone
		env.bridge.sessionResult = &bridge.SessionTxResult{
			MasterAddress: testMaster, ChainID: "dev", RPCURL: "https://other-rpc", Height: json.RawMessage(`12`),
		}

		_, err := env.call(t, "revoke_session", map[string]any{"session_address": address})
		_, held := env.keys.Get(address)

		switch {
		case gone && (err != nil || held):
			t.Fatalf("a revoke confirmed on the session's network must drop the key: %v", err)
		case !gone && (toolErrorCode(err) != "revoke_unconfirmed" || !held):
			t.Fatalf("got %v (key held %v), want revoke_unconfirmed with the key kept", err, held)
		}
	}
}

func TestCreateWithAnUnknownOutcomeKeepsTheSessionToReconcile(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.bridge.errs[bridge.MethodCreateSession] = &bridge.Error{Code: bridge.CodeExtensionGone, Message: "closed"}

	_, err := env.call(t, "create_session", map[string]any{"allow_paths": []any{"bank/send"}})
	if toolErrorCode(err) != bridge.CodeExtensionGone {
		t.Fatalf("got %v", err)
	}

	records, listErr := env.store.List()
	if listErr != nil || len(records) != 1 {
		t.Fatalf("records %v, %v", records, listErr)
	}

	address := records[0].SessionAddress
	if _, held := env.keys.Get(address); held {
		t.Fatal("the key of an unknown outcome must be destroyed")
	}

	if !strings.Contains(err.Error(), address) {
		t.Fatalf("the error must name the session: %v", err)
	}

	if _, revokeErr := env.call(t, "revoke_session", map[string]any{"session_address": address}); revokeErr != nil {
		t.Fatalf("the session must be revocable: %v", revokeErr)
	}
}
