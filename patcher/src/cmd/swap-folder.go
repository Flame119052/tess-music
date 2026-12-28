//go:build !darwin

// The folder switch used where no atomic directory exchange exists (Windows). It is plain path code so it can be
// tested on Linux; macOS keeps swap-at.go and does not build this file.
//
// NTFS has no supported way to exchange two folders, so the switch is two renames: Apps → Apps.tess-old, then
// Apps.tess-new → Apps. Between them Apps is missing for an instant; recoverApps puts the original back after a crash.
package cmd

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"github.com/spicetify/cli/src/utils"
)

const (
	folderApps = "Apps"
	folderNew  = "Apps.tess-new"
	folderOld  = "Apps.tess-old"
	// An Apps folder with no player, moved out of the way of the original.
	folderBroken = "Apps.tess-broken"
)

// Set by the platform: a last look, just before the switch, that Spotify is still the build the new files were made for.
var beforeSwitch = func() error { return nil }

// Tests replace this to fail or stop at an exact step.
var folderRename = os.Rename

// A virus scanner or the indexer can hold a file open for a moment, which Windows answers with "access denied" for the
// whole folder. A running Spotify holds its files for good, so this gives up after a few seconds with nothing changed.
var folderRetryWait = 250 * time.Millisecond

func renameRetry(from, to string) (err error) {
	for i := 0; i < 20; i++ {
		if err = folderRename(from, to); err == nil || errors.Is(err, fs.ErrNotExist) || errors.Is(err, fs.ErrExist) {
			return err
		}
		time.Sleep(folderRetryWait)
	}
	return err
}

// realDir reports whether path is a folder of its own: not missing, not a link, not a junction.
func realDir(path string) (bool, error) {
	info, err := os.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !info.IsDir() || info.Mode()&(fs.ModeSymlink|fs.ModeIrregular) != 0 {
		return false, fmt.Errorf("%s is not an ordinary folder", filepath.Base(path))
	}
	return true, nil
}

func playerIn(dir string) bool {
	for _, rel := range []string{"xpui.spa", filepath.Join("xpui", "index.html")} {
		if info, err := os.Lstat(filepath.Join(dir, rel)); err == nil && info.Mode().IsRegular() && info.Size() > 0 {
			return true
		}
	}
	return false
}

// recoverFolder puts the original back when a switch stopped between its two renames. parent is the folder that holds
// Apps. It does nothing when Apps has a player. An Apps without one (Spotify recreates an empty folder) makes way for
// the original set aside, so the only working interface is never the one that gets thrown away.
func recoverFolder(parent string) error {
	live, old := filepath.Join(parent, folderApps), filepath.Join(parent, folderOld)
	there, err := realDir(live)
	if err != nil || (there && playerIn(live)) {
		return err
	}
	ok, err := realDir(old)
	if err != nil || !ok {
		return err
	}
	if !playerIn(old) {
		if there {
			return nil
		}
		return errors.New("Apps is missing and the copy set aside is incomplete; reinstall Spotify")
	}
	if there {
		broken := filepath.Join(parent, folderBroken)
		if err := os.RemoveAll(broken); err != nil {
			return err
		}
		if err := renameRetry(live, broken); err != nil {
			return err
		}
	}
	return renameRetry(old, live)
}

// signInIn reports whether dir has Spotify's sign-in app, and what is wrong with it.
func signInIn(dir string) (bool, error) {
	archive := filepath.Join(dir, "login.spa")
	if _, err := os.Lstat(archive); err == nil {
		return true, utils.CheckArchiveFile(archive)
	}
	login := filepath.Join(dir, "login")
	if _, err := os.Lstat(login); err == nil {
		return true, utils.CheckApp(os.DirFS(login))
	}
	return false, nil
}

type folderFile struct {
	size int64
	dir  bool
}

