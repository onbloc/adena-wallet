// Temporary diagnostics; not for merge.
package main

import (
	"fmt"
	"os"
	"path/filepath"

	"golang.org/x/sys/windows"

	"github.com/onbloc/adena-wallet/packages/mcp/apps/adena-mcp/internal/hardening"
	"github.com/onbloc/adena-wallet/packages/mcp/pkg/agentpath"
)

func main() {
	mode, base := os.Args[1], os.Args[2]
	if mode == "protected" {
		if code, handled := hardening.RunProtected(); handled {
			os.Exit(code)
		}
		r := hardening.Apply()
		fmt.Printf("[%s] report full=%t problems=%q\n", mode, r.Full(), r.Problems)
	}
	p := func(name string, err error) { fmt.Printf("[%s] %-28s %v\n", mode, name, err) }

	fmt.Printf("[%s] elevated=%t\n", mode, windows.GetCurrentProcessToken().IsElevated())
	for name, mask := range map[string]uint32{"TOKEN_QUERY": windows.TOKEN_QUERY, "TOKEN_READ": windows.TOKEN_READ, "TOKEN_DUPLICATE": windows.TOKEN_DUPLICATE} {
		var t windows.Token
		p("OpenProcessToken "+name, windows.OpenProcessToken(windows.CurrentProcess(), mask, &t))
	}
	r, w, err := os.Pipe()
	p("os.Pipe", err)
	_, _ = r, w

	dir := filepath.Join(base, fmt.Sprintf("home %s %d", mode, os.Getpid()))
	p("EnsureDir", agentpath.EnsureDir(dir))
	p("EnsureDir again", agentpath.EnsureDir(dir))

	// Candidates on another fresh directory.
	d2 := dir + " raw"
	p("MkdirAll", os.MkdirAll(d2, 0o700))
	u, _ := windows.GetCurrentProcessToken().GetTokenUser()
	sd, err := windows.SecurityDescriptorFromString("D:P(A;OICI;FA;;;" + u.User.Sid.String() + ")(A;OICI;FA;;;SY)")
	p("sddl", err)
	n, _ := windows.UTF16PtrFromString(d2)
	h, err := windows.CreateFile(n, windows.WRITE_DAC|windows.READ_CONTROL, 7, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	p("open WRITE_DAC", err)
	acl, _, _ := sd.DACL()
	info := windows.SECURITY_INFORMATION(windows.DACL_SECURITY_INFORMATION | windows.PROTECTED_DACL_SECURITY_INFORMATION)
	p("SetSecurityInfo", windows.SetSecurityInfo(h, windows.SE_FILE_OBJECT, info, nil, nil, acl, nil))
	p("SetKernelObjectSecurity", windows.SetKernelObjectSecurity(h, info, sd))
	p("write inside", os.WriteFile(filepath.Join(d2, "x"), []byte("x"), 0o600))
	after, err := windows.GetNamedSecurityInfo(d2, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	fmt.Printf("[%s] dacl %v %v\n", mode, after, err)
}
