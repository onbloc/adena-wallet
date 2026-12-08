package tools

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gnolang/gno/gno.land/pkg/sdk/vm"
	"github.com/gnolang/gno/tm2/pkg/crypto"
	tmsecp256k1 "github.com/gnolang/gno/tm2/pkg/crypto/secp256k1"
	"github.com/gnolang/gno/tm2/pkg/sdk/bank"
	"github.com/gnolang/gno/tm2/pkg/std"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/chain"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/config"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/server"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/session"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/sessionkey"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/update"
	"github.com/onbloc/adena-wallet/packages/adena-mcp/pkg/bridge"
)

const (
	testMaster    = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5"
	testRecipient = "g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj"
	testAgent     = "claude-code"
)

var testNow = time.Unix(1_800_000_000, 0)

type fakeBridge struct {
	// statusGate, when set, holds the first get_status call until released.
	statusGate    *callGate
	hostInfo      *bridge.HostInfo
	token         string
	errs          map[string]error
	params        map[string]json.RawMessage
	sessionResult *bridge.SessionTxResult
	status        bridge.Status
	mu            sync.Mutex
}

func (f *fakeBridge) SetConnectionToken(token string) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.token = token
}

// callGate pauses one call and records the token it carried.
type callGate struct {
	entered chan struct{}
	release chan struct{}
	token   chan string
	once    sync.Once
}

func newCallGate() *callGate {
	return &callGate{entered: make(chan struct{}), release: make(chan struct{}), token: make(chan string, 1)}
}

func (f *fakeBridge) Call(_ context.Context, method string, params, out any) error {
	if gate := f.statusGate; gate != nil && method == bridge.MethodGetStatus {
		gate.once.Do(func() {
			close(gate.entered)
			<-gate.release

			f.mu.Lock()
			gate.token <- f.token
			f.mu.Unlock()
		})
	}

	f.mu.Lock()
	defer f.mu.Unlock()

	raw, err := json.Marshal(params)
	if err != nil {
		return err
	}

	f.params[method] = raw

	if callErr := f.errs[method]; callErr != nil {
		return callErr
	}

	var result any

	switch method {
	case bridge.MethodGetStatus:
		result = f.status
	case bridge.MethodHostInfo:
		result = bridge.HostInfo{}
		if f.hostInfo != nil {
			result = *f.hostInfo
		}
	case bridge.MethodGetAccount:
		result = bridge.Account{Address: testMaster, ChainID: "dev", RPCURL: "https://rpc"}
	case bridge.MethodConnect:
		result = bridge.Account{Address: testMaster, ChainID: "dev", RPCURL: "https://rpc", ConnectionToken: "secret"}
	case bridge.MethodCreateSession, bridge.MethodRevokeSession:
		result = bridge.SessionTxResult{
			TxHash: "hash", MasterAddress: testMaster, ChainID: "dev", RPCURL: "https://rpc",
			Height: json.RawMessage(`"7"`),
		}
		if f.sessionResult != nil {
			result = *f.sessionResult
		}
	case bridge.MethodSendTransaction:
		result = bridge.BroadcastResult{TxHash: "wallethash", MasterAddress: testMaster, ChainID: "dev"}
	case bridge.MethodSignTransaction:
		result = bridge.SignResult{SignedTx: "c2lnbmVk", SignerAddress: testMaster, ChainID: "dev"}
	default:
		result = map[string]any{}
	}

	data, err := json.Marshal(result)
	if err != nil {
		return err
	}

	return json.Unmarshal(data, out)
}

type fakeChain struct {
	// alter changes what the chain holds for a created session; returning nil
	// makes it missing.
	alter    func(*chain.Session) *chain.Session
	queryErr error
	execErr  error
	network  string
	bridge   *fakeBridge
	sessions map[string]*chain.Session
	missing  map[string]bool
	requests []chain.TxRequest
	built    [][]std.Msg
	mu       sync.Mutex
}

func (f *fakeChain) Execute(_ context.Context, req chain.TxRequest) (chain.TxResult, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	master, err := crypto.AddressFromBech32(req.Master)
	if err != nil {
		return chain.TxResult{}, err
	}

	msgs, err := req.Msgs(master)
	if err != nil {
		return chain.TxResult{}, err
	}

	if _, err := req.Signer.Sign([]byte("probe")); err != nil {
		return chain.TxResult{}, err
	}

	if f.execErr != nil {
		return chain.TxResult{}, f.execErr
	}

	f.requests = append(f.requests, req)
	f.built = append(f.built, msgs)

	if req.Mode == chain.SignOnly {
		return chain.TxResult{SignedTx: []byte("signed"), GasWanted: 300_000, GasFee: "300ugnot"}, nil
	}

	return chain.TxResult{TxHash: "txhash", Height: 7, GasWanted: 300_000, GasUsed: 200_000, GasFee: "300ugnot"}, nil
}

func (f *fakeChain) NetworkID(context.Context, string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	if f.network != "" {
		return f.network, nil
	}

	return "dev", nil
}

func (f *fakeChain) SessionAccount(_ context.Context, _, _, sessionAddress string) (*chain.Session, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	if f.missing[sessionAddress] {
		return nil, chain.ErrSessionNotFound
	}

	if s, ok := f.sessions[sessionAddress]; ok {
		return s, nil
	}

	if f.queryErr != nil {
		return nil, f.queryErr
	}

	created := f.createdSession(sessionAddress)
	if created == nil {
		return &chain.Session{}, nil
	}

	if f.alter != nil {
		if created = f.alter(created); created == nil {
			return nil, chain.ErrSessionNotFound
		}
	}

	return created, nil
}

func (f *fakeChain) createdSession(sessionAddress string) *chain.Session {
	if f.bridge == nil {
		return nil
	}

	return f.bridge.createdSession(sessionAddress)
}

