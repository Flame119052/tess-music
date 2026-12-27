package cmd

import (
	"archive/zip"
	"bytes"
	"path/filepath"
	"testing"

	spotifystatus "github.com/spicetify/cli/src/status/spotify"
)

// spa is an archive with a page and the script it loads, as Spotify's own are.
func spa(t *testing.T, mark string, leaveOut ...string) string {
	return makeSpa(mark, leaveOut...)
}

// newPlayer is what the swap tests stage; the same mark always gives the same bytes.
var newPlayer = makeSpa("new")

func makeSpa(mark string, leaveOut ...string) string {
	files := map[string]string{"index.html": `<html><head></head><body><script defer src="/app.js"></script></body></html>`, "app.js": "// " + mark}
	for _, name := range leaveOut {
		delete(files, name)
	}
	return zipOf(files)
}

func zipOf(files map[string]string) string {
	var b bytes.Buffer
	w := zip.NewWriter(&b)
	for _, name := range []string{"index.html", "app.js"} {
		if text, ok := files[name]; ok {
			f, err := w.Create(name)
			if err != nil {
				panic(err)
			}
			f.Write([]byte(text))
		}
	}
	if err := w.Close(); err != nil {
		panic(err)
	}
	return b.String()
}

// Pages that name no whole script of their own: nothing shows they arrived whole.
var cutPages = map[string]string{
	"cut off at the script tag": `<html><head></head><body><script`,
	"cut off in the reference":  `<html><body><script src="/app.js`,
	"cut off before the close":  `<html><body><script src="/app.js"`,
	"only an inline script":     `<html><body><script></script></body></html>`,
	"cut off after one script":  `<html><body><script src="/app.js"></script><script`,
}

// Only a real xpui.spa may replace a backup: a sign-in archive left beside the unpacked player must not.
func TestOnlyAWholePlayerArchiveIsBackupable(t *testing.T) {
	for name, c := range map[string]struct {
		files map[string]string
		want  bool
	}{
		"stock":                               {map[string]string{"xpui.spa": spa(t, "x"), "login.spa": spa(t, "l")}, true},
		"updated on top of Tess":              {map[string]string{"xpui.spa": spa(t, "x"), "xpui/index.html": "p"}, true},
		"sign-in beside the unpacked":         {map[string]string{"login.spa": spa(t, "l"), "xpui/index.html": "p"}, false},
		"sign-in alone":                       {map[string]string{"login.spa": spa(t, "l")}, false},
		"one byte player":                     {map[string]string{"xpui.spa": "x"}, false},
		"half a player":                       {map[string]string{"xpui.spa": spa(t, "x")[:60]}, false},
		"player without its script":           {map[string]string{"xpui.spa": spa(t, "x", "app.js")}, false},
		"unpacked sign-in, no archive":        {map[string]string{"xpui.spa": spa(t, "x"), "login/index.html": "p"}, false},
		"unpacked sign-in beside its archive": {map[string]string{"xpui.spa": spa(t, "x"), "login.spa": spa(t, "l"), "login/index.html": "p"}, true},
		"broken sign-in archive":              {map[string]string{"xpui.spa": spa(t, "x"), "login.spa": "x"}, false},
	} {
		dir := t.TempDir()
		for file, text := range c.files {
			write(t, filepath.Join(dir, file), text)
		}
		if got := spotifystatus.Get(dir).IsBackupable(); got != c.want {
			t.Errorf("%s: backupable = %v", name, got)
		}
	}
	for name, page := range cutPages {
		dir := t.TempDir()
		write(t, filepath.Join(dir, "xpui.spa"), zipOf(map[string]string{"index.html": page, "app.js": "x"}))
		if spotifystatus.Get(dir).IsBackupable() {
			t.Errorf("%s: backupable", name)
		}
	}
}

func TestSwapRefusesABrokenSignIn(t *testing.T) {
	page := `<html><body><script src="/app.js"></script></body></html>`
	for name, files := range map[string]map[string]string{
		"one byte archive":        {"login.spa": "x"},
		"truncated archive":       {"login.spa": spa(t, "l")[:60]},
		"archive without script":  {"login.spa": spa(t, "l", "app.js")},
		"archive without page":    {"login.spa": spa(t, "l", "index.html")},
		"page without its script": {"login/index.html": page},
		"page with empty script":  {"login/index.html": page, "login/app.js": ""},
		"one byte page":           {"login/index.html": "<"},
		"page cut off":            {"login/index.html": `<html><body><script`, "login/app.js": "x"},
		"cut off after a script":  {"login/index.html": `<html><body><script src="/app.js"></script><script`, "login/app.js": "x"},
		"archived page cut off":   {"login.spa": zipOf(map[string]string{"index.html": `<html><body><script`, "app.js": "x"})},
	} {
		setupApps(t)
		write(t, filepath.Join(appDestPath, "login.spa"), spa(t, "live"))
		err := swapApps(func(dir string) error {
			write(t, filepath.Join(dir, "xpui.spa"), "new")
			for file, text := range files {
				write(t, filepath.Join(dir, file), text)
			}
			return nil
		})
		if err == nil {
			t.Errorf("%s: switched in", name)
			continue
		}
		appsHas(t, "original")
	}
}

// Restore and the doctor, installer and uninstaller switch archives in: a broken one must not replace a player.
func TestBrokenPlayerArchiveIsNeverRestored(t *testing.T) {
	for name, player := range map[string]string{"one byte": "x", "truncated": spa(t, "x")[:60], "without script": spa(t, "x", "app.js")} {
		apps, staged := setupSpotify(t)
		write(t, filepath.Join(staged, "xpui.spa"), player)
		if code := SwapApps([]string{apps, staged}); code == 0 {
			t.Errorf("%s: swap-apps switched it in", name)
		}
		assertKept(t, apps)
		setupApps(t)
		backup := t.TempDir()
		write(t, filepath.Join(backup, "xpui.spa"), player)
		if err := restoreFrom(backup); err == nil {
			t.Errorf("%s: restore switched it in", name)
		}
		appsHas(t, "original")
	}
}
