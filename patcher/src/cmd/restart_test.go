package cmd

import (
	"reflect"
	"testing"
)

func TestDarwinSpotifyOpenArgs(t *testing.T) {
	for _, tt := range []struct {
		resources string
		want      []string
	}{
		{"/Applications/Spotify.app/Contents/Resources", []string{"-a", "/Applications/Spotify.app", "--args", "--remote-debugging-port=9222"}},
		{"/custom/My Apps/Spotify.app/Contents/Resources/", []string{"-a", "/custom/My Apps/Spotify.app", "--args", "--remote-debugging-port=9222"}},
		{"", []string{"-b", "com.spotify.client", "--args", "--remote-debugging-port=9222"}},
	} {
		got := darwinSpotifyOpenArgs(tt.resources, []string{"--remote-debugging-port=9222"})
		if !reflect.DeepEqual(got, tt.want) {
			t.Errorf("path %q: got %v, want %v", tt.resources, got, tt.want)
		}
	}
}