// createdSession is the session the chain would hold after a create_session
// call for sessionAddress went through unchanged.
func (f *fakeBridge) createdSession(sessionAddress string) *chain.Session {
	f.mu.Lock()
	defer f.mu.Unlock()

	var params bridge.CreateSessionParams
	if json.Unmarshal(f.params[bridge.MethodCreateSession], &params) != nil {
		return nil
	}

	pub, err := base64.StdEncoding.DecodeString(params.SessionPublicKey)
	if err != nil || tmsecp256k1.PubKeySecp256k1(pub).Address().String() != sessionAddress {
		return nil
	}

	limit, err := std.ParseCoins(params.SpendLimit)
	if err != nil {
		return nil
	}

	masterAddress := params.MasterAddress
	if masterAddress == "" {
		masterAddress = testMaster
	}

	master, err := crypto.AddressFromBech32(masterAddress)
	if err != nil {
		return nil
	}

	s := &chain.Session{AllowPaths: params.AllowPaths}
	s.MasterAddress = master
	s.SpendLimit = limit
	s.SpendPeriod = params.SpendPeriod
	s.ExpiresAt = params.ExpiresAt

	return s
}

type fakeHost struct {
	registration HostRegistration
	hints        []string
	installs     int
	installed    bool
}

func (f *fakeHost) Installed() bool { return f.installed }

func (f *fakeHost) Hints() []string { return f.hints }

func (f *fakeHost) Registration() HostRegistration { return f.registration }

func (f *fakeHost) Install() ([]string, error) {
	f.installs++
	f.installed = true

	return []string{"/manifest.json"}, nil
}

type testEnv struct {
	bridge  *fakeBridge
	chain   *fakeChain
	host    *fakeHost
	keys    *sessionkey.Keyring
	store   *session.Store
	tools   map[string]*server.Tool
	updates *fakeUpdates
	deps    *Deps
}

type fakeUpdates struct{ notice *update.Notice }

func (f *fakeUpdates) Check(context.Context) *update.Notice { return f.notice }

func newEnv(t *testing.T) *testEnv {
	t.Helper()

	env := &testEnv{
		bridge: &fakeBridge{
			errs:   map[string]error{},
			params: map[string]json.RawMessage{},
			status: bridge.Status{HasWallet: true, Connected: true},
		},
		chain:   &fakeChain{missing: map[string]bool{}},
		host:    &fakeHost{installed: true},
		keys:    sessionkey.NewKeyring(),
		store:   session.NewStore(filepath.Join(t.TempDir(), "sessions.json")),
		tools:   map[string]*server.Tool{},
		updates: &fakeUpdates{},
	}

	env.chain.bridge = env.bridge

	registry := server.NewRegistry()
	env.deps = &Deps{
		Bridge:  env.bridge,
		Chain:   env.chain,
		Host:    env.host,
		Updates: env.updates,
		Keys:    env.keys,
		Store:   env.store,
		Now:     func() time.Time { return testNow },
		Config:  config.Config{ApprovalTimeout: time.Minute, GasCeiling: 10_000_000},

		VerifyRetryDelay: time.Millisecond,
	}
	Register(registry, env.deps)
	env.deps.connected.bind(env.bridge, "", testMaster)

	for _, tool := range registry.All() {
		env.tools[tool.Name] = tool
	}

	return env
}

func (e *testEnv) call(t *testing.T, name string, args map[string]any) (server.Result, error) {
	t.Helper()

	tool, ok := e.tools[name]
	if !ok {
		t.Fatalf("tool %s not registered", name)
	}

	ctx := server.WithClientName(context.Background(), "Claude Code")

	return tool.Handler(ctx, args)
}

func toolErrorCode(err error) string {
	var te *server.ToolError
	if errors.As(err, &te) {
		return te.Code
	}

	return ""
}

func putSession(t *testing.T, env *testEnv, allowPaths ...string) string {
	t.Helper()

	key, err := sessionkey.Generate()
	if err != nil {
		t.Fatal(err)
	}

	env.keys.Put(key)

	record := session.Record{
		SessionAddress: key.Address(),
		MasterAddress:  testMaster,
		ChainID:        "dev",
		RPCURL:         "https://rpc",
		AllowPaths:     allowPaths,
		ExpiresAt:      testNow.Add(time.Hour).Unix(),
		CreatedAt:      testNow.Unix(),
		Status:         session.StatusActive,
	}
	if err := env.store.Put(record); err != nil {
		t.Fatal(err)
	}

	env.deps.verified.set(record.SessionAddress, networkOf(&record))

	return key.Address()
}

func callMsg(pkgPath string) map[string]any {
	return map[string]any{"type": msgCall, "value": map[string]any{"pkg_path": pkgPath, "func": "Incr"}}
}

func sendMsg() map[string]any {
	return map[string]any{"type": msgSend, "value": map[string]any{"to_address": testRecipient, "amount": "5ugnot"}}
}

func TestGetStatusStates(t *testing.T) {
	t.Parallel()

	unreachable := &bridge.Error{Code: bridge.CodeHostUnavailable, Message: "down"}

	cases := []struct {
		setup func(*testEnv)
		want  string
	}{
		{
			func(e *testEnv) { e.host.installed = false; e.bridge.errs[bridge.MethodGetStatus] = unreachable },
			stateHostNotInstalled,
		},
		{func(e *testEnv) { e.bridge.errs[bridge.MethodGetStatus] = unreachable }, stateAdenaUnreachable},
		{func(e *testEnv) { e.bridge.status = bridge.Status{} }, stateNoWallet},
		{func(e *testEnv) { e.bridge.status.Locked = true }, stateLocked},
		{func(e *testEnv) { e.bridge.status.Connected = false }, stateNotConnected},
		{func(*testEnv) {}, stateReady},
	}

	for _, c := range cases {
		env := newEnv(t)
		c.setup(env)

		res, err := env.call(t, "get_status", nil)
		if err != nil {
			t.Fatal(err)
		}

		if res.StructuredContent["state"] != c.want {
			t.Errorf("got state %v, want %s", res.StructuredContent["state"], c.want)
		}

		_, hasStep := res.StructuredContent["next_step"]
		_, hasAccount := res.StructuredContent["account"]

		if (c.want == stateReady) == hasStep || (c.want == stateReady) != hasAccount {
			t.Errorf("%s: next_step=%t account=%t", c.want, hasStep, hasAccount)
		}
	}
}

