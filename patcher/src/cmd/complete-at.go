//go:build unix

package cmd

import (
	"errors"
	"fmt"
	"io/fs"
	"os"

	"github.com/spicetify/cli/src/utils"
	"golang.org/x/sys/unix"
)

// folderAt reads a folder through the descriptor the swap holds, never following a link.
type folderAt int

func (d folderAt) Open(name string) (fs.File, error) {
	fd, err := unix.Openat(int(d), name, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		return nil, &fs.PathError{Op: "open", Path: name, Err: err}
	}
	return os.NewFile(uintptr(fd), name), nil
}

func archiveAt(fd int, name string) (found bool, broken error) {
	f, err := folderAt(fd).Open(name)
	if errors.Is(err, unix.ENOENT) {
		return false, nil
	}
	if err != nil {
		return true, err
	}
	defer f.Close()
	return true, utils.CheckArchive(f.(*os.File))
}

// signInAt reports whether the folder has Spotify's sign-in app, packed or unpacked, and what is wrong with it.
func signInAt(fd int) (found bool, broken error) {
	if found, broken = archiveAt(fd, "login.spa"); found {
		return found, broken
	}
	login, err := openDirAt(fd, "login")
	if errors.Is(err, unix.ENOENT) {
		return false, nil
	}
	if err != nil {
		return true, err
	}
	defer unix.Close(login)
	return true, utils.CheckApp(folderAt(login))
}

// Spotify cannot be signed in to without its sign-in app, so a folder that lacks it, or holds a broken one (an
// incomplete backup, say), must never replace one that has it.
func (s *appsSwap) keepsSignIn(nfd int, replacing bool) error {
	found, broken := signInAt(nfd)
	if broken != nil {
		return fmt.Errorf("the new sign-in screen is incomplete (%w); Spotify was left as it was", broken)
	}
	if found || !replacing {
		return nil
	}
	live, err := openDirAt(s.fd, appsName)
	if err != nil {
		return err
	}
	defer unix.Close(live)
	if had, _ := signInAt(live); had {
		return errors.New("the new interface files have no sign-in screen and Spotify's do; Spotify was left as it was")
	}
	return nil
}

// An archive switched into Spotify has to be a whole one: a cut-off xpui.spa is a black window.
func checkPlayerArchiveAt(fd int) error {
	if _, broken := archiveAt(fd, "xpui.spa"); broken != nil {
		return fmt.Errorf("Spotify's archive is incomplete: %w", broken)
	}
	return nil
}
