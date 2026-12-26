package cmd

import "golang.org/x/sys/unix"

func exchangeAt(fd int, from, to string) error {
	return unix.Renameat2(fd, from, fd, to, unix.RENAME_EXCHANGE)
}

func moveExclusive(fd int, from, to string) error {
	return unix.Renameat2(fd, from, fd, to, unix.RENAME_NOREPLACE)
}