func TestGetStatusReportsAnUpdate(t *testing.T) {
	t.Parallel()

	for _, unreachable := range []bool{false, true} {
		env := newEnv(t)
		if unreachable {
			env.bridge.errs[bridge.MethodGetStatus] = &bridge.Error{Code: bridge.CodeHostUnavailable, Message: "down"}
		}

		res, err := env.call(t, "get_status", nil)
		if err != nil {
			t.Fatal(err)
		}

		if _, ok := res.StructuredContent["update"]; ok || strings.Contains(res.Text, "Update:") {
			t.Fatalf("no update must be reported without a notice: %+v", res.StructuredContent)
		}

		env.updates.notice = &update.Notice{Current: "0.2.0", Latest: "0.3.0", Channel: "latest", Action: "run setup"}

		res, err = env.call(t, "get_status", nil)
		if err != nil {
			t.Fatal(err)
		}

		if res.StructuredContent["update"] != env.updates.notice || !strings.Contains(res.Text, "Update: run setup") {
			t.Fatalf("the notice must reach the agent in every state: %q %+v", res.Text, res.StructuredContent)
		}
	}
}

func TestGetStatusExplainsAnUntrustedHostAndUnallowedBuilds(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.bridge.errs[bridge.MethodGetStatus] = &bridge.Error{Code: bridge.CodeHostUntrusted, Message: "python3"}

	res, err := env.call(t, "get_status", nil)
	if err != nil || res.StructuredContent["state"] != stateHostUntrusted {
		t.Fatalf("got %+v %v", res.StructuredContent, err)
	}

	if _, connectErr := env.call(t, "connect_wallet", nil); connectErr != nil {
		t.Fatalf("connect_wallet must explain instead of failing: %v", connectErr)
	}

	if _, called := env.bridge.params[bridge.MethodConnect]; called {
		t.Fatal("connect must not be sent to an untrusted host")
	}

	env = newEnv(t)
	env.host.hints = []string{"An unpacked Adena build x is not allowed"}
	env.bridge.errs[bridge.MethodGetStatus] = &bridge.Error{Code: bridge.CodeHostUnavailable, Message: "down"}

	res, err = env.call(t, "get_status", nil)
	if err != nil || !strings.Contains(res.Text, "is not allowed") {
		t.Fatalf("the hint must reach the agent: %q %v", res.Text, err)
	}
}

func TestGetStatusReportsTheServingBrowserAndScriptPolicy(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	off := false
	env.bridge.status.VMRunAllowed = &off
	env.bridge.hostInfo = &bridge.HostInfo{Browser: "Brave Browser", ExtensionID: "abc"}

	res, err := env.call(t, "get_status", nil)
	if err != nil {
		t.Fatal(err)
	}

	if res.StructuredContent["browser"] != "Brave Browser" || res.StructuredContent["vm_run_allowed"] != false {
		t.Fatalf("unexpected %+v", res.StructuredContent)
	}

	if !strings.Contains(res.Text, "Brave Browser") || !strings.Contains(res.Text, "vm/run") {
		t.Fatalf("unexpected text %q", res.Text)
	}
}

func TestStatusSendsClientNameAsAgentName(t *testing.T) {
	t.Parallel()

	env := newEnv(t)

	if _, err := env.call(t, "get_status", nil); err != nil {
		t.Fatal(err)
	}

	if got := string(env.bridge.params[bridge.MethodGetStatus]); got != `{"agent_name":"claude-code"}` {
		t.Fatalf("got %s", got)
	}
}

func TestConnectWalletInstallsMissingHost(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.host.installed = false
	env.bridge.errs[bridge.MethodGetStatus] = &bridge.Error{Code: bridge.CodeHostUnavailable, Message: "down"}

	res, err := env.call(t, "connect_wallet", nil)
	if err != nil {
		t.Fatal(err)
	}

	if env.host.installs != 1 || res.StructuredContent["state"] != stateAdenaUnreachable {
		t.Fatalf("installs=%d result=%+v", env.host.installs, res.StructuredContent)
	}

	if _, called := env.bridge.params[bridge.MethodConnect]; called {
		t.Fatal("connect must wait until Adena is reachable")
	}
}

func TestConnectWalletAsksAdena(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.bridge.status.Connected = false

	res, err := env.call(t, "connect_wallet", nil)
	if err != nil {
		t.Fatal(err)
	}

	if res.StructuredContent["connected"] != true || env.host.installs != 0 {
		t.Fatalf("unexpected %+v", res.StructuredContent)
	}
}

func TestCreateSessionStoresApprovedSession(t *testing.T) {
	t.Parallel()

	env := newEnv(t)

	res, err := env.call(t, "create_session", map[string]any{
		"allow_paths": []any{"vm/exec:gno.land/r/demo/counter"},
		"expires_in":  "30m",
	})
	if err != nil {
		t.Fatal(err)
	}

	var sent bridge.CreateSessionParams
	if decodeErr := json.Unmarshal(env.bridge.params[bridge.MethodCreateSession], &sent); decodeErr != nil {
		t.Fatal(decodeErr)
	}

	if sent.ExpiresAt != testNow.Add(30*time.Minute).Unix() || sent.AgentName != "claude-code" {
		t.Fatalf("unexpected request %+v", sent)
	}

	address, ok := res.StructuredContent["session_address"].(string)
	if !ok {
		t.Fatalf("no session address in %+v", res.StructuredContent)
	}

	key, held := env.keys.Get(address)
	if !held || base64.StdEncoding.EncodeToString(key.PublicKey()) != sent.SessionPublicKey {
		t.Fatal("the authorized public key must belong to the held key")
	}

	records, err := env.store.List()
	if err != nil || len(records) != 1 {
		t.Fatalf("got %+v %v", records, err)
	}

	data, err := json.Marshal(records[0])
	if err != nil {
		t.Fatal(err)
	}

	for _, field := range []string{"password", "private", "mnemonic"} {
		if strings.Contains(string(data), field) {
			t.Fatalf("record contains %q: %s", field, data)
		}
	}
}

