package cmd

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/spicetify/cli/src/apply"
	backupstatus "github.com/spicetify/cli/src/status/backup"
	spotifystatus "github.com/spicetify/cli/src/status/spotify"
	"github.com/spicetify/cli/src/utils"
)

// Apply .
func Apply(spicetifyVersion string) {
	utils.MigrateConfigFolder()

	backupSpicetifyVersion := backupSection.Key("with").MustString("")
	if spicetifyVersion != backupSpicetifyVersion {
		utils.PrintInfo(`Preprocessed Spotify data is outdated. Please run "spicetify restore backup apply" to receive new features and bug fixes`)
		os.Exit(1)
	}

	// The wrapper, styles, helper files and patches all belong to one interface.
	// An error (or os.Exit in an upstream helper) must leave only a disposable stage.
	if err := swapApps(buildInterface); err != nil {
		utils.Fatal(err)
	}
}

func buildInterface(dir string) error {
	live := appDestPath
	appDestPath = dir
	defer func() { appDestPath = live }()
	if err := copyInterface(rawFolder, dir, false); err != nil {
		return err
	}
	if replaceColors {
		if err := copyInterface(themedFolder, dir, false); err != nil {
			return err
		}
	}
	if err := copyOtherArchives(backupFolder, dir); err != nil {
		return err
	}

	RefreshTheme()

	if preprocSection.Key("expose_apis").MustBool(false) {
		if err := utils.CopyFile(
			filepath.Join(utils.GetJsHelperDir(), "spicetifyWrapper.js"),
			filepath.Join(appDestPath, "xpui", "helper")); err != nil {
			return err
		}
	}

	extensionList := featureSection.Key("extensions").Strings("|")
	customAppsList := featureSection.Key("custom_apps").Strings("|")

	spinner, _ := utils.Spinner.Start("Applying additional modifications")
	apply.AdditionalOptions(appDestPath, apply.Flag{
		CurrentTheme:         settingSection.Key("current_theme").MustString(""),
		ColorScheme:          settingSection.Key("color_scheme").MustString(""),
		InjectThemeJS:        injectJS,
		CheckSpicetifyUpdate: settingSection.Key("check_spicetify_update").MustBool(false),
		Extension:            extensionList,
		CustomApp:            customAppsList,
		SidebarConfig:        featureSection.Key("sidebar_config").MustBool(false),
		HomeConfig:           featureSection.Key("home_config").MustBool(false),
		ExpFeatures:          featureSection.Key("experimental_features").MustBool(false),
		SpicetifyVer:         backupSection.Key("with").MustString(""),
	})
	spinner.Success("Applied additional modifications")

	if len(extensionList) > 0 {
		RefreshExtensions(extensionList...)
		nodeModuleSymlink()
	}

	if len(customAppsList) > 0 {
		RefreshApps(customAppsList...)
	}

	if len(patchSection.Keys()) > 0 {
		Patch()
	}
	if err := apply.LoginStyle(dir, styleTheme()); err != nil {
		return fmt.Errorf("could not style the sign-in screen: %w", err)
	}
	if settingSection.Key("current_theme").String() == "Tess" {
		xpui := filepath.Join(dir, "xpui")
		page, err := os.ReadFile(filepath.Join(xpui, "index.html"))
		if err != nil || !strings.Contains(string(page), "spicetifyWrapper") || !strings.Contains(string(page), "extensions/theme.js") {
			return fmt.Errorf("missing Spotify wrapper or Tess loader link in staged interface")
		}
		loader, err := os.ReadFile(filepath.Join(xpui, "extensions", "theme.js"))
		if err != nil || !strings.Contains(string(loader), "TESS_BASELINE") {
			return fmt.Errorf("missing Tess baseline in staged interface")
		}
		for _, file := range []string{"extensions/theme.js", "helper/spicetifyWrapper.js", "colors.css", "user.css", "spicetify-config.json"} {
			info, err := os.Stat(filepath.Join(xpui, file))
			if err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
				return fmt.Errorf("incomplete Tess interface: %s", file)
			}
		}
	}
	return nil
}