// listFolder is every entry under dir. With flush it also asks the disk to keep each file before the switch.
func listFolder(dir string, flush bool) (map[string]folderFile, error) {
	entries := map[string]folderFile{}
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || path == dir {
			return err
		}
		info, err := os.Lstat(path)
		if err != nil {
			return err
		}
		if !info.IsDir() && !info.Mode().IsRegular() {
			return fmt.Errorf("unexpected file type in the new interface: %s", d.Name())
		}
		rel, err := filepath.Rel(dir, path)
		if err != nil {
			return err
		}
		if info.IsDir() {
			entries[rel] = folderFile{dir: true}
			return nil
		}
		entries[rel] = folderFile{size: info.Size()}
		if !flush {
			return nil
		}
		f, err := os.OpenFile(path, os.O_RDWR, 0)
		if err != nil {
			return err
		}
		return errors.Join(f.Sync(), f.Close())
	})
	return entries, err
}

func sameFiles(a, b map[string]folderFile) bool {
	if len(a) != len(b) {
		return false
	}
	for name, f := range a {
		if b[name] != f {
			return false
		}
	}
	return true
}

// swapFolder replaces parent/Apps with a complete folder that fill builds beside it. Any failure leaves Apps as it was.
// The caller holds whatever lock keeps a second patcher out.
func swapFolder(parent string, fill func(stage string) error) error {
	if ok, err := realDir(parent); err != nil || !ok {
		return errors.Join(errors.New("Spotify's folder is missing"), err)
	}
	if err := recoverFolder(parent); err != nil {
		return err
	}
	live := filepath.Join(parent, folderApps)
	stage := filepath.Join(parent, folderNew)
	old := filepath.Join(parent, folderOld)
	replacing, err := realDir(live)
	if err != nil {
		return err
	}
	if err := os.RemoveAll(stage); err != nil {
		return err
	}
	if err := os.Mkdir(stage, 0o755); err != nil {
		return err
	}
	// After a successful switch the stage's name no longer exists, so this only ever removes an unused copy.
	defer os.RemoveAll(stage)
	if err := fill(stage); err != nil {
		return err
	}
	if !playerIn(stage) {
		return errors.New("the new interface files are incomplete; Spotify was left as it was")
	}
	found, broken := signInIn(stage)
	if broken != nil {
		return fmt.Errorf("the new sign-in screen is incomplete (%w); Spotify was left as it was", broken)
	}
	if !found && replacing {
		if had, _ := signInIn(live); had {
			return errors.New("the new interface files have no sign-in screen and Spotify's do; Spotify was left as it was")
		}
	}
	files, err := listFolder(stage, true)
	if err != nil {
		return err
	}
	if err := beforeSwitch(); err != nil {
		return err
	}
	if replacing {
		// Only now is there a complete copy to take its place, so a leftover from an earlier run can go.
		if err := os.RemoveAll(old); err != nil {
			return err
		}
		// Windows refuses this while Spotify has a file open, and then nothing has changed.
		if err := renameRetry(live, old); err != nil {
			return fmt.Errorf("Spotify's files are in use or locked (close Spotify): %w", err)
		}
	}
	undo := func(cause error) error {
		if !replacing {
			return cause
		}
		if err := renameRetry(old, live); err != nil {
			return errors.Join(cause, fmt.Errorf("the original is in %s: %w", folderOld, err))
		}
		return cause
	}
	if err := renameRetry(stage, live); err != nil {
		return undo(err)
	}
	installed, err := listFolder(live, false)
	if err == nil && !sameFiles(files, installed) {
		err = errors.New("Spotify files changed during the switch")
	}
	if err != nil {
		if moved := renameRetry(live, stage); moved != nil {
			return errors.Join(err, moved)
		}
		return undo(err)
	}
	// Leftovers are harmless and the next switch removes them.
	os.RemoveAll(old)
	os.RemoveAll(filepath.Join(parent, folderBroken))
	return nil
}

// copyFolder copies the staged folder into dst, which exists and is empty, and checks every length afterwards.
func copyFolder(src, dst string, stepped func()) error {
	entries, err := os.ReadDir(src)
	if err != nil {
		return err
	}
	for _, e := range entries {
		from, to := filepath.Join(src, e.Name()), filepath.Join(dst, e.Name())
		if e.IsDir() {
			if err := os.Mkdir(to, 0o755); err != nil {
				return err
			}
			if err := copyFolder(from, to, stepped); err != nil {
				return err
			}
			continue
		}
		if err := copyNewFile(from, to); err != nil {
			return err
		}
		if stepped != nil {
			stepped()
		}
	}
	return nil
}

func copyNewFile(from, to string) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(to, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	return errors.Join(err, out.Close())
}