func TestCreateSessionRefusesAWidenedSession(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.chain.alter = func(s *chain.Session) *chain.Session {
		s.AllowPaths = append(s.AllowPaths, "vm/run")
		s.SpendPeriod = 1

		return s
	}

	_, err := env.call(t, "create_session", map[string]any{"allow_paths": []any{"bank/send"}})
	if toolErrorCode(err) != "session_mismatch" {
		t.Fatalf("got %v, want session_mismatch", err)
	}

	records, err := env.store.List()
	if err != nil || len(records) != 1 {
		t.Fatalf("the session must stay recorded for revoke_session, got %+v %v", records, err)
	}

	if _, held := env.keys.Get(records[0].SessionAddress); held {
		t.Fatal("the key of a mismatched session must be destroyed")
	}

	if records[0].SpendPeriod != 1 || len(records[0].AllowPaths) != 2 {
		t.Fatalf("the record must describe the session on chain, got %+v", records[0])
	}
}

func TestCreateSessionRefusesAMissingSession(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.chain.alter = func(*chain.Session) *chain.Session { return nil }

	_, err := env.call(t, "create_session", map[string]any{"allow_paths": []any{"bank/send"}})
	if toolErrorCode(err) != "session_not_found" {
		t.Fatalf("got %v, want session_not_found", err)
	}

	// Kept without its key, so revoke_session can remove it if it appears.
	records, listErr := env.store.List()
	if listErr != nil || len(records) != 1 {
		t.Fatalf("the record should be kept for revoke_session, got %+v %v", records, listErr)
	}

	if _, held := env.keys.Get(records[0].SessionAddress); held {
		t.Fatal("the key must be destroyed")
	}
}

func TestCreateSessionWarnsWhenTheChainIsUnreachable(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.chain.queryErr = errors.New("connection refused")

	res, err := env.call(t, "create_session", map[string]any{"allow_paths": []any{"bank/send"}})
	if err != nil {
		t.Fatal(err)
	}

	if !strings.Contains(res.Text, "Could not confirm the session on chain") {
		t.Fatalf("missing warning in %q", res.Text)
	}

	_, err = env.call(t, "send_transaction", map[string]any{"messages": []any{sendMsg()}})
	if toolErrorCode(err) != "session_unverified" {
		t.Fatalf("got %v, want session_unverified", err)
	}

	if len(env.chain.requests) != 0 {
		t.Fatal("an unverified session must not sign")
	}

	env.chain.mu.Lock()
	env.chain.queryErr = nil
	env.chain.mu.Unlock()

	if _, err := env.call(t, "send_transaction", map[string]any{"messages": []any{sendMsg()}}); err != nil {
		t.Fatalf("a session confirmed later should sign: %v", err)
	}
}

func TestCreateSessionDestroysKeyWhenRejected(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.bridge.errs[bridge.MethodCreateSession] = &bridge.Error{Code: bridge.CodeRejected, Message: "no"}

	_, err := env.call(t, "create_session", map[string]any{"allow_paths": []any{"bank/send"}})
	if toolErrorCode(err) != "user_rejected" {
		t.Fatalf("got %v, want user_rejected", err)
	}

	records, err := env.store.List()
	if err != nil || len(records) != 0 {
		t.Fatalf("nothing should be stored, got %+v %v", records, err)
	}
}

func TestSendTransactionSignsMultipleMessagesWithSession(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	putSession(t, env, "vm/exec:gno.land/r/other")
	address := putSession(t, env, "vm/exec:gno.land/r/demo", "bank/send")

	res, err := env.call(t, "send_transaction", map[string]any{
		"messages": []any{callMsg("gno.land/r/demo/counter"), sendMsg()},
		"memo":     "hi",
	})
	if err != nil {
		t.Fatal(err)
	}

	req := env.chain.requests[0]
	if req.Signer.Address() != address || req.Mode != chain.Broadcast || req.Memo != "hi" {
		t.Fatalf("unexpected request %+v", req)
	}

	msgs := env.chain.built[0]
	call, isCall := msgs[0].(vm.MsgCall)
	send, isSend := msgs[1].(bank.MsgSend)

	if !isCall || !isSend || call.Caller.String() != testMaster || send.FromAddress.String() != testMaster {
		t.Fatalf("unexpected messages %#v", msgs)
	}

	if res.StructuredContent["signer"] != signerSession || res.StructuredContent["tx_hash"] != "txhash" {
		t.Fatalf("unexpected result %+v", res.StructuredContent)
	}
}

func TestSendTransactionNeedsCoveringSession(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	putSession(t, env, "vm/exec:gno.land/r/demo")

	_, err := env.call(t, "send_transaction", map[string]any{
		"messages": []any{callMsg("gno.land/r/demo_evil"), sendMsg()},
	})

	var te *server.ToolError
	if !errors.As(err, &te) || te.Code != "session_required" {
		t.Fatalf("got %v", err)
	}

	want := []string{"vm/exec:gno.land/r/demo_evil", "bank/send"}
	if got, ok := te.Extra["required_allow_paths"].([]string); !ok || strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("got %v", te.Extra)
	}
}