// RefreshTheme updates user.css + theme.js and overwrites custom assets
func RefreshTheme() {
	refreshThemeCSS()

	if injectJS {
		refreshThemeJS()
	} else {
		utils.CheckExistAndDelete(filepath.Join(appDestPath, "xpui", "extensions/theme.js"))
	}

	if overwriteAssets {
		refreshThemeAssets()
	}
}

// The folder whose stylesheets go into Spotify, or "" when the theme's styles are off.
func styleTheme() string {
	if !injectCSS {
		return ""
	}
	return themeFolder
}

// RefreshSignIn is `refresh`'s part for the sign-in screen. Refresh writes files in place, and sign-in may only change
// inside a checked folder switch, so this acts only on a folder outside every app bundle: the copy the updater stages
// and then switches in. A path rule rather than a flag, because the updater already on a Mac runs the first such refresh
// itself and would pass none.
func RefreshSignIn() {
	if insideAppBundle(appDestPath) {
		return
	}
	if err := apply.LoginStyle(appDestPath, styleTheme()); err != nil {
		utils.Fatal(err)
	}
}

func insideAppBundle(path string) bool {
	full, err := filepath.EvalSymlinks(path)
	if err == nil {
		full, err = filepath.Abs(full)
	}
	if err != nil {
		return true // a folder that cannot be placed is treated as Spotify itself
	}
	// Windows has no bundles: Spotify's folder is the one that holds Spotify.exe.
	if runtime.GOOS == "windows" {
		for dir := full; dir != filepath.Dir(dir); dir = filepath.Dir(dir) {
			if _, err := os.Stat(filepath.Join(dir, "Spotify.exe")); err == nil {
				return true
			}
		}
		return false
	}
	for _, part := range strings.Split(full, string(filepath.Separator)) {
		if strings.HasSuffix(strings.ToLower(part), ".app") {
			return true
		}
	}
	return false
}

type spicetifyConfigJson struct {
	ThemeName  string                       `json:"theme_name"`
	SchemeName string                       `json:"scheme_name"`
	Schemes    map[string]map[string]string `json:"schemes"`
}

func refreshThemeCSS() {
	spinner, _ := utils.Spinner.Start("Updating theme's styles")
	var scheme map[string]string = nil
	if colorSection != nil {
		scheme = colorSection.KeysHash()
	}
	apply.UserCSS(appDestPath, styleTheme(), scheme)

	var configJson spicetifyConfigJson
	configJson.ThemeName = settingSection.Key("current_theme").MustString("")
	configJson.SchemeName = settingSection.Key("color_scheme").MustString("")

	if colorCfg != nil {
		colorsJson := make(map[string]map[string]string)
		for _, section := range colorCfg.Sections() {
			name := section.Name()
			colorsJson[name] = make(map[string]string)

			for _, key := range section.Keys() {
				colorsJson[name][key.Name()] = key.MustString("")
			}
		}
		configJson.Schemes = colorsJson
	}

	configJsonBytes, err := json.MarshalIndent(configJson, "", "    ")
	if err == nil {
		err = os.WriteFile(filepath.Join(appDestPath, "xpui", "spicetify-config.json"), configJsonBytes, 0700)
	}
	if err != nil {
		spinner.Fail("Failed to update theme's styles")
		utils.Fatal(err)
	}
	spinner.Success("Updated theme's styles")
}

func refreshThemeAssets() {
	spinner, _ := utils.Spinner.Start("Updating custom assets")
	apply.UserAsset(appDestPath, themeFolder)
	spinner.Success("Updated custom assets")
}

// RefreshExtensions pushes all extensions to Spotify
func RefreshExtensions(list ...string) {
	spinner, _ := utils.Spinner.Start("Refreshing extensions")
	if len(list) == 0 {
		list = featureSection.Key("extensions").Strings("|")
	}

	if len(list) > 0 {
		pushExtensions("", list...)
		spinner.Success("Refreshed extensions")
	} else {
		spinner.Info("No extensions to update")
	}
}

