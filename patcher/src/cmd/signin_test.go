package cmd

import (
	"os"
	"path/filepath"
	"testing"
)

// A replacement without Spotify's sign-in app must never go in: an incomplete backup would leave nobody able to sign in.
func TestSwapKeepsTheSignInApp(t *testing.T) {
	for _, live := range []string{"login.spa", "login/index.html"} {
		apps, staged := setupSpotify(t)
		signIn := writeSignIn(t, apps, live)
		if code := SwapApps([]string{apps, staged}); code == 0 {
			t.Fatalf("%s: a copy without the sign-in app was switched in", live)
		}
		assertKept(t, apps)
		if got, err := os.ReadFile(filepath.Join(apps, live)); err != nil || string(got) != signIn {
			t.Fatalf("%s changed: %q %v", live, got, err)
		}
		// With it, packed or unpacked, the switch happens.
		write(t, filepath.Join(staged, "login.spa"), spa(t, "sign in"))
		if code := SwapApps([]string{apps, staged}); code != 0 {
			t.Fatalf("%s: a whole copy was refused (%d)", live, code)
		}
	}
}

func TestRestoreFromAnIncompleteBackupIsRefused(t *testing.T) {
	setupApps(t)
	writeSignIn(t, appDestPath, "login/index.html")
	backup := t.TempDir()
	player := spa(t, "stock")
	write(t, filepath.Join(backup, "xpui.spa"), player)
	if err := restoreFrom(backup); err == nil {
		t.Fatal("an incomplete backup was restored")
	}
	appsHas(t, "original")
	write(t, filepath.Join(backup, "login.spa"), spa(t, "stock sign in"))
	if err := restoreFrom(backup); err != nil {
		t.Fatal(err)
	}
	appsHas(t, player)
}

// writeSignIn puts a whole sign-in app in apps, packed or unpacked, and returns the named file's content.
func writeSignIn(t *testing.T, apps, form string) string {
	t.Helper()
	if form == "login.spa" {
		text := spa(t, "sign in")
		write(t, filepath.Join(apps, form), text)
		return text
	}
	const page = `<html><body><script src="/login.js"></script></body></html>`
	write(t, filepath.Join(apps, "login", "index.html"), page)
	write(t, filepath.Join(apps, "login", "login.js"), "// sign in")
	return page
}

// `refresh` writes in place, so it must never style the sign-in screen of a Spotify that is installed.
func TestRefreshLeavesAnInstalledSpotifysSignInAlone(t *testing.T) {
	oldDest, oldTheme, oldCSS := appDestPath, themeFolder, injectCSS
	defer func() { appDestPath, themeFolder, injectCSS = oldDest, oldTheme, oldCSS }()
	themeFolder, injectCSS = t.TempDir(), true
	write(t, filepath.Join(themeFolder, "login.css"), "a{}")
	const page = "<head></head>"
	read := func(apps string) string {
		b, err := os.ReadFile(filepath.Join(apps, "login", "index.html"))
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}

	live := makeApp(t, t.TempDir(), "Spotify.app", "com.spotify.client")
	write(t, filepath.Join(live, "login", "index.html"), page)
	link := filepath.Join(t.TempDir(), "Apps")
	if err := os.Symlink(live, link); err != nil {
		t.Fatal(err)
	}
	for _, dest := range []string{live, link} {
		appDestPath = dest
		RefreshSignIn()
		if read(live) != page {
			t.Fatalf("refresh changed the installed sign-in screen through %s", dest)
		}
	}

	staged := filepath.Join(t.TempDir(), "theme-spotify", "Apps")
	write(t, filepath.Join(staged, "login", "index.html"), page)
	appDestPath = staged
	RefreshSignIn()
	if read(staged) == page {
		t.Fatal("the staged copy was not styled")
	}
}
