//go:build unix && !darwin && !linux

package cmd

import "golang.org/x/sys/unix"

func exchangeAt(int, string, string) error    { return unix.ENOTSUP }
func moveExclusive(int, string, string) error { return unix.ENOTSUP }