// CheckStates examines both Backup and Spotify states to prompt informative
// instruction for users
func CheckStates() {
	backupVersion := backupSection.Key("version").MustString("")
	backStat := backupstatus.Get(prefsPath, backupFolder, backupVersion)
	spotStat := spotifystatus.Get(appPath)

	if backStat.IsEmpty() {
		if spotStat.IsBackupable() {
			utils.PrintError(`You haven't backed up. Run "spicetify backup apply"`)
		} else {
			utils.PrintError(`You haven't backed up and Spotify cannot be backed up at this state. Please re-install Spotify then run "spicetify backup apply"`)
		}
		os.Exit(1)

	} else if backStat.IsOutdated() {
		utils.PrintWarning("Spotify version and backup version are mismatched.")

		if spotStat.IsMixed() {
			utils.PrintInfo(`Spotify client possibly just had a new update`)
			utils.PrintInfo(`Please run "spicetify backup apply"`)
		} else if spotStat.IsStock() {
			utils.PrintInfo(`Spotify client is in stock state`)
			utils.PrintInfo(`Please run "spicetify backup apply"`)
		} else {
			utils.PrintInfo(`Spotify cannot be backed up at this state. Please re-install Spotify then run "spicetify backup apply"`)
		}

		os.Exit(1)
	}
}

func refreshThemeJS() {
	spinner, _ := utils.Spinner.Start("Updating theme's script")
	if err := utils.CopyFile(
		filepath.Join(themeFolder, "theme.js"),
		filepath.Join(appDestPath, "xpui", "extensions")); err != nil {
		spinner.Fail("Failed to update theme's script")
		utils.Fatal(err)
	} else {
		spinner.Success("Updated theme's script")
	}
}

func pushExtensions(destExt string, list ...string) {
	var err error
	var dest string
	if len(destExt) > 0 {
		dest = filepath.Join(appDestPath, "xpui", "extensions", destExt)
	} else {
		dest = filepath.Join(appDestPath, "xpui", "extensions")
	}

	for _, v := range list {
		var extName, extPath string

		if filepath.IsAbs(v) {
			extName = filepath.Base(v)
			extPath = v
		} else {
			extName = v
			if !strings.Contains(extName, ".js") && !strings.Contains(extName, ".mjs") {
				extName = extName + ".js"
			}
			extPath, err = utils.GetExtensionPath(extName)
			if err != nil {
				utils.PrintError(`Extension "` + extName + `" not found`)
				continue
			}
		}

		if err = utils.CopyFile(extPath, dest); err != nil {
			utils.PrintError(err.Error())
			continue
		}

		if strings.HasSuffix(extName, ".mjs") {
			utils.ModifyFile(filepath.Join(dest, extName), func(content string) string {
				lines := strings.Split(content, "\n")
				for i := 0; i < len(lines); i++ {
					mapping := utils.FindSymbol("", lines[i], []string{
						`//\s*spicetify_map\{(.+?)\}\{(.+?)\}`,
					})
					if len(mapping) > 0 {
						lines[i+1] = strings.Replace(lines[i+1], mapping[0], mapping[1], 1)
					}
				}

				return strings.Join(lines, "\n")
			})
		}
	}
}

