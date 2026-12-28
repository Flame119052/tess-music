//go:build !darwin

package cmd

import (
	"archive/zip"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func writeApp(t *testing.T, path, script string) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	w := zip.NewWriter(f)
	for name, body := range map[string]string{"index.html": `<html><script src="/app.js"></script></html>`, "app.js": script} {
		part, err := w.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		part.Write([]byte(body))
	}
	if err := errors.Join(w.Close(), f.Close()); err != nil {
		t.Fatal(err)
	}
}

// A Spotify folder with a working player and sign-in screen; returns the folder that holds Apps.
func fakeFolder(t *testing.T) string {
	t.Helper()
	parent := t.TempDir()
	apps := filepath.Join(parent, "Apps")
	if err := os.Mkdir(apps, 0o755); err != nil {
		t.Fatal(err)
	}
	writeApp(t, filepath.Join(apps, "xpui.spa"), "old")
	writeApp(t, filepath.Join(apps, "login.spa"), "old")
	return parent
}

func newFiles(t *testing.T) func(string) error {
	return func(stage string) error {
		writeApp(t, filepath.Join(stage, "xpui.spa"), "new player")
		writeApp(t, filepath.Join(stage, "login.spa"), "new sign-in")
		return nil
	}
}

func snapshot(t *testing.T, parent string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(parent, "Apps", "xpui.spa"))
	if err != nil {
		t.Fatalf("Apps has no player: %v", err)
	}
	return string(b)
}

func failRename(t *testing.T, fail func(from, to string) bool) {
	t.Helper()
	real, wait := folderRename, folderRetryWait
	folderRetryWait = 0
	folderRename = func(from, to string) error {
		if fail(filepath.Base(from), filepath.Base(to)) {
			return os.ErrPermission
		}
		return real(from, to)
	}
	t.Cleanup(func() { folderRename, folderRetryWait = real, wait })
}

func TestSwapFolderReplaces(t *testing.T) {
	parent := fakeFolder(t)
	before := snapshot(t, parent)
	if err := swapFolder(parent, newFiles(t)); err != nil {
		t.Fatal(err)
	}
	if snapshot(t, parent) == before {
		t.Fatal("not replaced")
	}
	for _, name := range []string{"Apps.tess-new", "Apps.tess-old"} {
		if _, err := os.Lstat(filepath.Join(parent, name)); err == nil {
			t.Fatalf("%s left behind", name)
		}
	}
}

func TestSwapFolderFailuresLeaveSpotifyAsItWas(t *testing.T) {
	for name, c := range map[string]struct {
		fill   func(t *testing.T) func(string) error
		rename func(from, to string) bool
	}{
		"copy stops partway": {fill: func(t *testing.T) func(string) error {
			return func(stage string) error {
				writeApp(t, filepath.Join(stage, "xpui.spa"), "half")
				return errors.New("disk full")
			}
		}},
		"new folder has no player": {fill: func(t *testing.T) func(string) error { return func(string) error { return nil } }},
		"new folder loses sign-in": {fill: func(t *testing.T) func(string) error {
			return func(stage string) error { writeApp(t, filepath.Join(stage, "xpui.spa"), "new"); return nil }
		}},
		"Spotify is open (first rename refused)": {rename: func(from, to string) bool { return from == "Apps" }},
		"second rename refused":                  {rename: func(from, to string) bool { return from == "Apps.tess-new" }},
	} {
		t.Run(name, func(t *testing.T) {
			parent := fakeFolder(t)
			before := snapshot(t, parent)
			fill := newFiles(t)
			if c.fill != nil {
				fill = c.fill(t)
			}
			if c.rename != nil {
				failRename(t, c.rename)
			}
			if err := swapFolder(parent, fill); err == nil {
				t.Fatal("expected a failure")
			}
			if snapshot(t, parent) != before {
				t.Fatal("Spotify changed")
			}
		})
	}
}

// Power lost between the two renames, or both the second rename and the way back refused.
func TestSwapFolderRecovers(t *testing.T) {
	parent := fakeFolder(t)
	before := snapshot(t, parent)
	real, wait := folderRename, folderRetryWait
	failRename(t, func(from, to string) bool { return to == "Apps" })
	if err := swapFolder(parent, newFiles(t)); err == nil {
		t.Fatal("expected a failure")
	}
	if _, err := os.Lstat(filepath.Join(parent, "Apps")); err == nil {
		t.Fatal("this test needs Apps to be missing")
	}
	folderRename, folderRetryWait = real, wait
	if err := recoverFolder(parent); err != nil {
		t.Fatal(err)
	}
	if snapshot(t, parent) != before {
		t.Fatal("the original did not come back")
	}
}

func TestRecoverRefusesAnIncompleteCopy(t *testing.T) {
	parent := t.TempDir()
	if err := os.Mkdir(filepath.Join(parent, "Apps.tess-old"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := recoverFolder(parent); err == nil {
		t.Fatal("expected a refusal")
	}
}

func TestSwapFolderRecoversOverAnEmptyApps(t *testing.T) {
	parent := fakeFolder(t)
	before := snapshot(t, parent)
	if err := os.Rename(filepath.Join(parent, "Apps"), filepath.Join(parent, "Apps.tess-old")); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(parent, "Apps"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := recoverFolder(parent); err != nil {
		t.Fatal(err)
	}
	if snapshot(t, parent) != before {
		t.Fatal("the original did not come back")
	}
}

func TestSwapFolderStopsWhenSpotifyChanged(t *testing.T) {
	parent := fakeFolder(t)
	before := snapshot(t, parent)
	was := beforeSwitch
	beforeSwitch = func() error { return errors.New("Spotify changed") }
	t.Cleanup(func() { beforeSwitch = was })
	if err := swapFolder(parent, newFiles(t)); err == nil || snapshot(t, parent) != before {
		t.Fatal("expected nothing switched")
	}
}
