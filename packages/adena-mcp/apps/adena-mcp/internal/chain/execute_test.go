package chain

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gnolang/gno/gno.land/pkg/sdk/vm"
	"github.com/gnolang/gno/tm2/pkg/amino"
	abci "github.com/gnolang/gno/tm2/pkg/bft/abci/types"
	ctypes "github.com/gnolang/gno/tm2/pkg/bft/rpc/core/types"
	rpctypes "github.com/gnolang/gno/tm2/pkg/bft/rpc/lib/types"
	"github.com/gnolang/gno/tm2/pkg/crypto"
	"github.com/gnolang/gno/tm2/pkg/sdk/bank"
	"github.com/gnolang/gno/tm2/pkg/std"

	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/sessionkey"
)

// fakeNode answers the queries Execute makes and records every simulation.
type fakeNode struct {
	simulated []std.Tx
	// refuseFeeAbove fails simulations whose fee exceeds it, as a short balance would.
	refuseFeeAbove int64
	mu             sync.Mutex
}

func (n *fakeNode) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(r.Body)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)

		return
	}

	var req rpctypes.RPCRequest
	if err = json.Unmarshal(body, &req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)

		return
	}

	var params struct {
		Path   string `json:"path"`
		Height string `json:"height"`
		Data   []byte `json:"data"`
		Prove  bool   `json:"prove"`
	}

	if err = amino.UnmarshalJSON(req.Params, &params); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)

		return
	}

	var res abci.ResponseQuery

	switch {
	case params.Path == "auth/gasprice":
		res.Data = []byte(`{"gas":"1000","price":"1ugnot"}`)
	case strings.HasPrefix(params.Path, "auth/accounts/"):
		wire := struct {
			BaseSessionAccount std.BaseSessionAccount
		}{std.BaseSessionAccount{
			SpendLimit: std.NewCoins(std.NewCoin("ugnot", 1_000_000)),
			ExpiresAt:  time.Now().Add(time.Hour).Unix(),
		}}
		res.Data = amino.MustMarshalJSON(wire)
	case params.Path == simulatePath:
		var tx std.Tx
		if err = amino.Unmarshal(params.Data, &tx); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)

			return
		}

		n.mu.Lock()
		n.simulated = append(n.simulated, tx)
		n.mu.Unlock()

		deliver := abci.ResponseDeliverTx{}
		deliver.GasUsed = 50_000

		if n.refuseFeeAbove > 0 && tx.Fee.GasFee.Amount > n.refuseFeeAbove {
			deliver.Error = std.InsufficientFundsError{}
			deliver.Log = "insufficient funds"
		}

		res.Value = amino.MustMarshal(deliver)
	}

	response := rpctypes.NewRPCSuccessResponse(req.ID, &ctypes.ResultABCIQuery{Response: res})
	if err = json.NewEncoder(w).Encode(response); err != nil {
		panic(err)
	}
}

func executeAgainst(t *testing.T, node *fakeNode, mode Mode) (TxResult, *countingSigner, error) {
	t.Helper()

	send := func(m crypto.Address) std.Msg {
		return bank.MsgSend{FromAddress: m, ToAddress: crypto.Address{2}, Amount: std.NewCoins(std.NewCoin("ugnot", 1000))}
	}

	return executeMsg(t, node, mode, 0, send)
}

func executeMsg(
	t *testing.T,
	node *fakeNode,
	mode Mode,
	gasWanted int64,
	msg func(crypto.Address) std.Msg,
) (TxResult, *countingSigner, error) {
	t.Helper()

	server := httptest.NewServer(node)
	t.Cleanup(server.Close)

	key, err := sessionkey.Generate()
	if err != nil {
		t.Fatal(err)
	}

	master := crypto.Address{1}
	signer := &countingSigner{Key: key}

	result, err := NewClient().Execute(context.Background(), TxRequest{
		Signer: signer,
		Msgs: func(m crypto.Address) ([]std.Msg, error) {
			return []std.Msg{msg(m)}, nil
		},
		GasWanted:  gasWanted,
		RPCURL:     server.URL,
		ChainID:    "dev",
		Master:     master.String(),
		GasCeiling: 10_000_000,
		Mode:       mode,
	})

	return result, signer, err
}

func TestSimulateRechecksTheFinalFeeWithoutSigning(t *testing.T) {
	t.Parallel()

	node := &fakeNode{}

	result, signer, err := executeAgainst(t, node, Simulate)
	if err != nil {
		t.Fatal(err)
	}

	if signer.signs != 0 {
		t.Fatalf("a simulation signed %d time(s)", signer.signs)
	}

	if len(node.simulated) != 2 {
		t.Fatalf("simulated %d time(s), want the measurement and the final fee", len(node.simulated))
	}

	final := node.simulated[1]
	if final.Fee.GasFee.String() != result.GasFee || len(final.Signatures[0].Signature) != 0 {
		t.Fatalf("final simulation %+v does not match result %+v", final.Fee, result)
	}
}

func TestFinalFeeFailureStopsSimulationAndBroadcast(t *testing.T) {
	t.Parallel()

	for _, mode := range []Mode{Simulate, Broadcast} {
		node := &fakeNode{refuseFeeAbove: 1}

		_, signer, err := executeAgainst(t, node, mode)

		var txErr *TxError
		if !errors.As(err, &txErr) || txErr.Stage != "simulation" {
			t.Fatalf("mode %d: got %v, want a failed simulation", mode, err)
		}

		if signer.signs != 0 {
			t.Fatalf("mode %d: signed %d time(s) for a transaction that cannot succeed", mode, signer.signs)
		}
	}
}

func TestSignOnlyNeverSendsASignedRunToTheRPC(t *testing.T) {
	t.Parallel()

	run := func(m crypto.Address) std.Msg {
		files := []*std.MemFile{{Name: "run.gno", Body: "package main\n\nfunc main() {}\n"}}

		return vm.MsgRun{Caller: m, Package: &std.MemPackage{Name: "main", Files: files}}
	}

	node := &fakeNode{}

	_, signer, err := executeMsg(t, node, SignOnly, 0, run)
	if !errors.Is(err, ErrSimulationNeedsSignature) || signer.signs != 0 || len(node.simulated) != 0 {
		t.Fatalf("without gas_wanted: err %v, %d signature(s), %d simulation(s)", err, signer.signs, len(node.simulated))
	}

	result, signer, err := executeMsg(t, node, SignOnly, 200_000, run)
	if err != nil || len(result.SignedTx) == 0 || len(node.simulated) != 0 || signer.signs != 1 {
		t.Fatalf("with gas_wanted: err %v, %d simulation(s), %d signature(s)", err, len(node.simulated), signer.signs)
	}
}