func TestSendTransactionRefusesAddPackageWithSession(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	putSession(t, env, "vm/exec")

	_, err := env.call(t, "send_transaction", map[string]any{
		"messages": []any{map[string]any{"type": msgAddPkg, "value": map[string]any{"package": map[string]any{}}}},
	})
	if toolErrorCode(err) != "wallet_signature_required" {
		t.Fatalf("got %v", err)
	}
}

func TestSendTransactionRefusesForeignSigner(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	putSession(t, env, "bank/send")

	msg := sendMsg()
	msg["value"].(map[string]any)["from_address"] = testRecipient

	_, err := env.call(t, "send_transaction", map[string]any{"messages": []any{msg}})
	if toolErrorCode(err) != "invalid_argument" {
		t.Fatalf("got %v", err)
	}
}

func TestSendTransactionWithWallet(t *testing.T) {
	t.Parallel()

	env := newEnv(t)

	addPkg := map[string]any{"type": msgAddPkg, "value": map[string]any{
		"package": map[string]any{"name": "foo", "path": "gno.land/p/demo/foo", "files": []any{}},
	}}

	res, err := env.call(t, "send_transaction", map[string]any{
		"messages": []any{addPkg, sendMsg()},
		"signer":   "wallet",
		"gas_fee":  "2000ugnot",
	})
	if err != nil {
		t.Fatal(err)
	}

	var sent bridge.TransactionParams
	if decodeErr := json.Unmarshal(env.bridge.params[bridge.MethodSendTransaction], &sent); decodeErr != nil {
		t.Fatal(decodeErr)
	}

	if len(sent.Messages) != 2 || sent.GasFee != 2000 || sent.AgentName != "claude-code" {
		t.Fatalf("unexpected params %+v", sent)
	}

	if len(env.chain.requests) != 0 || res.StructuredContent["tx_hash"] != "wallethash" {
		t.Fatalf("wallet signing must not use a session: %+v", res.StructuredContent)
	}
}

func TestSignTransactionWithSession(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	putSession(t, env, "bank/send")

	res, err := env.call(t, "sign_transaction", map[string]any{"messages": []any{sendMsg()}})
	if err != nil {
		t.Fatal(err)
	}

	if env.chain.requests[0].Mode != chain.SignOnly ||
		res.StructuredContent["signed_tx"] != base64.StdEncoding.EncodeToString([]byte("signed")) {
		t.Fatalf("unexpected %+v", res.StructuredContent)
	}
}

func TestWalletRequestsBlockedByUserSetting(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.bridge.errs[bridge.MethodSendTransaction] = &bridge.Error{Code: "master_requests_disabled", Message: "off"}

	_, err := env.call(t, "send_transaction", map[string]any{"messages": []any{sendMsg()}, "signer": "wallet"})
	if toolErrorCode(err) != "master_requests_disabled" {
		t.Fatalf("got %v", err)
	}
}

func TestGetStatusReportsMasterRequestSetting(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.bridge.status.MasterRequestsAllowed = true

	res, err := env.call(t, "get_status", nil)
	if err != nil {
		t.Fatal(err)
	}

	if res.StructuredContent["master_requests_allowed"] != true {
		t.Fatalf("got %+v", res.StructuredContent)
	}
}

func TestSignTransactionWithWallet(t *testing.T) {
	t.Parallel()

	env := newEnv(t)

	res, err := env.call(t, "sign_transaction", map[string]any{"messages": []any{sendMsg()}, "signer": "wallet"})
	if err != nil {
		t.Fatal(err)
	}

	if res.StructuredContent["signed_tx"] != "c2lnbmVk" {
		t.Fatalf("unexpected %+v", res.StructuredContent)
	}
}

func TestSendTransactionReportsLostKey(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	address := putSession(t, env, "bank/send")
	env.keys.Destroy(address)

	_, err := env.call(t, "send_transaction", map[string]any{"messages": []any{sendMsg()}, "session_address": address})
	if toolErrorCode(err) != "session_key_lost" {
		t.Fatalf("got %v", err)
	}
}

func TestRevokeSessionDestroysKeyAfterApproval(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	address := putSession(t, env, "vm/exec")
	key, _ := env.keys.Get(address)

	if _, err := env.call(t, "revoke_session", map[string]any{"session_address": address}); err != nil {
		t.Fatal(err)
	}

	if _, err := key.Sign([]byte("x")); !errors.Is(err, sessionkey.ErrDestroyed) {
		t.Fatalf("revoked key must not sign, got %v", err)
	}

	if _, err := env.store.Get(address); !errors.Is(err, session.ErrNotFound) {
		t.Fatalf("record must be removed, got %v", err)
	}
}

func TestRevokeSessionKeepsKeyWhenRejected(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	address := putSession(t, env, "vm/exec")
	env.bridge.errs[bridge.MethodRevokeSession] = &bridge.Error{Code: bridge.CodeRejected, Message: "no"}

	_, err := env.call(t, "revoke_session", map[string]any{"session_address": address})
	if toolErrorCode(err) != "user_rejected" {
		t.Fatalf("got %v", err)
	}

	if _, held := env.keys.Get(address); !held {
		t.Fatal("a still-active session key must be kept")
	}
}

func TestGetSessionsRefreshMarksMissingSessionsRevoked(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	address := putSession(t, env, "vm/exec")
	env.chain.missing[address] = true

	if _, err := env.call(t, "get_sessions", map[string]any{"refresh": true}); err != nil {
		t.Fatal(err)
	}

	record, err := env.store.Get(address)
	if err != nil || record.Status != session.StatusRevoked {
		t.Fatalf("got %+v %v", record, err)
	}
}

func TestTxErrorMapsSpendLimit(t *testing.T) {
	t.Parallel()

	err := txError(&chain.SpendError{Outflow: "10ugnot", Limit: "5ugnot", Used: "0ugnot"})
	if toolErrorCode(err) != "session_spend_limit" {
		t.Fatalf("got %v", err)
	}
}

