# Supplemental dependency licenses

These dependency tarballs omit standalone license files. The build appends the
following upstream texts to the generated bundle notices, only for the exact
dependency versions listed. Recheck licensing when those versions change.

- `yoga-layout-3.2.1.txt`: https://github.com/facebook/yoga/blob/v3.2.1/LICENSE
- `react-devtools-core-8.0.0.txt`: https://github.com/facebook/react/blob/v19.0.0/LICENSE
- `ansi-tokenize-0.1.3.txt`: https://github.com/AlCalzone/ansi-tokenize/blob/5da59bc5ac94972bdc92ba8fea34ff6ea1653a0c/LICENSE
  The v0.1.3 package declares MIT but its tag/tarball has no standalone license.
  This preserves the author's later upstream MIT text and attribution; it is not
  presented as a license file shipped in the original v0.1.3 tarball.

The objc2 family omits the repository-level license from its crate archives.
The [upstream license](https://github.com/madsmtm/objc2/blob/d7d2fa23ceaa5e6096c923b081040e5d81b3b9df/LICENSE.md)
is identical at the five git revisions recorded by the six pinned crates in
`scripts/licenses.ts`. Recheck their `.cargo_vcs_info.json` before upgrading.
