//go:build darwin || linux

package cmd

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"
)

func TestSwapRejectsChangedTree(t *testing.T) {
	for _, fault := range []string{"short file", "missing file", "extra file", "replaced stage"} {
		t.Run(fault, func(t *testing.T) {
			apps, source := setupSpotify(t)
			stage := apps + ".tess-new"
			swapHook = func() {
				f := filepath.Join(stage, "xpui", "extensions", "theme.js")
				var err error
				switch fault {
				case "short file":
					err = os.Truncate(f, 1)
				case "missing file":
					err = os.Remove(f)
				case "extra file":
					err = os.WriteFile(filepath.Join(stage, "unexpected"), []byte("x"), 0600)
				case "replaced stage":
					if err = os.Rename(stage, stage+"-moved"); err == nil {
						err = os.Mkdir(stage, 0755)
					}
				}
				if err != nil {
					t.Fatal(err)
				}
			}
			defer func() { swapHook = nil }()
			if SwapApps([]string{apps, source}) == 0 {
				t.Error("accepted a damaged stage")
			}
			assertKept(t, apps)
		})
	}
}

func TestSwapRefusesNonFiles(t *testing.T) {
	setupApps(t)
	if err := swapApps(func(dir string) error { return os.Mkdir(filepath.Join(dir, "xpui.spa"), 0755) }); err == nil {
		t.Error("a directory cannot stand in for the Spotify archive")
	}
	appsHas(t, "original")
}

func TestSwapWriteFailures(t *testing.T) {
	for _, fault := range []error{syscall.ENOSPC, syscall.EROFS, syscall.EIO} {
		t.Run(fault.Error(), func(t *testing.T) {
			setupApps(t)
			err := swapApps(func(dir string) error {
				if err := good(dir); err != nil {
					return err
				}
				return fault
			})
			if !errors.Is(err, fault) {
				t.Fatal(err)
			}
			appsHas(t, "original")
		})
	}
}

func TestSwapExchangeErrors(t *testing.T) {
	for _, tc := range []struct {
		err  error
		code int
	}{
		{syscall.EPERM, 3}, {syscall.EACCES, 4}, {syscall.ENOSPC, 1}, {syscall.EIO, 1}, {syscall.EROFS, 1}, {syscall.ENOTSUP, 0},
	} {
		t.Run(tc.err.Error(), func(t *testing.T) {
			exchange = func(int, string, string) error { return tc.err }
			defer func() { exchange = exchangeAt }()
			apps, stage := setupSpotify(t)
			if code := SwapApps([]string{apps, stage}); code != tc.code {
				t.Fatalf("exit %d, want %d", code, tc.code)
			}
			if tc.code != 0 {
				assertKept(t, apps)
			} else {
				appsHas(t, newPlayer)
			}
			setupApps(t)
			err := swapApps(good)
			if tc.code == 0 {
				if err != nil {
					t.Fatal(err)
				}
				appsHas(t, newPlayer)
			} else {
				if !errors.Is(err, tc.err) {
					t.Fatalf("got %v, want %v", err, tc.err)
				}
				appsHas(t, "original")
			}
		})
	}
}

func TestSwapMissingAppsNeverOverwritesNewArrival(t *testing.T) {
	appDestPath = filepath.Join(t.TempDir(), "Apps")
	err := swapApps(func(dir string) error {
		if err := os.Mkdir(appDestPath, 0755); err != nil {
			return err
		}
		return good(dir)
	})
	if err == nil {
		t.Fatal("overwrote a newly created Apps")
	}
	if entries, err := os.ReadDir(appDestPath); err != nil || len(entries) > 0 {
		t.Fatal("the new arrival changed")
	}
	appDestPath = filepath.Join(t.TempDir(), "Apps")
	if err := swapApps(good); err != nil {
		t.Fatal(err)
	}
	appsHas(t, newPlayer)
}

