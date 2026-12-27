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
		write(t, filepath.Join(apps, live), "sign in")
		if code := SwapApps([]string{apps, staged}); code == 0 {
			t.Fatalf("%s: a copy without the sign-in app was switched in", live)
		}
		assertKept(t, apps)
		if got, err := os.ReadFile(filepath.Join(apps, live)); err != nil || string(got) != "sign in" {
			t.Fatalf("%s changed: %q %v", live, got, err)
		}
		// With it, packed or unpacked, the switch happens.
		write(t, filepath.Join(staged, "login.spa"), "sign in")
		if code := SwapApps([]string{apps, staged}); code != 0 {
			t.Fatalf("%s: a whole copy was refused (%d)", live, code)
		}
	}
}

func TestRestoreFromAnIncompleteBackupIsRefused(t *testing.T) {
	setupApps(t)
	write(t, filepath.Join(appDestPath, "login", "index.html"), "sign in")
	backup := t.TempDir()
	write(t, filepath.Join(backup, "xpui.spa"), "stock")
	restore := func(dir string) error { return copyInterface(backup, dir, true) }
	if err := swapApps(restore); err == nil {
		t.Fatal("an incomplete backup was restored")
	}
	appsHas(t, "original")
	write(t, filepath.Join(backup, "login.spa"), "stock sign in")
	if err := swapApps(restore); err != nil {
		t.Fatal(err)
	}
	appsHas(t, "stock")
}
