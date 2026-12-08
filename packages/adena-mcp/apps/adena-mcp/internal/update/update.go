// Package update tells whether a newer adena-mcp is published on npm for the
// channel the running build came from.
package update

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/onbloc/adena-wallet/packages/adena-mcp/apps/adena-mcp/internal/semver"
)

const (
	// DistTagsURL lists the npm dist-tags of the package.
	DistTagsURL = "https://registry.npmjs.org/-/package/@adena-wallet%2Fmcp/dist-tags"
	// DisableEnv=1 turns the check off.
	DisableEnv = "ADENA_MCP_NO_UPDATE_CHECK"

	fetchTimeout = 3 * time.Second
	releaseTTL   = time.Hour
	maxBody      = 64 << 10

	releaseChannel = "latest"
)

// Notice describes a newer published build.
type Notice struct {
	Current string `json:"current"`
	Latest  string `json:"latest"`
	Channel string `json:"channel"`
	Action  string `json:"action"`
}

// Checker compares the running version with its channel's dist-tag. qa and rc
// builds look the tag up on every check, so they always see the newest build;
// releases cache it for an hour.
type Checker struct {
	checkedAt time.Time
	Client    *http.Client
	Now       func() time.Time
	tags      map[string]string
	Current   string
	URL       string
	mu        sync.Mutex
}

// NewChecker returns a Checker for the running version, or nil when the check
// does not apply: development builds, or DisableEnv=1.
func NewChecker(current string) *Checker {
	if semver.Channel(current) == "" || os.Getenv(DisableEnv) == "1" {
		return nil
	}

	return &Checker{Current: current, URL: DistTagsURL, Client: &http.Client{Timeout: fetchTimeout}}
}

// Check returns a notice when the channel's dist-tag is newer than the running
// build, and nil otherwise, including when the registry cannot be reached.
func (c *Checker) Check(ctx context.Context) *Notice {
	if c == nil {
		return nil
	}

	channel := semver.Channel(c.Current)

	latest := c.distTags(ctx, channel != releaseChannel)[channel]
	if latest == "" || !semver.Newer(latest, c.Current) {
		return nil
	}

	return &Notice{Current: c.Current, Latest: latest, Channel: channel, Action: action(channel, latest)}
}

func action(channel, latest string) string {
	if channel == releaseChannel {
		return fmt.Sprintf("Adena MCP %s is available. Ask the user to run "+
			"`npx -y @adena-wallet/mcp@latest setup --force` (or update the adena plugin if it came from a "+
			"plugin marketplace) and restart the AI client.", latest)
	}

	return fmt.Sprintf("A newer %s build, %s, is published. Ask the user to restart the AI client; it "+
		"starts @adena-wallet/mcp@%s, which also upgrades the agent host.", channel, latest, channel)
}

func (c *Checker) distTags(ctx context.Context, fresh bool) map[string]string {
	c.mu.Lock()
	defer c.mu.Unlock()

	now := c.now()
	if !fresh && c.tags != nil && now.Sub(c.checkedAt) < releaseTTL {
		return c.tags
	}

	tags, err := c.fetch(ctx)
	if err != nil {
		// Keep the last answer; a failure is retried on the next check.
		return c.tags
	}

	c.tags, c.checkedAt = tags, now

	return tags
}

func (c *Checker) fetch(ctx context.Context) (map[string]string, error) {
	ctx, cancel := context.WithTimeout(ctx, fetchTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.URL, http.NoBody)
	if err != nil {
		return nil, err
	}

	req.Header.Set("Accept", "application/json")

	client := c.Client
	if client == nil {
		client = http.DefaultClient
	}

	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("npm registry: %s", resp.Status)
	}

	var tags map[string]string
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxBody)).Decode(&tags); err != nil {
		return nil, err
	}

	return tags, nil
}

func (c *Checker) now() time.Time {
	if c.Now != nil {
		return c.Now()
	}

	return time.Now()
}
