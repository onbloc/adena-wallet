package update

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func registry(t *testing.T, tags *atomic.Value, hits *atomic.Int32) *httptest.Server {
	t.Helper()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		fmt.Fprint(w, tags.Load().(string))
	}))
	t.Cleanup(srv.Close)

	return srv
}

func checker(url, current string, now *time.Time) *Checker {
	return &Checker{Current: current, URL: url, Now: func() time.Time { return *now }}
}

func TestReleaseSeesANewerReleaseAndCachesIt(t *testing.T) {
	t.Parallel()

	var tags atomic.Value

	tags.Store(`{"latest":"0.3.0","qa":"0.3.1-qa.1796200000"}`)

	var hits atomic.Int32

	srv := registry(t, &tags, &hits)
	now := time.Unix(1796200000, 0)
	c := checker(srv.URL, "0.2.0", &now)

	n := c.Check(context.Background())
	if n == nil || n.Latest != "0.3.0" || n.Channel != releaseChannel || !strings.Contains(n.Action, "setup --force") {
		t.Fatalf("notice = %+v", n)
	}

	tags.Store(`{"latest":"0.4.0"}`)

	if n := c.Check(context.Background()); n.Latest != "0.3.0" || hits.Load() != 1 {
		t.Fatalf("within the hour the cached tags must be used: %+v, hits %d", n, hits.Load())
	}

	now = now.Add(time.Hour)

	if n := c.Check(context.Background()); n.Latest != "0.4.0" {
		t.Fatalf("after an hour the tags must be fetched again: %+v", n)
	}
}

func TestChannelBuildsAlwaysSeeTheNewestBuild(t *testing.T) {
	t.Parallel()

	var tags atomic.Value

	tags.Store(`{"latest":"0.3.0","qa":"0.3.1-qa.1796200000","rc":"0.4.0-rc.1796000000"}`)

	var hits atomic.Int32

	srv := registry(t, &tags, &hits)
	now := time.Unix(1796200000, 0)
	c := checker(srv.URL, "0.3.1-qa.1796200000", &now)

	if n := c.Check(context.Background()); n != nil {
		t.Fatalf("a build that is its channel's newest must not get a notice: %+v", n)
	}

	tags.Store(`{"latest":"0.3.0","qa":"0.3.1-qa.1796200300"}`)

	n := c.Check(context.Background())
	if n == nil || n.Latest != "0.3.1-qa.1796200300" || n.Channel != "qa" || !strings.Contains(n.Action, "restart") {
		t.Fatalf("notice = %+v", n)
	}

	if hits.Load() != 2 {
		t.Fatalf("qa must look the tag up on every check, hits %d", hits.Load())
	}
}

func TestNoNoticeWithoutANewerBuild(t *testing.T) {
	t.Parallel()

	var tags atomic.Value

	tags.Store(`{"latest":"0.2.0","rc":"0.2.0-rc.1"}`)

	var hits atomic.Int32

	srv := registry(t, &tags, &hits)
	now := time.Unix(1796200000, 0)

	for _, current := range []string{"0.2.0", "0.3.0", "0.3.0-rc.1796200000"} {
		if n := checker(srv.URL, current, &now).Check(context.Background()); n != nil {
			t.Errorf("%s: unexpected notice %+v", current, n)
		}
	}
}

func TestRegistryFailureKeepsTheLastAnswer(t *testing.T) {
	t.Parallel()

	fail := atomic.Bool{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if fail.Load() {
			http.Error(w, "down", http.StatusBadGateway)

			return
		}

		fmt.Fprint(w, `{"rc":"0.3.0-rc.1796200300"}`)
	}))
	t.Cleanup(srv.Close)

	now := time.Unix(1796200000, 0)
	c := checker(srv.URL, "0.3.0-rc.1796200000", &now)

	if c.Check(context.Background()) == nil {
		t.Fatal("expected a notice")
	}

	fail.Store(true)

	if c.Check(context.Background()) == nil {
		t.Fatal("a failed lookup must keep the last answer")
	}

	if n := checker(srv.URL, "0.3.0-rc.1796200000", &now).Check(context.Background()); n != nil {
		t.Fatalf("no answer yet must mean no notice: %+v", n)
	}
}

func TestNewCheckerSkipsDevelopmentBuilds(t *testing.T) {
	if NewChecker("dev") != nil || NewChecker("0.1.0-3-gabc123") != nil {
		t.Fatal("development builds must not check")
	}

	t.Setenv(DisableEnv, "1")

	if NewChecker("0.2.0") != nil {
		t.Fatal("the check must honor " + DisableEnv)
	}

	var c *Checker
	if c.Check(context.Background()) != nil {
		t.Fatal("a nil checker reports nothing")
	}
}