func TestSwapRejectsConcurrentPatcher(t *testing.T) {
	apps, stage := setupSpotify(t)
	appDestPath = apps
	if err := swapApps(func(dir string) error {
		if err := good(dir); err != nil {
			return err
		}
		if SwapApps([]string{apps, stage}) == 0 {
			t.Fatal("second patcher entered a live swap")
		}
		assertKept(t, apps)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	appsHas(t, newPlayer)
}

func TestSwapKilledAtExchange(t *testing.T) {
	if mode := os.Getenv("TESS_SWAP_CHILD"); mode != "" {
		appDestPath = os.Getenv("TESS_SWAP_APPS")
		exchange = func(fd int, a, b string) error {
			if mode == "after" {
				if err := exchangeAt(fd, a, b); err != nil {
					return err
				}
			}
			return syscall.Kill(os.Getpid(), syscall.SIGKILL)
		}
		if os.Getenv("TESS_SWAP_PATH") == "local" {
			t.Fatal(swapApps(good))
		} else {
			t.Fatal(SwapApps([]string{appDestPath, os.Getenv("TESS_SWAP_SRC")}))
		}
	}
	for _, path := range []string{"local", "signed"} {
		for _, mode := range []string{"before", "after"} {
			t.Run(path+"-"+mode, func(t *testing.T) {
				apps, stage := setupSpotify(t)
				appDestPath = apps
				cmd := exec.Command(os.Args[0], "-test.run=^TestSwapKilledAtExchange$")
				cmd.Env = append(os.Environ(), "TESS_SWAP_CHILD="+mode, "TESS_SWAP_APPS="+apps, "TESS_SWAP_SRC="+stage, "TESS_SWAP_PATH="+path)
				out, err := cmd.CombinedOutput()
				if err == nil || cmd.ProcessState == nil || cmd.ProcessState.Sys().(syscall.WaitStatus).Signal() != syscall.SIGKILL {
					t.Fatalf("child did not reach exchange: %s (%v)", out, err)
				}
				if mode == "before" {
					assertKept(t, apps)
				} else {
					appsHas(t, newPlayer)
					assertKept(t, apps+".tess-new")
				}
				if SwapApps([]string{apps, stage}) != 0 {
					t.Fatal("next run failed")
				}
				appsHas(t, newPlayer)
				if _, err := os.Lstat(apps + ".tess-new"); !os.IsNotExist(err) {
					t.Fatal("stale stage after recovery")
				}
			})
		}
	}
}

func TestSwapRejectsLateDamage(t *testing.T) {
	for _, path := range []string{"exchange", "unsupported"} {
		t.Run(path, func(t *testing.T) {
			apps, stage := setupSpotify(t)
			exchange = func(fd int, a, b string) error {
				// Damage after the initial copy check, while the old directory is still available.
				if err := os.Truncate(filepath.Join(apps+".tess-new", "xpui", "extensions", "theme.js"), 0); err != nil {
					t.Fatal(err)
				}
				if path == "unsupported" {
					return syscall.ENOTSUP
				}
				return exchangeAt(fd, a, b)
			}
			defer func() { exchange = exchangeAt }()
			if code := SwapApps([]string{apps, stage}); code == 0 {
				t.Fatal("late truncation discarded the original")
			}
			assertKept(t, apps)
		})
	}
}

// Some volumes lack both forms of rename. Kill the real fallback after the
// first rename and require recovery even when the next source is missing.
func TestSwapFallbackRecovery(t *testing.T) {
	unsupported := func(int, string, string) error { return syscall.ENOTSUP }
	if app := os.Getenv("TESS_KILL_FALLBACK"); app != "" {
		appDestPath = app
		exchange, moveNoReplace = unsupported, unsupported
		rename := moveOriginal
		moveOriginal = func(fd int, from string, toFD int, to string) error {
			if err := rename(fd, from, toFD, to); err != nil {
				return err
			}
			return syscall.Kill(os.Getpid(), syscall.SIGKILL)
		}
		t.Fatal(swapApps(good))
	}
	exchange = unsupported
	defer func() { exchange, moveNoReplace = exchangeAt, moveExclusive }()
	for _, code := range []error{syscall.ENOTSUP, syscall.ENOSYS} {
		t.Run(code.Error(), func(t *testing.T) {
			moveNoReplace = func(int, string, string) error { return code }
			apps, stage := setupSpotify(t)
			cmd := exec.Command(os.Args[0], "-test.run=^TestSwapFallbackRecovery$")
			cmd.Env = append(os.Environ(), "TESS_KILL_FALLBACK="+apps)
			out, err := cmd.CombinedOutput()
			if err == nil || cmd.ProcessState == nil || cmd.ProcessState.Sys().(syscall.WaitStatus).Signal() != syscall.SIGKILL {
				t.Fatalf("child did not reach the first fallback rename: %s (%v)", out, err)
			}
			if _, err := os.Stat(apps); !os.IsNotExist(err) {
				t.Fatalf("Apps should be between renames: %v", err)
			}
			assertKept(t, apps+".tess-old")
			if SwapApps([]string{apps, stage + "-missing"}) == 0 {
				t.Fatal("missing source was accepted")
			}
			assertKept(t, apps)
			if SwapApps([]string{apps, stage}) != 0 {
				t.Fatal("retry failed")
			}
			appsHas(t, newPlayer)
		})
		t.Run("missing-"+code.Error(), func(t *testing.T) {
			moveNoReplace = func(int, string, string) error { return code }
			appDestPath = filepath.Join(t.TempDir(), "Apps")
			if err := swapApps(good); err != nil {
				t.Fatal(err)
			}
			appsHas(t, newPlayer)
		})
	}
}

func TestSwapFallbackRefusesOccupiedOrDeniedTarget(t *testing.T) {
	defer func() { moveNoReplace = moveExclusive }()
	for _, fault := range []error{syscall.ENOTSUP, syscall.EPERM, syscall.EACCES, syscall.ENOSPC, syscall.EROFS, syscall.EIO} {
		t.Run(fault.Error(), func(t *testing.T) {
			appDestPath = filepath.Join(t.TempDir(), "Apps")
			moveNoReplace = func(int, string, string) error {
				if fault == syscall.ENOTSUP {
					if err := os.Mkdir(appDestPath, 0755); err != nil {
						t.Fatal(err)
					}
				}
				return fault
			}
			err := swapApps(good)
			if err == nil {
				t.Fatal("unexpected fallback")
			}
			if fault == syscall.ENOTSUP {
				if entries, readErr := os.ReadDir(appDestPath); readErr != nil || len(entries) != 0 {
					t.Fatal("overwrote a new arrival")
				}
			} else if !errors.Is(err, fault) {
				t.Fatalf("got %v, want %v", err, fault)
			}
		})
	}
}
