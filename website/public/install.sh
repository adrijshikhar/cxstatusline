#!/bin/sh
# Install the official standalone release. Never load a local curlrc or
# extract archive paths, execute a pre-existing CLI, or edit shell profiles.
set -eu

fail() { printf 'cxstatusline: %s\n' "$1" >&2; exit 1; }
fetch() {
  curl -q -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 180 "$@"
}
sha() {
  if command -v sha256sum >/dev/null; then
    result=$(sha256sum < "$1") || return 1
  else
    result=$(shasum -a 256 < "$1") || return 1
  fi
  hash=${result%% *}
  case "$hash" in *[!0-9a-f]*) return 1 ;; esac
  [ "${#hash}" -eq 64 ] || return 1
  printf '%s\n' "$hash"
}

check_existing() {
  if [ -L "$dest" ] || [ -L "$receipt" ]; then fail "Refusing to replace a symlink in $bin"; fi
  old=
  if [ -e "$dest" ] || [ -e "$receipt" ]; then
    if [ -f "$dest" ] && [ -x "$dest" ] && [ -f "$receipt" ] &&
      old=$(sha "$dest") &&
      awk -v hash="$old" 'length != 64 || /[^0-9a-f]/ || NR > 2 { exit 1 }
        ("x" $0) == ("x" hash) { found = 1 } END { if (!found) exit 1 }' "$receipt"; then
      return
    fi
    fail "Unrecognized or incomplete installation at $dest. Move it aside first."
  fi
}

main() {
  umask 077
  case ${HOME:-} in /*) ;; *) fail 'An absolute HOME is required' ;; esac
  case $(uname -s) in Darwin) os=darwin ;; Linux) os=linux ;; *) fail 'Expected macOS or Linux' ;; esac
  case $(uname -m) in arm64|aarch64) cpu=arm64 ;; x86_64|amd64) cpu=x64 ;; *) fail 'Expected arm64 or x86_64' ;; esac
  platform="$os-$cpu"
  base=https://github.com/adrijshikhar/cxstatusline/releases
  tag=${1:-}
  if [ -z "$tag" ]; then
    url=$(fetch -I -o /dev/null -w '%{url_effective}' "$base/latest")
    tag=${url#"$base/tag/"}
  fi
  case "$tag" in *[!v0-9.]*|'') fail 'Invalid release tag' ;; esac
  printf '%s\n' "$tag" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$' || fail 'Expected a stable release'
  asset="cxstatusline-${tag#v}-$platform.tar.gz"
  bin="$HOME/.local/bin"
  dest="$bin/cxstatusline"
  receipt="$bin/.cxstatusline.sha256"
  check_existing
  mkdir -p "$bin"
  tmp=$(mktemp -d "$bin/.cxstatusline.XXXXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 1' HUP INT TERM
  fetch -o "$tmp/sums" "$base/download/$tag/SHA256SUMS"
  expected=$(awk -v name="$asset" '$2 == name { if (NF != 2 || ++count > 1) exit 1; print $1 } END { if (count != 1) exit 1 }' "$tmp/sums") ||
    fail "Missing or ambiguous checksum for $asset"
  fetch -o "$tmp/archive" "$base/download/$tag/$asset"
  actual=$(sha "$tmp/archive")
  [ "$actual" = "$expected" ] || fail "Checksum mismatch for $asset"
  tar -xzOf "$tmp/archive" cxstatusline > "$tmp/cli"
  # Validate native file and CPU before running anything, even on systems with emulation.
  header=$(od -An -tx1 -N20 "$tmp/cli" | tr -d ' \n')
  case "$platform:$header" in
    darwin-arm64:cffaedfe0c000001*|darwin-x64:cffaedfe07000001*|\
    linux-arm64:7f454c460201????????????????????????b700|linux-x64:7f454c460201????????????????????????3e00) ;;
    *) fail "Unexpected binary for $platform" ;;
  esac
  chmod 755 "$tmp/cli"
  version=$("$tmp/cli" --version)
  [ "$version" = "cxstatusline ${tag#v}" ] || fail "Expected cxstatusline $tag"
  sha "$tmp/cli" > "$tmp/receipt"
  check_existing
  # During an upgrade both binary hashes are valid until the atomic rename.
  # A retry can finish after interruption on either side of that rename.
  if [ -n "$old" ]; then
    { printf '%s\n' "$old"; cat "$tmp/receipt"; } > "$tmp/transition"
    mv -f "$tmp/transition" "$receipt"
    mv -f "$tmp/cli" "$dest"
    mv -f "$tmp/receipt" "$receipt"
  else
    mv -f "$tmp/receipt" "$receipt"
    mv -f "$tmp/cli" "$dest"
  fi
  printf 'Installed %s at %s\n' "$version" "$dest"
  case ":${PATH:-}:" in *":$bin:"*) ;; *) printf 'Add %s to your PATH to use cxstatusline.\n' "$bin" ;; esac
}

main "$@"
