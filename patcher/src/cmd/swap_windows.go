//go:build windows

package cmd

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/spicetify/cli/src/utils"
	"golang.org/x/sys/windows"
)

// swap.go is shared with macOS, where the copy steps work on an open folder descriptor. Windows has none here, so they
// work on the path of the stage being built. The patcher runs one command and exits.
var windowsStage string

// A second patcher must not clean up this one's stage. The file is opened without sharing and Windows removes it when
// the process ends, however it ends.
func lockSpotifyFolder(parent string) (func(), error) {
	name, err := windows.UTF16PtrFromString(filepath.Join(parent, "Apps.tess-lock"))
	if err != nil {
		return nil, err
	}
	h, err := windows.CreateFile(name, windows.GENERIC_WRITE, 0, nil, windows.OPEN_ALWAYS,
		windows.FILE_ATTRIBUTE_HIDDEN|windows.FILE_FLAG_DELETE_ON_CLOSE, 0)
	if err != nil {
		return nil, &os.PathError{Op: "lock", Path: parent, Err: err}
	}
	return func() { windows.CloseHandle(h) }, nil
}

func lockedSwap(parent string, fill func(string) error) error {
	unlock, err := lockSpotifyFolder(parent)
	if err != nil {
		return err
	}
	defer unlock()
	beforeSwitch = func() error { return sameSpotify(parent) }
	return swapFolder(parent, fill)
}

// TESS_SPOTIFY_STAMP is "<size>|<modified, in 100 ns since 1970>" of Spotify.exe as the caller saw it. Spotify updating
// itself while the new interface is being built must not get the old build's files switched into the new one.
func sameSpotify(parent string) error {
	want := os.Getenv("TESS_SPOTIFY_STAMP")
	if want == "" {
		return nil
	}
	exe, err := os.Stat(filepath.Join(parent, "Spotify.exe"))
	if err != nil {
		return err
	}
	if got := fmt.Sprintf("%d|%d", exe.Size(), exe.ModTime().UnixNano()/100); got != want {
		return errors.New("Spotify changed while Tess was working; nothing was switched")
	}
	return nil
}

// checkSpotifyApps answers "is this really Spotify's own interface folder?": an Apps folder beside Spotify.exe, neither
// one a link. Unlike macOS there is no permission here that the signed program holds and its caller does not.
func checkSpotifyApps(dest string) (*appsSwap, error) {
	if !filepath.IsAbs(dest) || !strings.EqualFold(filepath.Base(dest), folderApps) {
		return nil, errors.New(`not Spotify's "Apps" folder`)
	}
	parent := filepath.Dir(dest)
	if strings.Contains(strings.ToLower(parent), `\windowsapps\`) {
		return nil, errors.New("the Microsoft Store version of Spotify cannot be changed")
	}
	if ok, err := realDir(parent); err != nil || !ok {
		return nil, errors.Join(errors.New("Spotify's folder is missing"), err)
	}
	if exe, err := os.Lstat(filepath.Join(parent, "Spotify.exe")); err != nil || !exe.Mode().IsRegular() {
		return nil, errors.New("there is no Spotify.exe beside it")
	}
	if _, err := realDir(dest); err != nil {
		return nil, err
	}
	return &appsSwap{fd: -1, path: parent}, nil
}

func swapAppsAt(s *appsSwap, fill func(dirfd int) error) error {
	return lockedSwap(s.path, func(stage string) error {
		windowsStage = stage
		return fill(0)
	})
}

// swapApps is what apply and restore use; the destination comes from the patcher's settings.
func swapApps(fill func(string) error) error {
	if !strings.EqualFold(filepath.Base(appDestPath), folderApps) {
		return errors.New("expected Spotify's Apps folder")
	}
	return lockedSwap(filepath.Dir(appDestPath), fill)
}

func copyTreeAt(_ int, src string, stepped func()) error {
	return copyFolder(src, windowsStage, stepped)
}

func verifyCopyAt(_ int, src string) error {
	want, err := listFolder(src, false)
	if err != nil {
		return err
	}
	got, err := listFolder(windowsStage, false)
	if err != nil {
		return err
	}
	if !sameFiles(want, got) {
		return errors.New("incomplete Spotify copy")
	}
	return nil
}

func checkPlayerArchiveAt(int) error {
	archive := filepath.Join(windowsStage, "xpui.spa")
	if _, err := os.Lstat(archive); err != nil {
		return nil
	}
	if err := utils.CheckArchiveFile(archive); err != nil {
		return fmt.Errorf("Spotify's archive is incomplete: %w", err)
	}
	return nil
}

// RecoverApps is `recover-apps <Apps>`: put the original back after a switch that was cut off. It reads no settings, so
// it works however little of Spotify and Tess is left.
func RecoverApps(dest string) error {
	if !filepath.IsAbs(dest) || !strings.EqualFold(filepath.Base(dest), folderApps) {
		return errors.New(`not Spotify's "Apps" folder`)
	}
	unlock, err := lockSpotifyFolder(filepath.Dir(dest))
	if err != nil {
		return err
	}
	defer unlock()
	return recoverFolder(filepath.Dir(dest))
}
