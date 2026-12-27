package cmd

import (
	"os"
	"path/filepath"
	"testing"

	spotifystatus "github.com/spicetify/cli/src/status/spotify"
)

func write(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestOtherArchivesSurviveApply(t *testing.T) {
	backup, stage := t.TempDir(), t.TempDir()
	for _, name := range []string{"xpui.spa", "login.spa", "extra.spa", "zlink.spa"} {
		write(t, filepath.Join(backup, name), "stock "+name)
	}
	write(t, filepath.Join(stage, "xpui", "index.html"), "page")
	write(t, filepath.Join(stage, "login", "index.html"), "page")

	if err := copyOtherArchives(backup, stage); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"extra.spa", "zlink.spa"} {
		got, err := os.ReadFile(filepath.Join(stage, name))
		if err != nil || string(got) != "stock "+name {
			t.Fatalf("%s: %q %v", name, got, err)
		}
	}
	// The unpacked ones must not come back as archives: Spotify would read the archive, not the folder.
	for _, name := range []string{"xpui.spa", "login.spa"} {
		if _, err := os.Stat(filepath.Join(stage, name)); !os.IsNotExist(err) {
			t.Fatalf("%s was copied beside its folder", name)
		}
	}
	if !spotifystatus.Get(stage).IsApplied() {
		t.Fatal("an applied Spotify with extra archives must not read as mixed: backup would overwrite the good copy")
	}
}

// A sign-in archive that is not unpacked (a Spotify whose login the patcher does not handle) is kept as it is.
func TestArchiveWithoutAFolderIsKept(t *testing.T) {
	backup, stage := t.TempDir(), t.TempDir()
	write(t, filepath.Join(backup, "login.spa"), "stock")
	if err := copyOtherArchives(backup, stage); err != nil {
		t.Fatal(err)
	}
	if got, err := os.ReadFile(filepath.Join(stage, "login.spa")); err != nil || string(got) != "stock" {
		t.Fatalf("%q %v", got, err)
	}
}

func TestAnEmptyArchiveAbortsApply(t *testing.T) {
	backup, stage := t.TempDir(), t.TempDir()
	write(t, filepath.Join(backup, "extra.spa"), "")
	if err := copyOtherArchives(backup, stage); err == nil {
		t.Fatal("an empty archive passed")
	}
}

func TestSpotifyStatesWithArchives(t *testing.T) {
	for _, c := range []struct {
		name  string
		files []string
		check func(spotifystatus.Status) bool
	}{
		{"stock with an extra", []string{"xpui.spa", "login.spa", "extra.spa"}, spotifystatus.Status.IsStock},
		{"updated on top of Tess", []string{"xpui.spa", "extra.spa", "xpui/index.html"}, spotifystatus.Status.IsMixed},
		{"applied with an extra", []string{"extra.spa", "xpui/index.html", "login/index.html"}, spotifystatus.Status.IsApplied},
	} {
		dir := t.TempDir()
		for _, f := range c.files {
			write(t, filepath.Join(dir, f), "x")
		}
		if !c.check(spotifystatus.Get(dir)) {
			t.Error(c.name)
		}
	}
}
