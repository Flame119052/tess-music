//go:build windows

package main

import (
	"fmt"
	"os"

	"github.com/spicetify/cli/src/cmd"
)

// `tess-patcher recover-apps <Apps>` runs before anything else in the program: before settings are read, folders are
// migrated or Spotify is looked for, any of which would fail while Apps is missing. A file of its own keeps the macOS
// build unchanged; Go initialises a package's files in name order, so this comes before spicetify.go.
func init() {
	if len(os.Args) != 3 || os.Args[1] != "recover-apps" {
		return
	}
	if err := cmd.RecoverApps(os.Args[2]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	os.Exit(0)
}
