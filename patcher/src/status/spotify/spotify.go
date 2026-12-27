package spotifystatus

import (
	"log"
	"os"
	"path/filepath"
	"strings"

	"github.com/spicetify/cli/src/utils"
)

type status struct {
	state int
	apps  string
}

// Status .
type Status interface {
	IsBackupable() bool
	IsModdable() bool
	IsStock() bool
	IsMixed() bool
	IsApplied() bool
	IsInvalid() bool
}

const (
	// STOCK Spotify is in original state
	STOCK int = iota
	// INVALID Apps folder is empty
	INVALID
	// APPLIED Spotify is modified
	APPLIED
	// MIXED Spotify has modified files and stock files
	MIXED
)

// Get returns status of Spotify's Apps folder
func Get(appsFolder string) Status {
	fileList, err := os.ReadDir(appsFolder)
	if err != nil {
		log.Fatal(err)
	}

	// An archive Spicetify never unpacks sits beside the unpacked interface once applied. Counting it would read as
	// MIXED, which `backup` takes as leave to replace the good backup with those few files.
	unpacked := false
	for _, file := range fileList {
		if file.IsDir() && file.Name() == "xpui" {
			unpacked = true
		}
	}

	spaCount := 0
	dirCount := 0
	for _, file := range fileList {
		if file.IsDir() {
			dirCount++
		} else if strings.HasSuffix(file.Name(), ".spa") {
			if unpacked && file.Name() != "xpui.spa" && file.Name() != "login.spa" {
				continue
			}
			spaCount++
		}
	}

	cur := INVALID
	if spaCount > 0 && dirCount > 0 {
		cur = MIXED
	} else if spaCount > 0 {
		cur = STOCK
	} else if dirCount > 0 {
		cur = APPLIED
	}

	return status{
		state: cur,
		apps:  appsFolder}
}

// IsBackupable decides whether an existing backup may be replaced, so it asks for everything a restore needs: a whole
// xpui.spa, since any other archive beside an unpacked player would leave a backup Spotify cannot be restored from, and
// a whole login.spa whenever there is a sign-in app, packed or unpacked.
func (s status) IsBackupable() bool {
	if (s.state != STOCK && s.state != MIXED) || utils.CheckArchiveFile(filepath.Join(s.apps, "xpui.spa")) != nil {
		return false
	}
	signIn := filepath.Join(s.apps, "login.spa")
	_, packed := os.Lstat(signIn)
	_, unpacked := os.Lstat(filepath.Join(s.apps, "login"))
	if os.IsNotExist(packed) && os.IsNotExist(unpacked) {
		return true
	}
	return utils.CheckArchiveFile(signIn) == nil
}

func (s status) IsModdable() bool {
	return s.state == APPLIED || s.state == MIXED
}

func (s status) IsStock() bool {
	return s.state == STOCK
}

func (s status) IsMixed() bool {
	return s.state == MIXED
}

func (s status) IsApplied() bool {
	return s.state == APPLIED
}

func (s status) IsInvalid() bool {
	return s.state == INVALID
}