func RefreshApps(list ...string) {
	spinner, _ := utils.Spinner.Start("Refreshing custom apps")
	if len(list) == 0 {
		list = featureSection.Key("custom_apps").Strings("|")
	}

	for _, app := range list {
		appName := `spicetify-routes-` + app

		customAppPath, err := utils.GetCustomAppPath(app)
		if err != nil {
			utils.PrintError(`Custom app "` + app + `" not found`)
			continue
		}

		jsFile := filepath.Join(customAppPath, "index.js")
		jsFileContent, err := os.ReadFile(jsFile)
		if err != nil {
			utils.PrintError(`Custom app "` + app + `" does not have index.js`)
			continue
		}

		manifestFile := filepath.Join(customAppPath, "manifest.json")
		manifestFileContent, err := os.ReadFile(manifestFile)
		if err != nil {
			manifestFileContent = []byte{'{', '}'}
		}
		os.WriteFile(
			filepath.Join(appDestPath, "xpui", appName+".json"),
			manifestFileContent,
			0700)

		var manifestJson utils.AppManifest
		if err = json.Unmarshal(manifestFileContent, &manifestJson); err == nil {
			for _, subfile := range manifestJson.Files {
				subfilePath := filepath.Join(customAppPath, subfile)
				subfileContent, err := os.ReadFile(subfilePath)
				if err != nil {
					continue
				}
				jsFileContent = append(jsFileContent, '\n')
				jsFileContent = append(jsFileContent, subfileContent...)
			}
			for _, extensionFile := range manifestJson.ExtensionFiles {
				subfilePath, err := filepath.Abs(filepath.Join(customAppPath, extensionFile))
				if err != nil {
					continue
				}
				pushExtensions(app, subfilePath)
			}
			for _, assetExpr := range manifestJson.Assets {
				assetsList, err := filepath.Glob(filepath.Join(customAppPath, assetExpr))
				if err != nil {
					utils.PrintError(err.Error())
					continue
				}
				if len(assetsList) == 0 {
					message := fmt.Sprintf("Custom App '%s': no assets found for expression '%s'", app, assetExpr)
					utils.PrintWarning(message)
					continue
				}
				for _, assetPath := range assetsList {
					assetName, err := filepath.Rel(customAppPath, assetPath)
					if err != nil {
						utils.PrintError(err.Error())
						continue
					}
					stat, err := os.Stat(assetPath)
					if err != nil {
						utils.PrintError(err.Error())
						continue
					}
					if stat.IsDir() {
						dest := filepath.Join(appDestPath, "xpui", "assets", app, assetName)
						err = utils.Copy(assetPath, dest, true, []string{})
					} else {
						dest := filepath.Join(appDestPath, "xpui", "assets", app, filepath.Dir(assetName))
						err = utils.CopyFile(assetPath, dest)
					}
					if err != nil {
						utils.PrintError(err.Error())
						continue
					}
				}
			}
		}

		jsTemplate := fmt.Sprintf(
			`((e)=>{const t=e.rspackChunk||e.rspackChunkclient_web||e.webpackChunkclient_web||[];return e.rspackChunk=e.rspackChunk||t,e.rspackChunkclient_web=e.rspackChunkclient_web||t,e.webpackChunkclient_web=e.webpackChunkclient_web||t,t})("undefined"!=typeof self?self:globalThis).push([["%s"],{"%s":(e,t,n)=>{
"use strict";n.r(t),n.d(t,{default:()=>render});
%s
}}]);`,
			appName, appName, jsFileContent)

		os.WriteFile(
			filepath.Join(appDestPath, "xpui", appName+".js"),
			[]byte(jsTemplate),
			0700)

		cssFile := filepath.Join(customAppPath, "style.css")
		cssFileContent, err := os.ReadFile(cssFile)
		if err != nil {
			cssFileContent = []byte{}
		}
		os.WriteFile(
			filepath.Join(appDestPath, "xpui", appName+".css"),
			[]byte(cssFileContent),
			0700)
	}

	spinner.Success("Refreshed custom apps")
}

func nodeModuleSymlink() {
	nodeModulePath, err := utils.GetExtensionPath("node_modules")
	if err != nil {
		return
	}

	spinner, _ := utils.Spinner.Start("Creating node_modules symlink")

	nodeModuleDest := filepath.Join(appDestPath, "xpui", "extensions", "node_modules")
	if err = utils.CreateJunction(nodeModulePath, nodeModuleDest); err != nil {
		spinner.Fail("Failed to create node_modules symlink")
		utils.PrintError(err.Error())
		return
	}

	spinner.Success("Created node_modules symlink")
}
