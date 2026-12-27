package apply

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"github.com/spicetify/cli/src/utils"
)

// The theme's sign-in stylesheet, and the one line that loads it. Spotify ships its own login.css, so ours has its own
// name. Removing exactly this line gives back the page byte for byte.
const (
	loginSheet = "tess-login.css"
	loginLink  = `<link rel="stylesheet" href="` + loginSheet + `">`
)

// Tests make the disk fail here.
var (
	writeLogin  = func(f *os.File, b []byte) (int, error) { return f.Write(b) }
	renameLogin = os.Rename
)

// LoginStyle puts themeFolder's login.css on Spotify's sign-in screen, or takes it off when the theme has none
// (themeFolder "" means no styling). appsFolder must be a staged copy: a half-changed sign-in screen is only harmless in
// a folder that can be thrown away.
//
// A screen it does not recognise is left exactly as it is and nil is returned, so a new Spotify never fails an install.
// An error means a write failed: the caller must abandon the folder.
func LoginStyle(appsFolder, themeFolder string) error {
	dir := filepath.Join(appsFolder, "login")
	pagePath := filepath.Join(dir, "index.html")
	sheetPath := filepath.Join(dir, loginSheet)

	// Lstat: never write through a link, which could lead out of the staged copy.
	for _, c := range []struct {
		path string
		kind os.FileMode
	}{{dir, os.ModeDir}, {pagePath, 0}} {
		info, err := os.Lstat(c.path)
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		if info.Mode().Type() != c.kind {
			return nil
		}
	}
	info, err := os.Lstat(pagePath)
	if err != nil {
		return err
	}
	page, err := os.ReadFile(pagePath)
	if err != nil {
		return err
	}
	ours := bytes.Contains(page, []byte(loginLink))
	if _, err := os.Lstat(sheetPath); err == nil && !ours {
		utils.PrintWarning("Spotify's sign-in screen already has a " + loginSheet + "; it was left as it is")
		return nil
	} else if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	original := bytes.ReplaceAll(page, []byte(loginLink), nil)

	var css []byte
	if themeFolder != "" {
		css, err = os.ReadFile(filepath.Join(themeFolder, "login.css"))
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	if len(css) == 0 {
		if !ours {
			return nil
		}
		// The page stops asking for the sheet before the sheet goes.
		if err := replaceFile(pagePath, original, info.Mode().Perm()); err != nil {
			return err
		}
		return os.Remove(sheetPath)
	}

	end := []byte("</head>")
	if bytes.Count(original, end) != 1 {
		utils.PrintWarning("Spotify's sign-in screen is not the one Tess knows; it was left as it is")
		return nil
	}
	// The sheet is whole before the page asks for it.
	if err := replaceFile(sheetPath, css, info.Mode().Perm()); err != nil {
		return err
	}
	return replaceFile(pagePath, bytes.Replace(original, end, append([]byte(loginLink), end...), 1), info.Mode().Perm())
}

// replaceFile writes beside path, reads the bytes back and renames, so path is always either what it was or content.
func replaceFile(path string, content []byte, mode os.FileMode) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tess-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = writeLogin(tmp, content)
	if err == nil {
		err = tmp.Chmod(mode)
	}
	if err == nil {
		err = tmp.Sync()
	}
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	written, err := os.ReadFile(tmp.Name())
	if err != nil {
		return err
	}
	if !bytes.Equal(written, content) {
		return fmt.Errorf("short write: %s", filepath.Base(path))
	}
	return renameLogin(tmp.Name(), path)
}
