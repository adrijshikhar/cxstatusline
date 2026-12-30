#!/bin/sh
# npm and Bun symlink this file. Resolve relative links without relying on
# GNU readlink -f, then exec with the caller's original PATH and arguments.
failed() {
  echo "cxstatusline: native executable unavailable for $platform. Reinstall cxstatusline." >&2
  if [ "$#" = 1 ] && [ "$1" = hook ]; then exit 0; fi
  exit 1
}

original_path=$PATH
PATH=/usr/bin:/bin
system=$(uname -s)
machine=$(uname -m)
platform=$system-$machine
case "$platform" in
  Darwin-arm64) platform=darwin-arm64 ;;
  Darwin-x86_64) platform=darwin-x64 ;;
  Linux-arm64|Linux-aarch64) platform=linux-arm64 ;;
  Linux-x86_64) platform=linux-x64 ;;
  *) failed "$@" ;;
esac
case "$platform" in
  # BUILD_DIGESTS
  *) failed "$@" ;;
esac

file=$0
case "$file" in /*) ;; *) file=$PWD/$file ;; esac
while [ -L "$file" ]; do
  target=$(readlink "$file") || failed "$@"
  case "$target" in
    /*) file=$target ;;
    *) file=${file%/*}/$target ;;
  esac
done
binary=${file%/*}/bin/$platform/cxstatusline
[ -f "$binary" ] && [ ! -L "$binary" ] && [ -x "$binary" ] || failed "$@"
if command -v sha256sum >/dev/null; then
  sum=$(sha256sum < "$binary") || failed "$@"
else
  sum=$(shasum -a 256 < "$binary") || failed "$@"
fi
[ "${sum%% *}" = "$expected" ] || failed "$@"
PATH=$original_path
exec "$binary" "$@"