func TestAllToolsPublish(t *testing.T) {
	t.Parallel()

	registry := server.NewRegistry()
	Register(registry, &Deps{
		Bridge: &fakeBridge{},
		Chain:  &fakeChain{},
		Host:   &fakeHost{},
		Keys:   sessionkey.NewKeyring(),
		Store:  session.NewStore(t.TempDir()),
	})

	srv := mcp.NewServer(&mcp.Implementation{Name: "t"}, nil)
	if err := registry.Publish(srv, slog.New(slog.DiscardHandler)); err != nil {
		t.Fatal(err)
	}

	names := make([]string, 0, len(registry.All()))
	for _, tool := range registry.All() {
		names = append(names, tool.Name)
	}

	want := "connect_wallet,create_session,get_sessions,get_status,revoke_session,send_transaction,sign_transaction"
	if strings.Join(names, ",") != want {
		t.Fatalf("got %v", names)
	}
}

func TestGetStatusHidesLockStateUntilConnected(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.bridge.status = bridge.Status{HasWallet: true, Locked: true}

	res, err := env.call(t, "get_status", nil)
	if err != nil {
		t.Fatal(err)
	}

	if res.StructuredContent["state"] != stateNotConnected {
		t.Fatalf("got state %v, want %s", res.StructuredContent["state"], stateNotConnected)
	}

	for _, field := range []string{"locked", "master_requests_allowed", "max_spend_limit"} {
		if _, ok := res.StructuredContent[field]; ok {
			t.Errorf("%s reported before the agent is connected", field)
		}
	}
}

func TestCreateSessionDefaultsWithinUserMaximum(t *testing.T) {
	t.Parallel()

	cases := []struct{ maximum, want string }{
		{"", config.DefaultSpendLimit},
		{"1000000ugnot", "1000000ugnot"},
		{"90000000ugnot", config.DefaultSpendLimit},
	}

	for _, c := range cases {
		env := newEnv(t)
		env.bridge.status.MaxSpendLimit = c.maximum

		if _, err := env.call(t, "create_session", map[string]any{"allow_paths": []any{"bank/send"}}); err != nil {
			t.Fatal(err)
		}

		var sent bridge.CreateSessionParams
		if err := json.Unmarshal(env.bridge.params[bridge.MethodCreateSession], &sent); err != nil {
			t.Fatal(err)
		}

		if sent.SpendLimit != c.want {
			t.Errorf("maximum %q: got spend_limit %q, want %q", c.maximum, sent.SpendLimit, c.want)
		}
	}
}

func TestCreateSessionRejectsMalformedSpendLimit(t *testing.T) {
	t.Parallel()

	for _, spendLimit := range []string{"100xugnot", "1ugnot,1foo", "0ugnot", "5foo"} {
		env := newEnv(t)

		_, err := env.call(t, "create_session", map[string]any{
			"allow_paths": []any{"bank/send"},
			"spend_limit": spendLimit,
		})
		if toolErrorCode(err) != "invalid_argument" {
			t.Errorf("%q: got %v, want invalid_argument", spendLimit, err)
		}

		if _, called := env.bridge.params[bridge.MethodCreateSession]; called {
			t.Errorf("%q: reached Adena", spendLimit)
		}
	}
}

func TestCreateSessionRecordsTheAgent(t *testing.T) {
	t.Parallel()

	env := newEnv(t)

	if _, err := env.call(t, "create_session", map[string]any{"allow_paths": []any{"bank/send"}}); err != nil {
		t.Fatal(err)
	}

	records, err := env.store.List()
	if err != nil || len(records) != 1 || records[0].AgentName != testAgent {
		t.Fatalf("got %+v %v", records, err)
	}
}

func TestSessionsOfAnotherAgentAreInvisible(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	address := putSession(t, env, "bank/send")

	record, err := env.store.Get(address)
	if err != nil {
		t.Fatal(err)
	}

	record.AgentName = "cursor"
	if putErr := env.store.Put(record); putErr != nil {
		t.Fatal(putErr)
	}

	_, sendErr := env.call(t, "send_transaction", map[string]any{"messages": []any{sendMsg()}})
	if toolErrorCode(sendErr) != "session_required" {
		t.Fatalf("send: got %v, want session_required", sendErr)
	}

	_, revokeErr := env.call(t, "revoke_session", map[string]any{"session_address": address})
	if toolErrorCode(revokeErr) != "session_unknown" {
		t.Fatalf("revoke: got %v, want session_unknown", revokeErr)
	}

	res, err := env.call(t, "get_sessions", nil)
	if err != nil {
		t.Fatal(err)
	}

	if sessions, _ := res.StructuredContent["sessions"].([]map[string]any); len(sessions) != 0 {
		t.Fatalf("listed another agent's sessions: %+v", sessions)
	}
}

func TestApprovalTimeoutDoesNotSuggestBlindRetry(t *testing.T) {
	t.Parallel()

	for _, err := range []error{context.DeadlineExceeded, &bridge.Error{Code: "approval_timeout", Message: "late"}} {
		var te *server.ToolError
		if !errors.As(bridgeError(err), &te) || te.Code != "approval_timeout" {
			t.Fatalf("got %v", bridgeError(err))
		}

		if strings.Contains(te.Message, "approve and retry") || !strings.Contains(te.Message, "did not go through") {
			t.Fatalf("message %q", te.Message)
		}
	}
}

