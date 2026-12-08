package tools

import (
	"testing"
	"time"

	"github.com/onbloc/adena-wallet/packages/adena-mcp/pkg/bridge"
)

func TestSessionSigningPausesWhenTheAgentIsDisconnected(t *testing.T) {
	t.Parallel()

	cases := []struct {
		setup func(*testEnv)
		name  string
		want  string
	}{
		{
			name:  "connection turned off or agent removed",
			setup: func(e *testEnv) { e.bridge.status.Connected = false },
			want:  "not_connected",
		},
		{
			name:  "connected to another account since",
			setup: func(e *testEnv) { e.deps.connected.bind(e.bridge, "other", "g1otheraccount") },
			want:  "not_connected",
		},
		{
			name: "Adena not running",
			setup: func(e *testEnv) {
				e.bridge.errs[bridge.MethodGetStatus] = &bridge.Error{Code: bridge.CodeHostUnavailable, Message: "down"}
			},
			want: "adena_unreachable",
		},
	}

	for _, c := range cases {
		for _, tool := range []string{"send_transaction", "sign_transaction"} {
			env := newEnv(t)
			putSession(t, env, "bank/send")
			c.setup(env)

			_, err := env.call(t, tool, map[string]any{"messages": []any{sendMsg()}})
			if toolErrorCode(err) != c.want {
				t.Fatalf("%s, %s: got %v, want %s", c.name, tool, err, c.want)
			}

			if len(env.chain.requests) != 0 {
				t.Fatalf("%s, %s: the session key must not sign", c.name, tool)
			}
		}
	}
}

func TestSessionSigningWorksWhileTheWalletIsLocked(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	putSession(t, env, "bank/send")
	env.bridge.status.Locked = true

	if _, err := env.call(t, "send_transaction", map[string]any{"messages": []any{sendMsg()}}); err != nil {
		t.Fatal(err)
	}

	if len(env.chain.requests) != 1 {
		t.Fatal("a connected agent signs with its session even while Adena is locked")
	}
}

const tokenA = "token-a"

func TestTheTokenCannotChangeDuringAStatusCheck(t *testing.T) {
	t.Parallel()

	b := &fakeBridge{}

	var c connection

	c.bind(b, tokenA, "g1a")

	started, release := make(chan struct{}), make(chan struct{})
	seen := make(chan string, 1)

	go func() {
		//nolint:errcheck // the callback returns nil
		c.whileBound(func(string) error {
			close(started)
			<-release

			b.mu.Lock()
			seen <- b.token
			b.mu.Unlock()

			return nil
		})
	}()

	<-started

	rebound := make(chan struct{})

	go func() {
		c.bind(b, "token-b", "g1b")
		close(rebound)
	}()

	select {
	case <-rebound:
		t.Fatal("the token changed while a status check was running")
	case <-time.After(50 * time.Millisecond):
	}

	close(release)

	if got := <-seen; got != tokenA {
		t.Fatalf("the check ran with %q", got)
	}

	<-rebound

	if c.get() != "g1b" {
		t.Fatal("bind did not complete")
	}
}

func TestConnectWaitsForASessionStatusCheck(t *testing.T) {
	t.Parallel()

	env := newEnv(t)
	putSession(t, env, "bank/send")
	env.bridge.token = tokenA
	env.bridge.statusGate = newCallGate()

	sent := make(chan error, 1)

	go func() {
		_, err := env.call(t, "send_transaction", map[string]any{"messages": []any{sendMsg()}})
		sent <- err
	}()

	<-env.bridge.statusGate.entered

	connected := make(chan struct{})

	go func() {
		env.deps.connected.bind(env.bridge, "token-b", "g1otheraccount")
		close(connected)
	}()

	select {
	case <-connected:
		t.Fatal("the token changed while a session's status check was running")
	case <-time.After(50 * time.Millisecond):
	}

	close(env.bridge.statusGate.release)

	if got := <-env.bridge.statusGate.token; got != tokenA {
		t.Fatalf("the status check carried %q", got)
	}

	if err := <-sent; err != nil {
		t.Fatal(err)
	}

	<-connected
}
