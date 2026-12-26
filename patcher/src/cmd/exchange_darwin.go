package cmd

import "golang.org/x/sys/unix"

func exchangeAt(fd int, from, to string) error {
	return unix.RenameatxNp(fd, from, fd, to, unix.RENAME_SWAP)
}

func moveExclusive(fd int, from, to string) error {
	return unix.RenameatxNp(fd, from, fd, to, unix.RENAME_EXCL)
}