func TestSessionAdminRequestsCarryTheExpectedContext(t *testing.T) {
	t.Parallel()

	env := newEnv(t)

	if _, err := env.call(t, "create_session", map[string]any{"allow_paths": []any{"bank/send"}}); err != nil {
		t.Fatal(err)
	}

	var created bridge.CreateSessionParams
	if err := json.Unmarshal(env.bridge.params[bridge.MethodCreateSession], &created); err != nil {
		t.Fatal(err)
	}

	if created.MasterAddress != testMaster || created.ChainID != "dev" {
		t.Fatalf("create carries %+v", created)
	}

	address := putSession(t, env, "bank/send")

	record, err := env.store.Get(address)
	if err != nil {
		t.Fatal(err)
	}

	record.ChainID = "other-chain"
	if putErr := env.store.Put(record); putErr != nil {
		t.Fatal(putErr)
	}

	env.bridge.sessionResult = &bridge.SessionTxResult{
		MasterAddress: testMaster, ChainID: "other-chain", RPCURL: "https://rpc", Height: json.RawMessage(`12`),
	}

	if _, callErr := env.call(t, "revoke_session", map[string]any{"session_address": address}); callErr != nil {
		t.Fatal(callErr)
	}

	var revoked bridge.RevokeSessionParams
	if decodeErr := json.Unmarshal(env.bridge.params[bridge.MethodRevokeSession], &revoked); decodeErr != nil {
		t.Fatal(decodeErr)
	}

	if revoked.MasterAddress != testMaster || revoked.ChainID != "other-chain" {
		t.Fatalf("revoke carries %+v", revoked)
	}
}

func TestRevokeKeepsKeyOnContextMismatch(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	address := putSession(t, env, "bank/send")
	env.bridge.errs[bridge.MethodRevokeSession] = &bridge.Error{Code: "context_mismatch", Message: "Adena is on chain b"}

	_, err := env.call(t, "revoke_session", map[string]any{"session_address": address})
	if toolErrorCode(err) != "context_mismatch" {
		t.Fatalf("got %v", err)
	}

	if _, held := env.keys.Get(address); !held {
		t.Fatal("the key of a session that was not revoked must be kept")
	}
}

func TestCreateSessionStoresTheNetworkThatAuthorizedIt(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.bridge.sessionResult = &bridge.SessionTxResult{
		TxHash: "hash", MasterAddress: testMaster, ChainID: "new-chain", RPCURL: "https://new-rpc",
		Height: json.RawMessage(`"3"`),
	}
	env.chain.network = "new-chain"

	if _, err := env.call(t, "create_session", map[string]any{"allow_paths": []any{"bank/send"}}); err != nil {
		t.Fatal(err)
	}

	records, err := env.store.List()
	if err != nil || len(records) != 1 {
		t.Fatalf("got %+v %v", records, err)
	}

	if records[0].ChainID != "new-chain" || records[0].RPCURL != "https://new-rpc" {
		t.Fatalf("stored %s at %s, want the authorizing network", records[0].ChainID, records[0].RPCURL)
	}
}

func TestRevokeKeepsKeyUnlessConfirmedOnTheSessionNetwork(t *testing.T) {
	t.Parallel()

	cases := map[string]bridge.SessionTxResult{
		"not committed": {MasterAddress: testMaster, ChainID: "dev"},
		"other chain":   {MasterAddress: testMaster, ChainID: "b", Height: json.RawMessage(`5`)},
		"other master":  {MasterAddress: testRecipient, ChainID: "dev", Height: json.RawMessage(`5`)},
	}

	for name, result := range cases {
		env := newEnv(t)
		address := putSession(t, env, "bank/send")
		env.bridge.sessionResult = &result

		_, err := env.call(t, "revoke_session", map[string]any{"session_address": address})
		if toolErrorCode(err) != "revoke_unconfirmed" {
			t.Fatalf("%s: got %v, want revoke_unconfirmed", name, err)
		}

		if _, held := env.keys.Get(address); !held {
			t.Fatalf("%s: the key was destroyed", name)
		}

		if _, err := env.store.Get(address); err != nil {
			t.Fatalf("%s: the record was removed: %v", name, err)
		}
	}
}

func TestConnectWalletKeepsTheTokenAndHidesIt(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.bridge.status.Connected = false

	res, err := env.call(t, "connect_wallet", nil)
	if err != nil {
		t.Fatal(err)
	}

	if env.bridge.token != "secret" {
		t.Fatalf("token not kept: %q", env.bridge.token)
	}

	if got := env.deps.connected.get(); got != testMaster {
		t.Fatalf("connected account %q, want %q", got, testMaster)
	}

	data, err := json.Marshal(res.StructuredContent)
	if err != nil {
		t.Fatal(err)
	}

	if strings.Contains(string(data), "secret") || strings.Contains(res.Text, "secret") {
		t.Fatalf("the token reached the agent: %s %s", data, res.Text)
	}
}

func TestExtensionGoneReportsAnUnknownOutcome(t *testing.T) {
	t.Parallel()

	var te *server.ToolError
	if !errors.As(bridgeError(&bridge.Error{Code: bridge.CodeExtensionGone, Message: "closed"}), &te) {
		t.Fatal("not a tool error")
	}

	if te.Code != bridge.CodeExtensionGone || !strings.Contains(te.Message, "outcome is unknown") {
		t.Fatalf("got %+v", te)
	}
}

func TestBuildSessionMsgCarriesRunMaxSend(t *testing.T) {
	master, err := crypto.AddressFromBech32(testMaster)
	if err != nil {
		t.Fatal(err)
	}

	run := func(maxSend string) json.RawMessage {
		return json.RawMessage(`{"package":{"files":[{"name":"main.gno","body":"package main"}]},"max_send":"` +
			maxSend + `"}`)
	}

	msg, err := buildSessionMsg(txMessage{typ: msgRun, value: run("100ugnot")}, master)
	if err != nil {
		t.Fatal(err)
	}

	got, ok := msg.(vm.MsgRun)
	if !ok {
		t.Fatalf("got %T, want vm.MsgRun", msg)
	}

	if want := std.NewCoins(std.NewCoin("ugnot", 100)); !got.MaxSend.IsEqual(want) {
		t.Fatalf("max_send = %s, want %s", got.MaxSend, want)
	}

	if _, err := buildSessionMsg(txMessage{typ: msgRun, value: run("bad")}, master); err == nil {
		t.Fatal("invalid max_send was accepted")
	}
}

