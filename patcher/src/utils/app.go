package utils

import (
	"archive/zip"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"regexp"
	"strings"
)

var scriptSrc = regexp.MustCompile(`(?i)<script\b[^>]*?\ssrc\s*=\s*["']([^"']+)["'][^>]*>`)

// CheckApp reports whether fsys holds a Spotify app that can start: its page, which names at least one script of its
// own, and every such script.
// A file that merely exists proves nothing: a cut-off archive or a page without its script leaves a blank window.
func CheckApp(fsys fs.FS) error {
	page, err := fs.ReadFile(fsys, "index.html")
	if err != nil {
		return fmt.Errorf("no page: %w", err)
	}
	own := 0
	for _, found := range scriptSrc.FindAllSubmatch(page, -1) {
		src, _, _ := strings.Cut(string(found[1]), "?")
		src, _, _ = strings.Cut(src, "#")
		if strings.Contains(src, "://") || strings.HasPrefix(src, "//") {
			continue
		}
		name := path.Clean(strings.TrimPrefix(src, "/"))
		// Spotify builds this one from its own program; no archive holds it.
		if name == "xpui-modules.js" {
			continue
		}
		// Reading it all is what checks an archived file against its checksum.
		script, err := fs.ReadFile(fsys, name)
		if err != nil || len(script) == 0 {
			return fmt.Errorf("the page's script %s is missing or empty", name)
		}
		own++
	}
	// A page cut off before or inside its script tag names nothing.
	if own == 0 {
		return fmt.Errorf("the page loads no script of its own")
	}
	return nil
}

// CheckArchive is CheckApp for an .spa that is already open.
func CheckArchive(f *os.File) error {
	info, err := f.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("not a file")
	}
	r, err := zip.NewReader(io.ReaderAt(f), info.Size())
	if err != nil {
		return err
	}
	return CheckApp(r)
}

// CheckArchiveFile is CheckApp for an .spa on disk.
func CheckArchiveFile(file string) error {
	f, err := os.Open(file)
	if err != nil {
		return err
	}
	defer f.Close()
	return CheckArchive(f)
}
