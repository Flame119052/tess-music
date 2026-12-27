package apply

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

const stockPage = "<!doctype html><html><head><title>x</title></head><body></body></html>"

// screen builds a staged interface with a sign-in page, and a theme with a login.css.
func screen(t *testing.T, page string) (apps, theme string) {
	t.Helper()
	apps, theme = t.TempDir(), t.TempDir()
	put(t, filepath.Join(apps, "login", "index.html"), page)
	put(t, filepath.Join(apps, "login", "login.css"), "spotify's own")
	put(t, filepath.Join(theme, "login.css"), "body{color:red}")
	return apps, theme
}
func put(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
}
func read(apps, name string) string {
	b, err := os.ReadFile(filepath.Join(apps, "login", name))
	if err != nil {
		return "<missing>"
	}
	return string(b)
}
func listing(t *testing.T, apps string) string {
	t.Helper()
	entries, err := os.ReadDir(filepath.Join(apps, "login"))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, e := range entries {
		names = append(names, e.Name())
	}
	return strings.Join(names, " ")
}
func style(t *testing.T, apps, theme string) {
	t.Helper()
	if err := LoginStyle(apps, theme); err != nil {
		t.Fatal(err)
	}
}
func untouched(t *testing.T, apps, page string) {
	t.Helper()
	if got := read(apps, "index.html"); got != page {
		t.Fatalf("the page changed: %q", got)
	}
	if got := listing(t, apps); got != "index.html login.css" {
		t.Fatalf("files changed: %s", got)
	}
}

func TestLoginStyleAddsOneLinkOnce(t *testing.T) {
	apps, theme := screen(t, stockPage)
	for range 3 {
		style(t, apps, theme)
	}
	want := strings.Replace(stockPage, "</head>", loginLink+"</head>", 1)
	if got := read(apps, "index.html"); got != want {
		t.Fatalf("page: %q", got)
	}
	if read(apps, "tess-login.css") != "body{color:red}" || read(apps, "login.css") != "spotify's own" {
		t.Fatal("wrong stylesheets")
	}
	if got := listing(t, apps); got != "index.html login.css tess-login.css" {
		t.Fatalf("leftovers: %s", got)
	}
	put(t, filepath.Join(theme, "login.css"), "body{color:blue}")
	style(t, apps, theme)
	if read(apps, "tess-login.css") != "body{color:blue}" || read(apps, "index.html") != want {
		t.Fatal("a new stylesheet was not delivered")
	}
}

func TestLoginStyleComesOffByteForByte(t *testing.T) {
	for name, off := range map[string]func(theme string) string{
		"the theme stops shipping it": func(theme string) string { os.Remove(filepath.Join(theme, "login.css")); return theme },
		"it is empty":                 func(theme string) string { put(t, filepath.Join(theme, "login.css"), ""); return theme },
		"styling is off":              func(string) string { return "" },
	} {
		apps, theme := screen(t, stockPage)
		style(t, apps, theme)
		style(t, apps, off(theme))
		t.Log(name)
		untouched(t, apps, stockPage)
	}
}

func TestLoginStyleLeavesWhatItDoesNotKnow(t *testing.T) {
	for _, page := range []string{"<html><body></body></html>", "<head></head><head></head>", ""} {
		apps, theme := screen(t, page)
		style(t, apps, theme)
		untouched(t, apps, page)
	}
	// Styling off on a screen never styled.
	apps, _ := screen(t, stockPage)
	style(t, apps, "")
	untouched(t, apps, stockPage)

	// No sign-in app at all, a renamed one, and one without its page.
	empty, theme := t.TempDir(), t.TempDir()
	put(t, filepath.Join(theme, "login.css"), "a{}")
	style(t, empty, theme)
	put(t, filepath.Join(empty, "signin", "index.html"), stockPage)
	put(t, filepath.Join(empty, "login", "main.html"), stockPage)
	style(t, empty, theme)
	if read(empty, "main.html") != stockPage || listing(t, empty) != "main.html" {
		t.Fatal("a renamed page was touched")
	}
}

func TestLoginStyleNeverTakesAnotherFilesName(t *testing.T) {
	apps, theme := screen(t, stockPage)
	put(t, filepath.Join(apps, "login", "tess-login.css"), "spotify's")
	style(t, apps, theme)
	style(t, apps, "")
	if read(apps, "tess-login.css") != "spotify's" || read(apps, "index.html") != stockPage {
		t.Fatal("a file that is not ours was changed")
	}
}

func TestLoginStyleNeverWritesThroughALink(t *testing.T) {
	apps, theme := screen(t, stockPage)
	outside := filepath.Join(t.TempDir(), "live.html")
	put(t, outside, stockPage)
	page := filepath.Join(apps, "login", "index.html")
	os.Remove(page)
	if err := os.Symlink(outside, page); err != nil {
		t.Fatal(err)
	}
	style(t, apps, theme)
	if b, _ := os.ReadFile(outside); string(b) != stockPage {
		t.Fatal("wrote through a link")
	}
}

// A failed write is an error, and the page is still Spotify's own.
func TestLoginStyleWhenTheDiskFails(t *testing.T) {
	write, rename := writeLogin, renameLogin
	defer func() { writeLogin, renameLogin = write, rename }()
	for name, fail := range map[string]func(){
		"short write": func() {
			writeLogin = func(f *os.File, b []byte) (int, error) { return f.Write(b[:len(b)/2]) }
		},
		"disk full": func() {
			writeLogin = func(*os.File, []byte) (int, error) { return 0, syscall.ENOSPC }
		},
		"rename": func() {
			renameLogin = func(string, string) error { return errors.New("no") }
		},
		// The sheet goes in, then the page fails.
		"the page only": func() {
			n := 0
			writeLogin = func(f *os.File, b []byte) (int, error) {
				if n++; n == 2 {
					return f.Write(b[:10])
				}
				return f.Write(b)
			}
		},
	} {
		writeLogin, renameLogin = write, rename
		apps, theme := screen(t, stockPage)
		fail()
		if err := LoginStyle(apps, theme); err == nil {
			t.Fatalf("%s: no error", name)
		}
		if got := read(apps, "index.html"); got != stockPage {
			t.Fatalf("%s: the page changed: %q", name, got)
		}
		if strings.Contains(listing(t, apps), ".tess-") {
			t.Fatalf("%s: a temporary file was left", name)
		}
	}
}