func TestStatusReportsTheRegistrationWhenAdenaIsUnreachable(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.deps.Version = "0.2.0-qa.1796117400"
	env.host.registration = HostRegistration{
		Manifests: []HostManifest{
			{Path: "/chrome/xyz.onbloc.adena_agent.json", AllowedIDs: []string{"oefglhbffgfkcpboeackfgdagmlnihnh"}},
			{Path: "/brave/xyz.onbloc.adena_agent.json", Error: "permission denied"},
		},
		ConfiguredIDs: []string{"oefglhbffgfkcpboeackfgdagmlnihnh", "abcdefghijklmnopabcdefghijklmnop"},
	}
	env.bridge.errs[bridge.MethodGetStatus] = &bridge.Error{Code: bridge.CodeHostUnavailable, Message: "down"}

	res, err := env.call(t, "get_status", nil)
	if err != nil {
		t.Fatal(err)
	}

	for _, want := range []string{
		"/chrome/xyz.onbloc.adena_agent.json",
		"oefglhbffgfkcpboeackfgdagmlnihnh",
		"npx -y @adena-wallet/mcp@qa setup --extension-id <extension id>",
		"Continue setup",
		"could not be read (permission denied)",
		"does not yet allow every saved id",
	} {
		if !strings.Contains(res.Text, want) {
			t.Errorf("missing %q in %q", want, res.Text)
		}
	}

	if manifests, ok := res.StructuredContent["host_manifests"].([]HostManifest); !ok || len(manifests) != 2 {
		t.Fatalf("host_manifests: %v", res.StructuredContent["host_manifests"])
	}
}

func TestStatusComparesEachManifestWithItsOwnBrowserFamily(t *testing.T) {
	t.Parallel()

	const (
		storeChrome  = "oefglhbffgfkcpboeackfgdagmlnihnh"
		storeFirefox = "adena-wallet@onbloc.xyz"
		devChrome    = "abcdefghijklmnopabcdefghijklmnop"
	)

	cases := []struct {
		name      string
		manifests []HostManifest
		stale     bool
	}{
		{
			name: "complete Chromium and Firefox manifests",
			manifests: []HostManifest{
				{Path: "/chrome", AllowedIDs: []string{storeChrome, devChrome}},
				{Path: "/firefox", AllowedIDs: []string{storeFirefox}, Firefox: true},
			},
		},
		{
			name:      "a Chromium manifest without a saved Chromium id",
			manifests: []HostManifest{{Path: "/chrome", AllowedIDs: []string{storeChrome}}},
			stale:     true,
		},
	}

	for _, c := range cases {
		env := newEnv(t)
		env.host.registration = HostRegistration{
			Manifests:     c.manifests,
			ConfiguredIDs: []string{storeChrome, devChrome, storeFirefox},
		}
		env.bridge.errs[bridge.MethodGetStatus] = &bridge.Error{Code: bridge.CodeHostUnavailable, Message: "down"}

		res, err := env.call(t, "get_status", nil)
		if err != nil {
			t.Fatal(err)
		}

		if got := strings.Contains(res.Text, "does not yet allow every saved id"); got != c.stale {
			t.Errorf("%s: stale warning %v, want %v", c.name, got, c.stale)
		}
	}
}

func TestReadTimeoutsAreSafeToRetry(t *testing.T) {
	t.Parallel()

	timeout := fmt.Errorf("call: %w", context.DeadlineExceeded)

	for _, c := range []struct {
		setup func(*testEnv)
		args  map[string]any
		tool  string
	}{
		{tool: "get_status", setup: func(e *testEnv) { e.bridge.errs[bridge.MethodGetStatus] = timeout }},
		{tool: "connect_wallet", setup: func(e *testEnv) { e.bridge.errs[bridge.MethodGetStatus] = timeout }},
		{tool: "get_status", setup: func(e *testEnv) { e.bridge.errs[bridge.MethodGetAccount] = timeout }},
		{
			tool:  "create_session",
			args:  map[string]any{"allow_paths": []any{"bank/send"}},
			setup: func(e *testEnv) { e.bridge.errs[bridge.MethodGetAccount] = timeout },
		},
		{
			// The check before each session signature.
			tool: "send_transaction",
			args: map[string]any{"messages": []any{sendMsg()}},
			setup: func(e *testEnv) {
				putSession(t, e, "bank/send")
				e.bridge.errs[bridge.MethodGetStatus] = timeout
			},
		},
	} {
		env := newEnv(t)
		c.setup(env)

		_, err := env.call(t, c.tool, c.args)

		var te *server.ToolError
		if !errors.As(err, &te) || te.Code != codeAdenaTimeout || !strings.Contains(te.Message, "safe to call again") {
			t.Fatalf("%s: got %v, want %s", c.tool, err, codeAdenaTimeout)
		}
	}

	env := newEnv(t)
	env.bridge.errs[bridge.MethodGetStatus] = &bridge.Error{Code: bridge.CodeExtensionGone, Message: "closed"}

	_, err := env.call(t, "get_status", nil)
	if toolErrorCode(err) != bridge.CodeExtensionGone || !strings.Contains(err.Error(), "safe to call again") {
		t.Fatalf("a dropped read must say it is safe to retry: %v", err)
	}
}

func TestApprovalRequestsKeepTheApprovalTimeout(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	env.bridge.errs[bridge.MethodCreateSession] = context.DeadlineExceeded

	_, err := env.call(t, "create_session", map[string]any{"allow_paths": []any{"bank/send"}})
	if toolErrorCode(err) != codeApprovalTimeout {
		t.Fatalf("got %v, want %s", err, codeApprovalTimeout)
	}
}
